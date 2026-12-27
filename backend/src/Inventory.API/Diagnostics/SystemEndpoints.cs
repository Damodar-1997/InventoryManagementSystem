using System.Reflection;
using Inventory.Infrastructure;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace Inventory.API.Diagnostics;

internal static class SystemEndpoints
{
    /// <summary>
    /// <c>/health/live</c>: the process is up (no dependencies checked; used for container restarts).
    /// <c>/health/ready</c>: dependencies (PostgreSQL) are reachable; 503 otherwise.
    /// Both return only a status word, never error details.
    /// </summary>
    public static IEndpointRouteBuilder MapHealthEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false })
           .AllowAnonymous().ExcludeFromDescription();

        app.MapHealthChecks("/health/ready", new HealthCheckOptions
        {
            Predicate = check => check.Tags.Contains("ready"),
            ResultStatusCodes =
            {
                [HealthStatus.Healthy] = StatusCodes.Status200OK,
                [HealthStatus.Degraded] = StatusCodes.Status200OK,
                [HealthStatus.Unhealthy] = StatusCodes.Status503ServiceUnavailable,
            },
        }).AllowAnonymous().ExcludeFromDescription();

        return app;
    }

    public static RouteGroupBuilder MapSystemEndpoints(this RouteGroupBuilder api)
    {
        var group = api.MapGroup("/system").WithTags("System").AllowAnonymous();

        group.MapGet("/info", () => TypedResults.Ok(SystemInfo.Current))
             .WithName("GetSystemInfo")
             .WithSummary("API name and version (anonymous).");

        return api;
    }
}

/// <summary>Public, non-sensitive build information.</summary>
public sealed record SystemInfo(string Name, string Version, string HealthCheck)
{
    public static SystemInfo Current { get; } = new(
        "Smart Inventory Management System API",
        typeof(SystemInfo).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "0.0.0",
        DependencyInjection.DatabaseHealthCheckName);
}
