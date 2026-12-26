using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Spreadsheet;
using DocumentFormat.OpenXml.Validation;
using Inventory.Application.Reports;
using Inventory.IntegrationTests.Support;
using UglyToad.PdfPig;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// Exports (Phase 7): reports as Excel, Word and PDF; the product and stock lists as Excel, either the screen's page
/// ("Export") or everything ("Full export"). Files must open cleanly, hold the right rows, respect the tenant, the
/// features, the permissions and the cost permission, and be written to the audit log.
/// </summary>
public class ExportTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private const string XlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    private sealed record Shop(TestTenant Tenant, HttpClient Owner, Guid WarehouseId, Dictionary<string, Guid> Units) : IDisposable
    {
        public void Dispose() => Owner.Dispose();
    }

    private async Task<Shop> ShopAsync()
    {
        var tenant = await CreateTenantAsync(api);
        var owner = api.ClientWith(tenant.AdminToken);
        var setup = await ReadAsync(await owner.GetAsync(U("/api/v1/sales/billing/setup"), Ct));
        var warehouse = setup.GetProperty("warehouses").EnumerateArray().First().GetProperty("id").GetGuid();
        return new Shop(tenant, owner, warehouse, await CatalogTests.UnitsAsync(owner));
    }

    private static async Task<Guid> ProductAsync(Shop shop, string name, decimal price, decimal stock = 0, decimal cost = 10m)
    {
        var id = (await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/products"), new
        {
            name, baseUnitId = shop.Units["PCS"], purchasePrice = cost, sellingPrice = price, gstRate = 18m, priceIncludesTax = true,
        }, Ct), HttpStatusCode.Created)).GetProperty("id").GetGuid();
        if (stock > 0)
        {
            await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), new
            {
                type = "opening", warehouseId = shop.WarehouseId, reason = "Opening", requestId = Guid.NewGuid(),
                lines = new[] { new { productId = id, quantity = stock, unitCost = cost } },
            }, Ct), HttpStatusCode.Created);
        }

        return id;
    }

    private static async Task<(byte[] Bytes, string? FileName, string? ContentType)> DownloadAsync(HttpClient client, string path)
    {
        var response = await client.GetAsync(U(path), Ct);
        if (response.StatusCode != HttpStatusCode.OK)
        {
            throw new ShouldAssertException($"{path} answered {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync(Ct)}");
        }

        return (await response.Content.ReadAsByteArrayAsync(Ct), response.Content.Headers.ContentDisposition?.FileNameStar ?? response.Content.Headers.ContentDisposition?.FileName,
            response.Content.Headers.ContentType?.MediaType);
    }

    /// <summary>Every row of the first sheet as text (numbers in invariant form), after checking the file against the schema.</summary>
    private static List<List<string>> Sheet(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes);
        using var document = SpreadsheetDocument.Open(stream, false);
        new OpenXmlValidator().Validate(document, Ct).Select(e => e.Description).ShouldBeEmpty();
        var sheet = document.WorkbookPart!.WorksheetParts.Single().Worksheet;
        // Blank lines have no row element: keep them as empty rows so a table ends where the sheet shows a gap.
        var result = new List<List<string>>();
        foreach (var row in sheet!.Descendants<Row>())
        {
            while (result.Count < row.RowIndex!.Value - 1)
            {
                result.Add([]);
            }

            result.Add(row.Elements<Cell>().Select(c => c.InlineString?.InnerText ?? c.CellValue?.Text ?? "").ToList());
        }

        return result;
    }

    /// <summary>The table part of an export: the heading row and the rows under it, up to the first blank or "Total" row.</summary>
    private static (List<string> Header, List<List<string>> Rows) Table(List<List<string>> sheet, string firstHeading)
    {
        var start = sheet.FindIndex(r => r.Count > 0 && r[0] == firstHeading);
        start.ShouldBeGreaterThanOrEqualTo(0, $"no table headed {firstHeading}");
        var rows = sheet.Skip(start + 1).TakeWhile(r => r.Count > 0 && r[0] is not ("" or "Total")).ToList();
        return (sheet[start], rows);
    }

    [Fact]
    public async Task A_report_exports_as_excel_word_and_pdf_with_every_row()
    {
        api.RequireDatabase();
        using var shop = await ShopAsync();
        await SetFeatureAsync(api, shop.Tenant.Id, "ADVANCED_REPORTS", enable: true);
        await ProductAsync(shop, "Soap", 118m, stock: 10m);
        await ProductAsync(shop, "Tea", 59m, stock: 3m);
        await ProductAsync(shop, "Biscuits", 23.6m, stock: 4m);

        // Excel: real numbers, the heading block, a totals row; every row even though a page would hold one.
        var (xlsx, xlsxName, xlsxType) = await DownloadAsync(shop.Owner, $"/api/v1/reports/{ReportCodes.StockAvailability}/export?format=xlsx&pageSize=1");
        xlsxType.ShouldBe(XlsxType);
        xlsxName.ShouldNotBeNull().ShouldStartWith("stock-availability-");
        xlsxName.ShouldEndWith(".xlsx");
        var sheet = Sheet(xlsx);
        sheet[1][0].ShouldBe("Stock availability");
        var (header, rows) = Table(sheet, "Product");
        header.ShouldContain("Available");
        rows.Select(r => r[0]).ShouldBe(["Biscuits", "Soap", "Tea"]);

        // Word: valid document with the title and each product in the table.
        var (docx, docxName, docxType) = await DownloadAsync(shop.Owner, $"/api/v1/reports/{ReportCodes.StockAvailability}/export?format=docx");
        docxType.ShouldBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        docxName.ShouldNotBeNull().ShouldEndWith(".docx");
        using (var stream = new MemoryStream(docx))
        using (var document = WordprocessingDocument.Open(stream, false))
        {
            new OpenXmlValidator().Validate(document, Ct).Select(e => e.Description).ShouldBeEmpty();
            var text = document.MainDocumentPart!.Document!.Body!.InnerText;
            text.ShouldContain("Stock availability");
            text.ShouldContain("Soap");
            text.ShouldContain("Biscuits");
        }

        // PDF: readable text with the title, the rows and page numbers.
        var (pdf, pdfName, pdfType) = await DownloadAsync(shop.Owner, $"/api/v1/reports/{ReportCodes.StockAvailability}/export?format=pdf");
        pdfType.ShouldBe("application/pdf");
        pdfName.ShouldNotBeNull().ShouldEndWith(".pdf");
        using (var document = PdfDocument.Open(pdf))
        {
            var text = string.Join("\n", document.GetPages().Select(p => p.Text));
            text.ShouldContain("Stock availability");
            text.ShouldContain("Tea");
            text.ShouldContain("Page 1 of 1");
        }

        await shop.Owner.GetAsync(U($"/api/v1/reports/{ReportCodes.StockAvailability}/export?format=csv"), Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task A_long_report_runs_onto_more_pdf_pages_with_the_money_sign()
    {
        api.RequireDatabase();
        using var shop = await ShopAsync();
        await SetFeatureAsync(api, shop.Tenant.Id, "ADVANCED_REPORTS", enable: true);
        for (var i = 1; i <= 70; i++)
        {
            await ProductAsync(shop, $"Item {i:00}", 100m + i, stock: i, cost: 50m);
        }

        var (pdf, _, _) = await DownloadAsync(shop.Owner, $"/api/v1/reports/{ReportCodes.InventoryValuation}/export?format=pdf");
        using var document = PdfDocument.Open(pdf);
        document.NumberOfPages.ShouldBeGreaterThan(1);
        var text = string.Join("\n", document.GetPages().Select(p => p.Text));
        text.ShouldContain("Item 01");
        text.ShouldContain("Item 70");
        text.ShouldContain($"Page {document.NumberOfPages} of {document.NumberOfPages}");
        (text.Contains('₹', StringComparison.Ordinal) || text.Contains("Rs.", StringComparison.Ordinal)).ShouldBeTrue();
    }

    [Fact]
    public async Task Report_export_needs_advanced_reports_and_the_export_permission()
    {
        api.RequireDatabase();
        using var shop = await ShopAsync();
        var path = $"/api/v1/reports/{ReportCodes.StockAvailability}/export?format=xlsx";
        await shop.Owner.GetAsync(U(path), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");

        await SetFeatureAsync(api, shop.Tenant.Id, "ADVANCED_REPORTS", enable: true);
        (await shop.Owner.GetAsync(U(path), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        // An inventory manager may open stock reports but holds no reports.export.
        var (_, token) = await CreateUserAsync(api, shop.Tenant, "INVENTORY_MANAGER");
        using var manager = api.ClientWith(token);
        (await manager.GetAsync(U($"/api/v1/reports/{ReportCodes.StockAvailability}"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        await manager.GetAsync(U(path), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
    }

    [Fact]
    public async Task Products_export_the_screens_page_or_everything()
    {
        api.RequireDatabase();
        using var shop = await ShopAsync();
        foreach (var name in new[] { "Apple", "Banana", "Cherry", "Mango Pickle", "Mango Juice" })
        {
            await ProductAsync(shop, name, 50m);
        }

        var archived = await ProductAsync(shop, "Old Stock", 10m);
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/products/{archived}/status"), new { status = "archived" }, Ct));

        // Export: the page the screen shows (page 2 of 2 per page), and only what the filter matches.
        var (page, pageName, type) = await DownloadAsync(shop.Owner, "/api/v1/products/export?scope=page&page=2&pageSize=2");
        type.ShouldBe(XlsxType);
        pageName.ShouldNotBeNull().ShouldStartWith("products-2");
        var (header, rows) = Table(Sheet(page), "SKU");
        header.ShouldBe(["SKU", "Product", "Category", "Unit", "Selling price", "MRP", "GST", "Barcode", "Status"]);
        rows.Select(r => r[1]).ShouldBe(["Cherry", "Mango Juice"]);
        Sheet(page).ShouldContain(r => r.Count > 0 && r[0] == "Page 2: rows 3–4 of 5");

        var (filtered, _, _) = await DownloadAsync(shop.Owner, "/api/v1/products/export?q=mango");
        Table(Sheet(filtered), "SKU").Rows.Select(r => r[1]).ShouldBe(["Mango Juice", "Mango Pickle"]);
        Table(Sheet(filtered), "SKU").Rows[0][4].ShouldBe("50");

        // Full export: every product, archived too, whatever the filters say.
        var (all, allName, _) = await DownloadAsync(shop.Owner, "/api/v1/products/export?scope=all&q=mango&pageSize=2");
        allName.ShouldNotBeNull().ShouldStartWith("products-full-");
        var everything = Table(Sheet(all), "SKU").Rows;
        everything.Select(r => r[1]).ShouldBe(["Apple", "Banana", "Cherry", "Mango Juice", "Mango Pickle", "Old Stock"]);
        everything.Single(r => r[1] == "Old Stock")[8].ShouldBe("Archived");

        // Another business's full export holds none of these.
        var other = await CreateTenantAsync(api);
        using var otherOwner = api.ClientWith(other.AdminToken);
        var (theirs, _, _) = await DownloadAsync(otherOwner, "/api/v1/products/export?scope=all");
        Table(Sheet(theirs), "SKU").Rows.ShouldBeEmpty();
    }

    [Fact]
    public async Task Stock_exports_the_page_or_everything_with_costs_only_for_those_who_may_see_them()
    {
        api.RequireDatabase();
        using var shop = await ShopAsync();
        await ProductAsync(shop, "Soap", 118m, stock: 10m, cost: 80m);
        await ProductAsync(shop, "Tea", 59m, stock: 3m, cost: 30m);
        await ProductAsync(shop, "Rice", 60m);

        var (page, _, _) = await DownloadAsync(shop.Owner, "/api/v1/inventory/stock/export?scope=page&pageSize=1");
        var (header, rows) = Table(Sheet(page), "SKU");
        header.ShouldContain("Stock value");
        rows.Count.ShouldBe(1);

        var (all, name, _) = await DownloadAsync(shop.Owner, "/api/v1/inventory/stock/export?scope=all&level=out");
        name.ShouldNotBeNull().ShouldStartWith("stock-full-");
        var sheet = Sheet(all);
        var full = Table(sheet, "SKU");
        full.Rows.Select(r => r[1]).ShouldBe(["Rice", "Soap", "Tea"]);
        var soap = full.Rows.Single(r => r[1] == "Soap");
        soap[full.Header.IndexOf("Available")].ShouldBe("10");
        soap[full.Header.IndexOf("Stock value")].ShouldBe("800");
        var totals = sheet.Single(r => r.Count > 0 && r[0] == "Total");
        decimal.Parse(totals[^1], CultureInfo.InvariantCulture).ShouldBe(890m);

        // A billing operator sees stock but not costs, and may not export it at all.
        var (_, cashierToken) = await CreateUserAsync(api, shop.Tenant, "BILLING_OPERATOR");
        using var cashier = api.ClientWith(cashierToken);
        await cashier.GetAsync(U("/api/v1/inventory/stock/export?scope=all"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");

        // A user with stock export but without cost view gets no cost columns.
        var (userId, userToken) = await CreateUserAsync(api, shop.Tenant, "STAFF");
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U($"/api/v1/users/{userId}/permissions"),
            new { overrides = new[] { new { code = "inventory.export", isGranted = true } } }, Ct));
        using var staff = api.ClientWith(userToken);
        var (plain, _, _) = await DownloadAsync(staff, "/api/v1/inventory/stock/export?scope=all");
        var plainTable = Table(Sheet(plain), "SKU");
        plainTable.Header.ShouldNotContain("Stock value");
        plainTable.Header.ShouldNotContain("Average cost");
        Sheet(plain).ShouldNotContain(r => r.Count > 0 && r[0] == "Total");
    }

    [Fact]
    public async Task The_dashboard_exports_as_a_pdf_with_only_the_cards_the_user_may_see()
    {
        api.RequireDatabase();
        using var shop = await ShopAsync();
        var soap = await ProductAsync(shop, "Lux Soap", 118m, stock: 10, cost: 80m);
        await ProductAsync(shop, "Green Tea", 250m);
        var setup = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/sales/billing/setup"), Ct));
        var cash = setup.GetProperty("paymentMethods").EnumerateArray().First(m => m.GetProperty("code").GetString() == "CASH").GetProperty("id").GetGuid();
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/sales/invoices"), new
        {
            clientTransactionId = Guid.NewGuid(), warehouseId = shop.WarehouseId, customerId = (Guid?)null,
            lines = new[] { new { productId = soap, quantity = 2m } }, payments = new[] { new { paymentMethodId = cash, amount = 236m } },
        }, Ct), HttpStatusCode.Created);

        var (pdf, name, type) = await DownloadAsync(shop.Owner, "/api/v1/dashboard/export");
        type.ShouldBe("application/pdf");
        name.ShouldNotBeNull().ShouldStartWith("dashboard-");
        name.ShouldEndWith(".pdf");
        string text;
        using (var document = PdfDocument.Open(pdf))
        {
            text = string.Join("\n", document.GetPages().Select(p => p.Text));
            text.ShouldContain($"Page 1 of {document.NumberOfPages}");
        }

        foreach (var part in new[] { "Dashboard", "Stock value", "Today's sales", "This financial year", "Sales trend", "Stock health", "Top-selling products", "Stock alerts", "Lux Soap", "Green Tea" })
        {
            text.ShouldContain(part);
        }

        // A billing operator's dashboard has no stock value or profit, and neither has the PDF.
        var (_, token) = await CreateUserAsync(api, shop.Tenant, "BILLING_OPERATOR");
        using var cashier = api.ClientWith(token);
        var (own, _, _) = await DownloadAsync(cashier, "/api/v1/dashboard/export");
        using var cashierPdf = PdfDocument.Open(own);
        var cashierText = string.Join("\n", cashierPdf.GetPages().Select(p => p.Text));
        cashierText.ShouldNotContain("Stock value");
        cashierText.ShouldNotContain("Profit");
    }

    [Fact]
    public async Task Every_export_is_written_to_the_audit_log()
    {
        api.RequireDatabase();
        using var shop = await ShopAsync();
        await SetFeatureAsync(api, shop.Tenant.Id, "AUDIT_LOGS", enable: true);
        await ProductAsync(shop, "Soap", 118m);
        await DownloadAsync(shop.Owner, "/api/v1/products/export?scope=all");
        await DownloadAsync(shop.Owner, "/api/v1/inventory/stock/export");
        await DownloadAsync(shop.Owner, "/api/v1/dashboard/export");

        var audit = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/audit-logs?pageSize=100&action=data.exported"), Ct));
        var entries = audit.Items().Where(e => e.GetProperty("action").GetString() == "data.exported").ToList();
        entries.Select(e => e.GetProperty("entityType").GetString()).ShouldBe(["dashboard", "stock", "products"], ignoreOrder: true);
    }
}
