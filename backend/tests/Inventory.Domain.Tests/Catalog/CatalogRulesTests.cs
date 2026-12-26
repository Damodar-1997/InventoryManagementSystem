using Inventory.Domain.Catalog;
using Inventory.Shared.Results;

namespace Inventory.Domain.Tests.Catalog;

public class BarcodeRulesTests
{
    [Theory]
    [InlineData("4006381333931", BarcodeSymbology.Ean13)]
    [InlineData("8901030865275", BarcodeSymbology.Ean13)]
    [InlineData("036000291452", BarcodeSymbology.UpcA)]
    [InlineData("96385074", BarcodeSymbology.Ean8)]
    [InlineData("4006381333932", BarcodeSymbology.Code128)] // wrong check digit: not an EAN, so free text
    [InlineData("ABC-123", BarcodeSymbology.Code128)]
    public void Detects_the_symbology_from_the_digits(string code, BarcodeSymbology expected) =>
        BarcodeRules.Detect(code).ShouldBe(expected);

    [Fact]
    public void Rejects_an_ean_with_a_wrong_check_digit_or_length()
    {
        BarcodeRules.Validate("4006381333931", BarcodeSymbology.Ean13).ShouldBeNull();
        BarcodeRules.Validate("4006381333932", BarcodeSymbology.Ean13).ShouldNotBeNull();
        BarcodeRules.Validate("400638133393", BarcodeSymbology.Ean13).ShouldNotBeNull();
        BarcodeRules.Validate("40063813339A1", BarcodeSymbology.Ean13).ShouldNotBeNull();
    }

    [Fact]
    public void Code128_takes_printable_ascii_up_to_48_characters()
    {
        BarcodeRules.Validate("SKU-001/A", BarcodeSymbology.Code128).ShouldBeNull();
        BarcodeRules.Validate(new string('A', 49), BarcodeSymbology.Code128).ShouldNotBeNull();
        BarcodeRules.Validate("चावल", BarcodeSymbology.Code128).ShouldNotBeNull();
        BarcodeRules.Validate("", BarcodeSymbology.Code128).ShouldNotBeNull();
    }

    [Fact]
    public void Generated_in_store_codes_are_valid_ean13_with_gs1_prefix_20()
    {
        var random = new Random(42);
        for (var i = 0; i < 200; i++)
        {
            var code = BarcodeRules.GenerateInStoreEan13(random);
            code.Length.ShouldBe(13);
            code.ShouldStartWith("20");
            BarcodeRules.Validate(code, BarcodeSymbology.Ean13).ShouldBeNull();
        }
    }
}

public class CatalogFieldRulesTests
{
    [Theory]
    [InlineData(" rice-5kg ", "RICE-5KG")]
    [InlineData("A/B_C.1", "A/B_C.1")]
    [InlineData("has space", null)]
    [InlineData("", null)]
    [InlineData("चावल", null)]
    public void Sku_is_upper_cased_and_limited_to_safe_characters(string input, string? expected) =>
        Sku.Normalize(input).ShouldBe(expected);

    [Fact]
    public void Generated_skus_are_padded() => Sku.Generated(42).ShouldBe("P00042");

    [Theory]
    [InlineData("1006", true)]
    [InlineData("100630", true)]
    [InlineData("10063010", true)]
    [InlineData("10063", false)]
    [InlineData("1006301A", false)]
    public void Hsn_is_4_6_or_8_digits(string code, bool valid) => HsnCode.IsValid(code).ShouldBe(valid);

    [Fact]
    public void Unit_codes_and_uqc_are_normalized()
    {
        UnitOfMeasure.NormalizeCode(" ctn ").ShouldBe("CTN");
        UnitOfMeasure.NormalizeCode("TOO-LONG").ShouldBeNull();
        UnitOfMeasure.NormalizeCode("ABCDEFGHIJK").ShouldBeNull();
        UnitOfMeasure.IsValidUqc("NOS").ShouldBeTrue();
        UnitOfMeasure.IsValidUqc("NO").ShouldBeFalse();
        DefaultUnits.All.Select(u => u.Code).ShouldBe(["PCS", "BOX", "PKT", "KG", "G", "L", "ML", "M", "DOZ", "SET", "PAIR", "BTL"]);
    }
}

public class ProductRulesTests
{
    private static readonly Guid Pcs = Guid.NewGuid();

    private static ProductDetails Valid() => new(
        Name: "Basmati Rice 5 kg",
        Description: null,
        CategoryId: null,
        BaseUnitId: Pcs,
        PurchasePrice: 400m,
        SellingPrice: 520m,
        MinSellingPrice: 480m,
        Mrp: 550m,
        PriceIncludesTax: true,
        GstRate: 5m,
        HsnCode: "1006",
        MinStockLevel: 10m,
        MaxStockLevel: 100m,
        TrackingMode: TrackingMode.None,
        TrackExpiry: false);

    private static IReadOnlyDictionary<string, string> Errors(ProductDetails details)
    {
        var errors = new FieldErrors();
        ProductRules.Validate(details, errors);
        return errors.All;
    }

    [Fact]
    public void A_complete_product_is_valid() => Errors(Valid()).ShouldBeEmpty();

    [Fact]
    public void Prices_must_be_consistent()
    {
        Errors(Valid() with { MinSellingPrice = 600m }).Keys.ShouldContain("minSellingPrice");
        Errors(Valid() with { SellingPrice = 560m }).Keys.ShouldContain("sellingPrice"); // above MRP
        Errors(Valid() with { PurchasePrice = -1m }).Keys.ShouldContain("purchasePrice");
        Errors(Valid() with { SellingPrice = 1.23456m, MinSellingPrice = null }).Keys.ShouldContain("sellingPrice");
    }

    [Fact]
    public void Gst_hsn_and_stock_levels_are_checked()
    {
        Errors(Valid() with { GstRate = 15m }).Keys.ShouldContain("gstRate");
        Errors(Valid() with { GstRate = 40m }).ShouldBeEmpty();
        Errors(Valid() with { HsnCode = "123" }).Keys.ShouldContain("hsnCode");
        Errors(Valid() with { MinStockLevel = 50m, MaxStockLevel = 10m }).Keys.ShouldContain("maxStockLevel");
        Errors(Valid() with { Name = "  " }).Keys.ShouldContain("name");
    }

    [Fact]
    public void Serial_tracking_is_not_available_and_expiry_needs_batches()
    {
        Errors(Valid() with { TrackingMode = TrackingMode.Serial }).Keys.ShouldContain("trackingMode");
        Errors(Valid() with { TrackExpiry = true }).Keys.ShouldContain("trackExpiry");
        Errors(Valid() with { TrackingMode = TrackingMode.Batch, TrackExpiry = true }).ShouldBeEmpty();
    }

    [Fact]
    public void Alternate_units_keep_their_rows_and_refuse_the_base_unit_or_duplicates()
    {
        var box = Guid.NewGuid();
        var product = Product.Create("RICE", Valid(), DateTimeOffset.UtcNow);
        var errors = new FieldErrors();
        product.SetUnits([new ProductUnitInput(box, 12m, null, true, false)], errors, DateTimeOffset.UtcNow);
        errors.IsEmpty.ShouldBeTrue();
        var rowId = product.Units.Single().Id;

        product.SetUnits([new ProductUnitInput(box, 24m, 1000m, true, true)], errors, DateTimeOffset.UtcNow);
        product.Units.Single().Id.ShouldBe(rowId);
        product.Units.Single().ConversionFactor.ShouldBe(24m);

        var refused = new FieldErrors();
        product.SetUnits([new ProductUnitInput(Pcs, 1m, null, false, false)], refused, DateTimeOffset.UtcNow);
        refused.All.Keys.ShouldContain("units");
        refused = new FieldErrors();
        product.SetUnits([new ProductUnitInput(box, 0m, null, false, false)], refused, DateTimeOffset.UtcNow);
        refused.IsEmpty.ShouldBeFalse();
        product.Units.Single().ConversionFactor.ShouldBe(24m); // nothing changed by a refused call
    }

    [Fact]
    public void Barcodes_get_one_primary_and_a_pack_barcode_blocks_removing_its_unit()
    {
        var box = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;
        var product = Product.Create("RICE", Valid(), now);
        var errors = new FieldErrors();
        product.SetUnits([new ProductUnitInput(box, 12m, null, false, false)], errors, now);
        product.SetBarcodes(
        [
            new ProductBarcodeInput("4006381333931", null, null, false),
            new ProductBarcodeInput("96385074", null, box, false),
        ], errors, now);

        errors.IsEmpty.ShouldBeTrue();
        product.Barcodes.Count(b => b.IsPrimary).ShouldBe(1);
        product.Barcodes.First(b => b.IsPrimary).Code.ShouldBe("4006381333931");
        product.Barcodes.Single(b => b.Code == "96385074").Symbology.ShouldBe(BarcodeSymbology.Ean8);
        product.Barcodes.Single(b => b.Code == "96385074").ProductUnitId.ShouldBe(product.Units.Single().Id);

        var refused = new FieldErrors();
        product.SetUnits([], refused, now);
        refused.All["units"].ShouldContain("barcodes");

        refused = new FieldErrors();
        product.SetBarcodes([new ProductBarcodeInput("4006381333932", BarcodeSymbology.Ean13, null, true)], refused, now);
        refused.IsEmpty.ShouldBeFalse();
        product.Barcodes.Count.ShouldBe(2);
    }
}

public class CategoryRulesTests
{
    [Fact]
    public void Categories_have_two_levels_only()
    {
        var now = DateTimeOffset.UtcNow;
        var grocery = Category.Create("Grocery", null, now);
        var rice = Category.Create("Rice", grocery, now);
        var basmati = Category.Create("Basmati", null, now);

        basmati.ValidateParent(grocery, hasChildren: false).ShouldBeNull();
        basmati.ValidateParent(rice, hasChildren: false).ShouldNotBeNull();
        grocery.ValidateParent(basmati, hasChildren: true).ShouldNotBeNull();
        grocery.ValidateParent(grocery, hasChildren: false).ShouldNotBeNull();
        Category.ValidateName(new string('x', 101)).ShouldNotBeNull();
        Category.ValidateName(" ").ShouldNotBeNull();
    }
}
