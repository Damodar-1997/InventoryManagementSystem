using Inventory.Domain.Files;
using Inventory.Domain.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Inventory.Infrastructure.Persistence.Configurations;

internal sealed class TenantConfiguration : IEntityTypeConfiguration<Tenant>
{
    public void Configure(EntityTypeBuilder<Tenant> b)
    {
        b.ToTable("tenants", Schemas.Platform, t =>
        {
            t.HasCheckConstraint("ck_tenants_status", "status IN ('pending','active','suspended','deactivated')");
            t.HasCheckConstraint("ck_tenants_gst_scheme", "gst_scheme IN ('regular','composition','unregistered')");
            t.HasCheckConstraint("ck_tenants_fiscal_year_start_month", "fiscal_year_start_month BETWEEN 1 AND 12");
            t.HasCheckConstraint("ck_tenants_business_type", "business_type IN ('general','grocery','food','electrical')");
        });
        b.Property(x => x.BusinessType).HasMaxLength(20).HasDefaultValue(BusinessTypes.General);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.Code).HasMaxLength(30);
        b.HasIndex(x => x.Code).IsUnique().HasDatabaseName("ux_tenants_code");
        b.Property(x => x.LegalName).HasMaxLength(200);
        b.Property(x => x.DisplayName).HasMaxLength(200);
        b.Property(x => x.Status).HasMaxLength(20).HasConversion(v => TenantLifecycle.ToDbValue(v), v => TenantLifecycle.FromDbValue(v));
        b.Property(x => x.GstScheme).HasMaxLength(20).HasConversion(v => ValueMaps.ToDb(v), v => ValueMaps.GstSchemeFromDb(v));
        b.Property(x => x.Gstin).HasMaxLength(15);
        b.Property(x => x.Pan).HasMaxLength(10);
        b.Property(x => x.StateCode).HasMaxLength(2).IsFixedLength();
        b.Property(x => x.AddressLine1).HasMaxLength(200);
        b.Property(x => x.AddressLine2).HasMaxLength(200);
        b.Property(x => x.City).HasMaxLength(100);
        // The logo must be a file of the same tenant.
        b.HasOne<FileAttachment>().WithMany()
            .HasForeignKey(x => new { x.Id, x.LogoFileId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.Property(x => x.PostalCode).HasMaxLength(10);
        b.Property(x => x.Phone).HasMaxLength(20);
        b.Property(x => x.Email).HasMaxLength(256);
        b.Property(x => x.TimeZone).HasMaxLength(50);
        b.Property(x => x.CurrencyCode).HasMaxLength(3).IsFixedLength();
        b.Property(x => x.ContextVersion).HasDefaultValue(1L);
        b.Property<uint>("RowVersion").IsRowVersion();
        b.HasOne<Domain.Features.FeaturePlan>().WithMany().HasForeignKey(x => x.PlanId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class TenantSettingConfiguration : IEntityTypeConfiguration<TenantSetting>
{
    public void Configure(EntityTypeBuilder<TenantSetting> b)
    {
        b.ToTable("tenant_settings", Schemas.Platform);
        b.HasKey(x => new { x.TenantId, x.Key });
        b.Property(x => x.Key).HasColumnName("setting_key").HasMaxLength(100);
        b.Property(x => x.Value).HasColumnType("jsonb");
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class BranchConfiguration : IEntityTypeConfiguration<Branch>
{
    public void Configure(EntityTypeBuilder<Branch> b)
    {
        b.ToTable("branches", Schemas.Org);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.Code }).IsUnique();
        b.HasIndex(x => x.TenantId).IsUnique().HasFilter("is_default").HasDatabaseName("ux_branches_one_default");
        b.Property(x => x.Code).HasMaxLength(20);
        b.Property(x => x.Name).HasMaxLength(150);
        b.Property(x => x.Gstin).HasMaxLength(15);
        b.Property(x => x.StateCode).HasMaxLength(2).IsFixedLength();
        b.Property(x => x.AddressLine1).HasMaxLength(200);
        b.Property(x => x.AddressLine2).HasMaxLength(200);
        b.Property(x => x.City).HasMaxLength(100);
        b.Property(x => x.PostalCode).HasMaxLength(10);
        b.Property(x => x.Phone).HasMaxLength(20);
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class WarehouseConfiguration : IEntityTypeConfiguration<Warehouse>
{
    public void Configure(EntityTypeBuilder<Warehouse> b)
    {
        b.ToTable("warehouses", Schemas.Org);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.Code }).IsUnique();
        b.HasIndex(x => new { x.TenantId, x.BranchId }).IsUnique().HasFilter("is_default").HasDatabaseName("ux_warehouses_one_default_per_branch");
        b.Property(x => x.Code).HasMaxLength(20);
        b.Property(x => x.Name).HasMaxLength(150);

        // Layer 3 of tenant isolation: composite FK, so a warehouse can't point at another tenant's branch.
        b.HasOne<Branch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BranchId })
            .HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}
