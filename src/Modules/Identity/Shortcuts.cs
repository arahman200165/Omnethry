using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

/// <summary>
/// The keys the owner has changed. An action not named here keeps the client's own binding, and one
/// bound to nothing has no key.
/// </summary>
/// <param name="Revision">Zero while nothing has ever been changed.</param>
public sealed record ShortcutBindings(long Revision, IReadOnlyDictionary<string, string> Bindings);

internal sealed record ShortcutPayload(IReadOnlyDictionary<string, string> Bindings);

internal sealed class OwnerShortcuts
{
    public required Guid OwnerId { get; init; }

    public required Dictionary<string, string> Bindings { get; set; }

    public required long Revision { get; set; }

    public required Instant UpdatedAt { get; set; }
}

public sealed class ShortcutQuery
{
    private readonly IdentityStoreContext database;

    internal ShortcutQuery(IdentityStoreContext database) => this.database = database;

    public async Task<ShortcutBindings> GetAsync(Guid ownerId, CancellationToken cancellationToken) =>
        await database.Shortcuts.AsNoTracking().SingleOrDefaultAsync(s => s.OwnerId == ownerId, cancellationToken)
            is { } stored
            ? new ShortcutBindings(stored.Revision, stored.Bindings)
            : new ShortcutBindings(0, new Dictionary<string, string>());
}

/// <summary>Replaces the changed keys with those given. An empty set restores the defaults.</summary>
internal sealed partial class SetShortcuts(IdentityStoreContext database, IChangeNotices notices, IClock clock)
    : ICommandHandler
{
    public const string Name = "shortcuts.set";

    private const int MostBindings = 100;

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var bindings = command.PayloadAs<ShortcutPayload>().Bindings;
        var expected = command.ExpectedRevision
            ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");
        if (bindings.Count > MostBindings
            || bindings.Any(b => !Action().IsMatch(b.Key) || b.Value is null
                || (b.Value.Length > 0 && !Keys().IsMatch(b.Value))))
        {
            throw RequestRefusedException.Field("bindings", "shortcut.invalid");
        }

        // Two first changes would each find no row to lock.
        var key = $"shortcuts:{context.ActorId}";
        await database.Database.ExecuteSqlAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))", cancellationToken);
        var stored = await database.Shortcuts.SingleOrDefaultAsync(s => s.OwnerId == context.ActorId, cancellationToken);
        if ((stored?.Revision ?? 0) != expected)
        {
            throw RequestRefusedException.RevisionConflict("shortcuts", stored?.Revision ?? 0);
        }

        var now = clock.GetCurrentInstant();
        if (stored is null)
        {
            stored = new OwnerShortcuts
            {
                OwnerId = context.ActorId,
                Bindings = new Dictionary<string, string>(bindings),
                Revision = 1,
                UpdatedAt = now,
            };
            database.Shortcuts.Add(stored);
        }
        else
        {
            stored.Bindings = new Dictionary<string, string>(bindings);
            stored.Revision++;
            stored.UpdatedAt = now;
        }

        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(
            new ChangeNotice(ChangeTopics.Preferences, Revision: stored.Revision), cancellationToken);
        return new CommandResult(stored.Revision);
    }

    /// <summary>A client's name for one of its actions, such as <c>record.archive</c>.</summary>
    [GeneratedRegex(@"^[a-z][a-zA-Z0-9_.]{0,59}\z")]
    private static partial Regex Action();

    /// <summary>Modifiers and one key, such as <c>Mod+Shift+K</c> or <c>Alt+/</c>.</summary>
    [GeneratedRegex(@"^((Mod|Ctrl|Alt|Shift)\+){0,3}([A-Z0-9]|F([1-9]|1[0-2])|[/.,;'\[\]\\=-]|Enter|Space)\z")]
    private static partial Regex Keys();
}
