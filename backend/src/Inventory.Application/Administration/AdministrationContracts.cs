using Inventory.Shared.Paging;
using Inventory.Shared.Results;

namespace Inventory.Application.Administration;

public sealed record UserSummary(
    Guid Id,
    string FullName,
    string UserName,
    string? Email,
    bool IsActive,
    bool MustChangePassword,
    bool IsLockedOut,
    IReadOnlyList<string> Roles,
    DateTimeOffset? LastLoginAt,
    Guid? PhotoId = null);

public sealed record PermissionOverrideView(string Code, bool IsGranted);

public sealed record UserDetail(
    Guid Id,
    string FullName,
    string UserName,
    string? Email,
    string? Phone,
    bool IsActive,
    bool MustChangePassword,
    bool IsLockedOut,
    Guid? DefaultBranchId,
    IReadOnlyList<string> Roles,
    IReadOnlyList<PermissionOverrideView> Overrides,
    IReadOnlyList<Guid> BranchIds,
    IReadOnlyList<string> EffectivePermissions,
    DateTimeOffset? LastLoginAt,
    DateTimeOffset CreatedAt,
    Guid? PhotoId = null);

public sealed record CreateUserRequest(
    string FullName,
    string UserName,
    string? Email,
    string? Phone,
    string TemporaryPassword,
    IReadOnlyList<string> Roles,
    IReadOnlyList<Guid>? BranchIds);

public sealed record UpdateUserRequest(string FullName, string? Email, string? Phone, Guid? DefaultBranchId);

public sealed record SetRolesRequest(IReadOnlyList<string> Roles);

public sealed record SetOverridesRequest(IReadOnlyList<PermissionOverrideView> Overrides);

public sealed record SetBranchesRequest(IReadOnlyList<Guid> BranchIds);

public sealed record ResetPasswordRequest(string TemporaryPassword);

public sealed record UserListQuery(string? Search, bool? IsActive, int? Page, int? PageSize);

public sealed record RoleView(string Code, string Name, string? Description, bool IsSystem, IReadOnlyList<string> Permissions);

public sealed record PermissionView(string Code, string? FeatureCode, string? Description, bool FeatureEnabled);

public sealed record LoginHistoryItem(DateTimeOffset OccurredAt, bool Succeeded, string? FailureReason, string? ClientType, string? IpAddress, string? UserAgent);

/// <summary>
/// User and role administration inside the current tenant (Tenant Admin). Every change is audited with old and new
/// values and obeys the escalation rules (docs/design/03 §3.2). Users of another tenant are "not found".
/// </summary>
public interface IUserAdminService
{
    Task<PagedResult<UserSummary>> ListAsync(UserListQuery query, CancellationToken cancellationToken);

    Task<Result<UserDetail>> GetAsync(Guid userId, CancellationToken cancellationToken);

    Task<Result<UserDetail>> CreateAsync(CreateUserRequest request, CancellationToken cancellationToken);

    Task<Result<UserDetail>> UpdateAsync(Guid userId, UpdateUserRequest request, CancellationToken cancellationToken);

    Task<Result<UserDetail>> SetActiveAsync(Guid userId, bool isActive, CancellationToken cancellationToken);

    Task<Result<UserDetail>> SetRolesAsync(Guid userId, SetRolesRequest request, CancellationToken cancellationToken);

    Task<Result<UserDetail>> SetOverridesAsync(Guid userId, SetOverridesRequest request, CancellationToken cancellationToken);

    Task<Result<UserDetail>> SetBranchesAsync(Guid userId, SetBranchesRequest request, CancellationToken cancellationToken);

    /// <summary>Sets a temporary password, forces a change at next sign-in and ends the user's sessions.</summary>
    Task<Result> ResetPasswordAsync(Guid userId, ResetPasswordRequest request, CancellationToken cancellationToken);

    Task<Result> UnlockAsync(Guid userId, CancellationToken cancellationToken);

    Task<Result<PagedResult<LoginHistoryItem>>> GetLoginHistoryAsync(Guid userId, PageRequest page, CancellationToken cancellationToken);

    Task<IReadOnlyList<RoleView>> ListRolesAsync(CancellationToken cancellationToken);

    Task<IReadOnlyList<PermissionView>> ListPermissionsAsync(CancellationToken cancellationToken);
}
