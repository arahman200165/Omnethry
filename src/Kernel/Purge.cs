namespace Omnethry.Kernel;

/// <summary>Something that deleting a record for good takes with it or changes, as a code and how many.</summary>
public sealed record PurgeEffect(Guid RecordId, string Code, int Count);

/// <summary>
/// A module's part in deleting records for good, implemented by any module that keeps something
/// about records. It removes its own rows and nothing else.
/// </summary>
public interface IRecordPurge
{
    /// <summary>What the caller may be told would go or change with these records.</summary>
    Task<IReadOnlyList<PurgeEffect>> EffectsAsync(
        IReadOnlyList<RecordKindOf> records, Guid ownerId, CancellationToken cancellationToken);

    /// <summary>Runs inside the purge's transaction, while the records are still there to be read.</summary>
    Task PurgeAsync(
        IReadOnlyList<RecordKindOf> records, CommandContext context, CancellationToken cancellationToken);
}
