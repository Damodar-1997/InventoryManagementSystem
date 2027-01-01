using Inventory.Shared.Results;

namespace Inventory.Application.Identity;

/// <summary>The signed-in user. PhotoId is the profile picture's file id (it changes when the picture is replaced), or null.</summary>
/// <summary>Language: the screens' language the user chose (en, te, hi).</summary>
public sealed record MeUser(Guid Id, string FullName, string UserName, string? Email, bool IsPlatformAdmin, bool TwoFactorEnabled, Guid? PhotoId = null, int BackupCodesLeft = 0, string Language = "en");

/// <summary>The languages the screens come in.</summary>
public static class Languages
{
    public static IReadOnlyList<string> All { get; } = ["en", "te", "hi"];
}

/// <summary>
/// The signed-in user's business. LogoId is its logo's file id (it changes when the logo is replaced), or null.
/// BusinessType (ADR 0032) tells the clients which words to show.
/// </summary>
public sealed record MeTenant(Guid Id, string Code, string DisplayName, string LegalName, string GstScheme, string? StateCode, string CurrencyCode, string TimeZone, Guid? LogoId = null, string BusinessType = "general");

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

    /// <summary>Saves the language the signed-in user wants (en, te or hi), for the website and the phone.</summary>
    Task<Result> SetLanguageAsync(string? language, CancellationToken cancellationToken);
}
