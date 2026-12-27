using System.Threading.RateLimiting;
using Inventory.API.Infrastructure;
using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Identity;
using Inventory.Domain.Authorization;
using Inventory.Infrastructure.Identity;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Options;

namespace Inventory.API.Security;

/// <summary>Endpoint metadata read by <see cref="TenantContextMiddleware"/>.</summary>
internal static class ScopeMetadata
{
    /// <summary>
    /// The endpoint works across tenants (platform connection, BYPASSRLS): anonymous sign-in endpoints and
    /// Super Admin endpoints. Ignored for tenant users, who always stay on the RLS connection.
    /// </summary>
    public sealed class SystemScope;

    /// <summary>The endpoint stays reachable while the user's tenant is suspended (sign-out, own profile).</summary>
    public sealed class AllowInactiveTenant;

    /// <summary>The endpoint accepts limited tokens (<see cref="TokenLimit"/>).</summary>
    public sealed record AllowLimitedToken(TokenLimit Limit);

    public static TBuilder WithSystemScope<TBuilder>(this TBuilder builder)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new SystemScope());

    public static TBuilder AllowingInactiveTenant<TBuilder>(this TBuilder builder)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new AllowInactiveTenant());

    public static TBuilder AllowingLimitedToken<TBuilder>(this TBuilder builder, TokenLimit limit)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new AllowLimitedToken(limit));
}

internal static class AuthenticationSetup
{
    public const string AuthRateLimit = "auth";

    public static IServiceCollection AddApiSecurity(this IServiceCollection services, IConfiguration configuration)
    {
        // Sign-in attempts per client IP per minute (Auth:RateLimit:PermitPerMinute); lockout after 5 bad passwords still applies.
        var permitPerMinute = configuration.GetValue("Auth:RateLimit:PermitPerMinute", 10);
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer();
        services.AddSingleton<IConfigureOptions<JwtBearerOptions>, ConfigureJwtBearer>();
        services.AddAuthorization(o =>
        {
            // Every endpoint needs a signed-in user unless it opts out with AllowAnonymous.
            o.FallbackPolicy = new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build();
        });

        services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            o.AddPolicy(AuthRateLimit, context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = permitPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
            o.OnRejected = async (context, ct) =>
            {
                var problem = ResultHttp.Problem(new Error(ErrorCodes.TooManyRequests, "Too many attempts. Wait a minute and try again.", ErrorType.TooManyRequests));
                await problem.ExecuteAsync(context.HttpContext);
            };
        });

        return services;
    }

    private sealed class ConfigureJwtBearer(JwtOptions jwt, JwtSigningKey key) : IConfigureNamedOptions<JwtBearerOptions>
    {
        public void Configure(string? name, JwtBearerOptions options) => Configure(options);

        public void Configure(JwtBearerOptions options)
        {
            options.MapInboundClaims = false;
            options.TokenValidationParameters = AccessTokenFactory.ValidationParameters(jwt, key);
            options.Events = new JwtBearerEvents
            {
                // A revoked session (logout, password change, theft detection) stops working within seconds.
                OnTokenValidated = async context =>
                {
                    var principal = context.Principal!;
                    if (AuthClaims.FromClaimValue(principal.FindFirst(AuthClaims.Limit)?.Value) != TokenLimit.None)
                    {
                        return; // limited tokens have no session; they expire after a few minutes
                    }

                    var sessionId = principal.GetGuid(AuthClaims.SessionId);
                    var sessions = context.HttpContext.RequestServices.GetRequiredService<ISessionCache>();
                    if (sessionId is null || !await sessions.IsActiveAsync(sessionId.Value, context.HttpContext.RequestAborted))
                    {
                        context.Fail("Session ended.");
                    }
                },
            };
        }
    }
}

/// <summary>
/// Fills <see cref="TenantContext"/> from the validated token (never from headers, route or body), picks the
/// database scope, and enforces token limits and tenant status. Runs after authentication, before authorization.
/// </summary>
internal sealed class TenantContextMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext http, TenantContext tenant, ITenantAccessCache tenantAccess)
    {
        tenant.SetRequest(
            http.Connection.RemoteIpAddress?.ToString(),
            http.Request.Headers.UserAgent.ToString(),
            http.TraceIdentifier);

        var endpoint = http.GetEndpoint();
        var user = http.User;
        if (user.Identity?.IsAuthenticated == true)
        {
            var userId = user.GetGuid(AuthClaims.Subject);
            var tenantId = user.GetGuid(AuthClaims.TenantId);
            var isPlatform = user.FindFirst(AuthClaims.PlatformAdmin)?.Value == "1";
            if (userId is null || isPlatform == tenantId.HasValue)
            {
                await Deny(http, StatusCodes.Status401Unauthorized, ErrorCodes.Unauthenticated, "The access token is not valid.");
                return;
            }

            tenant.SetUser(userId.Value, tenantId, user.GetGuid(AuthClaims.SessionId), isPlatform);

            var limit = AuthClaims.FromClaimValue(user.FindFirst(AuthClaims.Limit)?.Value);
            var allowedLimit = endpoint?.Metadata.GetMetadata<ScopeMetadata.AllowLimitedToken>()?.Limit;
            if (limit != TokenLimit.None && allowedLimit != limit)
            {
                var (code, message) = limit == TokenLimit.TwoFactorSetup
                    ? (ErrorCodes.TwoFactorSetupRequired, "Set up two-factor authentication before continuing.")
                    : (ErrorCodes.PasswordChangeRequired, "Change your password before continuing.");
                await Deny(http, StatusCodes.Status403Forbidden, code, message);
                return;
            }

            if (tenantId is { } tid)
            {
                var access = await tenantAccess.GetAsync(tid, http.RequestAborted);
                if (access is not null)
                {
                    // Clients refetch /me/context when this moves (feature toggles, role changes).
                    http.Response.Headers["X-Context-Version"] = access.ContextVersion.ToString(System.Globalization.CultureInfo.InvariantCulture);
                }

                if (access?.IsActive != true && endpoint?.Metadata.GetMetadata<ScopeMetadata.AllowInactiveTenant>() is null)
                {
                    await Deny(http, StatusCodes.Status403Forbidden, ErrorCodes.TenantInactive, "This business account is not active. Contact support.");
                    return;
                }

                // A mobile token keeps working only while the business has the Mobile Application feature and the user
                // holds mobile.use. Sign-in endpoints stay open so the app can still sign out.
                if (user.FindFirst(AuthClaims.ClientType)?.Value == "mobile"
                    && !http.Request.Path.StartsWithSegments("/api/v1/auth", StringComparison.OrdinalIgnoreCase)
                    && !await http.RequestServices.GetRequiredService<IPermissionService>().HasAsync(PermissionCodes.MobileUse, http.RequestAborted))
                {
                    await Deny(http, StatusCodes.Status403Forbidden, ErrorCodes.MobileNotAllowed, MobileNotAllowedMessage);
                    return;
                }
            }
        }

        if (!tenant.TenantId.HasValue && endpoint?.Metadata.GetMetadata<ScopeMetadata.SystemScope>() is not null)
        {
            tenant.EnterSystemScope();
        }

        await next(http);
    }

    internal const string MobileNotAllowedMessage = "You are not allowed to use the mobile app. Ask your Owner to switch it on for you.";

    private static Task Deny(HttpContext http, int status, string code, string message) =>
        ResultHttp.Problem(new Error(code, message, status == StatusCodes.Status401Unauthorized ? ErrorType.Unauthorized : ErrorType.Forbidden))
            .ExecuteAsync(http);
}
