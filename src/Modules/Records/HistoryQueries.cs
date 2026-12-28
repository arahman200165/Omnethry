using System.Buffers.Text;
using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

public enum HistoryDeviceType
{
    /// <summary>Work the host did by itself.</summary>
    Host,
    Browser,
    Phone,
}

/// <param name="Name">What the owner called the phone, if it is known.</param>
public sealed record HistoryDevice(Guid? Id, HistoryDeviceType Type, string? Name = null);

public sealed record HistoryDeviceList(IReadOnlyList<HistoryDevice> Items);

public enum HistoryRecordState
{
    Available,

    /// <summary>
    /// No longer given: a protected record is left out of history until it is opened, and then shows
    /// like any other. Kept so that older clients still read the list.
    /// </summary>
    Restricted,
    Trashed,
    Missing,
}

public enum HistoryReferenceType
{
    Record,
    Tag,
    Version,
    File,
}

/// <param name="Title">The record's title or the tag's name, where it may be shown and still exists.</param>
public sealed record HistoryReference(Guid Id, HistoryReferenceType Type, string? Title = null);

/// <param name="Action">What was asked for, as a command name. None for changes made before this was kept.</param>
/// <param name="Change">The event: created, updated, archived and so on.</param>
/// <param name="Since">When the first of several saves shown together was made.</param>
/// <param name="Count">How many saves are shown together.</param>
public sealed record HistoryEntry(
    Guid Id,
    string? Action,
    string Change,
    Guid RecordId,
    HistoryRecordState State,
    DateTimeOffset At,
    DateTimeOffset RecordedAt,
    int Count,
    HistoryDevice Device,
    IReadOnlyList<string> Fields,
    IReadOnlyList<HistoryReference> References,
    string? Kind = null,
    string? Title = null,
    DateTimeOffset? Since = null);

public sealed record HistoryPage(IReadOnlyList<HistoryEntry> Items, string? NextCursor = null);

/// <param name="From">The first day wanted, in the owner's zone.</param>
/// <param name="To">The last day wanted.</param>
public sealed record HistoryQuery(
    Guid? RecordId = null,
    DateOnly? From = null,
    DateOnly? To = null,
    IReadOnlyList<string>? Kinds = null,
    IReadOnlyList<string>? Actions = null,
    Guid? Device = null,
    string? Cursor = null,
    int? Limit = null);

/// <summary>What happened to the owner's records, newest first. It shows no earlier or later values.</summary>
public sealed class HistoryQueries(
    RecordsDbContext database, IHistory history, IDeviceNames devices, IOwnerCalendar calendar,
    ProtectedAccess access)
{
    /// <summary>Saves of one note from one device this close together are shown as one.</summary>
    private static readonly Duration SameSitting = Duration.FromMinutes(30);

    public async Task<HistoryPage> ReadAsync(HistoryQuery query, Guid ownerId, CancellationToken cancellationToken)
    {
        var size = Math.Clamp(query.Limit ?? RecordQueries.DefaultPageSize, 1, RecordQueries.LargestPageSize);
        // Left out altogether, so that nothing tells a closed client that they are there.
        HashSet<Guid> closed = access.Revealed
            ? []
            : [.. await database.Records.Where(r => r.OwnerId == ownerId && r.Sensitivity == Sensitivity.Restricted)
                .Select(r => r.Id)
                .Union(database.Tombstones.Where(t => t.OwnerId == ownerId && t.Restricted).Select(t => t.Id))
                .ToListAsync(cancellationToken)];
        if (query.RecordId is { } record
            && (closed.Contains(record)
                || !await database.Records.AnyAsync(r => r.Id == record && r.OwnerId == ownerId, cancellationToken)))
        {
            throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        }

        var zone = await calendar.ZoneAsync(cancellationToken);
        Instant? from = query.From is { } first ? Start(first, zone) : null;
        Instant? until = query.To is { } last ? Start(last.AddDays(1), zone) : null;
        var filter = new HistoryFilter(
            ownerId, query.RecordId, from, until, query.Kinds, query.Actions, query.Device);

        var groups = new List<List<HistoryRow>>();
        var position = query.Cursor is null ? null : Decode(query.Cursor);
        var take = (size * 2) + 1;
        var more = false;
        while (true)
        {
            var rows = await history.ReadAsync(filter, position, take, cancellationToken);
            foreach (var row in rows)
            {
                if (closed.Contains(row.SubjectId))
                {
                    position = new HistoryPosition(row.OccurredAt, row.RecordedAt, row.EventId);
                    continue;
                }

                if (groups.Count > 0 && Together(groups[^1][^1], row))
                {
                    groups[^1].Add(row);
                }
                else if (groups.Count == size)
                {
                    more = true;
                    break;
                }
                else
                {
                    groups.Add([row]);
                }

                position = new HistoryPosition(row.OccurredAt, row.RecordedAt, row.EventId);
            }

            if (more || rows.Count < take)
            {
                break;
            }
        }

        return new HistoryPage(
            await DescribeAsync(groups, closed, ownerId, cancellationToken), more ? Encode(position!) : null);
    }

    /// <summary>The devices that history can be filtered by.</summary>
    public async Task<HistoryDeviceList> DevicesAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var names = await devices.NamesAsync(ownerId, cancellationToken);
        var seen = await history.DevicesAsync(ownerId, cancellationToken);
        return new HistoryDeviceList(
        [
            .. seen.Select(id => Device(id, names))
                .OrderBy(d => d.Type).ThenBy(d => d.Name, StringComparer.CurrentCultureIgnoreCase).ThenBy(d => d.Id),
        ]);
    }

    private static bool Together(HistoryRow newer, HistoryRow older) =>
        newer.SubjectId == older.SubjectId
        && (newer.CauseId == older.CauseId
            || (newer.Action == NoteActions.Save && older.Action == NoteActions.Save
                && newer.DeviceId == older.DeviceId && newer.OccurredAt - older.OccurredAt <= SameSitting));

    private async Task<IReadOnlyList<HistoryEntry>> DescribeAsync(
        List<List<HistoryRow>> groups, HashSet<Guid> closed, Guid ownerId, CancellationToken cancellationToken)
    {
        var names = await devices.NamesAsync(ownerId, cancellationToken);
        var ids = groups.Select(g => g[0].SubjectId)
            .Concat(groups.SelectMany(g => g).Where(r => TypeOf(r) == HistoryReferenceType.Record)
                .SelectMany(r => r.References))
            .Distinct().ToList();
        var records = await database.Records.AsNoTracking()
            .Where(r => r.OwnerId == ownerId && ids.Contains(r.Id))
            .Select(r => new { r.Id, r.Kind, r.Title, r.Sensitivity, r.TrashedAt })
            .ToDictionaryAsync(r => r.Id, cancellationToken);
        var tagIds = groups.SelectMany(g => g).Where(r => TypeOf(r) == HistoryReferenceType.Tag)
            .SelectMany(r => r.References).Distinct().ToList();
        var tags = await database.Tags.AsNoTracking().Where(t => t.OwnerId == ownerId && tagIds.Contains(t.Id))
            .ToDictionaryAsync(t => t.Id, t => t.Path, cancellationToken);

        var fileIds = groups.SelectMany(g => g).Where(r => TypeOf(r) == HistoryReferenceType.File)
            .SelectMany(r => r.References).Distinct().ToList();
        var files = await database.Attachments.AsNoTracking()
            .Where(a => a.OwnerId == ownerId && fileIds.Contains(a.Id))
            .Select(a => new { a.Id, a.Name, a.EntityId })
            .ToDictionaryAsync(a => a.Id, cancellationToken);

        HistoryRecordState State(Guid id) => !records.TryGetValue(id, out var found) ? HistoryRecordState.Missing
            : found.TrashedAt is not null ? HistoryRecordState.Trashed
            : HistoryRecordState.Available;

        string? Title(Guid id) => State(id) == HistoryRecordState.Available ? records[id].Title : null;

        return
        [
            .. groups.Select(group =>
            {
                var newest = group[0];
                var saves = group.Select(r => r.CauseId).Distinct().Count();
                var references = group
                    .SelectMany(r => r.References.Select(id => (Id: id, Type: TypeOf(r))))
                    .Where(r => !closed.Contains(r.Id))
                    .Distinct()
                    .Select(r => new HistoryReference(
                        r.Id, r.Type,
                        r.Type switch
                        {
                            HistoryReferenceType.Record => Title(r.Id),
                            HistoryReferenceType.Tag => tags.GetValueOrDefault(r.Id),
                            // A file's name is shown only where its record's title would be.
                            HistoryReferenceType.File => files.TryGetValue(r.Id, out var file)
                                && State(newest.SubjectId) == HistoryRecordState.Available ? file.Name : null,
                            _ => null,
                        }))
                    .ToList();
                return new HistoryEntry(
                    newest.EventId,
                    newest.Action,
                    newest.Kind,
                    newest.SubjectId,
                    State(newest.SubjectId),
                    newest.OccurredAt.ToDateTimeOffset(),
                    newest.RecordedAt.ToDateTimeOffset(),
                    saves,
                    newest.DeviceId is { } device
                        ? Device(device, names)
                        : new HistoryDevice(null, HistoryDeviceType.Host),
                    [.. group.SelectMany(r => r.ChangedFields).Distinct()],
                    references,
                    newest.SubjectKind ?? records.GetValueOrDefault(newest.SubjectId)?.Kind,
                    Title(newest.SubjectId),
                    saves > 1 ? group[^1].OccurredAt.ToDateTimeOffset() : null);
            }),
        ];
    }

    private static HistoryReferenceType TypeOf(HistoryRow row) => row.Action switch
    {
        HistoryActions.Tagged or HistoryActions.Untagged or HistoryActions.Retagged => HistoryReferenceType.Tag,
        NoteActions.Restore => HistoryReferenceType.Version,
        AddAttachments.Name or RemoveAttachment.Name or RestoreAttachment.Name or DiscardAttachment.Name =>
            HistoryReferenceType.File,
        _ => HistoryReferenceType.Record,
    };

    private static HistoryDevice Device(Guid id, IReadOnlyDictionary<Guid, string> names) =>
        id == Devices.Browser
            ? new HistoryDevice(id, HistoryDeviceType.Browser)
            : new HistoryDevice(id, HistoryDeviceType.Phone, names.GetValueOrDefault(id));

    private static Instant Start(DateOnly day, DateTimeZone zone) =>
        day is { Year: >= 2000 and < 9999 }
            ? zone.AtStartOfDay(LocalDate.FromDateOnly(day)).ToInstant()
            : throw RequestRefusedException.Field("from", "date.out_of_range");

    private static string Encode(HistoryPosition position) =>
        Base64Url.EncodeToString(Encoding.ASCII.GetBytes(
            string.Create(
                CultureInfo.InvariantCulture,
                $"{position.OccurredAt.ToUnixTimeTicks()}|{position.RecordedAt.ToUnixTimeTicks()}|{position.EventId}")));

    private static HistoryPosition Decode(string cursor)
    {
        try
        {
            var parts = Encoding.ASCII.GetString(Base64Url.DecodeFromChars(cursor)).Split('|');
            return new HistoryPosition(
                Instant.FromUnixTimeTicks(long.Parse(parts[0], CultureInfo.InvariantCulture)),
                Instant.FromUnixTimeTicks(long.Parse(parts[1], CultureInfo.InvariantCulture)),
                Guid.Parse(parts[2], CultureInfo.InvariantCulture));
        }
        catch (Exception exception) when (exception is FormatException or OverflowException or IndexOutOfRangeException
            or ArgumentException)
        {
            throw RequestRefusedException.Field("cursor", "cursor.invalid");
        }
    }
}
