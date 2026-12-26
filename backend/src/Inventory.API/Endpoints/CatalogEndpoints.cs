using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Catalog;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Mvc;

namespace Inventory.API.Endpoints;

/// <summary>Products module (Phase 2): categories, units, products, barcodes, images and CSV import.</summary>
internal static class CatalogEndpoints
{
    private const int MaxImportBytes = 5 * 1024 * 1024;
    private const int MaxImageBytes = 2 * 1024 * 1024;

    public static RouteGroupBuilder MapCatalogEndpoints(this RouteGroupBuilder api)
    {
        MapCategories(api);
        MapUnits(api);
        MapProducts(api);
        return api;
    }

    private static void MapCategories(RouteGroupBuilder api)
    {
        var categories = api.MapGroup("/categories").WithTags("Categories").RequireFeature(FeatureCodes.Products);

        categories.MapGet("/", async (ICategoryService service, CancellationToken ct) => TypedResults.Ok(await service.ListAsync(ct)))
            .RequirePermission(PermissionCodes.ProductsView);

        categories.MapPost("/", async (SaveCategoryRequest body, ICategoryService service, CancellationToken ct) =>
            {
                var result = await service.CreateAsync(body, ct);
                return result.IsSuccess ? Results.Created($"/api/v1/categories/{result.Value.Id}", result.Value) : ResultHttp.Problem(result.Error!);
            })
            .RequirePermission(PermissionCodes.CategoriesManage);

        categories.MapPut("/{id:guid}", async (Guid id, SaveCategoryRequest body, ICategoryService service, CancellationToken ct) =>
                (await service.UpdateAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.CategoriesManage)
            .WithSummary("Rename a category or move it under another top-level category.");

        categories.MapPost("/{id:guid}/activate", async (Guid id, ICategoryService service, CancellationToken ct) =>
                (await service.SetActiveAsync(id, true, ct)).ToHttp())
            .RequirePermission(PermissionCodes.CategoriesManage);

        categories.MapPost("/{id:guid}/deactivate", async (Guid id, ICategoryService service, CancellationToken ct) =>
                (await service.SetActiveAsync(id, false, ct)).ToHttp())
            .RequirePermission(PermissionCodes.CategoriesManage)
            .WithSummary("Hide a category from new products. Existing products keep it.");
    }

    private static void MapUnits(RouteGroupBuilder api)
    {
        var units = api.MapGroup("/units").WithTags("Units").RequireFeature(FeatureCodes.Products);

        units.MapGet("/", async (IUnitService service, CancellationToken ct) => TypedResults.Ok(await service.ListAsync(ct)))
            .RequirePermission(PermissionCodes.ProductsView);

        units.MapPost("/", async (CreateUnitRequest body, IUnitService service, CancellationToken ct) =>
            {
                var result = await service.CreateAsync(body, ct);
                return result.IsSuccess ? Results.Created($"/api/v1/units/{result.Value.Id}", result.Value) : ResultHttp.Problem(result.Error!);
            })
            .RequirePermission(PermissionCodes.UnitsManage);

        units.MapPut("/{id:guid}", async (Guid id, UpdateUnitRequest body, IUnitService service, CancellationToken ct) =>
                (await service.UpdateAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UnitsManage);

        units.MapPost("/{id:guid}/activate", async (Guid id, IUnitService service, CancellationToken ct) =>
                (await service.SetActiveAsync(id, true, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UnitsManage);

        units.MapPost("/{id:guid}/deactivate", async (Guid id, IUnitService service, CancellationToken ct) =>
                (await service.SetActiveAsync(id, false, ct)).ToHttp())
            .RequirePermission(PermissionCodes.UnitsManage);
    }

    private static void MapProducts(RouteGroupBuilder api)
    {
        var products = api.MapGroup("/products").WithTags("Products").RequireFeature(FeatureCodes.Products);

        products.MapGet("/", async ([AsParameters] ProductListQuery query, IProductService service, CancellationToken ct) =>
                TypedResults.Ok(await service.ListAsync(query, ct)))
            .RequirePermission(PermissionCodes.ProductsView)
            .WithSummary("Products, paged. q matches name or SKU, or a barcode exactly.");

        products.MapGet("/lookup", async (string? q, IProductService service, CancellationToken ct) =>
                TypedResults.Ok(await service.LookupAsync(q, ct)))
            .RequirePermission(PermissionCodes.ProductsView)
            .WithSummary("Up to 20 active products for search-as-you-type and barcode scans.");

        products.MapGet("/{id:guid}", async (Guid id, IProductService service, CancellationToken ct) => (await service.GetAsync(id, ct)).ToHttp())
            .RequirePermission(PermissionCodes.ProductsView);

        products.MapPost("/", async (SaveProductRequest body, IProductService service, CancellationToken ct) =>
            {
                var result = await service.CreateAsync(body, ct);
                return result.IsSuccess ? Results.Created($"/api/v1/products/{result.Value.Id}", result.Value) : ResultHttp.Problem(result.Error!);
            })
            .RequirePermission(PermissionCodes.ProductsManage);

        products.MapPut("/{id:guid}", async (Guid id, SaveProductRequest body, IProductService service, CancellationToken ct) =>
                (await service.UpdateAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.ProductsManage)
            .WithSummary("Replace a product. Send the version you read; 409 concurrent_edit if it changed since.");

        products.MapPost("/{id:guid}/status", async (Guid id, SetProductStatusRequest body, IProductService service, CancellationToken ct) =>
                (await service.SetStatusAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.ProductsManage)
            .WithSummary("Set active, inactive or archived. Products are archived, never deleted.");

        products.MapPost("/barcodes/generate", async (IProductService service, CancellationToken ct) =>
                TypedResults.Ok(new GeneratedBarcode(await service.GenerateBarcodeAsync(ct))))
            .RequireFeature(FeatureCodes.Barcode)
            .RequirePermission(PermissionCodes.BarcodesManage)
            .WithSummary("A free in-store EAN-13 (prefix 20) for goods without a maker's barcode.");

        products.MapGet("/{id:guid}/image", async (Guid id, IProductService service, CancellationToken ct) =>
            {
                var result = await service.GetImageAsync(id, ct);
                return result.IsSuccess
                    ? Results.File(result.Value.Content, result.Value.ContentType, enableRangeProcessing: false)
                    : ResultHttp.Problem(result.Error!);
            })
            .RequirePermission(PermissionCodes.ProductsView);

        products.MapPut("/{id:guid}/image", async (Guid id, IFormFile file, IProductService service, CancellationToken ct) =>
            {
                var upload = await ReadAsync(file, MaxImageBytes, "The image is larger than 2 MB.", ct);
                return upload.IsSuccess ? (await service.SetImageAsync(id, upload.Value, ct)).ToHttp() : ResultHttp.Problem(upload.Error!);
            })
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(MaxImageBytes + (64 * 1024)))
            .RequirePermission(PermissionCodes.ProductsManage)
            .WithSummary("Upload the product image (JPEG, PNG or WebP, up to 2 MB). Replaces the previous one.");

        products.MapDelete("/{id:guid}/image", async (Guid id, IProductService service, CancellationToken ct) =>
                (await service.RemoveImageAsync(id, ct)).ToHttp())
            .RequirePermission(PermissionCodes.ProductsManage);

        products.MapPost("/import", async (IFormFile file, bool? dryRun, bool? updateExisting, IProductImportService service, CancellationToken ct) =>
            {
                var upload = await ReadAsync(file, MaxImportBytes, "The file is larger than 5 MB. Split it into smaller files.", ct);
                return upload.IsSuccess
                    ? (await service.ImportAsync(upload.Value.Content, dryRun ?? true, updateExisting ?? false, ct)).ToHttp()
                    : ResultHttp.Problem(upload.Error!);
            })
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(MaxImportBytes + (64 * 1024)))
            .RequirePermission(PermissionCodes.ProductsImport)
            .WithSummary("Import products from CSV. dryRun (default true) only validates; nothing is saved unless every row is valid.");
    }

    internal static async Task<Result<UploadedFile>> ReadAsync(IFormFile file, int maxBytes, string tooLarge, CancellationToken ct)
    {
        if (file is null || file.Length == 0)
        {
            return Error.Validation("Choose a file to upload.") with { Code = ErrorCodes.InvalidFile };
        }

        if (file.Length > maxBytes)
        {
            return Error.Validation(tooLarge) with { Code = ErrorCodes.InvalidFile };
        }

        using var buffer = new MemoryStream((int)file.Length);
        await file.CopyToAsync(buffer, ct);
        return new UploadedFile(file.FileName, file.ContentType, buffer.ToArray());
    }
}

/// <summary>A barcode the server picked.</summary>
internal sealed record GeneratedBarcode(string Code);
