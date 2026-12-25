using Microsoft.Extensions.Diagnostics.HealthChecks;
using Npgsql;

namespace Inventory.Infrastructure.Persistence;

/// <summary>
/// Readiness check: the API is ready only when PostgreSQL answers a trivial query.
/// Reports Unhealthy (not an exception) when no connection string is configured.
/// </summary>
internal sealed class DatabaseHealthCheck(IServiceProvider services) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        if (services.GetService(typeof(NpgsqlDataSource)) is not NpgsqlDataSource dataSource)
        {
            return HealthCheckResult.Unhealthy("Database connection string 'ConnectionStrings:Inventory' is not configured.");
        }

        try
        {
            await using var command = dataSource.CreateCommand("SELECT 1");
            await command.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false);
            return HealthCheckResult.Healthy();
        }
        catch (NpgsqlException ex)
        {
            // Never echo the connection string or server details to the caller.
            return HealthCheckResult.Unhealthy("Database is unreachable.", ex);
        }
    }
}
