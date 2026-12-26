using Inventory.Domain.Features;
using Inventory.Domain.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Inventory.Infrastructure.Persistence.Configurations;

internal sealed class FeatureConfiguration : IEntityTypeConfiguration<Feature>
{
    public void Configure(EntityTypeBuilder<Feature> b)
    {
        b.ToTable("features", Schemas.Platform);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.Code).HasColumnName("feature_code").HasMaxLength(50);
        b.HasIndex(x => x.Code).IsUnique();
        b.Property(x => x.Name).HasColumnName("feature_name").HasMaxLength(100);
        b.Property(x => x.Module).HasColumnName("module_name").HasMaxLength(50);
    }
}

internal sealed class FeatureDependencyConfiguration : IEntityTypeConfiguration<FeatureDependency>
{
    public void Configure(EntityTypeBuilder<FeatureDependency> b)
    {
        b.ToTable("feature_dependencies", Schemas.Platform, t =>
            t.HasCheckConstraint("ck_feature_dependencies_not_self", "feature_id <> required_feature_id"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.FeatureId, x.GroupNo, x.RequiredFeatureId }).IsUnique();
        b.HasOne<Feature>().WithMany().HasForeignKey(x => x.FeatureId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Feature>().WithMany().HasForeignKey(x => x.RequiredFeatureId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class FeaturePlanConfiguration : IEntityTypeConfiguration<FeaturePlan>
{
    public void Configure(EntityTypeBuilder<FeaturePlan> b)
    {
        b.ToTable("feature_plans", Schemas.Platform);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.Code).HasMaxLength(50);
        b.HasIndex(x => x.Code).IsUnique();
        b.Property(x => x.Name).HasColumnName("plan_name").HasMaxLength(100);
        b.HasIndex(x => x.IsDefault).IsUnique().HasFilter("is_default").HasDatabaseName("ux_feature_plans_one_default");
    }
}

internal sealed class PlanFeatureConfiguration : IEntityTypeConfiguration<PlanFeature>
{
    public void Configure(EntityTypeBuilder<PlanFeature> b)
    {
        b.ToTable("plan_features", Schemas.Platform);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.PlanId, x.FeatureId }).IsUnique();
        b.HasOne<FeaturePlan>().WithMany().HasForeignKey(x => x.PlanId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Feature>().WithMany().HasForeignKey(x => x.FeatureId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class TenantFeatureConfiguration : IEntityTypeConfiguration<TenantFeature>
{
    public void Configure(EntityTypeBuilder<TenantFeature> b)
    {
        b.ToTable("tenant_features", Schemas.Platform);
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.TenantId, x.FeatureId }).IsUnique();
        b.Property(x => x.Config).HasColumnType("jsonb");
        b.Property<uint>("RowVersion").IsRowVersion();
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Feature>().WithMany().HasForeignKey(x => x.FeatureId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class TenantFeatureHistoryConfiguration : IEntityTypeConfiguration<TenantFeatureHistory>
{
    public void Configure(EntityTypeBuilder<TenantFeatureHistory> b)
    {
        b.ToTable("tenant_feature_history", Schemas.Platform, t =>
            t.HasCheckConstraint("ck_tenant_feature_history_source", "change_source IN ('manual','plan','cascade','tenant_created')"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.ChangeSource).HasMaxLength(20).HasConversion(v => ValueMaps.ToDb(v), v => ValueMaps.ChangeSourceFromDb(v));
        b.HasIndex(x => new { x.TenantId, x.ModifiedAt }).IsDescending(false, true).HasDatabaseName("ix_tenant_feature_history_tenant");
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Feature>().WithMany().HasForeignKey(x => x.FeatureId).OnDelete(DeleteBehavior.Restrict);
    }
}
