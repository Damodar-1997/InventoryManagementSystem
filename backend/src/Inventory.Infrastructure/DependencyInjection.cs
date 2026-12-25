using Inventory.Infrastructure.Persistence;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Inventory.Infrastructure;

/// <summary>Registers infrastructure services: database access, file storage, jobs, adapters.</summary>
public static class DependencyInjection
{
    /// <summary>Name of the readiness health check that verifies PostgreSQL connectivity.</summary>
    public const string DatabaseHealthCheckName = "database";

    public static IServiceCollection AddInfrastructure(this IServiceCollection services, string? connectionString)
    {
        if (!string.IsNullOrWhiteSpace(connectionString))
        {
            services.AddSingleton(_ => new NpgsqlDataSourceBuilder(connectionString).Build());
        }

        services.AddHealthChecks()
            .AddCheck<DatabaseHealthCheck>(DatabaseHealthCheckName, tags: ["ready"], timeout: TimeSpan.FromSeconds(5));

        return services;
    }
}

/// <summary>Marker used for assembly scanning and architecture tests.</summary>
public static class AssemblyReference
{
}
