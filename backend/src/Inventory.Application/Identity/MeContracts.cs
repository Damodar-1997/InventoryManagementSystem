using Inventory.Shared.Results;

namespace Inventory.Application.Identity;

/// <summary>The signed-in user. PhotoId is the profile picture's file id (it changes when the picture is replaced), or null.</summary>
public sealed record MeUser(Guid Id, string FullName, string UserName, string? Email, bool IsPlatformAdmin, bool TwoFactorEnabled, Guid? PhotoId = null, int BackupCodesLeft = 0);

/// <summary>The signed-in user's business. LogoId is its logo's file id (it changes when the logo is replaced), or null.</summary>
public sealed record MeTenant(Guid Id, string Code, string DisplayName, string LegalName, string GstScheme, string? StateCode, string CurrencyCode, string TimeZone, Guid? LogoId = null);

public sealed record MeBranch(Guid Id, string Code, string Name, bool IsDefault);

/// <summary>
/// <c>GET /api/v1/me/context</c> (docs/design/03 §3.3): what the clients use to build menus and route guards.
/// The server repeats every check anyway. <see cref="ContextVersion"/> changes whenever features or permissions do.
/// </summary>
public sealed record MeContext(
    MeUser User,
    MeTenant? Tenant,
    IReadOnlyList<MeBranch> Branches,
    Guid? DefaultBranchId,
    IReadOnlyList<string> EnabledFeatures,
    IReadOnlyList<string> Permissions,
    long ContextVersion);

public interface IMeService
{
    Task<Result<MeContext>> GetContextAsync(CancellationToken cancellationToken);
}
