using Inventory.Application.Catalog;

namespace Inventory.Application.Tests;

public class ProductCsvTests
{
    [Fact]
    public void Parses_quotes_commas_line_breaks_and_escaped_quotes()
    {
        var records = CsvParser.Parse("\uFEFFsku,name,description\r\nA1,\"Rice, Basmati\",\"Line one\nline \"\"two\"\"\"\r\n\r\nB2,Dal,\n");

        records.Count.ShouldBe(3);
        records[0].Fields.ShouldBe(["sku", "name", "description"]);
        records[1].Line.ShouldBe(2);
        records[1].Fields.ShouldBe(["A1", "Rice, Basmati", "Line one\nline \"two\""]);
        records[2].Line.ShouldBe(5); // the quoted line break and the blank line are counted
        records[2].Fields.ShouldBe(["B2", "Dal", ""]);
    }

    [Fact]
    public void An_unclosed_quote_is_reported_with_its_line() =>
        Should.Throw<FormatException>(() => CsvParser.Parse("a,b\n1,\"open")).Message.ShouldContain("line 2");

    [Theory]
    [InlineData("1,23,456.50", 123456.50)]
    [InlineData("₹ 99", 99)]
    [InlineData("18%", 18)]
    [InlineData(" 0.25 ", 0.25)]
    public void Parses_amounts_as_people_type_them(string text, double expected)
    {
        ProductCsv.TryParseDecimal(text, out var value).ShouldBeTrue();
        value.ShouldBe((decimal)expected);
    }

    [Fact]
    public void Empty_cells_are_null_and_garbage_is_refused()
    {
        ProductCsv.TryParseDecimal("", out var empty).ShouldBeTrue();
        empty.ShouldBeNull();
        ProductCsv.TryParseDecimal("twelve", out _).ShouldBeFalse();
        ProductCsv.TryParseBool("Yes", out var yes).ShouldBeTrue();
        yes.ShouldBe(true);
        ProductCsv.TryParseBool("0", out var no).ShouldBeTrue();
        no.ShouldBe(false);
        ProductCsv.TryParseBool("maybe", out _).ShouldBeFalse();
    }

    [Fact]
    public void Headers_match_ignoring_case_spaces_and_underscores() =>
        ProductCsv.NormalizeHeader(" Selling Price ").ShouldBe(ProductCsv.NormalizeHeader("selling_price"));
}
