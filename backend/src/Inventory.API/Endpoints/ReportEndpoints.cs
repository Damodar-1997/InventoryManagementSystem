using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Reports;
using Inventory.Domain.Authorization;

namespace Inventory.API.Endpoints;

/// <summary>
/// Dashboard and reports (Phase 7). Each report is its own endpoint, gated by the features and permissions its
/// <see cref="ReportDefinition"/> declares; the report service checks them again, and limits every figure to the
/// branches and warehouses the user may work in.
/// </summary>
internal static class ReportEndpoints
{
    public static RouteGroupBuilder MapReportEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/dashboard", async (string? who, IReportService service, CancellationToken ct) => TypedResults.Ok(await service.DashboardAsync(who, ct)))
            .WithTags("Reports")
            .AlwaysOn()
            .RequirePermission(PermissionCodes.DashboardView)
            .WithSummary("Dashboard cards the user may see: stock, sales, profit (with products.cost.view) and customer dues; who=mine|all picks whose sales.");

        var reports = api.MapGroup("/reports").WithTags("Reports");
        reports.MapGet("/", async (IReportService service, CancellationToken ct) => TypedResults.Ok(await service.CatalogAsync(ct)))
            .AlwaysOn()
            .RequirePermission(PermissionCodes.ReportsView)
            .WithSummary("The reports this user may open, with the warehouses and categories their filters offer.");

        foreach (var definition in ReportCatalog.All)
        {
            var code = definition.Code;
            var endpoint = reports.MapGet($"/{code}", async ([AsParameters] ReportQuery query, IReportService service, CancellationToken ct) =>
                    (await service.RunAsync(code, query, ct)).ToHttp())
                .WithName("report-" + code)
                .WithSummary($"{definition.Name}: {definition.Description}");
            foreach (var feature in definition.Features)
            {
                endpoint.RequireFeature(feature);
            }

            foreach (var permission in definition.Permissions)
            {
                endpoint.RequirePermission(permission);
            }
        }

        return api;
    }
}
