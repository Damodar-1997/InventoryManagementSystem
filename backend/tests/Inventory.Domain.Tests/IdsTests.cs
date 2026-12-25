using Inventory.Shared;

namespace Inventory.Domain.Tests;

public class IdsTests
{
    [Fact]
    public void New_creates_version_7_uuid()
    {
        Ids.New().Version.ShouldBe(7);
    }

    [Fact]
    public void Ids_created_later_sort_after_earlier_ones()
    {
        // UUID v7 ordering is what gives PostgreSQL good index locality and lets
        // offline devices create keys without collisions.
        var earlier = Ids.New(new DateTimeOffset(2026, 4, 1, 0, 0, 0, TimeSpan.Zero));
        var later = Ids.New(new DateTimeOffset(2026, 4, 1, 0, 0, 1, TimeSpan.Zero));

        string.CompareOrdinal(earlier.ToString(), later.ToString()).ShouldBeLessThan(0);
    }

    [Fact]
    public void New_does_not_repeat()
    {
        var ids = Enumerable.Range(0, 10_000).Select(_ => Ids.New()).ToHashSet();
        ids.Count.ShouldBe(10_000);
    }
}
