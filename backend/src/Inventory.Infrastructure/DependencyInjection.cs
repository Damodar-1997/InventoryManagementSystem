using Inventory.Application.Abstractions;
using Inventory.Application.Administration;
using Inventory.Application.Audit;
using Inventory.Application.Authorization;
using Inventory.Application.Features;
using Inventory.Application.Identity;
using Inventory.Application.Tenancy;
using Inventory.Infrastructure.Administration;
using Inventory.Infrastructure.Authorization;
using Inventory.Infrastructure.Identity;
using Inventory.Infrastructure.Platform;
using Inventory.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Inventory.Infrastructure;

/// <summary>Registers infrastructure services: database access, identity, file storage, jobs, adapters.</summary>
public static class DependencyInjection
{
    /// <summary>Name of the readiness health check that verifies PostgreSQL connectivity.</summary>
    public const string DatabaseHealthCheckName = "database";

    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var database = new DatabaseOptions();
        configuration.GetSection("ConnectionStrings").Bind(database);
        database.ApplyMigrationsOnStartup = configuration.GetValue<bool>("Database:ApplyMigrationsOnStartup");
        services.AddSingleton(database);

        if (database.IsConfigured)
        {
            services.AddSingleton(new InventoryDataSources(
                new NpgsqlDataSourceBuilder(database.Inventory).Build(),
                new NpgsqlDataSourceBuilder(database.InventoryPlatform).Build()));

            // The readiness check probes the tenant (ims_app) connection, the one every request depends on.
            services.AddSingleton(sp => sp.GetRequiredService<InventoryDataSources>().App);
        }

        services.AddScoped<TenantGuardInterceptor>();
        services.AddScoped<TenantConnectionInterceptor>();
        services.AddDbContext<InventoryDbContext>((sp, options) =>
        {
            var sources = sp.GetService<InventoryDataSources>()
                ?? throw new InvalidOperationException("ConnectionStrings:Inventory and ConnectionStrings:InventoryPlatform must be configured.");
            var tenant = sp.GetRequiredService<ITenantContext>();
            options
                .UseNpgsql(tenant.IsSystemScope ? sources.Platform : sources.App, Npgsql)
                .UseSnakeCaseNamingConvention()
                .AddInterceptors(sp.GetRequiredService<TenantGuardInterceptor>(), sp.GetRequiredService<TenantConnectionInterceptor>());
        });
        services.AddScoped<IAppDbContext>(sp => sp.GetRequiredService<InventoryDbContext>());
        services.AddScoped<IAuditTrail, AuditTrail>();
        services.AddScoped<CatalogSynchronizer>();
        services.AddIdentityServices(configuration);

        // Feature management, RBAC, tenancy and administration (docs/design/03).
        services.AddScoped<IFeatureGate, FeatureGate>();
        services.AddScoped<PermissionService>();
        services.AddScoped<IPermissionService>(sp => sp.GetRequiredService<PermissionService>());
        services.AddScoped<IFeatureManagementService, FeatureManagementService>();
        services.AddScoped<TenantProvisioner>();
        services.AddScoped<ITenantService, TenantService>();
        services.AddScoped<IUserAdminService, UserAdminService>();
        services.AddScoped<IMeService, MeService>();
        services.AddScoped<IAuditQueryService, AuditQueryService>();
        services.AddHealthChecks()
            .AddCheck<DatabaseHealthCheck>(DatabaseHealthCheckName, tags: ["ready"], timeout: TimeSpan.FromSeconds(5));

        return services;
    }

    /// <summary>Shared Npgsql options for the runtime contexts and the migration context.</summary>
    internal static void Npgsql(Npgsql.EntityFrameworkCore.PostgreSQL.Infrastructure.NpgsqlDbContextOptionsBuilder npgsql) =>
        npgsql.MigrationsHistoryTable("__ef_migrations_history", Schemas.Sys);
}

/// <summary>Marker used for assembly scanning and architecture tests.</summary>
public static class AssemblyReference
{
}
