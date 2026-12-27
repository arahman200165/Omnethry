using NodaTime;
using NodaTime.Text;
using NodaTime.TimeZones;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <summary>A wall-clock time in a zone, and the instant it was taken to mean.</summary>
/// <param name="Repeats">The clock shows this time twice that day.</param>
internal readonly record struct ZonedChoice(Instant At, bool Repeats);

/// <summary>
/// The rules for times of day: deadlines and reminders. A time the clock skips is refused with the
/// next one it shows, and a time it shows twice means the first unless the second is asked for.
/// </summary>
internal static class Times
{
    /// <summary>When something due on a date, with no time, is reminded of.</summary>
    public static readonly LocalTime Morning = new(9, 0);

    private static readonly LocalTimePattern ClockPattern = LocalTimePattern.CreateWithInvariantCulture("HH:mm");

    private static readonly LocalDateTimePattern Suggested =
        LocalDateTimePattern.CreateWithInvariantCulture("uuuu-MM-dd'T'HH:mm");

    public static string Format(LocalTime time) => ClockPattern.Format(time);

    public static LocalTime Parse(string? value, string field)
    {
        var parsed = ClockPattern.Parse(value ?? string.Empty);
        return parsed.Success ? parsed.Value : throw RequestRefusedException.Field(field, "time.invalid");
    }

    /// <summary>The named zone, or the owner's where none is named.</summary>
    public static DateTimeZone Zone(string? id, DateTimeZone owner, string field) => id is null
        ? owner
        : DateTimeZoneProviders.Tzdb.GetZoneOrNull(id)
          ?? throw RequestRefusedException.Field(field, "zone.unknown");

    public static ZonedChoice Resolve(LocalDate date, LocalTime time, DateTimeZone zone, bool later)
    {
        var local = date.At(time);
        var mapping = zone.MapLocal(local);
        return mapping.Count switch
        {
            1 => new ZonedChoice(mapping.Single().ToInstant(), false),
            2 => new ZonedChoice((later ? mapping.Last() : mapping.First()).ToInstant(), true),
            _ => throw new RequestRefusedException("time.skipped", FailureKind.Conflict)
            {
                Suggestion = Suggested.Format(mapping.LateInterval.IsoLocalStart),
            },
        };
    }

    /// <summary>For times the host works out itself, which are never refused.</summary>
    public static Instant Lenient(LocalDateTime local, DateTimeZone zone) =>
        zone.ResolveLocal(local, Resolvers.LenientResolver).ToInstant();

    public static Instant StartOfDay(LocalDate date, DateTimeZone zone) => zone.AtStartOfDay(date).ToInstant();
}
