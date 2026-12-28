using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>
/// A change of state that any record can take. Asking for a state the record is already in
/// succeeds and changes nothing, even from an old revision, so that two clients doing the same
/// thing do not conflict.
/// </summary>
internal abstract class RecordStateCommand(RecordRegistry records) : ICommandHandler
{
    public abstract string Type { get; }

    protected abstract string EventKind { get; }

    protected virtual IReadOnlyList<string> Changed => ["lifecycle"];

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var expected = command.ExpectedRevision
            ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");
        var satisfied = Prepare(command);

        var record = await records.LockAsync(subject, context, cancellationToken);
        if (satisfied(record))
        {
            return new CommandResult(record.Revision);
        }

        if (record.Revision != expected)
        {
            throw RequestRefusedException.RevisionConflict(record.Id, record.Revision);
        }

        await CheckAsync(record, cancellationToken);
        await ApproveAsync(command, context, record, cancellationToken);
        Apply(command, record);
        await ApplyElsewhereAsync(record, cancellationToken);
        return new CommandResult(await records.AcceptAsync(record, EventKind, Changed, cancellationToken));
    }

    /// <summary>Refuses what another module says may not happen.</summary>
    protected virtual Task CheckAsync(StoredRecord record, CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>Asks the owner to approve a change that needs it, before it is made.</summary>
    protected virtual Task ApproveAsync(
        CommandEnvelope command, CommandContext context, StoredRecord record, CancellationToken cancellationToken) =>
        Task.CompletedTask;

    /// <summary>Tells other modules what they have to do in the same transaction.</summary>
    protected virtual Task ApplyElsewhereAsync(StoredRecord record, CancellationToken cancellationToken) =>
        Task.CompletedTask;

    /// <summary>Reads the request, and says what counts as already done.</summary>
    protected abstract Func<StoredRecord, bool> Prepare(CommandEnvelope command);

    protected abstract void Apply(CommandEnvelope command, StoredRecord record);
}

internal static class Guards
{
    public static async Task BroughtBackAsync(
        this IEnumerable<ILifecycleObserver> observers, Guid recordId, CancellationToken cancellationToken)
    {
        foreach (var observer in observers)
        {
            await observer.BroughtBackAsync(recordId, cancellationToken);
        }
    }

    public static async Task<string?> RefusalAsync(
        this IEnumerable<ILifecycleGuard> guards, StoredRecord record, PutAway how,
        CancellationToken cancellationToken)
    {
        foreach (var guard in guards)
        {
            if (await guard.RefusalAsync(RecordRegistry.Header(record), how, cancellationToken) is { } code)
            {
                return code;
            }
        }

        return null;
    }
}

internal sealed class ArchiveRecord(RecordRegistry records, IEnumerable<ILifecycleGuard> guards, IClock clock)
    : RecordStateCommand(records)
{
    public const string Name = "record.archive";

    public override string Type => Name;

    protected override string EventKind => RecordEvents.Archived;

    protected override Func<StoredRecord, bool> Prepare(CommandEnvelope command) => r => r.ArchivedAt is not null;

    protected override void Apply(CommandEnvelope command, StoredRecord record)
    {
        RecordRegistry.RequireNotTrashed(record);
        record.ArchivedAt = clock.GetCurrentInstant();
    }

    protected override async Task CheckAsync(StoredRecord record, CancellationToken cancellationToken)
    {
        if (await guards.RefusalAsync(record, PutAway.Archive, cancellationToken) is { } code)
        {
            throw new RequestRefusedException(code, FailureKind.Conflict);
        }
    }
}

internal sealed class UnarchiveRecord(RecordRegistry records, IEnumerable<ILifecycleObserver> observers)
    : RecordStateCommand(records)
{
    public const string Name = "record.unarchive";

    public override string Type => Name;

    protected override string EventKind => RecordEvents.Unarchived;

    protected override Func<StoredRecord, bool> Prepare(CommandEnvelope command) => r => r.ArchivedAt is null;

    protected override void Apply(CommandEnvelope command, StoredRecord record)
    {
        RecordRegistry.RequireNotTrashed(record);
        record.ArchivedAt = null;
    }

    protected override Task ApplyElsewhereAsync(StoredRecord record, CancellationToken cancellationToken) =>
        observers.BroughtBackAsync(record.Id, cancellationToken);
}

internal sealed class TrashRecord(RecordRegistry records, IEnumerable<ILifecycleGuard> guards, IClock clock)
    : RecordStateCommand(records)
{
    public const string Name = "record.trash";

    public override string Type => Name;

    protected override string EventKind => RecordEvents.Trashed;

    protected override Func<StoredRecord, bool> Prepare(CommandEnvelope command) => r => r.TrashedAt is not null;

    protected override void Apply(CommandEnvelope command, StoredRecord record) =>
        record.TrashedAt = clock.GetCurrentInstant();

    protected override async Task CheckAsync(StoredRecord record, CancellationToken cancellationToken)
    {
        if (await guards.RefusalAsync(record, PutAway.Trash, cancellationToken) is { } code)
        {
            throw new RequestRefusedException(code, FailureKind.Conflict);
        }
    }
}

internal sealed class RestoreRecord(RecordRegistry records, IEnumerable<ILifecycleObserver> observers)
    : RecordStateCommand(records)
{
    public const string Name = "record.restore";

    public override string Type => Name;

    protected override string EventKind => RecordEvents.Restored;

    protected override Func<StoredRecord, bool> Prepare(CommandEnvelope command) => r => r.TrashedAt is null;

    protected override void Apply(CommandEnvelope command, StoredRecord record) => record.TrashedAt = null;

    protected override Task ApplyElsewhereAsync(StoredRecord record, CancellationToken cancellationToken) =>
        observers.BroughtBackAsync(record.Id, cancellationToken);
}

internal sealed record SensitivityPayload(Sensitivity Sensitivity);

/// <summary>
/// Chooses how protected a record is. What it takes after can hold it higher than that, and what
/// takes after it follows.
/// </summary>
internal sealed class SetRecordSensitivity(
    RecordRegistry records, IRecordProtection protection, IApproval approval) : RecordStateCommand(records)
{
    public const string Name = "record.set_sensitivity";

    public override string Type => Name;

    protected override string EventKind => RecordEvents.SensitivityChanged;

    protected override IReadOnlyList<string> Changed => ["sensitivity"];

    protected override Func<StoredRecord, bool> Prepare(CommandEnvelope command)
    {
        var wanted = command.PayloadAs<SensitivityPayload>().Sensitivity;
        return r => r.OwnSensitivity == wanted;
    }

    protected override void Apply(CommandEnvelope command, StoredRecord record)
    {
        RecordRegistry.RequireNotTrashed(record);
        record.OwnSensitivity = command.PayloadAs<SensitivityPayload>().Sensitivity;
    }

    protected override Task ApproveAsync(
        CommandEnvelope command, CommandContext context, StoredRecord record, CancellationToken cancellationToken) =>
        record.OwnSensitivity == Sensitivity.Restricted
            ? approval.SpendAsync(context, cancellationToken)
            : Task.CompletedTask;

    protected override Task ApplyElsewhereAsync(StoredRecord record, CancellationToken cancellationToken) =>
        protection.RefreshAsync(record.Id, record.OwnerId, cancellationToken);
}
