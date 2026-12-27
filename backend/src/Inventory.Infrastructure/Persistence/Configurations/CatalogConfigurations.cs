using Inventory.Domain.Catalog;
using Inventory.Domain.Files;
using Inventory.Domain.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Inventory.Infrastructure.Persistence.Configurations;

// Every relationship between tenant rows is a composite (tenant_id, id) foreign key (layer 3 of tenant isolation), so
// a product can never point at another business's category, unit, image or barcode pack.

internal sealed class CategoryConfiguration : IEntityTypeConfiguration<Category>
{
    public void Configure(EntityTypeBuilder<Category> b)
    {
        b.ToTable("categories", Schemas.Catalog);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.Property(x => x.Name).HasMaxLength(Category.NameMaxLength);
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Category>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ParentId })
            .HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);

        // Case-insensitive unique name per parent: ux_categories_name, an expression index created in the migration SQL.
    }
}

internal sealed class UnitOfMeasureConfiguration : IEntityTypeConfiguration<UnitOfMeasure>
{
    public void Configure(EntityTypeBuilder<UnitOfMeasure> b)
    {
        b.ToTable("units", Schemas.Catalog, t =>
            t.HasCheckConstraint("ck_units_decimal_places", $"decimal_places BETWEEN 0 AND {UnitOfMeasure.MaxDecimalPlaces}"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.Code }).IsUnique().HasDatabaseName("ux_units_code");
        b.Property(x => x.Code).HasMaxLength(UnitOfMeasure.CodeMaxLength);
        b.Property(x => x.Name).HasMaxLength(UnitOfMeasure.NameMaxLength);
        b.Property(x => x.UqcCode).HasMaxLength(3);
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class ProductConfiguration : IEntityTypeConfiguration<Product>
{
    public void Configure(EntityTypeBuilder<Product> b)
    {
        b.ToTable("products", Schemas.Catalog, t =>
        {
            t.HasCheckConstraint("ck_products_status", "status IN ('active','inactive','archived')");
            t.HasCheckConstraint("ck_products_tracking_mode", "tracking_mode IN ('none','batch','serial')");
            t.HasCheckConstraint("ck_products_prices", "purchase_price >= 0 AND selling_price >= 0 AND (min_selling_price IS NULL OR (min_selling_price >= 0 AND min_selling_price <= selling_price)) AND (mrp IS NULL OR mrp >= 0)");
            t.HasCheckConstraint("ck_products_gst_rate", "gst_rate BETWEEN 0 AND 100");
            t.HasCheckConstraint("ck_products_stock_levels", "(min_stock_level IS NULL OR min_stock_level >= 0) AND (max_stock_level IS NULL OR max_stock_level >= 0)");
            t.HasCheckConstraint("ck_products_expiry_needs_batch", "NOT track_expiry OR tracking_mode = 'batch'");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.Sku }).IsUnique().HasDatabaseName("ux_products_sku");
        b.HasIndex(x => new { x.TenantId, x.CategoryId }).HasDatabaseName("ix_products_tenant_category");
        b.HasIndex(x => new { x.TenantId, x.Status, x.Name }).HasDatabaseName("ix_products_tenant_status_name");

        // Search under 150 ms on 50k products (docs/design/07, Phase 2): trigram indexes serve ILIKE '%term%'.
        b.HasIndex(x => x.Name).HasMethod("gin").HasOperators("gin_trgm_ops").HasDatabaseName("ix_products_name_trgm");
        b.HasIndex(x => x.Sku).HasMethod("gin").HasOperators("gin_trgm_ops").HasDatabaseName("ix_products_sku_trgm");

        // Product search: the product's own text in one stored, lower-cased column with a trigram index (Catalog/ProductSearch).
        b.Property<string>(Catalog.ProductSearch.SearchTextProperty).HasColumnName("search_text")
            .HasComputedColumnSql("lower(name || ' ' || sku || ' ' || coalesce(brand, '') || ' ' || coalesce(model, '') || ' ' || coalesce(description, ''))", stored: true);
        b.HasIndex(Catalog.ProductSearch.SearchTextProperty).HasMethod("gin").HasOperators("gin_trgm_ops").HasDatabaseName("ix_products_search_trgm");

        b.Property(x => x.Sku).HasMaxLength(Sku.MaxLength);
        b.Property(x => x.Name).HasMaxLength(ProductRules.NameMaxLength);
        b.Property(x => x.Description).HasMaxLength(ProductRules.DescriptionMaxLength);
        b.Property(x => x.Brand).HasMaxLength(ProductRules.BrandMaxLength);
        b.Property(x => x.Model).HasMaxLength(ProductRules.ModelMaxLength);
        b.Property(x => x.PurchasePrice).HasPrecision(18, 4);
        b.Property(x => x.SellingPrice).HasPrecision(18, 4);
        b.Property(x => x.MinSellingPrice).HasPrecision(18, 4);
        b.Property(x => x.Mrp).HasPrecision(18, 4);
        b.Property(x => x.PriceIncludesTax).HasDefaultValue(true);
        b.Property(x => x.GstRate).HasPrecision(5, 2);
        b.Property(x => x.HsnCode).HasMaxLength(8);
        b.Property(x => x.MinStockLevel).HasPrecision(18, 3);
        b.Property(x => x.MaxStockLevel).HasPrecision(18, 3);
        b.Property(x => x.TrackingMode).HasMaxLength(10).HasConversion(v => CatalogNames.Of(v), v => ValueMaps.TrackingFromDb(v));
        b.Property(x => x.Status).HasMaxLength(10).HasConversion(v => CatalogNames.Of(v), v => ValueMaps.ProductStatusFromDb(v));
        b.Property(x => x.Version).IsRowVersion();

        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Category>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.CategoryId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<UnitOfMeasure>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BaseUnitId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<FileAttachment>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ImageFileId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);

        // Units and barcodes are owned by the product: removing one from the collection deletes its row.
        b.HasMany(x => x.Units).WithOne()
            .HasForeignKey(x => new { x.TenantId, x.ProductId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Cascade);
        b.HasMany(x => x.Barcodes).WithOne()
            .HasForeignKey(x => new { x.TenantId, x.ProductId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Cascade);
        b.Navigation(x => x.Units).HasField("_units").UsePropertyAccessMode(PropertyAccessMode.Field);
        b.Navigation(x => x.Barcodes).HasField("_barcodes").UsePropertyAccessMode(PropertyAccessMode.Field);
    }
}

internal sealed class ProductUnitConfiguration : IEntityTypeConfiguration<ProductUnit>
{
    public void Configure(EntityTypeBuilder<ProductUnit> b)
    {
        b.ToTable("product_units", Schemas.Catalog, t =>
            t.HasCheckConstraint("ck_product_units_factor", "conversion_factor > 0 AND (selling_price IS NULL OR selling_price >= 0)"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.ProductId, x.UnitId }).IsUnique().HasDatabaseName("ux_product_units_unit");
        b.Property(x => x.ConversionFactor).HasPrecision(18, 6);
        b.Property(x => x.SellingPrice).HasPrecision(18, 4);
        b.HasOne<UnitOfMeasure>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.UnitId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class ProductBarcodeConfiguration : IEntityTypeConfiguration<ProductBarcode>
{
    public void Configure(EntityTypeBuilder<ProductBarcode> b)
    {
        b.ToTable("product_barcodes", Schemas.Catalog, t =>
            t.HasCheckConstraint("ck_product_barcodes_symbology", "symbology IN ('ean13','ean8','upca','code128','qr')"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.TenantId, x.Code }).IsUnique().HasDatabaseName("ux_product_barcodes_code");
        b.HasIndex(x => new { x.TenantId, x.ProductId }).HasDatabaseName("ix_product_barcodes_product");
        b.Property(x => x.Code).HasColumnName("barcode").HasMaxLength(BarcodeRules.MaxLength);
        b.Property(x => x.Symbology).HasMaxLength(20).HasConversion(v => CatalogNames.Of(v), v => ValueMaps.SymbologyFromDb(v));
        b.HasOne<ProductUnit>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ProductUnitId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class FileAttachmentConfiguration : IEntityTypeConfiguration<FileAttachment>
{
    public void Configure(EntityTypeBuilder<FileAttachment> b)
    {
        b.ToTable("file_attachments", Schemas.Sys, t => t.HasCheckConstraint("ck_file_attachments_size", "size_bytes > 0"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => x.StorageKey).IsUnique().HasDatabaseName("ux_file_attachments_storage_key");
        b.HasIndex(x => new { x.TenantId, x.OwnerType, x.OwnerId }).HasDatabaseName("ix_file_attachments_owner");
        b.Property(x => x.OwnerType).HasMaxLength(50);
        b.Property(x => x.StorageKey).HasMaxLength(400);
        b.Property(x => x.OriginalName).HasMaxLength(255);
        b.Property(x => x.ContentType).HasMaxLength(100);
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }
}
