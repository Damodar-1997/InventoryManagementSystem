using System.Net;
using Inventory.Application.Abstractions;
using Inventory.Application.Features;
using Inventory.Domain.Authorization;
using Inventory.Infrastructure.Authorization;
using Inventory.Application.Identity;
using Inventory.Domain.Features;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Identity;

/// <summary>Session lifetimes (docs/design/03 §2.3). Section <c>Auth:Sessions</c>.</summary>
public sealed class SessionOptions
{
    public int WebSlidingDays { get; set; } = 7;

    public int WebAbsoluteDays { get; set; } = 30;

    public int MobileSlidingDays { get; set; } = 30;

    public int MobileAbsoluteDays { get; set; } = 90;

    /// <summary>Development only: sign everyone out each time the API starts (see <see cref="EndSessionsOnStartup"/>).</summary>
    public bool EndAllOnStartup { get; set; }
}

/// <inheritdoc cref="IAuthService"/>
internal sealed partial class AuthService(
    InventoryDbContext db,
    UserManager<AppUser> users,
    IUserStore<AppUser> userStore,
    AccessTokenFactory tokens,
    SessionOptions sessionOptions,
    ITenantContext context,
    IAuditTrail audit,
    ISessionCache sessionCache,
    ITenantAccessCache tenantAccess,
    IFeatureGate features,
    PermissionService permissions,
    IClock clock) : IAuthService
{
    private const string RotatedReason = "rotated";
    private const string AuthenticatorIssuer = "Inventory";

    public async Task<Result<AuthTokens>> LoginAsync(LoginRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var identifier = request.UserName.Trim();
        var normalized = users.NormalizeName(identifier);
        var normalizedEmail = users.NormalizeEmail(identifier);
        var user = await db.Users.FirstOrDefaultAsync(u => u.NormalizedUserName == normalized, cancellationToken).ConfigureAwait(false)
                   ?? await db.Users.FirstOrDefaultAsync(u => u.NormalizedEmail == normalizedEmail, cancellationToken).ConfigureAwait(false);

        if (user is null)
        {
            // Spend the same time as a real check, so response time doesn't reveal which user names exist.
            users.PasswordHasher.VerifyHashedPassword(new AppUser(), DummyHash.Value, request.Password);
            return await FailAsync(null, identifier, request.ClientType, "unknown_user", InvalidCredentials, cancellationToken).ConfigureAwait(false);
        }

        if (await users.IsLockedOutAsync(user).ConfigureAwait(false))
        {
            return await FailAsync(user, identifier, request.ClientType, "locked_out", LockedOut, cancellationToken).ConfigureAwait(false);
        }

        if (!await users.CheckPasswordAsync(user, request.Password).ConfigureAwait(false))
        {
            await users.AccessFailedAsync(user).ConfigureAwait(false);
            var lockedNow = await users.IsLockedOutAsync(user).ConfigureAwait(false);
            return await FailAsync(user, identifier, request.ClientType, "bad_password", lockedNow ? LockedOut : InvalidCredentials, cancellationToken).ConfigureAwait(false);
        }

        if (!user.IsActive)
        {
            return await FailAsync(user, identifier, request.ClientType, "user_inactive",
                new Error(ErrorCodes.UserInactive, "This account is deactivated. Contact your administrator.", ErrorType.Forbidden), cancellationToken).ConfigureAwait(false);
        }

        if (user.TenantId is { } tenantId && !await tenantAccess.IsActiveAsync(tenantId, cancellationToken).ConfigureAwait(false))
        {
            return await FailAsync(user, identifier, request.ClientType, "tenant_inactive",
                Error.Forbidden(ErrorCodes.TenantInactive, "This business account is not active. Contact support."), cancellationToken).ConfigureAwait(false);
        }

        var authMethods = "pwd";
        if (user.TwoFactorEnabled)
        {
            if (!string.IsNullOrWhiteSpace(request.BackupCode))
            {
                if (!await RedeemBackupCodeAsync(user, request.BackupCode, cancellationToken).ConfigureAwait(false))
                {
                    await users.AccessFailedAsync(user).ConfigureAwait(false);
                    return await FailAsync(user, identifier, request.ClientType, "bad_backup_code",
                        new Error(ErrorCodes.InvalidBackupCode, "The backup code is not valid or was already used.", ErrorType.Unauthorized), cancellationToken).ConfigureAwait(false);
                }

                authMethods = "pwd rec";
            }
            else
            {
                if (string.IsNullOrWhiteSpace(request.TwoFactorCode))
                {
                    return new Error(ErrorCodes.TwoFactorRequired, "Enter the code from your authenticator app.", ErrorType.Unauthorized);
                }

                var code = request.TwoFactorCode.Replace(" ", string.Empty, StringComparison.Ordinal);
                if (!await users.VerifyTwoFactorTokenAsync(user, TokenOptions.DefaultAuthenticatorProvider, code).ConfigureAwait(false))
                {
                    await users.AccessFailedAsync(user).ConfigureAwait(false);
                    return await FailAsync(user, identifier, request.ClientType, "bad_two_factor_code",
                        new Error(ErrorCodes.InvalidTwoFactorCode, "The authenticator code is not valid.", ErrorType.Unauthorized), cancellationToken).ConfigureAwait(false);
                }

                authMethods = "pwd otp";
            }
        }

        if (request.ClientType == ClientType.Mobile && !await MayUseMobileAppAsync(user, cancellationToken).ConfigureAwait(false))
        {
            return await FailAsync(user, identifier, request.ClientType, "mobile_not_allowed", MobileNotAllowed, cancellationToken).ConfigureAwait(false);
        }

        await users.ResetAccessFailedCountAsync(user).ConfigureAwait(false);
        var now = clock.UtcNow;
        user.LastLoginAt = now;
        RecordHistory(user, identifier, request.ClientType, succeeded: true, failureReason: null, now);
        audit.Record(AuditActions.LoginSucceeded, "user", user.Id, tenantId: user.TenantId, userId: user.Id);

        // A temporary password must be changed first: a short limited token only. Two-factor is optional for everyone,
        // the Super Admin included (ADR 0017): the owner of the app decides.
        var limit = user.MustChangePassword ? TokenLimit.PasswordChange : TokenLimit.None;

        var result = limit == TokenLimit.None
            ? StartSession(user, request.ClientType, request.DeviceId, authMethods, now)
            : LimitedTokens(user, authMethods, limit, request.ClientType, now);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return result;
    }

    public async Task<Result<AuthTokens>> RefreshAsync(string refreshToken, ClientType clientType, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            return InvalidRefresh;
        }

        var hash = RefreshTokenValue.Hash(refreshToken);
        var token = await db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == hash, cancellationToken).ConfigureAwait(false);
        var now = clock.UtcNow;
        if (token is null || token.ClientType != ToDb(clientType))
        {
            return InvalidRefresh;
        }

        if (token.RevokedAt is not null)
        {
            if (token.RevokedReason == RotatedReason)
            {
                // A rotated token came back: someone else holds a copy. End the whole family (docs/design/03 §2.3).
                await RevokeWhereAsync(t => t.FamilyId == token.FamilyId && t.RevokedAt == null, "reuse_detected", cancellationToken).ConfigureAwait(false);
                audit.Record(AuditActions.RefreshTokenReuse, "session", token.SessionId, tenantId: token.TenantId, userId: token.UserId);
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
                sessionCache.Invalidate(token.SessionId);
            }

            return InvalidRefresh;
        }

        if (token.ExpiresAt <= now || token.SessionExpiresAt <= now)
        {
            return InvalidRefresh;
        }

        var user = await db.Users.FirstAsync(u => u.Id == token.UserId, cancellationToken).ConfigureAwait(false);
        if (!user.IsActive || await users.IsLockedOutAsync(user).ConfigureAwait(false))
        {
            return InvalidRefresh;
        }

        if (user.TenantId is { } tenantId && !await tenantAccess.IsActiveAsync(tenantId, cancellationToken).ConfigureAwait(false))
        {
            return Error.Forbidden(ErrorCodes.TenantInactive, "This business account is not active. Contact support.");
        }

        if (clientType == ClientType.Mobile && !await MayUseMobileAppAsync(user, cancellationToken).ConfigureAwait(false))
        {
            return MobileNotAllowed;
        }

        var sliding = TimeSpan.FromDays(UsesWebSessionLength(user, clientType) ? sessionOptions.WebSlidingDays : sessionOptions.MobileSlidingDays);
        var (raw, next) = NewRefreshToken(user, token.SessionId, token.FamilyId, clientType, token.DeviceId, token.SessionExpiresAt, sliding, now);
        token.RevokedAt = now;
        token.RevokedReason = RotatedReason;
        token.ReplacedById = next.Id;
        token.LastUsedAt = now;
        db.RefreshTokens.Add(next);

        var (access, accessExpires) = tokens.Create(user, token.SessionId, "pwd", TokenLimit.None, now, clientType);
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            // Two refreshes raced with the same token; the other one won. Not theft, but this caller must sign in again.
            return InvalidRefresh;
        }

        return new AuthTokens(access, accessExpires, raw, next.ExpiresAt, TokenLimit.None, ToUser(user));
    }

    public async Task<Result> LogoutAsync(CancellationToken cancellationToken)
    {
        if (context.SessionId is not { } sessionId || context.UserId is not { } userId)
        {
            return Result.Success();
        }

        await RevokeWhereAsync(t => t.UserId == userId && t.SessionId == sessionId && t.RevokedAt == null, "logout", cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.Logout, "session", sessionId);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        sessionCache.Invalidate(sessionId);
        return Result.Success();
    }

    public async Task<Result<IReadOnlyList<SessionInfo>>> ListSessionsAsync(Guid userId, CancellationToken cancellationToken)
    {
        if (!await CanReachUserAsync(userId, cancellationToken).ConfigureAwait(false))
        {
            return Error.NotFound("User");
        }

        var now = clock.UtcNow;
        var rows = await db.RefreshTokens.AsNoTracking()
            .Where(t => t.UserId == userId && t.SessionExpiresAt > now)
            .OrderBy(t => t.CreatedAt)
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var sessions = rows
            .GroupBy(t => t.SessionId)
            .Select(g => (First: g.First(), Active: g.LastOrDefault(t => t.RevokedAt == null && t.ExpiresAt > now)))
            .Where(s => s.Active is not null)
            .Select(s => new SessionInfo(
                s.First.SessionId,
                s.Active!.ClientType,
                s.Active.IpAddress?.ToString(),
                s.Active.UserAgent,
                s.First.CreatedAt,
                s.Active.LastUsedAt ?? s.Active.CreatedAt,
                s.Active.SessionExpiresAt,
                s.First.SessionId == context.SessionId))
            .OrderByDescending(s => s.LastUsedAt)
            .ToList();
        return sessions;
    }

    public async Task<Result> RevokeSessionAsync(Guid userId, Guid sessionId, CancellationToken cancellationToken)
    {
        if (!await CanReachUserAsync(userId, cancellationToken).ConfigureAwait(false))
        {
            return Error.NotFound("User");
        }

        var count = await RevokeWhereAsync(t => t.UserId == userId && t.SessionId == sessionId && t.RevokedAt == null, "revoked", cancellationToken).ConfigureAwait(false);
        if (count == 0)
        {
            return Error.NotFound("Session");
        }

        audit.Record(AuditActions.SessionRevoked, "session", sessionId, newValues: new { userId });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        sessionCache.Invalidate(sessionId);
        return Result.Success();
    }

    public async Task<Result> RevokeAllSessionsAsync(Guid userId, string reason, CancellationToken cancellationToken)
    {
        if (!await CanReachUserAsync(userId, cancellationToken).ConfigureAwait(false))
        {
            return Error.NotFound("User");
        }

        var sessions = await db.RefreshTokens.Where(t => t.UserId == userId && t.RevokedAt == null).Select(t => t.SessionId).Distinct()
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        await RevokeWhereAsync(t => t.UserId == userId && t.RevokedAt == null, reason, cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.SessionRevoked, "user", userId, newValues: new { allSessions = true, reason });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        sessions.ForEach(sessionCache.Invalidate);
        return Result.Success();
    }

    public async Task<Result<AuthTokens>> ChangePasswordAsync(string currentPassword, string newPassword, ClientType clientType, CancellationToken cancellationToken)
    {
        var user = await CurrentUserAsync(cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Unauthenticated;
        }

        var changed = await users.ChangePasswordAsync(user, currentPassword, newPassword).ConfigureAwait(false);
        if (!changed.Succeeded)
        {
            return PasswordRejected(changed);
        }

        var now = clock.UtcNow;
        user.MustChangePassword = false;
        var oldSessions = await db.RefreshTokens.Where(t => t.UserId == user.Id && t.RevokedAt == null).Select(t => t.SessionId).Distinct()
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        await RevokeWhereAsync(t => t.UserId == user.Id && t.RevokedAt == null, "password_changed", cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.PasswordChanged, "user", user.Id);
        var result = StartSession(user, clientType, deviceId: null, "pwd", now);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        oldSessions.ForEach(sessionCache.Invalidate);
        return result;
    }

    public async Task<Result<TwoFactorSetup>> BeginTwoFactorSetupAsync(CancellationToken cancellationToken)
    {
        var user = await CurrentUserAsync(cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Unauthenticated;
        }

        var available = await TwoFactorAvailableAsync(user, cancellationToken).ConfigureAwait(false);
        if (available.IsFailure)
        {
            return available.Error!;
        }

        // Once it is on, the key is never shown again: a stolen session must not be able to copy the authenticator.
        // A new phone goes through BeginAuthenticatorMoveAsync, which asks for the password.
        if (user.TwoFactorEnabled)
        {
            return AlreadyOn;
        }

        var key = await users.GetAuthenticatorKeyAsync(user).ConfigureAwait(false);
        if (string.IsNullOrEmpty(key))
        {
            await users.ResetAuthenticatorKeyAsync(user).ConfigureAwait(false);
            key = (await users.GetAuthenticatorKeyAsync(user).ConfigureAwait(false))!;
        }

        return new TwoFactorSetup(key, AuthenticatorUri(user, key));
    }

    public async Task<Result<AuthTokens>> EnableTwoFactorAsync(string code, ClientType clientType, CancellationToken cancellationToken)
    {
        var user = await CurrentUserAsync(cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Unauthenticated;
        }

        var available = await TwoFactorAvailableAsync(user, cancellationToken).ConfigureAwait(false);
        if (available.IsFailure)
        {
            return available.Error!;
        }

        var cleaned = (code ?? string.Empty).Replace(" ", string.Empty, StringComparison.Ordinal);
        if (!await users.VerifyTwoFactorTokenAsync(user, TokenOptions.DefaultAuthenticatorProvider, cleaned).ConfigureAwait(false))
        {
            return new Error(ErrorCodes.InvalidTwoFactorCode, "The authenticator code is not valid.", ErrorType.Validation);
        }

        await users.SetTwoFactorEnabledAsync(user, true).ConfigureAwait(false);
        audit.Record(AuditActions.TwoFactorEnabled, "user", user.Id);
        var now = clock.UtcNow;
        var result = user.MustChangePassword
            ? LimitedTokens(user, "pwd otp", TokenLimit.PasswordChange, clientType, now)
            : StartSession(user, clientType, deviceId: null, "pwd otp", now);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return result;
    }

    /// <summary>
    /// Setting up two-factor needs the TWO_FACTOR feature for business users. Platform users (Super Admin) always can,
    /// and must. Sign-in is not gated: a user who already set it up keeps entering a code when the feature is off.
    /// </summary>
    private async Task<Result> TwoFactorAvailableAsync(AppUser user, CancellationToken ct) =>
        user.TenantId is null ? Result.Success() : await features.EnsureAsync(FeatureCodes.TwoFactor, ct).ConfigureAwait(false);

    private static readonly Error InvalidCredentials = new(ErrorCodes.InvalidCredentials, "The user name or password is incorrect.", ErrorType.Unauthorized);

    private static readonly Error LockedOut = new(ErrorCodes.LockedOut, "Too many failed attempts. Try again in 15 minutes.", ErrorType.TooManyRequests);

    private static readonly Error InvalidRefresh = new(ErrorCodes.InvalidRefreshToken, "Your session has ended. Sign in again.", ErrorType.Unauthorized);

    private static readonly Error Unauthenticated = new(ErrorCodes.Unauthenticated, "Sign in first.", ErrorType.Unauthorized);

    private static readonly Error MobileNotAllowed = Error.Forbidden(ErrorCodes.MobileNotAllowed, "You are not allowed to use the mobile app. Ask your Owner to switch it on for you.");

    private static Error PasswordRejected(IdentityResult result) => new(
        ErrorCodes.PasswordRejected,
        "The password was not accepted.",
        ErrorType.Validation,
        new Dictionary<string, object?> { ["errors"] = result.Errors.Select(e => e.Description).ToArray() });

    private AuthTokens StartSession(AppUser user, ClientType clientType, Guid? deviceId, string authMethods, DateTimeOffset now)
    {
        var sessionId = Ids.New(now);
        var absolute = now.AddDays(UsesWebSessionLength(user, clientType) ? sessionOptions.WebAbsoluteDays : sessionOptions.MobileAbsoluteDays);
        var sliding = TimeSpan.FromDays(UsesWebSessionLength(user, clientType) ? sessionOptions.WebSlidingDays : sessionOptions.MobileSlidingDays);
        var (raw, refresh) = NewRefreshToken(user, sessionId, familyId: Ids.New(now), clientType, deviceId, absolute, sliding, now);
        db.RefreshTokens.Add(refresh);
        var (access, expires) = tokens.Create(user, sessionId, authMethods, TokenLimit.None, now, clientType);
        return new AuthTokens(access, expires, raw, refresh.ExpiresAt, TokenLimit.None, ToUser(user));
    }

    private AuthTokens LimitedTokens(AppUser user, string authMethods, TokenLimit limit, ClientType clientType, DateTimeOffset now)
    {
        var (access, expires) = tokens.Create(user, Ids.New(now), authMethods, limit, now, clientType);
        return new AuthTokens(access, expires, null, null, limit, ToUser(user));
    }

    private (string Raw, RefreshToken Row) NewRefreshToken(
        AppUser user, Guid sessionId, Guid familyId, ClientType clientType, Guid? deviceId, DateTimeOffset sessionExpiresAt, TimeSpan sliding, DateTimeOffset now)
    {
        var raw = RefreshTokenValue.New();
        var expires = now + sliding < sessionExpiresAt ? now + sliding : sessionExpiresAt;
        return (raw, new RefreshToken
        {
            Id = Ids.New(now),
            UserId = user.Id,
            TenantId = user.TenantId,
            SessionId = sessionId,
            FamilyId = familyId,
            TokenHash = RefreshTokenValue.Hash(raw),
            ClientType = ToDb(clientType),
            DeviceId = deviceId,
            IpAddress = ParseIp(context.IpAddress),
            UserAgent = Truncate(context.UserAgent, 400),
            CreatedAt = now,
            ExpiresAt = expires,
            SessionExpiresAt = sessionExpiresAt,
        });
    }

    /// <summary>Only business users whose business has the Mobile Application feature and who hold mobile.use.</summary>
    /// <summary>
    /// Business users need mobile.use (and the business the Mobile Application feature). The Super Admin may always use
    /// the phone app; with two-factor on, every phone sign-in needs the authenticator code too.
    /// </summary>
    private async Task<bool> MayUseMobileAppAsync(AppUser user, CancellationToken ct) =>
        user.TenantId is not { } tenantId
        || (await permissions.ForUserAsync(user.Id, tenantId, ct).ConfigureAwait(false)).Contains(PermissionCodes.MobileUse);


    /// <summary>A Super Admin session on the phone is as short as on the web: one stolen phone must not open every business for weeks.</summary>
    private static bool UsesWebSessionLength(AppUser user, ClientType clientType) => clientType == ClientType.Web || user.TenantId is null;

    private async Task<Result<AuthTokens>> FailAsync(AppUser? user, string identifier, ClientType clientType, string reason, Error error, CancellationToken ct)
    {
        var now = clock.UtcNow;
        RecordHistory(user, identifier, clientType, succeeded: false, reason, now);
        audit.Record(AuditActions.LoginFailed, "user", user?.Id, newValues: new { reason }, tenantId: user?.TenantId, userId: user?.Id);
        await db.SaveChangesAsync(ct).ConfigureAwait(false);
        return error;
    }

    private void RecordHistory(AppUser? user, string identifier, ClientType clientType, bool succeeded, string? failureReason, DateTimeOffset now) =>
        db.LoginHistory.Add(new LoginHistory
        {
            Id = Ids.New(now),
            UserId = user?.Id,
            TenantId = user?.TenantId,
            LoginIdentifier = Truncate(identifier, 256)!,
            Succeeded = succeeded,
            FailureReason = failureReason,
            ClientType = ToDb(clientType),
            IpAddress = ParseIp(context.IpAddress),
            UserAgent = Truncate(context.UserAgent, 400),
            OccurredAt = now,
        });

    private async Task<int> RevokeWhereAsync(System.Linq.Expressions.Expression<Func<RefreshToken, bool>> predicate, string reason, CancellationToken ct)
    {
        var now = clock.UtcNow;
        var rows = await db.RefreshTokens.Where(predicate).ToListAsync(ct).ConfigureAwait(false);
        foreach (var row in rows)
        {
            row.RevokedAt = now;
            row.RevokedReason = reason;
        }

        return rows.Count;
    }

    /// <summary>Self, a Super Admin, or a user of the caller's own tenant (authorization is checked by the endpoint).</summary>
    private async Task<bool> CanReachUserAsync(Guid userId, CancellationToken ct)
    {
        if (userId == context.UserId || context.IsPlatformAdmin)
        {
            return true;
        }

        return context.TenantId is { } tenantId
               && await db.Users.AnyAsync(u => u.Id == userId && u.TenantId == tenantId, ct).ConfigureAwait(false);
    }

    private async Task<AppUser?> CurrentUserAsync(CancellationToken ct) =>
        context.UserId is { } id ? await db.Users.FirstOrDefaultAsync(u => u.Id == id && u.IsActive, ct).ConfigureAwait(false) : null;

    private static AuthenticatedUser ToUser(AppUser user) => new(user.Id, user.FullName, user.UserName!, user.TenantId, user.TenantId is null);

    private static string ToDb(ClientType clientType) => clientType == ClientType.Web ? "web" : "mobile";

    private static IPAddress? ParseIp(string? value) => IPAddress.TryParse(value, out var ip) ? ip : null;

    private static string? Truncate(string? value, int max) => value is { Length: > 0 } && value.Length > max ? value[..max] : value;

    /// <summary>A valid hash of a random password, used to equalise timing for unknown user names.</summary>
    private static class DummyHash
    {
        public static readonly string Value = new PasswordHasher<AppUser>(Microsoft.Extensions.Options.Options.Create(
            new PasswordHasherOptions { IterationCount = IdentitySetup.PasswordHashIterations })).HashPassword(new AppUser(), Guid.NewGuid().ToString());
    }
}
