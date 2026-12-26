namespace Inventory.Infrastructure.Persistence;

/// <summary>
/// Connection strings (section <c>ConnectionStrings</c>), one per PostgreSQL role (docs/design/schema, roles section):
/// <list type="bullet">
///   <item><c>Inventory</c>: ims_app, subject to RLS. Every tenant request.</item>
///   <item><c>InventoryPlatform</c>: ims_platform, BYPASSRLS. Super Admin, provisioning, catalogue sync, jobs.</item>
///   <item><c>InventoryOwner</c>: ims_owner, owns the schema. Migrations only; optional at runtime.</item>
/// </list>
/// </summary>
public sealed class DatabaseOptions
{
    public string? Inventory { get; set; }

    public string? InventoryPlatform { get; set; }

    public string? InventoryOwner { get; set; }

    /// <summary>Section <c>Database:ApplyMigrationsOnStartup</c>. On in development and docker compose; off when a deploy step migrates.</summary>
    public bool ApplyMigrationsOnStartup { get; set; }

    public bool IsConfigured => !string.IsNullOrWhiteSpace(Inventory) && !string.IsNullOrWhiteSpace(InventoryPlatform);
}

/// <summary>The two runtime data sources; which one a DbContext uses depends on the request scope.</summary>
public sealed class InventoryDataSources(Npgsql.NpgsqlDataSource app, Npgsql.NpgsqlDataSource platform) : IAsyncDisposable
{
    public Npgsql.NpgsqlDataSource App { get; } = app;

    public Npgsql.NpgsqlDataSource Platform { get; } = platform;

    public async ValueTask DisposeAsync()
    {
        await App.DisposeAsync().ConfigureAwait(false);
        await Platform.DisposeAsync().ConfigureAwait(false);
    }
}
