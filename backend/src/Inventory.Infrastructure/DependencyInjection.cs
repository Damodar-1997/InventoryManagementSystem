using Inventory.Application.Abstractions;
using Inventory.Application.Administration;
using Inventory.Application.Audit;
using Inventory.Application.Authorization;
using Inventory.Application.Billing;
using Inventory.Application.Catalog;
using Inventory.Application.Features;
using Inventory.Application.Identity;
using Inventory.Application.Notifications;
using Inventory.Application.Platform;
using Inventory.Application.Reports;
using Inventory.Application.Stock;
using Inventory.Application.Sync;
using Inventory.Application.Tenancy;
using Inventory.Infrastructure.Administration;
using Inventory.Infrastructure.Authorization;
using Inventory.Infrastructure.Billing;
using Inventory.Infrastructure.Catalog;
using Inventory.Infrastructure.Email;
using Inventory.Infrastructure.Files;
using Inventory.Infrastructure.Identity;
using Inventory.Infrastructure.Notifications;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Platform;
using Inventory.Infrastructure.Reports;
using Inventory.Infrastructure.Stock;
using Inventory.Infrastructure.Sync;
using Inventory.Infrastructure.WhatsApp;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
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
        services.AddScoped<IPlatformOverviewService, PlatformOverviewService>();
        services.AddScoped<IUserAdminService, UserAdminService>();
        services.AddScoped<IMeService, MeService>();
        services.AddScoped<IAuditQueryService, AuditQueryService>();

        // Products module (Phase 2) and file storage.
        services.AddSingleton(provider =>
        {
            var storage = new FileStorageOptions();
            configuration.GetSection("Storage").Bind(storage);
            // A relative folder belongs next to the API, wherever it was started from.
            if (!Path.IsPathRooted(storage.Root))
            {
                storage.Root = Path.Combine(provider.GetRequiredService<IHostEnvironment>().ContentRootPath, storage.Root);
            }

            return storage;
        });
        services.AddSingleton<IFileStorage, LocalFileStorage>();
        services.AddScoped<DefaultUnitsProvisioningStep>();
        services.AddScoped<ITenantProvisioningStep>(sp => sp.GetRequiredService<DefaultUnitsProvisioningStep>());
        services.AddScoped<IStartupSeeder, DefaultUnitsBackfill>();
        services.AddScoped<PaymentMethodsProvisioningStep>();
        services.AddScoped<ITenantProvisioningStep>(sp => sp.GetRequiredService<PaymentMethodsProvisioningStep>());
        services.AddScoped<IStartupSeeder, PaymentMethodsBackfill>();
        services.AddScoped<IBusinessStarter, BusinessStarter>();
        services.AddScoped<ITenantProvisioningStep, BusinessStarterProvisioningStep>();
        services.AddScoped<ICategoryService, CategoryService>();
        services.AddScoped<IUnitService, UnitService>();
        services.AddScoped<IProductService, ProductService>();
        services.AddScoped<Inventory.Application.Files.IPictureService, Files.PictureService>();
        services.AddScoped<Inventory.Application.Exports.IExportService, Exports.ExportService>();
        services.AddScoped<IProductImportService, ProductImportService>();

        // Inventory module (Phase 3): the posting service is the only writer of stock balances and the stock ledger.
        services.AddScoped<WarehouseAccess>();
        services.AddScoped<TenantTime>();
        services.AddScoped<DocumentNumbers>();
        services.AddScoped<InventorySettingsStore>();
        services.AddScoped<AdjustmentViews>();
        services.AddScoped<StockReconciler>();
        services.AddScoped<IStockPostingService, StockPostingService>();
        services.AddScoped<IStockQueryService, StockQueryService>();
        services.AddScoped<IStockAdjustmentService, StockAdjustmentService>();

        // Sales and billing (Phase 5)
        services.AddScoped<SalesSettingsStore>();
        services.AddScoped<BillingLocks>();
        services.AddScoped<MoneyBook>();
        services.AddScoped<SaleTax>();
        services.AddScoped<InvoiceViews>();
        services.AddScoped<CustomerService>();
        services.AddScoped<ICustomerService>(sp => sp.GetRequiredService<CustomerService>());
        services.AddScoped<IInvoiceService, InvoiceService>();
        services.AddScoped<IPaymentService, PaymentService>();

        // Offline billing and sync (Phase 9 part B)
        services.AddScoped<OfflineSettingsStore>();
        services.AddScoped<IDeviceService, DeviceService>();
        services.AddScoped<ISyncPullService, SyncPullService>();
        services.AddScoped<SyncOperationRunner>();
        services.AddScoped<ISyncPushService, SyncPushService>();
        services.AddScoped<ISyncConflictService, SyncConflictService>();

        // Reports and dashboard (Phase 7)
        services.AddScoped<IReportService, ReportService>();
        services.AddScoped<IStockCountService, StockCountService>();

        // Notifications and e-mail (Phase 7). The mailbox password is encrypted with Data Protection; set
        // DataProtection:KeysPath on servers so the keys survive restarts and redeploys.
        var dataProtection = services.AddDataProtection();
        if (configuration["DataProtection:KeysPath"] is { Length: > 0 } keysPath)
        {
            dataProtection.PersistKeysToFileSystem(new DirectoryInfo(keysPath));
        }

        var email = configuration.GetSection(EmailOptions.SectionName).Get<EmailOptions>() ?? new EmailOptions();
        services.AddSingleton(email);
        services.AddScoped<TenantJsonSettings>();
        services.AddScoped<NotificationSettingsStore>();
        services.AddScoped<INotificationPublisher, NotificationPublisher>();
        services.AddScoped<INotificationService, NotificationService>();
        services.AddScoped<EmailSettingsStore>();
        services.AddScoped<IEmailSettingsService, EmailSettingsService>();
        services.AddScoped<InvoiceEmailService>();
        services.AddScoped<IInvoiceEmailService>(sp => sp.GetRequiredService<InvoiceEmailService>());
        services.AddSingleton<EmailSender>();
        var whatsApp = configuration.GetSection(WhatsAppOptions.SectionName).Get<WhatsAppOptions>() ?? new WhatsAppOptions();
        services.AddSingleton(whatsApp);
        services.AddScoped<WhatsAppSettingsStore>();
        services.AddScoped<IWhatsAppSettingsService, WhatsAppSettingsService>();
        services.AddScoped<CustomerWhatsAppService>();
        services.AddScoped<ICustomerWhatsAppService>(sp => sp.GetRequiredService<CustomerWhatsAppService>());
        services.AddHttpClient<WhatsAppSender>(client => client.Timeout = TimeSpan.FromSeconds(30));
        services.AddSingleton<WhatsAppOutboxWorker>();
        if (database.IsConfigured && whatsApp.OutboxEnabled)
        {
            services.AddHostedService(sp => sp.GetRequiredService<WhatsAppOutboxWorker>());
        }

        services.AddSingleton<PasswordResetQueue>();
        services.AddScoped<PasswordRecoveryService>();
        services.AddScoped<IPasswordRecoveryService>(sp => sp.GetRequiredService<PasswordRecoveryService>());
        if (database.IsConfigured)
        {
            services.AddHostedService<PasswordResetWorker>();
        }

        services.AddSingleton<EmailOutboxWorker>();
        services.AddSingleton<DailySummaryJob>();
        if (database.IsConfigured && email.OutboxEnabled)
        {
            services.AddHostedService(sp => sp.GetRequiredService<EmailOutboxWorker>());
        }

        if (database.IsConfigured && email.DailySummaryEnabled)
        {
            services.AddHostedService(sp => sp.GetRequiredService<DailySummaryJob>());
        }
        var reconciliation = configuration.GetSection(StockReconciliationOptions.SectionName).Get<StockReconciliationOptions>() ?? new StockReconciliationOptions();
        services.AddSingleton(reconciliation);
        if (database.IsConfigured && reconciliation.Enabled)
        {
            services.AddHostedService<StockReconciliationJob>();
        }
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
