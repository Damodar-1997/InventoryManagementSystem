using Inventory.Domain.Sync;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Inventory.Infrastructure.Persistence.Configurations;

internal sealed class DeviceConfiguration : IEntityTypeConfiguration<Device>
{
    public void Configure(EntityTypeBuilder<Device> b)
    {
        b.ToTable("devices", Schemas.Org, t =>
            t.HasCheckConstraint("ck_devices_platform", $"platform IN ({NotificationConfiguration.Quoted(DevicePlatforms.All)})"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.DeviceUid).HasMaxLength(Device.UidMaxLength);
        b.Property(x => x.Name).HasMaxLength(Device.NameMaxLength);
        b.Property(x => x.Platform).HasMaxLength(10);
        b.Property(x => x.AppVersion).HasMaxLength(Device.AppVersionMaxLength);
        b.Property(x => x.SeriesCode).HasMaxLength(Device.SeriesCodeMaxLength);
        b.Ignore(x => x.IsRevoked);
        b.HasIndex(x => new { x.TenantId, x.DeviceUid }).IsUnique().HasDatabaseName("ux_devices_uid");
        b.HasIndex(x => new { x.TenantId, x.SeriesCode }).IsUnique().HasDatabaseName("ux_devices_series");
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class SyncOperationConfiguration : IEntityTypeConfiguration<SyncOperation>
{
    public void Configure(EntityTypeBuilder<SyncOperation> b)
    {
        b.ToTable("sync_transactions", Schemas.Sys, t =>
        {
            t.HasCheckConstraint("ck_sync_transactions_status", $"status IN ({NotificationConfiguration.Quoted(SyncStatuses.All)})");
            t.HasCheckConstraint("ck_sync_transactions_operation", $"operation IN ({NotificationConfiguration.Quoted(SyncOperationTypes.All)})");
            t.HasCheckConstraint("ck_sync_transactions_resolution", $"resolution IS NULL OR resolution IN ({NotificationConfiguration.Quoted(SyncResolutions.All)})");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.Operation).HasMaxLength(40);
        b.Property(x => x.Payload).HasColumnType("jsonb");
        b.Property(x => x.Result).HasColumnType("jsonb");
        b.Property(x => x.Conflict).HasColumnType("jsonb");
        b.Property(x => x.ConflictType).HasMaxLength(30);
        b.Property(x => x.Status).HasMaxLength(12);
        b.Property(x => x.Resolution).HasMaxLength(30);
        b.Property(x => x.ResolutionNotes).HasMaxLength(SyncOperation.ResolutionNotesMaxLength);
        b.Property(x => x.Attempts).HasDefaultValue(1);
        b.Ignore(x => x.IsOpenConflict);
        b.HasIndex(x => new { x.TenantId, x.ClientTransactionId }).IsUnique().HasDatabaseName("ux_sync_transactions_client_txn");
        b.HasIndex(x => new { x.TenantId, x.Status }).HasFilter("status = 'conflict'").HasDatabaseName("ix_sync_transactions_open_conflicts");
        b.HasIndex(x => new { x.TenantId, x.DeviceId, x.DeviceSequence }).HasDatabaseName("ix_sync_transactions_device");
        b.HasIndex(x => new { x.TenantId, x.SubjectId }).HasFilter("subject_id IS NOT NULL").HasDatabaseName("ix_sync_transactions_subject");
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Device>().WithMany().HasForeignKey(x => x.DeviceId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
    }
}
