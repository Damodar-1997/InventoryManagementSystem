namespace Inventory.Shared;

/// <summary>
/// Identifier generation. All primary keys are UUID v7: time-ordered (good B-tree locality in
/// PostgreSQL) and safe to generate on a device while offline.
/// </summary>
public static class Ids
{
    /// <summary>Creates a new UUID v7.</summary>
    public static Guid New() => Guid.CreateVersion7();

    /// <summary>Creates a UUID v7 whose timestamp part is <paramref name="timestamp"/>.</summary>
    public static Guid New(DateTimeOffset timestamp) => Guid.CreateVersion7(timestamp);
}
