using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Abstractions;
using Inventory.Application.Identity;
using Inventory.Shared.Results;

namespace Inventory.API.Endpoints;

/// <summary>
/// /api/v1/auth (docs/design/04 §2). The web client gets its refresh token only as an HttpOnly, Secure,
/// SameSite=Strict cookie scoped to this path, so page scripts can never read it. The mobile client
/// (<c>clientType: "mobile"</c>) gets it in the body and keeps it in the platform's secure storage.
/// </summary>
internal static class AuthEndpoints
{
    public const string RefreshCookie = "ims_refresh";
    private const string CookiePath = "/api/v1/auth";

    /// <summary>
    /// "Remember me" off on the web sign-in page: the browser then sends <c>X-Remember-Me: no</c> with its auth calls,
    /// and the refresh cookie gets no expiry, so it ends when the browser closes (a shared shop computer). The session
    /// itself still ends on the server at the usual time.
    /// </summary>
    public const string RememberMeHeader = "X-Remember-Me";

    public sealed record LoginBody(string UserName, string Password, string? TwoFactorCode, ClientType ClientType = ClientType.Web, Guid? DeviceId = null, string? BackupCode = null);

    public sealed record PasswordBody(string? Password);

    public sealed record DisableTwoFactorBody(string? Password, string? Code, string? BackupCode);

    public sealed record RefreshBody(string? RefreshToken, ClientType ClientType = ClientType.Web);

    public sealed record ChangePasswordBody(string CurrentPassword, string NewPassword, ClientType ClientType = ClientType.Web);

    public sealed record TwoFactorCodeBody(string Code, ClientType ClientType = ClientType.Web);

    public sealed record ForgotPasswordBody(string? Login);

    public sealed record ResetPasswordBody(string? Login, string? Code, string? NewPassword);

    /// <summary>What the client receives. <see cref="RefreshToken"/> is null for web (cookie) and for limited tokens.</summary>
    public sealed record TokenResponse(
        string AccessToken,
        DateTimeOffset AccessTokenExpiresAt,
        string? RefreshToken,
        DateTimeOffset? RefreshTokenExpiresAt,
        string? Requires,
        AuthenticatedUser User);

    public static RouteGroupBuilder MapAuthEndpoints(this RouteGroupBuilder api)
    {
        var auth = api.MapGroup("/auth").WithTags("Auth");

        auth.MapPost("/login", async (LoginBody body, IAuthService service, HttpContext http, CancellationToken ct) =>
            {
                var result = await service.LoginAsync(new LoginRequest(body.UserName ?? string.Empty, body.Password ?? string.Empty, body.TwoFactorCode, body.ClientType, body.DeviceId, body.BackupCode), ct);
                return Respond(result, body.ClientType, http);
            })
            .AllowAnonymous()
            .WithSystemScope()
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Sign in with user name (or email) and password; Super Admins also send a TOTP code.");

        auth.MapPost("/forgot-password", (ForgotPasswordBody body, IPasswordRecoveryService service) =>
                service.Request(new ForgotPasswordRequest(body.Login ?? string.Empty)).ToHttp())
            .AllowAnonymous()
            .WithSystemScope()
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Forgot password: e-mails a 6-digit code, or asks the people who manage users for help. Always the same answer.");

        auth.MapPost("/reset-password", async (ResetPasswordBody body, IPasswordRecoveryService service, CancellationToken ct) =>
                (await service.ResetAsync(new ResetPasswordWithCodeRequest(body.Login ?? string.Empty, body.Code ?? string.Empty, body.NewPassword ?? string.Empty), ct)).ToHttp())
            .AllowAnonymous()
            .WithSystemScope()
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Set a new password with the e-mailed code. Ends every session of the account.");

        auth.MapPost("/refresh", async (RefreshBody? body, IAuthService service, HttpContext http, CancellationToken ct) =>
            {
                var clientType = body?.ClientType ?? ClientType.Web;
                var token = clientType == ClientType.Web ? http.Request.Cookies[RefreshCookie] : body?.RefreshToken;
                var result = await service.RefreshAsync(token ?? string.Empty, clientType, ct);
                if (result.IsFailure && clientType == ClientType.Web)
                {
                    ClearCookie(http);
                }

                return Respond(result, clientType, http);
            })
            .AllowAnonymous()
            .WithSystemScope()
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Exchange a refresh token for new tokens. The old refresh token stops working.");

        auth.MapPost("/logout", async (IAuthService service, HttpContext http, CancellationToken ct) =>
            {
                var result = await service.LogoutAsync(ct);
                ClearCookie(http);
                return result.ToHttp();
            })
            .AllowingInactiveTenant()
            .AllowingLimitedToken(TokenLimit.PasswordChange)
            .WithSummary("End the current session.");

        auth.MapGet("/sessions", async (IAuthService service, ITenantContext context, CancellationToken ct) =>
                (await service.ListSessionsAsync(context.UserId!.Value, ct)).ToHttp())
            .WithSummary("List the current user's active sessions.");

        auth.MapDelete("/sessions/{sessionId:guid}", async (Guid sessionId, IAuthService service, ITenantContext context, CancellationToken ct) =>
                (await service.RevokeSessionAsync(context.UserId!.Value, sessionId, ct)).ToHttp())
            .WithSummary("Sign out one of the current user's sessions.");

        auth.MapPost("/change-password", async (ChangePasswordBody body, IAuthService service, HttpContext http, CancellationToken ct) =>
                Respond(await service.ChangePasswordAsync(body.CurrentPassword ?? string.Empty, body.NewPassword ?? string.Empty, body.ClientType, ct), body.ClientType, http))
            .AllowingLimitedToken(TokenLimit.PasswordChange)
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Change the current user's password. Ends every other session.");

        auth.MapPost("/two-factor/setup", async (IAuthService service, CancellationToken ct) =>
                (await service.BeginTwoFactorSetupAsync(ct)).ToHttp())
            .AllowingLimitedToken(TokenLimit.TwoFactorSetup)
            .WithSummary("Get the authenticator key and otpauth:// URI to enrol two-factor.");

        auth.MapPost("/two-factor/enable", async (TwoFactorCodeBody body, IAuthService service, HttpContext http, CancellationToken ct) =>
                Respond(await service.EnableTwoFactorAsync(body.Code ?? string.Empty, body.ClientType, ct), body.ClientType, http))
            .AllowingLimitedToken(TokenLimit.TwoFactorSetup)
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Confirm the first authenticator code and turn two-factor on.");

        auth.MapPost("/two-factor/disable", async (DisableTwoFactorBody body, IAuthService service, CancellationToken ct) =>
                (await service.DisableTwoFactorAsync(body.Password ?? string.Empty, body.Code, body.BackupCode, ct)).ToHttp())
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Turn two-factor off. Needs the password and a current authenticator or backup code.");

        auth.MapGet("/two-factor", async (IAuthService service, CancellationToken ct) =>
                (await service.GetTwoFactorStatusAsync(ct)).ToHttp())
            .WithSummary("Two-factor on or off, and how many unused backup codes are left.");

        auth.MapPost("/two-factor/backup-codes", async (PasswordBody body, IAuthService service, CancellationToken ct) =>
                (await service.CreateBackupCodesAsync(body.Password ?? string.Empty, ct)).ToHttp())
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Make 10 new one-time backup codes (shown once; the old ones stop working). Needs the password.");

        auth.MapPost("/two-factor/move", async (PasswordBody body, IAuthService service, CancellationToken ct) =>
                (await service.BeginAuthenticatorMoveAsync(body.Password ?? string.Empty, ct)).ToHttp())
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Start moving two-factor to a new phone: a new key, used only once a code from it is confirmed. Needs the password.");

        auth.MapPost("/two-factor/move/finish", async (TwoFactorCodeBody body, IAuthService service, HttpContext http, CancellationToken ct) =>
                Respond(await service.FinishAuthenticatorMoveAsync(body.Code ?? string.Empty, body.ClientType, ct), body.ClientType, http))
            .RequireRateLimiting(AuthenticationSetup.AuthRateLimit)
            .WithSummary("Confirm a code from the new phone. The old phone stops working and every other session ends.");

        return api;
    }

    private static IResult Respond(Result<AuthTokens> result, ClientType clientType, HttpContext http)
    {
        if (result.IsFailure)
        {
            return ResultHttp.Problem(result.Error!);
        }

        var tokens = result.Value;
        string? bodyToken = tokens.RefreshToken;
        if (clientType == ClientType.Web && tokens.RefreshToken is not null)
        {
            http.Response.Cookies.Append(RefreshCookie, tokens.RefreshToken, new CookieOptions
            {
                HttpOnly = true,
                Secure = true,
                SameSite = SameSiteMode.Strict,
                Path = CookiePath,
                Expires = string.Equals(http.Request.Headers[RememberMeHeader], "no", StringComparison.OrdinalIgnoreCase) ? null : tokens.RefreshTokenExpiresAt,
                IsEssential = true,
            });
            bodyToken = null;
        }

        http.Response.Headers.CacheControl = "no-store";
        return TypedResults.Ok(new TokenResponse(
            tokens.AccessToken,
            tokens.AccessTokenExpiresAt,
            bodyToken,
            tokens.RefreshTokenExpiresAt,
            tokens.Limit switch
            {
                TokenLimit.PasswordChange => "password_change",
                TokenLimit.TwoFactorSetup => "two_factor_setup",
                _ => null,
            },
            tokens.User));
    }

    private static void ClearCookie(HttpContext http) =>
        http.Response.Cookies.Delete(RefreshCookie, new CookieOptions { Path = CookiePath, Secure = true, HttpOnly = true, SameSite = SameSiteMode.Strict });
}
