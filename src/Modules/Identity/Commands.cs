using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

internal sealed class PreferencesWriter(IdentityStoreContext database, IChangeNotices notices, IClock clock)
{
    /// <summary>Refuses a change made against a revision that has since moved on.</summary>
    public async Task<long> SaveAsync(CommandEnvelope command, CancellationToken cancellationToken)
    {
        var values = command.PayloadAs<PreferencesValues>();
        values.Validate();
        var expected = command.ExpectedRevision
            ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");

        var current = (await database.Preferences
            .FromSql($"SELECT * FROM identity.preferences FOR UPDATE")
            .ToListAsync(cancellationToken)).Single();
        if (current.Revision != expected)
        {
            throw RequestRefusedException.RevisionConflict("preferences", current.Revision);
        }

        current.Language = values.Language;
        current.Region = values.Region;
        current.TimeZone = values.TimeZone;
        current.WeekStart = values.WeekStart;
        current.Currency = values.Currency;
        current.Theme = values.Theme;
        current.UpdatedAt = clock.GetCurrentInstant();
        current.Revision++;
        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(
            new ChangeNotice(ChangeTopics.Preferences, Revision: current.Revision), cancellationToken);
        return current.Revision;
    }
}

internal sealed class UpdatePreferences(PreferencesWriter preferences) : ICommandHandler
{
    public const string Name = "preferences.update";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken) =>
        new(await preferences.SaveAsync(command, cancellationToken));
}

/// <summary>The last first-run step: saves the preferences and closes setup.</summary>
internal sealed class CompleteSetup(
    IdentityStoreContext database, PreferencesWriter preferences, IChangeNotices notices, IClock clock)
    : ICommandHandler
{
    public const string Name = "setup.complete";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var owner = await database.Owners.SingleAsync(cancellationToken);
        if (owner.RecoveryCodesConfirmedAt is null)
        {
            throw new RequestRefusedException("setup.recovery_codes_required", FailureKind.Conflict);
        }

        owner.SetupCompletedAt ??= clock.GetCurrentInstant();
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Session), cancellationToken);
        return new CommandResult(await preferences.SaveAsync(command, cancellationToken));
    }
}

internal sealed class ConfirmRecoveryCodes(IdentityStoreContext database, IChangeNotices notices, IClock clock)
    : ICommandHandler
{
    public const string Name = "recovery_codes.confirm";

    public string Type => Name;

    public bool LocalOnly(CommandEnvelope command, CommandContext context) => true;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        if (!await database.RecoveryCodes.AnyAsync(cancellationToken))
        {
            throw new RequestRefusedException("setup.recovery_codes_required", FailureKind.Conflict);
        }

        var owner = await database.Owners.SingleAsync(cancellationToken);
        owner.RecoveryCodesConfirmedAt = clock.GetCurrentInstant();
        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Session), cancellationToken);
        return new CommandResult();
    }
}

internal sealed class LockSession(Sessions sessions, SecurityLog log) : ICommandHandler
{
    public const string Name = "session.lock";

    public bool AllowedWhenStorageCritical => true;

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        if (context.SessionId is not { } session || command.SubjectId != session)
        {
            throw RequestRefusedException.Field("subjectId", "session.not_current");
        }

        await sessions.LockAsync(session, cancellationToken);
        await log.RecordAsync(
            SecurityEventTypes.SessionLocked, SecurityLog.Owner, session, null, cancellationToken);
        return new CommandResult();
    }
}

internal sealed class RevokeSession(Sessions sessions, SecurityLog log) : ICommandHandler
{
    public const string Name = "session.revoke";

    public string Type => Name;

    /// <summary>Signing yourself out must work from the lock screen.</summary>
    public bool AllowedWhileLocked(CommandEnvelope command, CommandContext context) =>
        command.SubjectId == context.SessionId;

    public bool EndsCredentials => true;

    public bool NeedsRecentPassword(CommandEnvelope command, CommandContext context) => context.FromPairedDevice;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "session.required");

        // Before the row goes, while its client label can still be read.
        await log.RecordAsync(
            subject == context.SessionId ? SecurityEventTypes.SignedOut : SecurityEventTypes.SessionRevoked,
            SecurityLog.Owner, subject, null, cancellationToken);
        if (!await sessions.RevokeAsync(subject, cancellationToken))
        {
            throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        }

        return new CommandResult();
    }
}

/// <summary>Whether paired devices go too. They stay unless the owner asks.</summary>
internal sealed record SignOutEverywhere(bool UnpairDevices = false);

/// <summary>Sign out everywhere, this session included.</summary>
internal sealed class RevokeAllSessions(Sessions sessions, DeviceRegistry devices, SecurityLog log) : ICommandHandler
{
    public const string Name = "session.revoke_all";

    public string Type => Name;

    public bool EndsCredentials => true;

    public bool NeedsRecentPassword(CommandEnvelope command, CommandContext context) => context.FromPairedDevice;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        await log.RecordAsync(
            SecurityEventTypes.AllSessionsRevoked, SecurityLog.Owner, context.SessionId, null, cancellationToken);
        await sessions.RevokeAllAsync(null, cancellationToken);
        if (command.Payload is not null && command.PayloadAs<SignOutEverywhere>().UnpairDevices
            && await devices.RevokeAllAsync(context.DeviceId, cancellationToken))
        {
            await log.RecordAsync(
                SecurityEventTypes.DevicesUnpaired, SecurityLog.Owner, context.SessionId, null, cancellationToken);
        }

        return new CommandResult();
    }
}
