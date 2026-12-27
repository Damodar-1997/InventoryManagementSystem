using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Catalog;
using Inventory.Application.Exports;
using Inventory.Application.Reports;
using Inventory.Application.Stock;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Shared.Results;

namespace Inventory.API.Endpoints;

/// <summary>
/// File downloads (Phase 7). Reports: the whole report with its filters as Excel, Word or PDF (ADVANCED_REPORTS and
/// reports.export, on top of the report's own access). Products and stock: Excel, scope=page for what the screen
/// shows or scope=all for everything (products.export / inventory.export). The export service checks all of it again.
/// </summary>
internal static class ExportEndpoints
{
    public static RouteGroupBuilder MapExportEndpoints(this RouteGroupBuilder api)
    {
        var reports = api.MapGroup("/reports").WithTags("Reports");
        foreach (var definition in ReportCatalog.All)
        {
            var code = definition.Code;
            var endpoint = reports.MapGet($"/{code}/export", async ([AsParameters] ReportQuery query, string? format, IExportService service, CancellationToken ct) =>
                    File(await service.ReportAsync(code, query, format, ct)))
                .WithName("report-export-" + code)
                .WithSummary($"{definition.Name} as a file: format=xlsx (default), docx or pdf. Every row, with the filters given.")
                .RequireFeature(FeatureCodes.AdvancedReports)
                .RequirePermission(PermissionCodes.ReportsExport);
            foreach (var feature in definition.Features)
            {
                endpoint.RequireFeature(feature);
            }

            foreach (var permission in definition.Permissions)
            {
                endpoint.RequirePermission(permission);
            }
        }

        api.MapGet("/dashboard/export", async (string? who, IExportService service, CancellationToken ct) => File(await service.DashboardAsync(who, ct)))
            .WithTags("Reports")
            .AlwaysOn()
            .RequirePermission(PermissionCodes.DashboardView)
            .WithSummary("The dashboard as a PDF, with only the cards the user may see.");

        api.MapGet("/products/export", async ([AsParameters] ProductListQuery query, string? scope, IExportService service, CancellationToken ct) =>
                File(await service.ProductsAsync(query, scope, ct)))
            .WithTags("Products")
            .RequireFeature(FeatureCodes.Products)
            .RequirePermission(PermissionCodes.ProductsView)
            .RequirePermission(PermissionCodes.ProductsExport)
            .WithSummary("The product list as Excel: scope=page (the list's filters and page) or scope=all (every product).");

        api.MapGet("/inventory/stock/export", async ([AsParameters] StockListQuery query, string? scope, IExportService service, CancellationToken ct) =>
                File(await service.StockAsync(query, scope, ct)))
            .WithTags("Inventory")
            .RequireFeature(FeatureCodes.InventoryManagement)
            .RequirePermission(PermissionCodes.InventoryView)
            .RequirePermission(PermissionCodes.InventoryExport)
            .WithSummary("The stock list as Excel: scope=page (the list's filters and page) or scope=all (every product's stock).");

        return api;
    }

    private static IResult File(Result<ExportFile> result) =>
        result.IsSuccess
            ? Results.File(result.Value.Content, result.Value.ContentType, result.Value.FileName)
            : ResultHttp.Problem(result.Error!);
}
