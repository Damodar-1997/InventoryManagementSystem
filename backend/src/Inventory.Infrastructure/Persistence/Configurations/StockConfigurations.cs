using Inventory.Domain.Catalog;
using Inventory.Domain.Documents;
using Inventory.Domain.Stock;
using Inventory.Domain.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Inventory.Infrastructure.Persistence.Configurations;

// Inventory schema (docs/design/02, docs/design/04 §1). Every reference between tenant rows is a composite
// (tenant_id, id) foreign key, so stock can never point at another business's product, warehouse or batch.

internal sealed class ProductBatchConfiguration : IEntityTypeConfiguration<ProductBatch>
{
    public void Configure(EntityTypeBuilder<ProductBatch> b)
    {
        b.ToTable("product_batches", Schemas.Inventory, t =>
            t.HasCheckConstraint("ck_product_batches_dates", "expiry_date IS NULL OR mfg_date IS NULL OR expiry_date >= mfg_date"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.ProductId, x.BatchNo }).IsUnique().HasDatabaseName("ux_product_batches_batch_no");
        b.HasIndex(x => new { x.TenantId, x.ExpiryDate }).HasFilter("expiry_date IS NOT NULL").HasDatabaseName("ix_product_batches_expiry");
        b.Property(x => x.BatchNo).HasMaxLength(ProductBatch.BatchNoMaxLength);
        b.Property(x => x.Mrp).HasPrecision(18, 4);
        b.Property(x => x.UnitCost).HasPrecision(18, 4);
        b.HasOne<Product>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ProductId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class StockBalanceConfiguration : IEntityTypeConfiguration<StockBalance>
{
    public void Configure(EntityTypeBuilder<StockBalance> b)
    {
        b.ToTable("stock_balances", Schemas.Inventory, t => t.HasCheckConstraint("ck_stock_balances_reserved", "qty_reserved >= 0"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.TenantId, x.WarehouseId, x.ProductId, x.BatchId }).IsUnique().AreNullsDistinct(false)
            .HasDatabaseName("ux_stock_balances_position");
        b.HasIndex(x => new { x.TenantId, x.ProductId }).HasDatabaseName("ix_stock_balances_product");
        b.Property(x => x.QtyOnHand).HasPrecision(18, 3).HasDefaultValue(0m);
        b.Property(x => x.QtyReserved).HasPrecision(18, 3).HasDefaultValue(0m);
        b.Property(x => x.AvgUnitCost).HasPrecision(18, 4).HasDefaultValue(0m);
        b.Ignore(x => x.Available);
        b.HasOne<Warehouse>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.WarehouseId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Product>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ProductId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ProductBatch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BatchId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class StockTransactionConfiguration : IEntityTypeConfiguration<StockTransaction>
{
    public void Configure(EntityTypeBuilder<StockTransaction> b)
    {
        var types = string.Join(",", StockNames.AllTxnTypes.Select(t => $"'{t}'"));
        b.ToTable("stock_transactions", Schemas.Inventory, t =>
        {
            t.HasCheckConstraint("ck_stock_transactions_type", $"txn_type IN ({types})");
            t.HasCheckConstraint("ck_stock_transactions_quantity", "quantity <> 0");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.ProductId, x.WarehouseId, x.OccurredAt }).HasDatabaseName("ix_stock_txn_product_time");
        b.HasIndex(x => new { x.TenantId, x.ReferenceType, x.ReferenceId }).HasDatabaseName("ix_stock_txn_reference");
        b.HasIndex(x => new { x.TenantId, x.OccurredAt }).HasDatabaseName("ix_stock_txn_time");
        b.Property(x => x.TxnType).HasMaxLength(30).HasConversion(v => StockNames.Of(v), v => StockValueMaps.TxnTypeFromDb(v));
        b.Property(x => x.Quantity).HasPrecision(18, 3);
        b.Property(x => x.EnteredQuantity).HasPrecision(18, 3);
        b.Property(x => x.ConversionFactor).HasPrecision(18, 6);
        b.Property(x => x.UnitCost).HasPrecision(18, 4);
        b.Property(x => x.TotalCost).HasPrecision(18, 2);
        b.Property(x => x.BalanceAfter).HasPrecision(18, 3);
        b.Property(x => x.ReferenceType).HasMaxLength(30);
        b.Property(x => x.ReferenceNo).HasMaxLength(30);
        b.Property(x => x.Reason).HasMaxLength(200);
        b.HasOne<Warehouse>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.WarehouseId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Product>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ProductId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ProductBatch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BatchId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<UnitOfMeasure>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.EnteredUnitId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StockTransaction>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ReversalOfId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);

        // One reversal per movement: cancelling a document twice cannot reverse it twice.
        b.HasIndex(x => new { x.TenantId, x.ReversalOfId }).IsUnique().HasFilter("reversal_of_id IS NOT NULL")
            .HasDatabaseName("ux_stock_txn_reversal");
    }
}

internal sealed class StockAdjustmentConfiguration : IEntityTypeConfiguration<StockAdjustment>
{
    public void Configure(EntityTypeBuilder<StockAdjustment> b)
    {
        var types = string.Join(",", StockNames.AllAdjustmentTypes.Select(t => $"'{t}'"));
        b.ToTable("stock_adjustments", Schemas.Inventory, t =>
        {
            t.HasCheckConstraint("ck_stock_adjustments_type", $"adjustment_type IN ({types})");
            t.HasCheckConstraint("ck_stock_adjustments_status", "status IN ('draft','posted','cancelled')");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.AdjustmentNo }).IsUnique().HasDatabaseName("ux_stock_adjustments_no");
        b.HasIndex(x => new { x.TenantId, x.RequestId }).IsUnique().HasFilter("request_id IS NOT NULL")
            .HasDatabaseName("ux_stock_adjustments_request");
        b.HasIndex(x => new { x.TenantId, x.AdjustmentDate }).HasDatabaseName("ix_stock_adjustments_date");
        b.Property(x => x.AdjustmentNo).HasMaxLength(20);
        b.Property(x => x.Type).HasColumnName("adjustment_type").HasMaxLength(20)
            .HasConversion(v => StockNames.Of(v), v => StockValueMaps.AdjustmentTypeFromDb(v));
        b.Property(x => x.Status).HasMaxLength(10).HasConversion(v => StockNames.Of(v), v => StockValueMaps.AdjustmentStatusFromDb(v));
        b.Property(x => x.Reason).HasMaxLength(StockAdjustment.ReasonMaxLength);
        b.Property(x => x.CancelReason).HasMaxLength(StockAdjustment.ReasonMaxLength);
        b.Property(x => x.Version).IsRowVersion();
        b.HasOne<Warehouse>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.WarehouseId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Category>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.CategoryId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasMany(x => x.Items).WithOne()
            .HasForeignKey(x => new { x.TenantId, x.AdjustmentId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.Navigation(x => x.Items).HasField("_items").UsePropertyAccessMode(PropertyAccessMode.Field);
    }
}

internal sealed class StockAdjustmentItemConfiguration : IEntityTypeConfiguration<StockAdjustmentItem>
{
    public void Configure(EntityTypeBuilder<StockAdjustmentItem> b)
    {
        b.ToTable("stock_adjustment_items", Schemas.Inventory, t =>
            t.HasCheckConstraint("ck_stock_adjustment_items_counted", "counted_qty IS NULL OR counted_qty >= 0"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.TenantId, x.AdjustmentId, x.LineNo }).IsUnique().HasDatabaseName("ux_stock_adjustment_items_line");
        b.HasIndex(x => new { x.TenantId, x.AdjustmentId, x.ProductId, x.BatchId }).HasDatabaseName("ix_stock_adjustment_items_product");
        b.Property(x => x.EnteredQuantity).HasPrecision(18, 3);
        b.Property(x => x.ConversionFactor).HasPrecision(18, 6).HasDefaultValue(1m);
        b.Property(x => x.SystemQty).HasPrecision(18, 3);
        b.Property(x => x.CountedQty).HasPrecision(18, 3);
        b.Property(x => x.Quantity).HasPrecision(18, 3);
        b.Property(x => x.UnitCost).HasPrecision(18, 4);
        b.Ignore(x => x.Variance);
        b.HasOne<Product>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ProductId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ProductBatch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BatchId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<UnitOfMeasure>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.EnteredUnitId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class DocumentSequenceConfiguration : IEntityTypeConfiguration<DocumentSequence>
{
    public void Configure(EntityTypeBuilder<DocumentSequence> b)
    {
        b.ToTable("document_sequences", Schemas.Sys, t =>
        {
            t.HasCheckConstraint("ck_document_sequences_next", "next_number > 0");
            t.HasCheckConstraint("ck_document_sequences_padding", "padding BETWEEN 1 AND 10");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.TenantId, x.BranchId, x.DeviceId, x.DocumentType, x.FiscalYear }).IsUnique().AreNullsDistinct(false)
            .HasDatabaseName("ux_document_sequences_series");
        b.Property(x => x.DocumentType).HasMaxLength(30);
        b.Property(x => x.Prefix).HasMaxLength(12);
        b.Property(x => x.NextNumber).HasDefaultValue(1L);
        b.Property(x => x.Padding).HasDefaultValue((short)4);

        // device_id gets its foreign key when org.devices arrives (Phase 9).
        b.HasOne<Branch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BranchId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }
}
