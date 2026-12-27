using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>Phase 2 (Products): categories, units, products, barcodes, images and CSV import over the real API.</summary>
public class CatalogTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    // A 1×1 PNG.
    internal static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    internal static async Task<Dictionary<string, Guid>> UnitsAsync(HttpClient client)
    {
        var units = await ReadAsync(await client.GetAsync(U("/api/v1/units"), Ct));
        return units.EnumerateArray().ToDictionary(u => u.GetProperty("code").GetString()!, u => u.GetProperty("id").GetGuid());
    }

    internal static object NewProduct(Guid unitId, string name = "Basmati Rice 5 kg", string? sku = null, Guid? categoryId = null, object[]? barcodes = null, decimal? purchasePrice = 400m, int? priorityOrder = null) => new
    {
        priorityOrder,
        sku,
        name,
        categoryId,
        baseUnitId = unitId,
        purchasePrice,
        sellingPrice = 520m,
        minSellingPrice = 480m,
        mrp = 550m,
        priceIncludesTax = true,
        gstRate = 5m,
        hsnCode = "1006",
        trackingMode = "none",
        barcodes,
    };

    [Fact]
    public async Task New_tenants_get_default_units_and_two_level_categories()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);

        var units = await UnitsAsync(owner);
        units.Keys.ShouldBe(["BOX", "BTL", "DOZ", "G", "KG", "L", "M", "ML", "PAIR", "PCS", "PKT", "SET"], ignoreOrder: true);

        var grocery = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/categories"), new { name = "Grocery" }, Ct), HttpStatusCode.Created);
        var rice = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/categories"), new { name = "Rice", parentId = grocery.GetProperty("id").GetGuid() }, Ct), HttpStatusCode.Created);

        var third = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/categories"), new { name = "Basmati", parentId = rice.GetProperty("id").GetGuid() }, Ct), HttpStatusCode.BadRequest);
        third.GetProperty("fields").GetProperty("parentId").GetString().ShouldNotBeNullOrEmpty();
        await owner.PostAsJsonAsync(U("/api/v1/categories"), new { name = "GROCERY" }, Ct).ShouldFailAsync(HttpStatusCode.Conflict, "duplicate_category");

        await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/units"), new { code = "ctn", name = "Cartons", decimalPlaces = 0, uqcCode = "ctn" }, Ct), HttpStatusCode.Created);
        await owner.PostAsJsonAsync(U("/api/v1/units"), new { code = "CTN", name = "Again" }, Ct).ShouldFailAsync(HttpStatusCode.Conflict, "duplicate_unit");
    }

    [Fact]
    public async Task Products_are_created_edited_with_concurrency_checks_and_archived_never_deleted()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var units = await UnitsAsync(owner);

        var created = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), NewProduct(units["PCS"]), Ct), HttpStatusCode.Created);
        created.GetProperty("sku").GetString().ShouldBe("P00001");
        created.GetProperty("purchasePrice").GetDecimal().ShouldBe(400m);
        var id = created.GetProperty("id").GetGuid();
        var version = created.GetProperty("version").GetUInt32();

        var edited = await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/products/{id}"), new
        {
            name = "Basmati Rice 5 kg (new pack)",
            baseUnitId = units["PCS"],
            sellingPrice = 530m,
            mrp = 550m,
            gstRate = 5m,
            trackingMode = "none",
            units = new[] { new { unitId = units["BOX"], conversionFactor = 10m, sellingPrice = (decimal?)5000m, isDefaultSale = false, isDefaultPurchase = true } },
            version,
        }, Ct));
        edited.GetProperty("purchasePrice").GetDecimal().ShouldBe(400m); // left out = unchanged
        edited.GetProperty("units").EnumerateArray().Single().GetProperty("unitCode").GetString().ShouldBe("BOX");

        // Saving with the version read before someone else's save is refused instead of overwriting it.
        await owner.PutAsJsonAsync(U($"/api/v1/products/{id}"), new { name = "Stale", baseUnitId = units["PCS"], sellingPrice = 1m, gstRate = 0m, trackingMode = "none", version }, Ct)
            .ShouldFailAsync(HttpStatusCode.Conflict, "concurrent_edit");

        await owner.PostAsJsonAsync(U("/api/v1/products"), NewProduct(units["PCS"], sku: "p00001"), Ct).ShouldFailAsync(HttpStatusCode.Conflict, "duplicate_sku");
        var invalid = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), new { name = "", baseUnitId = units["PCS"], sellingPrice = 10m, mrp = 5m, gstRate = 7m, trackingMode = "serial" }, Ct), HttpStatusCode.BadRequest);
        var fields = invalid.GetProperty("fields");
        fields.TryGetProperty("name", out _).ShouldBeTrue();
        fields.TryGetProperty("gstRate", out _).ShouldBeTrue();
        fields.TryGetProperty("sellingPrice", out _).ShouldBeTrue();
        fields.TryGetProperty("trackingMode", out _).ShouldBeTrue();

        await ReadAsync(await owner.PostAsJsonAsync(U($"/api/v1/products/{id}/status"), new { status = "archived" }, Ct));
        (await ReadAsync(await owner.GetAsync(U("/api/v1/products"), Ct))).Items().ShouldBeEmpty();
        (await ReadAsync(await owner.GetAsync(U("/api/v1/products?status=archived"), Ct))).Items().Single().GetProperty("id").GetGuid().ShouldBe(id);
        (await owner.DeleteAsync(U($"/api/v1/products/{id}"), Ct)).StatusCode.ShouldBe(HttpStatusCode.MethodNotAllowed);
    }

    [Fact]
    public async Task Search_matches_name_sku_and_barcode()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var units = await UnitsAsync(owner);
        await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), NewProduct(units["PCS"], "Toor Dal 1 kg", "DAL-1", barcodes: [new { code = "8901030865275", isPrimary = true }]), Ct), HttpStatusCode.Created);
        await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), NewProduct(units["PCS"], "Sunflower Oil 1 L", "OIL-1"), Ct), HttpStatusCode.Created);
        await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), NewProduct(units["PCS"], "100% Pure Ghee", "GHEE"), Ct), HttpStatusCode.Created);

        async Task<string[]> Search(string q) => (await ReadAsync(await owner.GetAsync(U($"/api/v1/products?q={Uri.EscapeDataString(q)}"), Ct)))
            .Items().Select(p => p.GetProperty("sku").GetString()!).ToArray();

        (await Search("toor")).ShouldBe(["DAL-1"]);
        (await Search("oil-")).ShouldBe(["OIL-1"]);
        (await Search("8901030865275")).ShouldBe(["DAL-1"]);
        (await Search("100%")).ShouldBe(["GHEE"]); // % is matched literally, not as a wildcard
        (await Search("_")).ShouldBeEmpty();

        var scan = await ReadAsync(await owner.GetAsync(U("/api/v1/products/lookup?q=8901030865275"), Ct));
        scan.EnumerateArray().First().GetProperty("matchedBarcode").GetString().ShouldBe("8901030865275");
    }

    [Fact]
    public async Task A_tenant_cannot_see_or_use_another_tenants_products_categories_or_barcodes()
    {
        api.RequireDatabase();
        var a = await CreateTenantAsync(api);
        var b = await CreateTenantAsync(api);
        using var clientA = api.ClientWith(a.AdminToken);
        using var clientB = api.ClientWith(b.AdminToken);
        var unitsA = await UnitsAsync(clientA);
        var unitsB = await UnitsAsync(clientB);

        var categoryA = await ReadAsync(await clientA.PostAsJsonAsync(U("/api/v1/categories"), new { name = "Private" }, Ct), HttpStatusCode.Created);
        var productA = await ReadAsync(await clientA.PostAsJsonAsync(U("/api/v1/products"),
            NewProduct(unitsA["PCS"], "Secret Recipe Masala", "SAME-SKU", barcodes: [new { code = "4006381333931", isPrimary = true }]), Ct), HttpStatusCode.Created);
        var productId = productA.GetProperty("id").GetGuid();

        await clientB.GetAsync(U($"/api/v1/products/{productId}"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await clientB.PutAsJsonAsync(U($"/api/v1/products/{productId}"), NewProduct(unitsB["PCS"]), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await clientB.PostAsJsonAsync(U($"/api/v1/products/{productId}/status"), new { status = "archived" }, Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await clientB.GetAsync(U($"/api/v1/products/{productId}/image"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await clientB.PutAsJsonAsync(U($"/api/v1/categories/{categoryA.GetProperty("id").GetGuid()}"), new { name = "Mine" }, Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");

        // Ids of the other business's category and unit are treated as unknown.
        var refused = await ReadAsync(await clientB.PostAsJsonAsync(U("/api/v1/products"), NewProduct(unitsA["PCS"], categoryId: categoryA.GetProperty("id").GetGuid()), Ct), HttpStatusCode.BadRequest);
        refused.GetProperty("fields").TryGetProperty("categoryId", out _).ShouldBeTrue();
        refused.GetProperty("fields").TryGetProperty("baseUnitId", out _).ShouldBeTrue();

        (await ReadAsync(await clientB.GetAsync(U("/api/v1/products?q=Secret"), Ct))).Items().ShouldBeEmpty();
        (await ReadAsync(await clientB.GetAsync(U("/api/v1/products/lookup?q=4006381333931"), Ct))).EnumerateArray().ShouldBeEmpty();
        (await ReadAsync(await clientB.GetAsync(U("/api/v1/categories"), Ct))).EnumerateArray().ShouldBeEmpty();

        // SKUs and barcodes are unique per business, not across businesses.
        await ReadAsync(await clientB.PostAsJsonAsync(U("/api/v1/products"),
            NewProduct(unitsB["PCS"], "Their own", "SAME-SKU", barcodes: [new { code = "4006381333931", isPrimary = true }]), Ct), HttpStatusCode.Created);
    }

    [Fact]
    public async Task Costs_are_hidden_without_permission_and_cannot_be_changed_by_omission_or_force()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var units = await UnitsAsync(owner);
        var product = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), NewProduct(units["PCS"]), Ct), HttpStatusCode.Created);
        var id = product.GetProperty("id").GetGuid();

        // Staff with products.manage but not products.cost.view.
        var (staffId, staffToken) = await CreateUserAsync(api, tenant, "STAFF");
        await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/users/{staffId}/permissions"),
            new { overrides = new[] { new { code = "products.manage", isGranted = true } } }, Ct));
        using var staff = api.ClientWith(staffToken);

        var seen = await ReadAsync(await staff.GetAsync(U($"/api/v1/products/{id}"), Ct));
        seen.GetProperty("purchasePrice").ValueKind.ShouldBe(JsonValueKind.Null);

        await staff.PutAsJsonAsync(U($"/api/v1/products/{id}"), new
        {
            name = "Renamed by staff",
            baseUnitId = units["PCS"],
            sellingPrice = 520m,
            gstRate = 5m,
            trackingMode = "none",
            purchasePrice = 1m,
            version = seen.GetProperty("version").GetUInt32(),
        }, Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");

        await ReadAsync(await staff.PutAsJsonAsync(U($"/api/v1/products/{id}"), new
        {
            name = "Renamed by staff",
            baseUnitId = units["PCS"],
            sellingPrice = 520m,
            mrp = 550m,
            gstRate = 5m,
            trackingMode = "none",
            version = seen.GetProperty("version").GetUInt32(),
        }, Ct));
        (await ReadAsync(await owner.GetAsync(U($"/api/v1/products/{id}"), Ct))).GetProperty("purchasePrice").GetDecimal().ShouldBe(400m);
    }

    [Fact]
    public async Task Barcodes_batches_and_expiry_follow_the_tenants_features()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var units = await UnitsAsync(owner);

        var generated = await ReadAsync(await owner.PostAsync(U("/api/v1/products/barcodes/generate"), null, Ct));
        generated.GetProperty("code").GetString()!.ShouldStartWith("20");

        await SetFeatureAsync(api, tenant.Id, "BARCODE", enable: false, cascade: true);
        await SetFeatureAsync(api, tenant.Id, "BATCH_TRACKING", enable: false, cascade: true);

        await owner.PostAsJsonAsync(U("/api/v1/products"), NewProduct(units["PCS"], barcodes: [new { code = "4006381333931", isPrimary = true }]), Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");
        await owner.PostAsync(U("/api/v1/products/barcodes/generate"), null, Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");

        var batch = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), new
        {
            name = "Paracetamol 500",
            baseUnitId = units["PCS"],
            sellingPrice = 20m,
            gstRate = 12m,
            trackingMode = "batch",
        }, Ct), HttpStatusCode.BadRequest);
        batch.GetProperty("fields").TryGetProperty("trackingMode", out _).ShouldBeTrue();
    }

    [Fact]
    public async Task Images_are_type_checked_stored_and_served_only_to_the_tenant()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var units = await UnitsAsync(owner);
        var id = (await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), NewProduct(units["PCS"]), Ct), HttpStatusCode.Created)).GetProperty("id").GetGuid();

        using (var form = Upload(Png, "photo.png", "image/png"))
        {
            var withImage = await ReadAsync(await owner.PutAsync(U($"/api/v1/products/{id}/image"), form, Ct));
            withImage.GetProperty("hasImage").GetBoolean().ShouldBeTrue();
        }

        var image = await owner.GetAsync(U($"/api/v1/products/{id}/image"), Ct);
        image.StatusCode.ShouldBe(HttpStatusCode.OK);
        image.Content.Headers.ContentType!.MediaType.ShouldBe("image/png");
        (await image.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(Png);

        // The declared type is ignored; the bytes decide.
        using (var fake = Upload(Encoding.UTF8.GetBytes("<script>alert(1)</script> padding"), "evil.png", "image/png"))
        {
            await owner.PutAsync(U($"/api/v1/products/{id}/image"), fake, Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "invalid_file");
        }

        await ReadAsync(await owner.DeleteAsync(U($"/api/v1/products/{id}/image"), Ct));
        await owner.GetAsync(U($"/api/v1/products/{id}/image"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task Import_validates_every_row_and_saves_all_or_nothing()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);

        const string bad = """
            sku,name,category,subcategory,unit,selling_price,mrp,gst_rate,hsn_code
            RICE-5,Basmati Rice 5 kg,Grocery,Rice,PCS,520,550,5,1006
            DAL-1,Toor Dal,Grocery,Pulses,LITRE,120,,5,0713
            OIL-1,Sunflower Oil,Grocery,,PCS,abc,,18,
            RICE-5,Duplicate,Grocery,,PCS,10,,7,
            """;
        var result = await ImportAsync(owner, bad, dryRun: false);
        result.GetProperty("committed").GetBoolean().ShouldBeFalse();
        var errors = result.GetProperty("errors").EnumerateArray().Select(e => (Row: e.GetProperty("row").GetInt32(), Column: e.GetProperty("column").GetString())).ToList();
        errors.ShouldContain((3, "unit"));
        errors.ShouldContain((4, "selling_price"));
        errors.ShouldContain((5, "sku"));
        errors.ShouldContain((5, "gst_rate"));
        (await ReadAsync(await owner.GetAsync(U("/api/v1/products"), Ct))).GetProperty("totalCount").GetInt64().ShouldBe(0);
        (await ReadAsync(await owner.GetAsync(U("/api/v1/categories"), Ct))).EnumerateArray().ShouldBeEmpty();

        const string good = """
            sku,name,category,subcategory,unit,purchase_price,selling_price,mrp,gst_rate,hsn_code,barcode
            RICE-5,"Basmati Rice, 5 kg",Grocery,Rice,pcs,400,520,550,5,1006,8901030865275
            ,Toor Dal,Grocery,Pulses,KG,90,"1,20.00",,5%,0713,
            """;
        var dry = await ImportAsync(owner, good, dryRun: true);
        dry.GetProperty("created").GetInt32().ShouldBe(2);
        dry.GetProperty("categoriesCreated").GetInt32().ShouldBe(3);
        dry.GetProperty("committed").GetBoolean().ShouldBeFalse();
        (await ReadAsync(await owner.GetAsync(U("/api/v1/products"), Ct))).GetProperty("totalCount").GetInt64().ShouldBe(0);

        var saved = await ImportAsync(owner, good, dryRun: false);
        saved.GetProperty("committed").GetBoolean().ShouldBeTrue();
        var products = (await ReadAsync(await owner.GetAsync(U("/api/v1/products?sort=sku"), Ct))).Items().ToList();
        products.Select(p => p.GetProperty("sku").GetString()).ShouldBe(["P00001", "RICE-5"]);
        products[0].GetProperty("sellingPrice").GetDecimal().ShouldBe(120m);
        products[1].GetProperty("primaryBarcode").GetString().ShouldBe("8901030865275");
        products[1].GetProperty("categoryName").GetString().ShouldBe("Rice");

        const string update = """
            sku,selling_price
            RICE-5,530
            """;
        (await ImportAsync(owner, update, dryRun: false)).GetProperty("errors").EnumerateArray().Single().GetProperty("column").GetString().ShouldBe("sku");
        var updated = await ImportAsync(owner, update, dryRun: false, updateExisting: true);
        updated.GetProperty("updated").GetInt32().ShouldBe(1);
        var rice = (await ReadAsync(await owner.GetAsync(U("/api/v1/products?q=RICE-5"), Ct))).Items().Single();
        rice.GetProperty("sellingPrice").GetDecimal().ShouldBe(530m);
        rice.GetProperty("name").GetString().ShouldBe("Basmati Rice, 5 kg"); // columns not in the file are kept
    }

    private static async Task<JsonElement> ImportAsync(HttpClient client, string csv, bool dryRun, bool updateExisting = false)
    {
        using var form = Upload(Encoding.UTF8.GetBytes(csv.Replace("\r\n", "\n", StringComparison.Ordinal)), "products.csv", "text/csv");
        return await ReadAsync(await client.PostAsync(U($"/api/v1/products/import?dryRun={dryRun}&updateExisting={updateExisting}"), form, Ct));
    }

    internal static MultipartFormDataContent Upload(byte[] bytes, string fileName, string contentType)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        form.Add(file, "file", fileName);
        return form;
    }
}
