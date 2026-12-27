using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

/// <summary>A column of a view. The title is always shown.</summary>
public enum ViewColumn
{
    Kind,
    Tags,
    State,
    Source,
    Created,
    Updated,
    Status,
    Priority,
    Estimate,
    Due,
    Planned,
    Project,
}

/// <summary>
/// What a saved view asks for and how it lays it out. Searching restricted records is asked for
/// each time, so it is not part of a view.
/// </summary>
/// <param name="Pinned">Records kept at the top.</param>
public sealed record ViewDefinition(
    string? Query = null,
    bool Literal = false,
    FilterNode? Filter = null,
    SearchSort Sort = SearchSort.Relevance,
    SearchGroup Group = SearchGroup.None,
    IReadOnlyList<ViewColumn>? Columns = null,
    IReadOnlyList<Guid>? Pinned = null);

/// <param name="Problem">Why it cannot be run, if it cannot: what it asks for no longer exists.</param>
public sealed record SavedView(
    Guid Id,
    string Name,
    long Revision,
    DateTimeOffset UpdatedAt,
    ViewDefinition? Definition = null,
    string? Problem = null);

public sealed record SavedViewList(IReadOnlyList<SavedView> Items);

internal static class ViewJson
{
    public const int Version = 1;

    // A member that no longer exists makes a view unreadable, rather than quietly wider.
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase, allowIntegerValues: false) },
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };
}

public sealed class ViewQueries
{
    private readonly SearchDbContext database;
    private readonly SearchQueries search;

    internal ViewQueries(SearchDbContext database, SearchQueries search)
    {
        this.database = database;
        this.search = search;
    }

    public async Task<SavedViewList> ListAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var stored = await database.Views.AsNoTracking().Where(v => v.OwnerId == ownerId)
            .ToListAsync(cancellationToken);
        var items = new List<SavedView>();
        foreach (var view in stored.OrderBy(v => v.Name, StringComparer.CurrentCultureIgnoreCase).ThenBy(v => v.Id))
        {
            var (definition, problem) = await ReadAsync(view, ownerId, cancellationToken);
            items.Add(new SavedView(
                view.Id, view.Name, view.Revision, view.UpdatedAt.ToDateTimeOffset(), definition, problem));
        }

        return new SavedViewList(items);
    }

    private async Task<(ViewDefinition?, string?)> ReadAsync(
        StoredView view, Guid ownerId, CancellationToken cancellationToken)
    {
        ViewDefinition? definition;
        try
        {
            definition = view.DefinitionVersion == ViewJson.Version
                ? JsonSerializer.Deserialize<ViewDefinition>(view.Definition, ViewJson.Options)
                : null;
        }
        catch (JsonException)
        {
            definition = null;
        }

        if (definition is null)
        {
            return (null, "view.unreadable");
        }

        try
        {
            if (definition.Filter is { } filter)
            {
                await search.CheckAsync(filter, ownerId, cancellationToken);
            }
        }
        catch (RequestRefusedException refusal)
        {
            return (definition, refusal.Errors?.Values.FirstOrDefault()?.FirstOrDefault() ?? refusal.Code);
        }

        return (definition, null);
    }
}

internal sealed record ViewPayload(string Name, ViewDefinition Definition);

internal static class ViewRules
{
    public const int Views = 100;
    private const int DefinitionLength = 20_000;

    public static Guid Subject(CommandEnvelope command) =>
        command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "view.required");

    /// <summary>The name and the definition as they are stored, or a refusal.</summary>
    public static async Task<(string Name, string Definition)> CheckAsync(
        ViewPayload payload, SearchQueries search, Guid ownerId, CancellationToken cancellationToken)
    {
        var name = payload.Name.Trim();
        if (name.Length is 0 or > StoredView.NameLength || name.Contains('\0', StringComparison.Ordinal))
        {
            throw RequestRefusedException.Field("name", "view.name_invalid");
        }

        var definition = payload.Definition;
        if (!Enum.IsDefined(definition.Sort) || !Enum.IsDefined(definition.Group)
            || definition.Columns?.Distinct().Count() != definition.Columns?.Count
            || definition.Pinned?.Count > SearchQueries.PinLimit)
        {
            throw RequestRefusedException.Field("definition", "view.invalid");
        }

        QueryText.Parse(definition.Query?.Trim() ?? string.Empty, definition.Literal);
        if (definition.Filter is { } filter)
        {
            await search.CheckAsync(filter, ownerId, cancellationToken);
        }

        var json = JsonSerializer.Serialize(definition, ViewJson.Options);
        return json.Length > DefinitionLength || json.Contains("\\u0000", StringComparison.Ordinal)
            ? throw RequestRefusedException.Field("definition", "view.invalid")
            : (name, json);
    }
}

internal sealed class CreateView(SearchDbContext database, SearchQueries search, IChangeNotices notices, IClock clock)
    : ICommandHandler
{
    public const string Name = "view.create";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = ViewRules.Subject(command);
        var (name, definition) = await ViewRules.CheckAsync(
            command.PayloadAs<ViewPayload>(), search, context.ActorId, cancellationToken);
        if (await database.Views.AnyAsync(v => v.Id == id, cancellationToken))
        {
            throw new RequestRefusedException("record.id_in_use", FailureKind.Conflict);
        }

        if (await database.Views.CountAsync(v => v.OwnerId == context.ActorId, cancellationToken) >= ViewRules.Views)
        {
            throw RequestRefusedException.Field("name", "view.too_many");
        }

        var now = clock.GetCurrentInstant();
        database.Views.Add(new StoredView
        {
            Id = id,
            OwnerId = context.ActorId,
            Name = name,
            Definition = definition,
            DefinitionVersion = ViewJson.Version,
            Revision = 1,
            CreatedAt = now,
            UpdatedAt = now,
        });
        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Views), cancellationToken);
        return new CommandResult(1);
    }
}

internal sealed class SaveView(SearchDbContext database, SearchQueries search, IChangeNotices notices, IClock clock)
    : ICommandHandler
{
    public const string Name = "view.save";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = ViewRules.Subject(command);
        var expected = command.ExpectedRevision
            ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");
        var (name, definition) = await ViewRules.CheckAsync(
            command.PayloadAs<ViewPayload>(), search, context.ActorId, cancellationToken);
        var view = await database.Views.SingleOrDefaultAsync(
                v => v.Id == id && v.OwnerId == context.ActorId, cancellationToken)
            ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        if (view.Revision != expected)
        {
            throw RequestRefusedException.RevisionConflict(view.Id, view.Revision);
        }

        view.Name = name;
        view.Definition = definition;
        view.DefinitionVersion = ViewJson.Version;
        view.Revision++;
        view.UpdatedAt = clock.GetCurrentInstant();

        // The revision in the condition refuses a save made at the same moment from elsewhere.
        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Views), cancellationToken);
        return new CommandResult(view.Revision);
    }
}

internal sealed class DeleteView(SearchDbContext database, IChangeNotices notices) : ICommandHandler
{
    public const string Name = "view.delete";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = ViewRules.Subject(command);

        // Already gone is the state asked for.
        if (await database.Views.Where(v => v.Id == id && v.OwnerId == context.ActorId)
                .ExecuteDeleteAsync(cancellationToken) > 0)
        {
            await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Views), cancellationToken);
        }

        return new CommandResult();
    }
}
