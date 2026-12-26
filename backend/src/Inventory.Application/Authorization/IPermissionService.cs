using Inventory.Shared.Results;

namespace Inventory.Application.Authorization;

/// <summary>
/// Answers "can this person do this action?" (docs/design/03 §3). Effective permissions = role grants ∪ user grants −
/// user denies, filtered to the tenant's effective features. Platform permissions never apply to tenant users.
/// </summary>
public interface IPermissionService
{
    /// <summary>The current user's effective permissions; empty when nobody is signed in.</summary>
    Task<IReadOnlySet<string>> GetEffectiveAsync(CancellationToken cancellationToken);

    async Task<bool> HasAsync(string permissionCode, CancellationToken cancellationToken) =>
        (await GetEffectiveAsync(cancellationToken).ConfigureAwait(false)).Contains(permissionCode);

    /// <summary>403 <c>permission_denied</c> unless the current user holds the permission.</summary>
    async Task<Result> EnsureAsync(string permissionCode, CancellationToken cancellationToken) =>
        await HasAsync(permissionCode, cancellationToken).ConfigureAwait(false)
            ? Result.Success()
            : Error.Forbidden(ErrorCodes.PermissionDenied, "You do not have permission to do this.", new Dictionary<string, object?> { ["permission"] = permissionCode });

    /// <summary>Drops cached permissions of a platform user (tenant users are keyed by the tenant context version).</summary>
    void InvalidateUser(Guid userId);
}
