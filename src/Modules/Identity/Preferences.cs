using System.Globalization;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

public enum WeekDay
{
    Monday,
    Tuesday,
    Wednesday,
    Thursday,
    Friday,
    Saturday,
    Sunday,
}

public enum ThemeChoice
{
    System,
    Dark,
    Light,
}

/// <summary>The owner's settings. The theme is a default that each device may override.</summary>
public sealed record PreferencesValues(
    string Language, string Region, string TimeZone, WeekDay WeekStart, string Currency, ThemeChoice Theme)
{
    public static PreferencesValues Default { get; } =
        new("en", "en-US", "UTC", WeekDay.Monday, "USD", ThemeChoice.System);

    internal OwnerPreferences ToEntity(Guid ownerId, Instant now) => new()
    {
        OwnerId = ownerId,
        Language = Language,
        Region = Region,
        TimeZone = TimeZone,
        WeekStart = WeekStart,
        Currency = Currency,
        Theme = Theme,
        UpdatedAt = now,
    };

    internal void Validate()
    {
        var errors = new Dictionary<string, string[]>();
        if (!PreferenceOptions.Current.Languages.Contains(Language))
        {
            errors["language"] = ["preference.unsupported"];
        }

        if (!IsRegion(Region))
        {
            errors["region"] = ["preference.unsupported"];
        }

        if (DateTimeZoneProviders.Tzdb.GetZoneOrNull(TimeZone) is null)
        {
            errors["timeZone"] = ["preference.unsupported"];
        }

        if (!PreferenceOptions.Current.Currencies.Contains(Currency))
        {
            errors["currency"] = ["preference.unsupported"];
        }

        if (errors.Count > 0)
        {
            throw new RequestRefusedException("request.invalid_fields") { Errors = errors };
        }
    }

    private static bool IsRegion(string region)
    {
        if (region.Length > 35 || !region.Contains('-', StringComparison.Ordinal))
        {
            return false;
        }

        try
        {
            return !CultureInfo.GetCultureInfo(region, predefinedOnly: true).IsNeutralCulture;
        }
        catch (CultureNotFoundException)
        {
            return false;
        }
    }
}

public sealed record PreferencesView(long Revision, PreferencesValues Values);

/// <summary>What the host accepts, so that clients offer nothing it would refuse.</summary>
public sealed record PreferenceOptions(
    IReadOnlyList<string> Languages, IReadOnlyList<string> TimeZones, IReadOnlyList<string> Currencies)
{
    /// <summary>ISO 4217 currencies in circulation.</summary>
    private const string Currencies4217 =
        "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF " +
        "CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ " +
        "GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP " +
        "LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR " +
        "PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SYP " +
        "SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XOF XPF YER " +
        "ZAR ZMW ZWG";

    public static PreferenceOptions Current { get; } = new(
        ["en"],
        [.. DateTimeZoneProviders.Tzdb.Ids.Where(id => id == "UTC" || (id.Contains('/', StringComparison.Ordinal)
            && !id.StartsWith("Etc/", StringComparison.Ordinal)))],
        Currencies4217.Split(' '));
}

internal sealed class OwnerCalendar(IdentityStoreContext database) : IOwnerCalendar
{
    public async Task<DateTimeZone> ZoneAsync(CancellationToken cancellationToken)
    {
        var zone = await database.Preferences.Select(p => p.TimeZone).SingleOrDefaultAsync(cancellationToken);
        return (zone is null ? null : DateTimeZoneProviders.Tzdb.GetZoneOrNull(zone)) ?? DateTimeZone.Utc;
    }
}

public sealed class PreferencesQuery
{
    private readonly IdentityStoreContext database;

    public PreferencesQuery(IdentityStoreContext database) => this.database = database;

    public async Task<PreferencesView> GetAsync(CancellationToken cancellationToken)
    {
        var p = await database.Preferences.AsNoTracking().SingleAsync(cancellationToken);
        return new PreferencesView(p.Revision, new PreferencesValues(
            p.Language, p.Region, p.TimeZone, p.WeekStart, p.Currency, p.Theme));
    }
}
