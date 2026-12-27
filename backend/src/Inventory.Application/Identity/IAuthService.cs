using Inventory.Shared.Results;

namespace Inventory.Application.Identity;

/// <summary>Which client signs in. Web keeps the refresh token in an HttpOnly cookie, mobile in secure storage.</summary>
public enum ClientType
{
    Web,
    Mobile,
}

/// <summary>Restrictions carried by a token that may only do one thing until the user completes a step.</summary>
public enum TokenLimit
{
    None,

    /// <summary>The user must change a temporary password; only change-password, logout and /me work.</summary>
    PasswordChange,

    /// <summary>A Super Admin without two-factor must enrol before anything else; only the 2FA setup endpoints work.</summary>
    TwoFactorSetup,
}

/// <summary>A sign-in. With two-factor on, either <see cref="TwoFactorCode"/> (authenticator) or <see cref="BackupCode"/> (one-time, for a lost phone).</summary>
public sealed record LoginRequest(string UserName, string Password, string? TwoFactorCode, ClientType ClientType, Guid? DeviceId = null, string? BackupCode = null);

/// <summary>Result of a sign-in or refresh. <see cref="RefreshToken"/> is the raw token; the API puts it in a cookie for web.</summary>
public sealed record AuthTokens(
    string AccessToken,
    DateTimeOffset AccessTokenExpiresAt,
    string? RefreshToken,
    DateTimeOffset? RefreshTokenExpiresAt,
    TokenLimit Limit,
    AuthenticatedUser User);

public sealed record AuthenticatedUser(Guid Id, string FullName, string UserName, Guid? TenantId, bool IsPlatformAdmin);

public sealed record SessionInfo(
    Guid SessionId,
    string ClientType,
    string? IpAddress,
    string? UserAgent,
    DateTimeOffset StartedAt,
    DateTimeOffset? LastUsedAt,
    DateTimeOffset ExpiresAt,
    bool IsCurrent);

public sealed record TwoFactorSetup(string SharedKey, string AuthenticatorUri);

/// <summary>The signed-in user's two-factor state: on or off, and how many unused backup codes are left.</summary>
public sealed record TwoFactorStatus(bool Enabled, int BackupCodesLeft);

/// <summary>New backup codes. They are shown this once: only their hashes are kept.</summary>
public sealed record BackupCodeList(IReadOnlyList<string> Codes);

/// <summary>Sign-in, token refresh and session management (docs/design/03 §2).</summary>
public interface IAuthService
{
    Task<Result<AuthTokens>> LoginAsync(LoginRequest request, CancellationToken cancellationToken);

    /// <summary>Rotates <paramref name="refreshToken"/>. Reuse of a rotated token revokes the whole session family.</summary>
    Task<Result<AuthTokens>> RefreshAsync(string refreshToken, ClientType clientType, CancellationToken cancellationToken);

    /// <summary>Ends the current session (all its refresh tokens).</summary>
    Task<Result> LogoutAsync(CancellationToken cancellationToken);

    Task<Result<IReadOnlyList<SessionInfo>>> ListSessionsAsync(Guid userId, CancellationToken cancellationToken);

    /// <summary>Ends one session of <paramref name="userId"/>; Tenant Admins may do this for their staff.</summary>
    Task<Result> RevokeSessionAsync(Guid userId, Guid sessionId, CancellationToken cancellationToken);

    /// <summary>Ends every session of <paramref name="userId"/>.</summary>
    Task<Result> RevokeAllSessionsAsync(Guid userId, string reason, CancellationToken cancellationToken);

    /// <summary>Changes the current user's password, ends all other sessions, and returns fresh tokens for this one.</summary>
    Task<Result<AuthTokens>> ChangePasswordAsync(string currentPassword, string newPassword, ClientType clientType, CancellationToken cancellationToken);

    Task<Result<TwoFactorSetup>> BeginTwoFactorSetupAsync(CancellationToken cancellationToken);

    /// <summary>Verifies the first code, turns on two-factor, and returns full tokens.</summary>
    Task<Result<AuthTokens>> EnableTwoFactorAsync(string code, ClientType clientType, CancellationToken cancellationToken);

    /// <summary>
    /// Turns two-factor off: the password and a current code (authenticator or backup) prove it is them. The key and
    /// backup codes are deleted. Optional for everyone, the Super Admin included.
    /// </summary>
    Task<Result> DisableTwoFactorAsync(string password, string? code, string? backupCode, CancellationToken cancellationToken);

    /// <summary>Two-factor on or off and the number of unused backup codes.</summary>
    Task<Result<TwoFactorStatus>> GetTwoFactorStatusAsync(CancellationToken cancellationToken);

    /// <summary>Makes new backup codes (the old ones stop working). Needs two-factor on and the current password.</summary>
    Task<Result<BackupCodeList>> CreateBackupCodesAsync(string password, CancellationToken cancellationToken);

    /// <summary>Starts moving two-factor to a new phone: a new key for it. The old phone keeps working until the move is finished.</summary>
    Task<Result<TwoFactorSetup>> BeginAuthenticatorMoveAsync(string password, CancellationToken cancellationToken);

    /// <summary>Finishes the move with a code from the new phone. The old phone's codes stop working and every other session ends.</summary>
    Task<Result<AuthTokens>> FinishAuthenticatorMoveAsync(string code, ClientType clientType, CancellationToken cancellationToken);
}
