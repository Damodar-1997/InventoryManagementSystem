using Inventory.API.Infrastructure;
using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Features;
using Inventory.Shared.Results;

namespace Inventory.API.Security;

/// <summary>Gate 3: the tenant must have this feature effectively enabled.</summary>
public sealed record FeatureRequirement(string FeatureCode);

/// <summary>Gate 4: the user must hold this permission.</summary>
public sealed record PermissionRequirement(string PermissionCode);

/// <summary>Declares that the endpoint belongs to no feature (administration, platform).</summary>
public sealed class AlwaysOnFeature;

/// <summary>Declares that any signed-in user may call the endpoint (their own context, sessions).</summary>
public sealed class AnyAuthenticatedUser;

/// <summary>Only platform users (Super Admin); tenant users get 403 whatever their permissions.</summary>
public sealed class PlatformOnly;

/// <summary>
/// The declarations every /api/v1 endpoint makes (docs/design/03 §3.1). A test fails the build when an endpoint has
/// neither a feature declaration nor a permission declaration.
/// </summary>
internal static class EndpointGateExtensions
{
    public static TBuilder RequireFeature<TBuilder>(this TBuilder builder, string featureCode)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new FeatureRequirement(featureCode));

    public static TBuilder AlwaysOn<TBuilder>(this TBuilder builder)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new AlwaysOnFeature());

    public static TBuilder RequirePermission<TBuilder>(this TBuilder builder, string permissionCode)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new PermissionRequirement(permissionCode));

    public static TBuilder ForAnyAuthenticatedUser<TBuilder>(this TBuilder builder)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new AlwaysOnFeature(), new AnyAuthenticatedUser());

    public static TBuilder PlatformOnly<TBuilder>(this TBuilder builder)
        where TBuilder : IEndpointConventionBuilder => builder.WithMetadata(new PlatformOnly(), new AlwaysOnFeature());
}

/// <summary>
/// Gates 3 and 4, after authentication (gate 1) and the tenant check (gate 2, <see cref="TenantContextMiddleware"/>).
/// Runs before model binding, so a refused request never reaches the handler. Handlers call the same services for
/// side effects in other modules.
/// </summary>
internal sealed class EndpointGateMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext http, ITenantContext context)
    {
        var metadata = http.GetEndpoint()?.Metadata;
        if (metadata is null || !context.IsAuthenticated)
        {
            await next(http);
            return;
        }

        if (metadata.GetMetadata<PlatformOnly>() is not null && !context.IsPlatformAdmin)
        {
            await Deny(http, Error.Forbidden(ErrorCodes.PermissionDenied, "This is a platform administration endpoint."));
            return;
        }

        // Resolved only when needed: anonymous and ungated endpoints never touch the database here.
        var featureRequirements = metadata.GetOrderedMetadata<FeatureRequirement>();
        var features = featureRequirements.Count > 0 ? http.RequestServices.GetRequiredService<IFeatureGate>() : null;
        foreach (var feature in featureRequirements)
        {
            var allowed = await features!.EnsureAsync(feature.FeatureCode, http.RequestAborted);
            if (allowed.IsFailure)
            {
                await Deny(http, allowed.Error!);
                return;
            }
        }

        var permissionRequirements = metadata.GetOrderedMetadata<PermissionRequirement>();
        var permissions = permissionRequirements.Count > 0 ? http.RequestServices.GetRequiredService<IPermissionService>() : null;
        foreach (var permission in permissionRequirements)
        {
            var allowed = await permissions!.EnsureAsync(permission.PermissionCode, http.RequestAborted);
            if (allowed.IsFailure)
            {
                await Deny(http, allowed.Error!);
                return;
            }
        }

        await next(http);
    }

    private static Task Deny(HttpContext http, Error error) => ResultHttp.Problem(error).ExecuteAsync(http);
}
