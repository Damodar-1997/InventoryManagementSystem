using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Sync;

/// <summary>
/// A phone registered for offline billing (org.devices, docs/design/05 §3). It has its own invoice series
/// (<see cref="SeriesCode"/>, e.g. M01 → M01/26-27/0042) that only it uses, so offline bills never clash with the
/// web's numbers. A reinstalled app gets a new installation id and so a new device and series: numbers are never
/// reused. Revoking stops the phone syncing; its earlier work stays.
/// </summary>
public sealed class Device : ITenantOwned
{
    public const int UidMaxLength = 100;
    public const int NameMaxLength = 100;
    public const int AppVersionMaxLength = 20;
    public const int SeriesCodeMaxLength = 6;

    private Device()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    /// <summary>The user who registered the phone.</summary>
    public Guid UserId { get; private set; }

    /// <summary>The installation id the app generated (kept in the phone's secure storage).</summary>
    public string DeviceUid { get; private set; } = null!;

    public string Name { get; private set; } = null!;

    /// <summary>android or ios.</summary>
    public string Platform { get; private set; } = null!;

    public string? AppVersion { get; private set; }

    public string SeriesCode { get; private set; } = null!;

    /// <summary>The user who last pulled or pushed with this phone.</summary>
    public Guid? LastUserId { get; private set; }

    public DateTimeOffset? LastSyncAt { get; private set; }

    public DateTimeOffset? RevokedAt { get; private set; }

    public Guid? RevokedBy { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public bool IsRevoked => RevokedAt is not null;

    public static Device Register(Guid userId, string deviceUid, string name, string platform, string? appVersion, string seriesCode, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        UserId = userId,
        DeviceUid = deviceUid,
        Name = name,
        Platform = platform,
        AppVersion = appVersion,
        SeriesCode = seriesCode,
        LastUserId = userId,
        CreatedAt = now,
    };

    /// <summary>Records a pull or push by <paramref name="userId"/> (and the app version it reported).</summary>
    public void Seen(Guid userId, string? name, string? appVersion, DateTimeOffset now)
    {
        LastUserId = userId;
        LastSyncAt = now;
        if (!string.IsNullOrWhiteSpace(name))
        {
            Name = name;
        }

        if (!string.IsNullOrWhiteSpace(appVersion))
        {
            AppVersion = appVersion;
        }
    }

    public void Revoke(Guid? by, DateTimeOffset now)
    {
        if (RevokedAt is not null)
        {
            return;
        }

        RevokedAt = now;
        RevokedBy = by;
    }

    /// <summary>"M01", "M02" … "M99", then "M100" …</summary>
    public static string SeriesCodeFor(int number) => "M" + number.ToString("00", System.Globalization.CultureInfo.InvariantCulture);
}

public static class DevicePlatforms
{
    public const string Android = "android";
    public const string Ios = "ios";

    public static IReadOnlyList<string> All { get; } = [Android, Ios];
}
