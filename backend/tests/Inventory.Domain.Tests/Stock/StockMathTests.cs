using Inventory.Domain.Stock;

namespace Inventory.Domain.Tests.Stock;

public class StockMathTests
{
    [Fact]
    public void Receiving_re_averages_the_cost()
    {
        // (10 × 10 + 24 × 12) / 34
        StockMath.AverageAfterIn(10, 10, 24, 12).ShouldBe(11.4118m);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-5)]
    public void Receiving_into_empty_or_negative_stock_takes_the_new_cost(decimal oldQty)
    {
        StockMath.AverageAfterIn(oldQty, 99, 4, 7.5m).ShouldBe(7.5m);
    }

    [Fact]
    public void Reversing_a_receipt_at_its_own_cost_restores_the_previous_average()
    {
        var average = StockMath.AverageAfterIn(10, 10, 24, 12);
        StockMath.AverageAfterOutAtCost(34, average, 24, 12).ShouldBe(10m, tolerance: 0.001m);
    }

    [Fact]
    public void Reversing_more_value_than_is_held_never_makes_the_average_negative()
    {
        StockMath.AverageAfterOutAtCost(5, 1, 4, 100).ShouldBe(0m);
        StockMath.AverageAfterOutAtCost(4, 10, 4, 10).ShouldBe(10m);
    }

    [Theory]
    [InlineData(2, 12, 24)]
    [InlineData(0.5, 12, 6)]
    [InlineData(1.5, 0.5, 0.75)]
    public void Pack_quantities_convert_to_the_base_unit(decimal quantity, decimal factor, decimal expected)
    {
        StockMath.ToBase(quantity, factor).ShouldBe(expected);
    }

    [Fact]
    public void A_conversion_that_needs_more_than_three_decimals_is_refused()
    {
        StockMath.ToBase(0.0001m, 12).ShouldBeNull();
        StockMath.ToBase(1, 0.0001m).ShouldBeNull();
    }

    [Theory]
    [InlineData(0, null, StockLevel.Out)]
    [InlineData(-1, 5.0, StockLevel.Out)]
    [InlineData(5, 5.0, StockLevel.Low)]
    [InlineData(5.001, 5.0, StockLevel.Ok)]
    [InlineData(1, null, StockLevel.Ok)]
    public void Levels_follow_available_stock_and_the_minimum(decimal available, double? minimum, StockLevel expected)
    {
        StockLevels.Of(available, minimum is null ? null : (decimal)minimum).ShouldBe(expected);
    }

    [Theory]
    [InlineData(AdjustmentType.Opening, StockDirection.In, true)]
    [InlineData(AdjustmentType.StockIn, StockDirection.In, true)]
    [InlineData(AdjustmentType.StockOut, StockDirection.Out, false)]
    [InlineData(AdjustmentType.Damage, StockDirection.Out, false)]
    [InlineData(AdjustmentType.Expiry, StockDirection.Out, false)]
    [InlineData(AdjustmentType.Correction, StockDirection.Either, false)]
    public void Adjustment_types_move_stock_one_way_and_only_receipts_take_a_cost(AdjustmentType type, StockDirection direction, bool takesCost)
    {
        StockMath.DirectionOf(type).ShouldBe(direction);
        StockMath.TakesCost(type).ShouldBe(takesCost);
    }

    [Fact]
    public void Batch_numbers_are_normalised_and_dates_checked()
    {
        ProductBatch.Normalize("  b-12a ").ShouldBe("B-12A");
        ProductBatch.ValidateBatchNo(new string('x', 51)).ShouldNotBeNull();
        ProductBatch.ValidateDates(new DateOnly(2026, 5, 1), new DateOnly(2026, 4, 1)).ShouldNotBeNull();
        ProductBatch.ValidateDates(new DateOnly(2026, 4, 1), new DateOnly(2027, 4, 1)).ShouldBeNull();
    }

    [Fact]
    public void Fiscal_years_start_in_april()
    {
        Documents.FiscalYears.Label(Documents.FiscalYears.Of(new DateOnly(2026, 3, 31))).ShouldBe("25-26");
        Documents.FiscalYears.Label(Documents.FiscalYears.Of(new DateOnly(2026, 4, 1))).ShouldBe("26-27");
    }
}
