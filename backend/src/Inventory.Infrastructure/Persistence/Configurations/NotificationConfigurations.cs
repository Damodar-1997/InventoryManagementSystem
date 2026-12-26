using Inventory.Domain.Messaging;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Inventory.Infrastructure.Persistence.Configurations;

internal sealed class NotificationConfiguration : IEntityTypeConfiguration<Notification>
{
    public void Configure(EntityTypeBuilder<Notification> b)
    {
        b.ToTable("notifications", Schemas.Sys, t =>
        {
            t.HasCheckConstraint("ck_notifications_type", $"type IN ({Quoted(NotificationTypes.All)})");
            t.HasCheckConstraint("ck_notifications_severity", $"severity IN ({Quoted(NotificationSeverities.All)})");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.Type).HasMaxLength(30);
        b.Property(x => x.Severity).HasMaxLength(10);
        b.Property(x => x.Title).HasMaxLength(Notification.MaxTitle);
        b.Property(x => x.Body).HasMaxLength(Notification.MaxBody);
        b.Property(x => x.EntityType).HasMaxLength(50);
        b.Property(x => x.DedupeKey).HasMaxLength(200);
        b.HasIndex(x => new { x.TenantId, x.UserId, x.CreatedAt }).IsDescending(false, false, true).HasDatabaseName("ix_notifications_user_time");
        // The bell count: unread rows only.
        b.HasIndex(x => new { x.TenantId, x.UserId }).HasFilter("read_at IS NULL").HasDatabaseName("ix_notifications_unread");
        b.HasIndex(x => new { x.TenantId, x.UserId, x.DedupeKey }).HasFilter("read_at IS NULL AND dedupe_key IS NOT NULL").HasDatabaseName("ix_notifications_dedupe");
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
    }

    internal static string Quoted(IEnumerable<string> values) => string.Join(", ", values.Select(v => $"'{v}'"));
}

internal sealed class OutboundEmailConfiguration : IEntityTypeConfiguration<OutboundEmail>
{
    public void Configure(EntityTypeBuilder<OutboundEmail> b)
    {
        b.ToTable("outbound_emails", Schemas.Sys, t =>
        {
            t.HasCheckConstraint("ck_outbound_emails_status", $"status IN ({NotificationConfiguration.Quoted(OutboundEmailStatuses.All)})");
            t.HasCheckConstraint("ck_outbound_emails_attempts", "attempts >= 0");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.Kind).HasMaxLength(20);
        b.Property(x => x.ToAddress).HasMaxLength(320);
        b.Property(x => x.ToName).HasMaxLength(200);
        b.Property(x => x.Subject).HasMaxLength(300);
        b.Property(x => x.EntityType).HasMaxLength(50);
        b.Property(x => x.Status).HasMaxLength(10);
        b.Property(x => x.LastError).HasMaxLength(1000);
        // The worker's queue: pending rows by due time.
        b.HasIndex(x => x.NextAttemptAt).HasFilter("status = 'pending'").HasDatabaseName("ix_outbound_emails_due");
        b.HasIndex(x => new { x.TenantId, x.EntityType, x.EntityId }).HasDatabaseName("ix_outbound_emails_entity");
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class OutboundWhatsAppConfiguration : IEntityTypeConfiguration<OutboundWhatsApp>
{
    public void Configure(EntityTypeBuilder<OutboundWhatsApp> b)
    {
        b.ToTable("outbound_whatsapp", Schemas.Sys, t =>
        {
            t.HasCheckConstraint("ck_outbound_whatsapp_status", $"status IN ({NotificationConfiguration.Quoted(OutboundEmailStatuses.All)})");
            t.HasCheckConstraint("ck_outbound_whatsapp_kind", $"kind IN ({NotificationConfiguration.Quoted(OutboundWhatsApp.Kinds)})");
            t.HasCheckConstraint("ck_outbound_whatsapp_attempts", "attempts >= 0");
            t.HasCheckConstraint("ck_outbound_whatsapp_number", "to_number ~ '^91[6-9][0-9]{9}$'");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.Property(x => x.Kind).HasMaxLength(20);
        b.Property(x => x.ToNumber).HasMaxLength(12);
        b.Property(x => x.ToName).HasMaxLength(200);
        b.Property(x => x.TemplateName).HasMaxLength(512);
        b.Property(x => x.LanguageCode).HasMaxLength(15);
        b.Property(x => x.Parameters).HasColumnType("text[]");
        b.Property(x => x.EntityType).HasMaxLength(50);
        b.Property(x => x.Status).HasMaxLength(10);
        b.Property(x => x.LastError).HasMaxLength(1000);
        b.Property(x => x.ProviderMessageId).HasMaxLength(200);
        b.HasIndex(x => x.NextAttemptAt).HasFilter("status = 'pending'").HasDatabaseName("ix_outbound_whatsapp_due");
        b.HasIndex(x => new { x.TenantId, x.EntityType, x.EntityId }).HasDatabaseName("ix_outbound_whatsapp_entity");
        b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }
}
