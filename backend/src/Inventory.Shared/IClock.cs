namespace Inventory.Shared;

/// <summary>
/// The only way business code reads the current time, so tests can control it.
/// Always UTC; conversion to the tenant's time zone happens at the edges.
/// </summary>
public interface IClock
{
    DateTimeOffset UtcNow { get; }
}

/// <summary>Production clock.</summary>
public sealed class SystemClock : IClock
{
    public DateTimeOffset UtcNow => DateTimeOffset.UtcNow;
}
