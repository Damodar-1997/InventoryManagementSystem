using Inventory.Application.Abstractions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Inventory.Infrastructure.Persistence;

/// <summary>
/// Called once at startup, before the API serves requests: applies migrations (only when
/// <c>Database:ApplyMigrationsOnStartup</c> is on and an owner connection string exists), then syncs the catalogue and
/// runs every <see cref="IStartupSeeder"/> in system scope. Does nothing when no database is configured.
/// </summary>
public static class DatabaseInitializer
{
    public static async Task InitializeDatabaseAsync(this IServiceProvider services, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(services);
        var options = services.GetRequiredService<DatabaseOptions>();
        if (!options.IsConfigured)
        {
            return;
        }

        if (options.ApplyMigrationsOnStartup && !string.IsNullOrWhiteSpace(options.InventoryOwner))
        {
            await MigrateAsync(options.InventoryOwner, cancellationToken).ConfigureAwait(false);
        }

        var scope = services.CreateAsyncScope();
        await using (scope.ConfigureAwait(false))
        {
            scope.ServiceProvider.GetRequiredService<TenantContext>().EnterSystemScope();
            await scope.ServiceProvider.GetRequiredService<CatalogSynchronizer>().SyncAsync(cancellationToken).ConfigureAwait(false);
            foreach (var seeder in scope.ServiceProvider.GetServices<IStartupSeeder>())
            {
                await seeder.SeedAsync(cancellationToken).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Applies pending migrations as the schema owner (ims_owner).</summary>
    public static async Task MigrateAsync(string ownerConnectionString, CancellationToken cancellationToken = default)
    {
        var contextOptions = new DbContextOptionsBuilder<InventoryDbContext>()
            .UseNpgsql(ownerConnectionString, DependencyInjection.Npgsql)
            .UseSnakeCaseNamingConvention()
            .Options;
        var tenant = new TenantContext();
        tenant.EnterSystemScope();
        var db = new InventoryDbContext(contextOptions, tenant);
        await using (db.ConfigureAwait(false))
        {
            await db.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}

/// <summary>Startup data that must exist (e.g. the bootstrap Super Admin). Runs after the catalogue sync, in system scope.</summary>
public interface IStartupSeeder
{
    Task SeedAsync(CancellationToken cancellationToken);
}
