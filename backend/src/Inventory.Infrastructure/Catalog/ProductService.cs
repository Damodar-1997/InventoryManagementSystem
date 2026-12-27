using System.Security.Cryptography;
using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Catalog;
using Inventory.Application.Features;
using Inventory.Domain.Authorization;
using Inventory.Domain.Catalog;
using Inventory.Domain.Features;
using Inventory.Domain.Files;
using Inventory.Infrastructure.Files;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Catalog;

/// <summary>
/// Products: list and search, create and edit (optimistic concurrency on xmin), archive instead of delete, barcodes
/// and the product image. Purchase prices are hidden from users without products.cost.view, and changing them or the
/// barcodes needs the matching permission (and the Barcode feature) on the server, whatever the client shows.
/// </summary>
internal sealed class ProductService(
    InventoryDbContext db,
    IPermissionService permissions,
    IFeatureGate features,
    IFileStorage storage,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : IProductService
{
    public const int MaxImageBytes = 2 * 1024 * 1024;
    private const int LookupLimit = 20;

    public Task<PagedResult<ProductListItem>> ListAsync(ProductListQuery query, CancellationToken cancellationToken) =>
        ListCoreAsync(query, limit: null, cancellationToken);

    public async Task<IReadOnlyList<ProductListItem>> ListAllAsync(ProductListQuery query, int limit, CancellationToken cancellationToken) =>
        (await ListCoreAsync(query, limit, cancellationToken).ConfigureAwait(false)).Items;

    /// <summary>One page of the list, or with a limit every matching row up to it.</summary>
    private async Task<PagedResult<ProductListItem>> ListCoreAsync(ProductListQuery query, int? limit, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var products = db.Products.AsNoTracking();

        var status = query.Status?.Trim().ToUpperInvariant();
        if (status == "ALL")
        {
            // every status
        }
        else if (CatalogNames.ParseStatus(status) is { } wanted)
        {
            products = products.Where(p => p.Status == wanted);
        }
        else
        {
            products = products.Where(p => p.Status != ProductStatus.Archived);
        }

        if (query.CategoryId is { } categoryId)
        {
            // A top-level category includes its subcategories.
            var ids = await db.Categories.Where(c => c.Id == categoryId || c.ParentId == categoryId).Select(c => c.Id)
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            products = products.Where(p => p.CategoryId != null && ids.Contains(p.CategoryId.Value));
        }

        products = await ApplySearchAsync(products, query.Q, cancellationToken).ConfigureAwait(false);
        var total = await products.LongCountAsync(cancellationToken).ConfigureAwait(false);

        var descending = query.Sort?.StartsWith('-') == true;
        products = (query.Sort?.TrimStart('-').ToUpperInvariant()) switch
        {
            "SKU" => descending ? products.OrderByDescending(p => p.Sku) : products.OrderBy(p => p.Sku),
            "PRICE" => descending ? products.OrderByDescending(p => p.SellingPrice).ThenBy(p => p.Name) : products.OrderBy(p => p.SellingPrice).ThenBy(p => p.Name),
            "PRIORITY" => products.OrderBy(p => p.PriorityOrder ?? 0).ThenBy(p => p.Name).ThenBy(p => p.Id),
            "UPDATED" => descending ? products.OrderByDescending(p => p.UpdatedAt ?? p.CreatedAt) : products.OrderBy(p => p.UpdatedAt ?? p.CreatedAt),
            _ => descending ? products.OrderByDescending(p => p.Name).ThenBy(p => p.Id) : products.OrderBy(p => p.Name).ThenBy(p => p.Id),
        };

        var rows = await (limit is { } max ? products.Take(max) : products.Skip(page.Skip).Take(page.PageSize))
            .Select(p => new
            {
                p.Id,
                p.Sku,
                p.Name,
                p.CategoryId,
                CategoryName = db.Categories.Where(c => c.Id == p.CategoryId).Select(c => c.Name).FirstOrDefault(),
                UnitCode = db.Units.Where(u => u.Id == p.BaseUnitId).Select(u => u.Code).FirstOrDefault(),
                p.SellingPrice,
                p.Mrp,
                p.GstRate,
                p.Status,
                Barcode = p.Barcodes.Where(b => b.IsPrimary).Select(b => b.Code).FirstOrDefault(),
                HasImage = p.ImageFileId != null,
                p.Brand,
                p.Model,
                p.ImageFileId,
            })
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var items = rows.Select(r => new ProductListItem(r.Id, r.Sku, r.Name, r.CategoryId, r.CategoryName, r.UnitCode ?? "?",
            r.SellingPrice, r.Mrp, r.GstRate, CatalogNames.Of(r.Status), r.Barcode, r.HasImage, r.Brand, r.Model, r.ImageFileId)).ToList();
        return new PagedResult<ProductListItem>(items, page.Page, page.PageSize, total);
    }

    public async Task<IReadOnlyList<ProductLookupItem>> LookupAsync(string? q, CancellationToken cancellationToken)
    {
        var term = q?.Trim();
        if (string.IsNullOrEmpty(term))
        {
            return [];
        }

        var results = new List<ProductLookupItem>();

        // An exact barcode wins and says which pack was scanned.
        var scanned = await db.ProductBarcodes.AsNoTracking().Where(b => b.Code == term)
            .Select(b => new { b.ProductId, b.Code, UnitId = db.ProductUnits.Where(u => u.Id == b.ProductUnitId).Select(u => (Guid?)u.UnitId).FirstOrDefault() })
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);

        var scannedId = scanned?.ProductId;
        var active = db.Products.AsNoTracking().Where(p => p.Status == ProductStatus.Active);
        var prefix = EscapeLike(term) + "%";
        var found = (await ProductSearch.MatchingAsync(db, active, term, cancellationToken).ConfigureAwait(false)).Select(p => p.Id);
        var matches = await active
            .Where(p => p.Id == scannedId || found.Contains(p.Id))
            .OrderBy(p => p.Id == scannedId ? 0 : EF.Functions.ILike(p.Sku, prefix, "\\") || EF.Functions.ILike(p.Name, prefix, "\\") ? 1 : 2)
            .ThenBy(p => p.Name)
            .Take(LookupLimit)
            .Select(p => new
            {
                p.Id,
                p.Sku,
                p.Name,
                UnitCode = db.Units.Where(u => u.Id == p.BaseUnitId).Select(u => u.Code).FirstOrDefault(),
                p.SellingPrice,
                p.Mrp,
                p.GstRate,
                Barcode = p.Barcodes.Where(b => b.IsPrimary).Select(b => b.Code).FirstOrDefault(),
                p.ImageFileId,
            })
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        foreach (var m in matches)
        {
            var isScanned = m.Id == scannedId;
            results.Add(new ProductLookupItem(m.Id, m.Sku, m.Name, m.UnitCode ?? "?", m.SellingPrice, m.Mrp, m.GstRate, m.Barcode,
                isScanned ? scanned!.Code : null, isScanned ? scanned!.UnitId : null, m.ImageFileId));
        }

        return results;
    }

    public async Task<Result<ProductDetail>> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var product = await LoadAsync(id, tracked: false, cancellationToken).ConfigureAwait(false);
        return product is null ? Error.NotFound("Product") : await ToDetailAsync(product, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<ProductDetail>> CreateAsync(SaveProductRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var access = await CheckRestrictedFieldsAsync(request.PurchasePrice is not null, request.Barcodes is { Count: > 0 }, cancellationToken).ConfigureAwait(false);
        if (access.IsFailure)
        {
            return access.Error!;
        }

        var errors = new FieldErrors();
        var details = await BuildDetailsAsync(request, current: null, errors, cancellationToken).ConfigureAwait(false);
        var sku = string.IsNullOrWhiteSpace(request.Sku) ? null : Sku.Normalize(request.Sku);
        errors.AddIf(!string.IsNullOrWhiteSpace(request.Sku) && sku is null, "sku", "A SKU is up to 50 letters, digits and - _ . / characters.");
        if (!errors.IsEmpty || details is null)
        {
            return errors.ToError();
        }

        var now = clock.UtcNow;
        var product = Product.Create(sku ?? await NextSkuAsync(cancellationToken).ConfigureAwait(false), details, now);
        await ApplyCollectionsAsync(product, request, errors, cancellationToken).ConfigureAwait(false);
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        db.Products.Add(product);
        audit.Record(AuditActions.ProductCreated, "product", product.Id, newValues: Snapshot(product));
        return await SaveAsync(product, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<ProductDetail>> UpdateAsync(Guid id, SaveProductRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var product = await LoadAsync(id, tracked: true, cancellationToken).ConfigureAwait(false);
        if (product is null)
        {
            return Error.NotFound("Product");
        }

        if (request.Version is not { } version)
        {
            return FieldErrors.For("version", "Reload the product and try again.");
        }

        var priceChanged = request.PurchasePrice is { } price && price != product.PurchasePrice;
        var barcodesChanged = request.Barcodes is not null && !SameBarcodes(product, request.Barcodes);
        var access = await CheckRestrictedFieldsAsync(priceChanged, barcodesChanged, cancellationToken).ConfigureAwait(false);
        if (access.IsFailure)
        {
            return access.Error!;
        }

        var errors = new FieldErrors();
        var details = await BuildDetailsAsync(request, product, errors, cancellationToken).ConfigureAwait(false);
        var sku = string.IsNullOrWhiteSpace(request.Sku) ? product.Sku : Sku.Normalize(request.Sku);
        errors.AddIf(sku is null, "sku", "A SKU is up to 50 letters, digits and - _ . / characters.");
        if (!errors.IsEmpty || details is null)
        {
            return errors.ToError();
        }

        var before = Snapshot(product);
        product.ChangeSku(sku!);
        product.Apply(details);
        await ApplyCollectionsAsync(product, request, errors, cancellationToken).ConfigureAwait(false);
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        // Saving compares this version with the row's current xmin: someone else's save in between fails with 409.
        db.Entry(product).Property(p => p.Version).OriginalValue = version;
        audit.Record(AuditActions.ProductUpdated, "product", id, before, Snapshot(product));
        return await SaveAsync(product, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<ProductDetail>> SetStatusAsync(Guid id, SetProductStatusRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (CatalogNames.ParseStatus(request.Status) is not { } status)
        {
            return FieldErrors.For("status", "Status is active, inactive or archived.");
        }

        var product = await LoadAsync(id, tracked: true, cancellationToken).ConfigureAwait(false);
        if (product is null)
        {
            return Error.NotFound("Product");
        }

        if (product.Status != status)
        {
            var before = CatalogNames.Of(product.Status);
            product.SetStatus(status);
            audit.Record(AuditActions.ProductStatusChanged, "product", id, new { Status = before }, new { Status = CatalogNames.Of(status) });
        }

        return await SaveAsync(product, cancellationToken).ConfigureAwait(false);
    }

    public async Task<string> GenerateBarcodeAsync(CancellationToken cancellationToken)
    {
        for (var attempt = 0; ; attempt++)
        {
            var code = BarcodeRules.GenerateInStoreEan13(Random.Shared);
            if (attempt >= 20 || !await db.ProductBarcodes.AnyAsync(b => b.Code == code, cancellationToken).ConfigureAwait(false))
            {
                return code;
            }
        }
    }

    public async Task<Result<ProductDetail>> SetImageAsync(Guid id, UploadedFile file, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(file);
        var product = await LoadAsync(id, tracked: true, cancellationToken).ConfigureAwait(false);
        if (product is null)
        {
            return Error.NotFound("Product");
        }

        var kind = ImageKind(file.Content);
        if (kind is null)
        {
            return InvalidFile("Upload a JPEG, PNG or WebP image.");
        }

        if (file.Content.Length > MaxImageBytes)
        {
            return InvalidFile("The image is larger than 2 MB.");
        }

        var now = clock.UtcNow;
        var fileId = FileAttachment.NewId(now);
        var tenantId = context.TenantId ?? throw new InvalidOperationException("Product images need a tenant context.");
        var key = $"{tenantId:N}/products/{fileId:N}{kind.Value.Extension}";
        await storage.SaveAsync(key, file.Content, cancellationToken).ConfigureAwait(false);

        var previous = product.ImageFileId is { } previousId
            ? await db.Files.FirstOrDefaultAsync(f => f.Id == previousId, cancellationToken).ConfigureAwait(false)
            : null;
        var attachment = FileAttachment.Create(fileId, FileOwnerTypes.ProductImage, product.Id, key, SafeName(file.FileName),
            kind.Value.ContentType, file.Content.Length, SHA256.HashData(file.Content), context.UserId, now);
        db.Files.Add(attachment);
        previous?.MarkDeleted();
        product.SetImage(fileId);
        audit.Record(AuditActions.ProductImageChanged, "product", id, new { ImageFileId = previous?.Id }, new { ImageFileId = fileId });

        var saved = await SaveAsync(product, cancellationToken).ConfigureAwait(false);
        var orphan = saved.IsSuccess ? previous?.StorageKey : key;
        if (orphan is not null)
        {
            await storage.DeleteAsync(orphan, cancellationToken).ConfigureAwait(false);
        }

        return saved;
    }

    public async Task<Result<ProductDetail>> RemoveImageAsync(Guid id, CancellationToken cancellationToken)
    {
        var product = await LoadAsync(id, tracked: true, cancellationToken).ConfigureAwait(false);
        if (product is null)
        {
            return Error.NotFound("Product");
        }

        if (product.ImageFileId is not { } fileId)
        {
            return await ToDetailAsync(product, cancellationToken).ConfigureAwait(false);
        }

        var file = await db.Files.FirstOrDefaultAsync(f => f.Id == fileId, cancellationToken).ConfigureAwait(false);
        file?.MarkDeleted();
        product.SetImage(null);
        audit.Record(AuditActions.ProductImageChanged, "product", id, new { ImageFileId = fileId }, new { ImageFileId = (Guid?)null });
        var saved = await SaveAsync(product, cancellationToken).ConfigureAwait(false);
        if (saved.IsSuccess && file is not null)
        {
            await storage.DeleteAsync(file.StorageKey, cancellationToken).ConfigureAwait(false);
        }

        return saved;
    }

    public async Task<Result<FileDownload>> GetImageAsync(Guid id, CancellationToken cancellationToken)
    {
        var file = await db.Products.AsNoTracking().Where(p => p.Id == id && p.ImageFileId != null)
            .Join(db.Files, p => p.ImageFileId, f => f.Id, (p, f) => f)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (file is null)
        {
            return Error.NotFound("Product image");
        }

        var stream = await storage.OpenReadAsync(file.StorageKey, cancellationToken).ConfigureAwait(false);
        return stream is null ? Error.NotFound("Product image") : new FileDownload(stream, file.ContentType, file.OriginalName);
    }

    // ---- helpers ------------------------------------------------------------------------------------------------

    private Task<IQueryable<Product>> ApplySearchAsync(IQueryable<Product> products, string? q, CancellationToken cancellationToken) =>
        ProductSearch.ApplyAsync(db, products, q, cancellationToken);

    private static string EscapeLike(string term) => ProductSearch.EscapeLike(term);

    private Task<Product?> LoadAsync(Guid id, bool tracked, CancellationToken cancellationToken)
    {
        var query = db.Products.Include(p => p.Units).Include(p => p.Barcodes).AsSplitQuery();
        return (tracked ? query : query.AsNoTracking()).FirstOrDefaultAsync(p => p.Id == id, cancellationToken);
    }

    /// <summary>Purchase price needs products.cost.view; barcodes need the Barcode feature and barcodes.manage.</summary>
    private async Task<Result> CheckRestrictedFieldsAsync(bool touchesCost, bool touchesBarcodes, CancellationToken cancellationToken)
    {
        if (touchesCost)
        {
            var allowed = await permissions.EnsureAsync(PermissionCodes.ProductsCostView, cancellationToken).ConfigureAwait(false);
            if (allowed.IsFailure)
            {
                return allowed;
            }
        }

        if (touchesBarcodes)
        {
            var enabled = await features.EnsureAsync(FeatureCodes.Barcode, cancellationToken).ConfigureAwait(false);
            if (enabled.IsFailure)
            {
                return enabled;
            }

            return await permissions.EnsureAsync(PermissionCodes.BarcodesManage, cancellationToken).ConfigureAwait(false);
        }

        return Result.Success();
    }

    /// <summary>Builds and validates the scalar fields, checking that the category and units belong to this business.</summary>
    private async Task<ProductDetails?> BuildDetailsAsync(SaveProductRequest r, Product? current, FieldErrors errors, CancellationToken ct)
    {
        var tracking = CatalogNames.ParseTracking(r.TrackingMode);
        errors.AddIf(tracking is null, "trackingMode", "Tracking is none or batch.");
        errors.AddIf(r.BaseUnitId is null, "baseUnitId", "Choose the unit stock is counted in.");
        errors.AddIf(r.SellingPrice is null, "sellingPrice", "Enter the selling price.");
        errors.AddIf(r.GstRate is null, "gstRate", "Choose a GST rate.");
        if (tracking is null || r.BaseUnitId is null || r.SellingPrice is null || r.GstRate is null)
        {
            return null;
        }

        var details = new ProductDetails(
            Name: (r.Name ?? string.Empty).Trim(),
            Description: string.IsNullOrWhiteSpace(r.Description) ? null : r.Description.Trim(),
            CategoryId: r.CategoryId,
            BaseUnitId: r.BaseUnitId.Value,
            PurchasePrice: r.PurchasePrice ?? current?.PurchasePrice ?? 0m,
            SellingPrice: r.SellingPrice.Value,
            MinSellingPrice: r.MinSellingPrice,
            Mrp: r.Mrp,
            PriceIncludesTax: r.PriceIncludesTax ?? true,
            GstRate: r.GstRate.Value,
            HsnCode: HsnCode.Normalize(r.HsnCode),
            MinStockLevel: r.MinStockLevel,
            MaxStockLevel: r.MaxStockLevel,
            TrackingMode: tracking.Value,
            TrackExpiry: r.TrackExpiry ?? false,
            PriorityOrder: r.PriorityOrder,
            Brand: string.IsNullOrWhiteSpace(r.Brand) ? null : r.Brand.Trim(),
            Model: string.IsNullOrWhiteSpace(r.Model) ? null : r.Model.Trim());
        ProductRules.Validate(details, errors);

        if (details.CategoryId is { } categoryId)
        {
            var category = await db.Categories.AsNoTracking().FirstOrDefaultAsync(c => c.Id == categoryId, ct).ConfigureAwait(false);
            errors.AddIf(category is null, "categoryId", "That category does not exist.")
                .AddIf(category is { IsActive: false } && current?.CategoryId != categoryId, "categoryId", "That category is inactive.");
        }

        var unit = await db.Units.AsNoTracking().FirstOrDefaultAsync(u => u.Id == details.BaseUnitId, ct).ConfigureAwait(false);
        errors.AddIf(unit is null, "baseUnitId", "That unit does not exist.")
            .AddIf(unit is { IsActive: false } && current?.BaseUnitId != details.BaseUnitId, "baseUnitId", "That unit is inactive.");

        // Optional modules: a setting only its feature can use is refused when the feature is off.
        if (details.TrackingMode == TrackingMode.Batch && current?.TrackingMode != TrackingMode.Batch
            && !await features.IsEnabledAsync(FeatureCodes.BatchTracking, ct).ConfigureAwait(false))
        {
            errors.Add("trackingMode", "Batch tracking is not switched on for your business.");
        }

        if (details.TrackExpiry && current?.TrackExpiry != true && !await features.IsEnabledAsync(FeatureCodes.Expiry, ct).ConfigureAwait(false))
        {
            errors.Add("trackExpiry", "Expiry tracking is not switched on for your business.");
        }

        // Stock is held in the base unit, by batch for batch-tracked products (ADR 0005): once stock has been recorded,
        // changing either would reinterpret every ledger row and balance.
        if (current is not null && details.BaseUnitId != current.BaseUnitId
            && await db.StockTransactions.AnyAsync(t => t.ProductId == current.Id, ct).ConfigureAwait(false))
        {
            errors.Add("baseUnitId", "Stock has been recorded in this product's unit, so it can no longer change. Add a pack unit instead.");
        }

        if (current is not null && details.TrackingMode != current.TrackingMode
            && await db.StockBalances.AnyAsync(b => b.ProductId == current.Id && (b.QtyOnHand != 0 || b.QtyReserved != 0), ct).ConfigureAwait(false))
        {
            errors.Add("trackingMode", "This product has stock. Bring its stock to zero before changing how it is tracked.");
        }

        return details;
    }

    private async Task ApplyCollectionsAsync(Product product, SaveProductRequest r, FieldErrors errors, CancellationToken ct)
    {
        var now = clock.UtcNow;
        if (r.Units is not null)
        {
            var unitIds = r.Units.Select(u => u.UnitId).Distinct().ToList();
            var known = await db.Units.AsNoTracking().Where(u => unitIds.Contains(u.Id)).Select(u => u.Id).ToListAsync(ct).ConfigureAwait(false);
            if (known.Count != unitIds.Count)
            {
                errors.Add("units", "One of the units does not exist.");
                return;
            }

            product.SetUnits(r.Units.Select(u => new ProductUnitInput(u.UnitId, u.ConversionFactor, u.SellingPrice, u.IsDefaultSale, u.IsDefaultPurchase)).ToList(), errors, now);
        }

        if (r.Barcodes is not null && errors.IsEmpty)
        {
            var inputs = new List<ProductBarcodeInput>();
            foreach (var b in r.Barcodes)
            {
                BarcodeSymbology? symbology = null;
                if (!string.IsNullOrWhiteSpace(b.Symbology))
                {
                    symbology = CatalogNames.ParseSymbology(b.Symbology);
                    if (symbology is null)
                    {
                        errors.Add("barcodes", $"{b.Code}: unknown barcode type {b.Symbology}.");
                        return;
                    }
                }

                inputs.Add(new ProductBarcodeInput(b.Code ?? string.Empty, symbology, b.UnitId, b.IsPrimary));
            }

            product.SetBarcodes(inputs, errors, now);
            if (!errors.IsEmpty)
            {
                return;
            }

            var codes = product.Barcodes.Select(b => b.Code).ToList();
            var taken = await db.ProductBarcodes.AsNoTracking().Where(b => codes.Contains(b.Code) && b.ProductId != product.Id)
                .Join(db.Products, b => b.ProductId, p => p.Id, (b, p) => new { b.Code, p.Sku })
                .FirstOrDefaultAsync(ct).ConfigureAwait(false);
            errors.AddIf(taken is not null, "barcodes", $"{taken?.Code} is already the barcode of {taken?.Sku}.");
        }
    }

    private static bool SameBarcodes(Product product, IReadOnlyList<ProductBarcodeRequest> requested)
    {
        if (requested.Count != product.Barcodes.Count)
        {
            return false;
        }

        var current = product.Barcodes.Select(b => b.Code).ToHashSet(StringComparer.Ordinal);
        return requested.All(b => current.Contains((b.Code ?? string.Empty).Trim()));
    }

    private async Task<string> NextSkuAsync(CancellationToken cancellationToken)
    {
        var number = await db.Products.CountAsync(cancellationToken).ConfigureAwait(false) + 1;
        while (true)
        {
            var sku = Sku.Generated(number);
            if (!await db.Products.AnyAsync(p => p.Sku == sku, cancellationToken).ConfigureAwait(false))
            {
                return sku;
            }

            number++;
        }
    }

    private async Task<Result<ProductDetail>> SaveAsync(Product product, CancellationToken cancellationToken)
    {
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            return Error.Conflict(ErrorCodes.ConcurrentEdit, "Someone else changed this product after you opened it. Reload it and make your change again.");
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_products_sku"))
        {
            return Error.Conflict(ErrorCodes.DuplicateSku, $"Another product already has the SKU {product.Sku}.");
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_product_barcodes_code"))
        {
            return Error.Conflict(ErrorCodes.DuplicateBarcode, "Another product already has one of these barcodes.");
        }

        return await ToDetailAsync(product, cancellationToken).ConfigureAwait(false);
    }

    private async Task<ProductDetail> ToDetailAsync(Product p, CancellationToken cancellationToken)
    {
        var unitIds = p.Units.Select(u => u.UnitId).Append(p.BaseUnitId).Distinct().ToList();
        var codes = await db.Units.AsNoTracking().Where(u => unitIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Code, cancellationToken).ConfigureAwait(false);
        var seesCost = await permissions.HasAsync(PermissionCodes.ProductsCostView, cancellationToken).ConfigureAwait(false);
        var unitOfPack = p.Units.ToDictionary(u => u.Id, u => u.UnitId);

        return new ProductDetail(
            p.Id, p.Sku, p.Name, p.Description, p.CategoryId, p.BaseUnitId, codes.GetValueOrDefault(p.BaseUnitId, "?"),
            seesCost ? p.PurchasePrice : null, p.SellingPrice, p.MinSellingPrice, p.Mrp, p.PriceIncludesTax, p.GstRate, p.HsnCode,
            p.MinStockLevel, p.MaxStockLevel, CatalogNames.Of(p.TrackingMode), p.TrackExpiry, CatalogNames.Of(p.Status), p.ImageFileId is not null, p.ImageFileId, p.PriorityOrder, p.Brand, p.Model,
            p.Units.OrderBy(u => u.ConversionFactor)
                .Select(u => new ProductUnitView(u.UnitId, codes.GetValueOrDefault(u.UnitId, "?"), u.ConversionFactor, u.SellingPrice, u.IsDefaultSale, u.IsDefaultPurchase))
                .ToList(),
            p.Barcodes.OrderByDescending(b => b.IsPrimary).ThenBy(b => b.Code, StringComparer.Ordinal)
                .Select(b => new ProductBarcodeView(b.Code, CatalogNames.Of(b.Symbology), b.ProductUnitId is { } pu ? unitOfPack.GetValueOrDefault(pu) : null, b.IsPrimary))
                .ToList(),
            p.Version, p.CreatedAt, p.UpdatedAt);
    }

    private static object Snapshot(Product p) => new
    {
        p.Sku,
        p.Name,
        p.CategoryId,
        p.BaseUnitId,
        p.PurchasePrice,
        p.SellingPrice,
        p.MinSellingPrice,
        p.Mrp,
        p.PriceIncludesTax,
        p.GstRate,
        p.HsnCode,
        p.MinStockLevel,
        p.MaxStockLevel,
        TrackingMode = CatalogNames.Of(p.TrackingMode),
        p.TrackExpiry,
        Units = p.Units.Select(u => new { u.UnitId, u.ConversionFactor, u.SellingPrice }).ToList(),
        Barcodes = p.Barcodes.Select(b => b.Code).ToList(),
    };

    private static (string ContentType, string Extension)? ImageKind(byte[] content) => ImageFiles.Kind(content);

    private static Error InvalidFile(string message) => ImageFiles.Invalid(message);

    private static string SafeName(string? name) => ImageFiles.SafeName(name);
}
