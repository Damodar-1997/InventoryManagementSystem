using System.Text.Json;
using Inventory.Domain.Billing;

namespace Inventory.Domain.Tests.Billing;

public class BillCalculatorTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed record Vector(string Name, BillInput Input, BillResult Expected);

    private sealed record VectorFile(IReadOnlyList<Vector> Cases);

    public static TheoryData<string> Names => [.. Load().Select(v => v.Name)];

    private static IReadOnlyList<Vector> Load()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Billing", "bill-vectors.json");
        return JsonSerializer.Deserialize<VectorFile>(File.ReadAllText(path), Json)!.Cases;
    }

    [Theory]
    [MemberData(nameof(Names))]
    public void Matches_the_shared_vector(string name)
    {
        // The same file runs in packages/shared (TypeScript): the server and the billing screen cannot disagree.
        var vector = Load().Single(v => v.Name == name);
        var actual = BillCalculator.Calculate(vector.Input);

        actual.Lines.ShouldBe(vector.Expected.Lines);
        actual.TaxSummary.ShouldBe(vector.Expected.TaxSummary);
        (actual with { Lines = [], TaxSummary = [] }).ShouldBe(vector.Expected with { Lines = [], TaxSummary = [] });
    }

    [Fact]
    public void A_discount_larger_than_the_line_or_the_bill_is_refused()
    {
        var line = new BillLineInput(1, 10, 0, 11, 0, true);
        Should.Throw<ArgumentException>(() => BillCalculator.Calculate(new BillInput([line], 0, false, true, false)));
        Should.Throw<ArgumentException>(() => BillCalculator.Calculate(new BillInput([line with { DiscountAmount = null }], 10.01m, false, true, false)));
    }

    [Fact]
    public void More_than_two_decimals_in_a_price_is_refused()
    {
        Should.Throw<ArgumentException>(() => BillCalculator.Calculate(new BillInput([new BillLineInput(1, 10.005m, 0, null, 0, true)], 0, false, true, false)));
    }
}
