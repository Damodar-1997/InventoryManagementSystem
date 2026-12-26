using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Stock;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Microsoft.AspNetCore.Mvc;

namespace Inventory.API.Endpoints;

/// <summary>
/// Inventory module (Phase 3): stock levels, the ledger and stock card, adjustments, physical counts, batches, expiry,
/// settings and reconciliation. Adjustment endpoints also check the permission of the adjustment type on the server.
/// </summary>
internal static class InventoryEndpoints
{
    public static RouteGroupBuilder MapInventoryEndpoints(this RouteGroupBuilder api)
    {
        var inventory = api.MapGroup("/inventory").WithTags("Inventory").RequireFeature(FeatureCodes.InventoryManagement);
        MapStock(inventory);
        MapAdjustments(inventory);
        MapCounts(inventory);
        return api;
    }

    private static void MapStock(RouteGroupBuilder inventory)
    {
        inventory.MapGet("/warehouses", async (IStockQueryService service, CancellationToken ct) => TypedResults.Ok(await service.ListWarehousesAsync(ct)))
            .RequirePermission(PermissionCodes.InventoryView)
            .WithSummary("Warehouses the current user may work in.");

        inventory.MapGet("/stock", async ([AsParameters] StockListQuery query, IStockQueryService service, CancellationToken ct) =>
                (await service.ListAsync(query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryView)
            .WithSummary("Stock per product with low and out-of-stock detection (level=low|out|ok|attention).");

        inventory.MapGet("/stock/summary", async (Guid? warehouseId, IStockQueryService service, CancellationToken ct) =>
                (await service.SummaryAsync(warehouseId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryView);

        inventory.MapGet("/products/{id:guid}/stock", async (Guid id, Guid? warehouseId, IStockQueryService service, CancellationToken ct) =>
                (await service.GetProductAsync(id, warehouseId, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryView)
            .WithSummary("A product's stock per warehouse and batch.");

        inventory.MapGet("/products/{id:guid}/card", async (Guid id, [AsParameters] MovementQuery query, IStockQueryService service, CancellationToken ct) =>
                (await service.GetCardAsync(id, query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryLedgerView)
            .WithSummary("Stock card: opening, in, out, closing and the movements of a period, newest first, with running balance.");

        inventory.MapGet("/movements", async ([AsParameters] MovementQuery query, IStockQueryService service, CancellationToken ct) =>
                (await service.ListMovementsAsync(query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryLedgerView)
            .WithSummary("The stock ledger, newest first.");

        inventory.MapGet("/products/{id:guid}/batches", async (Guid id, Guid? warehouseId, bool? inStock, IStockQueryService service, CancellationToken ct) =>
                (await service.ListBatchesAsync(id, warehouseId, inStock ?? false, ct)).ToHttp())
            .RequireFeature(FeatureCodes.BatchTracking)
            .RequirePermission(PermissionCodes.InventoryView)
            .WithSummary("A product's batches, first expiry first (FEFO).");

        inventory.MapPut("/batches/{id:guid}", async (Guid id, UpdateBatchRequest body, IStockQueryService service, CancellationToken ct) =>
                (await service.UpdateBatchAsync(id, body, ct)).ToHttp())
            .RequireFeature(FeatureCodes.BatchTracking)
            .RequirePermission(PermissionCodes.InventoryBatchManage);

        inventory.MapGet("/expiring", async (int? days, Guid? warehouseId, IStockQueryService service, CancellationToken ct) =>
                (await service.ListExpiringAsync(days, warehouseId, ct)).ToHttp())
            .RequireFeature(FeatureCodes.Expiry)
            .RequirePermission(PermissionCodes.InventoryExpiryView)
            .WithSummary("Batches in stock that expire within the given days (default 30), expired ones included.");

        inventory.MapGet("/settings", async (IStockQueryService service, CancellationToken ct) => TypedResults.Ok(await service.GetSettingsAsync(ct)))
            .RequirePermission(PermissionCodes.InventoryView);

        inventory.MapPut("/settings", async (InventorySettings body, IStockQueryService service, CancellationToken ct) =>
                (await service.UpdateSettingsAsync(body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SettingsManage)
            .WithSummary("Allow or refuse taking stock below zero.");

        inventory.MapGet("/reconciliation", async (IStockQueryService service, CancellationToken ct) => TypedResults.Ok(await service.ReconcileAsync(ct)))
            .RequirePermission(PermissionCodes.InventoryLedgerView)
            .WithSummary("Checks that every balance equals the sum of its ledger movements.");
    }

    private static void MapAdjustments(RouteGroupBuilder inventory)
    {
        var adjustments = inventory.MapGroup("/adjustments");

        adjustments.MapGet("/", async ([AsParameters] AdjustmentListQuery query, IStockAdjustmentService service, CancellationToken ct) =>
                (await service.ListAsync(query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryView);

        adjustments.MapGet("/{id:guid}", async (Guid id, IStockAdjustmentService service, CancellationToken ct) =>
                (await service.GetAsync(id, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryView);

        adjustments.MapPost("/", async (CreateAdjustmentRequest body, IStockAdjustmentService service, CancellationToken ct) =>
            {
                var result = await service.CreateAsync(body, ct);
                if (result.IsFailure)
                {
                    return ResultHttp.Problem(result.Error!);
                }

                var view = result.Value!.Adjustment;
                return result.Value.Created ? Results.Created($"/api/v1/inventory/adjustments/{view.Id}", view) : Results.Ok(view);
            })
            .RequirePermission(PermissionCodes.InventoryView)
            .WithSummary("Post opening stock, stock in or out, damage, expiry or a correction. Each type needs its own permission.");

        adjustments.MapPost("/{id:guid}/cancel", async (Guid id, CancelAdjustmentRequest body, IStockAdjustmentService service, CancellationToken ct) =>
                (await service.CancelAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryView)
            .WithSummary("Cancel a posted document: its movements are reversed, nothing is deleted.");
    }

    private static void MapCounts(RouteGroupBuilder inventory)
    {
        var counts = inventory.MapGroup("/counts");

        counts.MapPost("/", async (StartCountRequest body, IStockCountService service, CancellationToken ct) =>
            {
                var result = await service.StartAsync(body, ct);
                if (result.IsFailure)
                {
                    return ResultHttp.Problem(result.Error!);
                }

                var view = result.Value!.Adjustment;
                return result.Value.Created ? Results.Created($"/api/v1/inventory/adjustments/{view.Id}", view) : Results.Ok(view);
            })
            .RequirePermission(PermissionCodes.InventoryCount)
            .WithSummary("Start a physical count of a warehouse, optionally one category.");

        counts.MapGet("/{id:guid}/lines", async (Guid id, [AsParameters] CountLineQuery query, IStockCountService service, CancellationToken ct) =>
                (await service.ListLinesAsync(id, query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryView);

        counts.MapPut("/{id:guid}/lines", async (Guid id, UpdateCountRequest body, IStockCountService service, CancellationToken ct) =>
                (await service.UpdateAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryCount)
            .WithSummary("Record counted quantities. A product not on the sheet is added.");

        counts.MapPost("/{id:guid}/post", async (Guid id, IStockCountService service, CancellationToken ct) =>
                (await service.PostAsync(id, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryCount)
            .WithSummary("Post the variances of counted lines as physical_count movements.");

        counts.MapPost("/{id:guid}/discard", async (Guid id, CancelAdjustmentRequest body, IStockCountService service, CancellationToken ct) =>
                (await service.DiscardAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.InventoryCount);
    }
}
