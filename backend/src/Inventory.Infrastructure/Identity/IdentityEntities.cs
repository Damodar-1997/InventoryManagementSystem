using System.Net;
using Inventory.Domain.Common;
using Microsoft.AspNetCore.Identity;

namespace Inventory.Infrastructure.Identity;

/// <summary>
/// A login account (identity.users), mapped onto ASP.NET Core Identity. <see cref="TenantId"/> null = platform user
/// (Super Admin). In v1 a user belongs to exactly one tenant; the user name is globally unique.
/// </summary>
public sealed class AppUser : IdentityUser<Guid>
{
    public Guid? TenantId { get; set; }

    public string FullName { get; set; } = null!;

    public bool IsActive { get; set; } = true;

    public bool MustChangePassword { get; set; }

    public DateTimeOffset? LastLoginAt { get; set; }

    public Guid? DefaultBranchId { get; set; }

    /// <summary>The user's profile picture (a file of the user's tenant); null for none.</summary>
    public Guid? PhotoFileId { get; set; }

    /// <summary>The language the user chose for the screens: en, te (Telugu) or hi (Hindi). Null = English.</summary>
    public string? Language { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public Guid? CreatedBy { get; set; }

    public DateTimeOffset? UpdatedAt { get; set; }

    public Guid? UpdatedBy { get; set; }
}

/// <summary>
/// A role (identity.roles). <see cref="TenantId"/> null = platform role (SUPER_ADMIN). Each tenant has its own copy
/// of the system roles, unique by (tenant, code).
/// </summary>
public sealed class AppRole : IdentityRole<Guid>
{
    public Guid? TenantId { get; set; }

    public string Code { get; set; } = null!;

    public bool IsSystem { get; set; }

    /// <summary>What the role is for. Built-in roles take theirs from <c>SystemRoles</c>; a business's own roles keep it here.</summary>
    public string? Description { get; set; }

    /// <summary>
    /// Set when a business's own role is deleted. The row stays (audit entries name it), but the role is hidden and can
    /// no longer be given. Only a role no user has can be deleted.
    /// </summary>
    public DateTimeOffset? ArchivedAt { get; set; }
}

/// <summary>A permission code (identity.permissions), synced from the domain catalogue at startup.</summary>
public sealed class Permission
{
    public Guid Id { get; set; }

    public string Code { get; set; } = null!;

    /// <summary>Null = not tied to a feature (administration). The design had NOT NULL; see ADR 0004.</summary>
    public Guid? FeatureId { get; set; }

    public string? Description { get; set; }

    public bool IsPlatform { get; set; }
}

public sealed class RolePermission
{
    public Guid RoleId { get; set; }

    public Guid PermissionId { get; set; }
}

/// <summary>Per-user override (identity.user_permissions). <see cref="IsGranted"/> false is an explicit deny.</summary>
public sealed class UserPermission
{
    public Guid UserId { get; set; }

    public Guid PermissionId { get; set; }

    public bool IsGranted { get; set; }

    public Guid? GrantedBy { get; set; }

    public DateTimeOffset GrantedAt { get; set; }
}

/// <summary>Branches a non-owner user may work in (identity.user_branches). Tenant-owned, under RLS.</summary>
public sealed class UserBranch : ITenantOwned
{
    public Guid TenantId { get; set; }

    public Guid UserId { get; set; }

    public Guid BranchId { get; set; }
}

/// <summary>
/// A refresh token (identity.refresh_tokens). Only the SHA-256 hash is stored. Every use rotates it; presenting an
/// already-rotated token revokes the whole family (theft detection).
/// </summary>
public sealed class RefreshToken
{
    public Guid Id { get; set; }

    public Guid UserId { get; set; }

    public Guid? TenantId { get; set; }

    /// <summary>One sign-in = one session; rotation keeps the session id.</summary>
    public Guid SessionId { get; set; }

    public Guid FamilyId { get; set; }

    public byte[] TokenHash { get; set; } = null!;

    /// <summary>"web" or "mobile".</summary>
    public string ClientType { get; set; } = null!;

    public Guid? DeviceId { get; set; }

    public IPAddress? IpAddress { get; set; }

    public string? UserAgent { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>Sliding expiry of this token.</summary>
    public DateTimeOffset ExpiresAt { get; set; }

    /// <summary>Absolute end of the session, carried across rotations. Not in the original design; see ADR 0004.</summary>
    public DateTimeOffset SessionExpiresAt { get; set; }

    public DateTimeOffset? LastUsedAt { get; set; }

    public DateTimeOffset? RevokedAt { get; set; }

    public string? RevokedReason { get; set; }

    public Guid? ReplacedById { get; set; }
}

/// <summary>One sign-in attempt (identity.login_history).</summary>
public sealed class LoginHistory
{
    public Guid Id { get; set; }

    /// <summary>Null when the identifier matched no user.</summary>
    public Guid? UserId { get; set; }

    public Guid? TenantId { get; set; }

    public string LoginIdentifier { get; set; } = null!;

    public bool Succeeded { get; set; }

    public string? FailureReason { get; set; }

    public string? ClientType { get; set; }

    public IPAddress? IpAddress { get; set; }

    public string? UserAgent { get; set; }

    public DateTimeOffset OccurredAt { get; set; }
}
