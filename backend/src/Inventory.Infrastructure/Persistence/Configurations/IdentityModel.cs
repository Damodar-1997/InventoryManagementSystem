using Inventory.Domain.Files;
using Inventory.Domain.Features;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Identity;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Persistence.Configurations;

/// <summary>Maps ASP.NET Core Identity and the RBAC tables onto the <c>identity</c> schema (docs/design/02).</summary>
internal static class IdentityModel
{
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<AppUser>(b =>
        {
            b.ToTable("users", Schemas.Identity);
            b.Property(x => x.Id).ValueGeneratedNever();
            b.Property(x => x.FullName).HasMaxLength(150);
            b.Property(x => x.UserName).HasMaxLength(256).IsRequired();
            b.Property(x => x.NormalizedUserName).HasMaxLength(256).IsRequired();
            b.Property(x => x.Email).HasMaxLength(256);
            b.Property(x => x.NormalizedEmail).HasMaxLength(256);
            b.Property(x => x.PhoneNumber).HasMaxLength(20);
            b.Property(x => x.Language).HasMaxLength(5);

            // Identity's default non-unique email index becomes the design's partial unique index.
            var emailIndex = b.Metadata.GetIndexes().Single(i => i.Properties.Single().Name == nameof(AppUser.NormalizedEmail));
            b.Metadata.RemoveIndex(emailIndex);
            b.HasIndex(x => x.NormalizedEmail).IsUnique().HasFilter("normalized_email IS NOT NULL").HasDatabaseName("ux_users_email");
            b.HasIndex(x => x.NormalizedUserName).IsUnique().HasDatabaseName("ux_users_normalized_user_name");
            b.HasIndex(x => x.TenantId).HasDatabaseName("ix_users_tenant");
            // The profile picture must be a file of the user's own tenant.
            b.HasOne<FileAttachment>().WithMany()
                .HasForeignKey(x => new { x.TenantId, x.PhotoFileId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);

            // UNIQUE (tenant_id, id) lets tenant tables reference users with a composite FK (added in SQL: tenant_id is nullable).
            b.HasIndex(x => new { x.TenantId, x.Id }).IsUnique().HasDatabaseName("ux_users_tenant_id");
            b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<AppRole>(b =>
        {
            b.ToTable("roles", Schemas.Identity);
            b.Property(x => x.Id).ValueGeneratedNever();
            b.Property(x => x.Code).HasMaxLength(50);
            b.Property(x => x.Name).HasMaxLength(100).IsRequired();
            b.Property(x => x.NormalizedName).HasMaxLength(150).IsRequired();
            b.Property(x => x.Description).HasMaxLength(300);

            // Every tenant has a "MANAGER" role, so role names are unique per tenant, not globally.
            var nameIndex = b.Metadata.GetIndexes().Single(i => i.Properties.Single().Name == nameof(AppRole.NormalizedName));
            b.Metadata.RemoveIndex(nameIndex);
            b.HasIndex(x => new { x.TenantId, x.Code }).IsUnique().AreNullsDistinct(false).HasDatabaseName("ux_roles_code");
            b.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<IdentityUserRole<Guid>>(b =>
        {
            b.ToTable("user_roles", Schemas.Identity);
            b.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            b.HasOne<AppRole>().WithMany().HasForeignKey(x => x.RoleId).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<IdentityUserClaim<Guid>>().ToTable("user_claims", Schemas.Identity);
        builder.Entity<IdentityUserLogin<Guid>>().ToTable("user_logins", Schemas.Identity);
        builder.Entity<IdentityUserToken<Guid>>().ToTable("user_tokens", Schemas.Identity);
        builder.Entity<IdentityRoleClaim<Guid>>().ToTable("role_claims", Schemas.Identity);

        builder.Entity<Permission>(b =>
        {
            b.ToTable("permissions", Schemas.Identity);
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).ValueGeneratedNever();
            b.Property(x => x.Code).HasMaxLength(100);
            b.HasIndex(x => x.Code).IsUnique();
            b.HasOne<Feature>().WithMany().HasForeignKey(x => x.FeatureId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<RolePermission>(b =>
        {
            b.ToTable("role_permissions", Schemas.Identity);
            b.HasKey(x => new { x.RoleId, x.PermissionId });
            b.HasOne<AppRole>().WithMany().HasForeignKey(x => x.RoleId).OnDelete(DeleteBehavior.Cascade);
            b.HasOne<Permission>().WithMany().HasForeignKey(x => x.PermissionId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<UserPermission>(b =>
        {
            b.ToTable("user_permissions", Schemas.Identity);
            b.HasKey(x => new { x.UserId, x.PermissionId });
            b.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            b.HasOne<Permission>().WithMany().HasForeignKey(x => x.PermissionId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<UserBranch>(b =>
        {
            b.ToTable("user_branches", Schemas.Identity);
            b.HasKey(x => new { x.UserId, x.BranchId });
            b.HasOne<Branch>().WithMany()
                .HasForeignKey(x => new { x.TenantId, x.BranchId })
                .HasPrincipalKey(x => new { x.TenantId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);

            // The composite FK (tenant_id, user_id) → users (tenant_id, id) is added in SQL (users.tenant_id is nullable).
            b.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<RefreshToken>(b =>
        {
            b.ToTable("refresh_tokens", Schemas.Identity, t =>
                t.HasCheckConstraint("ck_refresh_tokens_client_type", "client_type IN ('web','mobile')"));
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).ValueGeneratedNever();
            b.HasIndex(x => x.TokenHash).IsUnique();
            b.Property(x => x.ClientType).HasMaxLength(10);
            b.Property(x => x.IpAddress).HasColumnType("inet");
            b.Property(x => x.UserAgent).HasMaxLength(400);
            b.Property(x => x.RevokedReason).HasMaxLength(50);

            // Concurrency token (xmin): two refreshes racing on one token cannot both rotate it.
            b.Property<uint>("RowVersion").IsRowVersion();
            b.HasIndex(x => x.UserId).HasFilter("revoked_at IS NULL").HasDatabaseName("ix_refresh_tokens_user_active");
            b.HasIndex(x => x.SessionId).HasDatabaseName("ix_refresh_tokens_session");
            b.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<LoginHistory>(b =>
        {
            b.ToTable("login_history", Schemas.Identity);
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).ValueGeneratedNever();
            b.Property(x => x.LoginIdentifier).HasMaxLength(256);
            b.Property(x => x.FailureReason).HasMaxLength(50);
            b.Property(x => x.ClientType).HasMaxLength(10);
            b.Property(x => x.IpAddress).HasColumnType("inet");
            b.Property(x => x.UserAgent).HasMaxLength(400);
            b.HasIndex(x => new { x.UserId, x.OccurredAt }).IsDescending(false, true).HasDatabaseName("ix_login_history_user");
            b.HasIndex(x => new { x.TenantId, x.OccurredAt }).IsDescending(false, true).HasDatabaseName("ix_login_history_tenant");
            b.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        });
    }
}
