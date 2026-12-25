using Inventory.Shared.Paging;

namespace Inventory.Application.Tests;

public class PageRequestTests
{
    [Theory]
    [InlineData(null, null, 1, PageRequest.DefaultPageSize)]
    [InlineData(0, 0, 1, PageRequest.DefaultPageSize)]
    [InlineData(-5, -1, 1, PageRequest.DefaultPageSize)]
    [InlineData(3, 50, 3, 50)]
    [InlineData(2, 5000, 2, PageRequest.MaxPageSize)]
    public void Normalises_page_and_caps_page_size(int? page, int? size, int expectedPage, int expectedSize)
    {
        var request = new PageRequest(page, size);

        request.Page.ShouldBe(expectedPage);
        request.PageSize.ShouldBe(expectedSize);
    }

    [Fact]
    public void Skip_is_based_on_page_and_size()
    {
        new PageRequest(3, 20).Skip.ShouldBe(40);
    }
}
