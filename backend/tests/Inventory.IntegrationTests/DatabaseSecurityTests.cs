using Inventory.IntegrationTests.Support;
using Npgsql;

namespace Inventory.IntegrationTests;

/// <summary>
/// Layers 3 and 4 of tenant isolation, checked in PostgreSQL itself as the ims_app role, bypassing EF Core entirely:
/// raw SQL from a tenant connection sees and writes only its own tenant's rows.
/// </summary>
public class DatabaseSecurityTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Every_tenant_table_has_forced_row_level_security_with_a_policy()
    {
        api.RequireDatabase();
        await using var connection = new NpgsqlConnection(api.OwnerConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT n.nspname || '.' || c.relname
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN information_schema.columns col ON col.table_schema = n.nspname AND col.table_name = c.relname AND col.column_name = 'tenant_id'
            WHERE c.relkind = 'r'
              AND (n.nspname IN ('org','catalog','inventory','purchasing','sales','finance','sys') OR (n.nspname = 'identity' AND c.relname = 'user_branches'))
              AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
                   OR NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = n.nspname AND p.tablename = c.relname AND p.policyname = 'tenant_isolation'))
            """;
        var unprotected = new List<string>();
        await using (var reader = await command.ExecuteReaderAsync(Ct))
        {
            while (await reader.ReadAsync(Ct))
            {
                unprotected.Add(reader.GetString(0));
            }
        }

        unprotected.ShouldBeEmpty();
    }

    [Fact]
    public async Task Raw_sql_as_ims_app_sees_and_writes_only_the_current_tenant()
    {
        api.RequireDatabase();
        var a = await Api.CreateTenantAsync(api);
        var b = await Api.CreateTenantAsync(api);

        await using var connection = new NpgsqlConnection(api.AppConnectionString);
        await connection.OpenAsync(Ct);
        await ExecAsync(connection, $"SELECT set_config('app.tenant_id', '{a.Id}', false)");

        (await ScalarAsync(connection, "SELECT count(*) FROM org.branches")).ShouldBe(1L);
        (await ScalarAsync(connection, $"SELECT count(*) FROM org.branches WHERE tenant_id = '{b.Id}'")).ShouldBe(0L);

        var insertIntoB = $"""
            INSERT INTO org.branches (id, tenant_id, code, name, is_default, is_active, created_at)
            VALUES (gen_random_uuid(), '{b.Id}', 'EVIL', 'Evil branch', false, true, now())
            """;
        var denied = await Should.ThrowAsync<PostgresException>(() => ExecAsync(connection, insertIntoB));
        denied.SqlState.ShouldBe(PostgresErrorCodes.InsufficientPrivilege); // RLS WITH CHECK violation

        // No tenant set: nothing is visible at all.
        await ExecAsync(connection, "SELECT set_config('app.tenant_id', '', false)");
        (await ScalarAsync(connection, "SELECT count(*) FROM org.branches")).ShouldBe(0L);
    }

    [Fact]
    public async Task Audit_log_is_append_only()
    {
        api.RequireDatabase();
        await using var connection = new NpgsqlConnection(api.OwnerConnectionString);
        await connection.OpenAsync(Ct);

        // Even the schema owner cannot rewrite history: the trigger refuses it.
        await Should.ThrowAsync<PostgresException>(() => ExecAsync(connection, "UPDATE sys.audit_logs SET action = 'x'"));
        await Should.ThrowAsync<PostgresException>(() => ExecAsync(connection, "DELETE FROM platform.tenant_feature_history"));
    }

    [Fact]
    public async Task Cross_tenant_references_are_rejected_by_composite_foreign_keys()
    {
        api.RequireDatabase();
        var a = await Api.CreateTenantAsync(api);
        var b = await Api.CreateTenantAsync(api);
        await using var connection = new NpgsqlConnection(api.OwnerConnectionString);
        await connection.OpenAsync(Ct);
        var branchOfB = (Guid)(await ScalarObjectAsync(connection, $"SELECT id FROM org.branches WHERE tenant_id = '{b.Id}'"))!;

        // A warehouse of tenant A that points at tenant B's branch cannot exist, whoever writes it.
        var crossTenant = $"""
            INSERT INTO org.warehouses (id, tenant_id, branch_id, code, name, is_default, is_active, created_at)
            VALUES (gen_random_uuid(), '{a.Id}', '{branchOfB}', 'X', 'Cross', false, true, now())
            """;
        var error = await Should.ThrowAsync<PostgresException>(() => ExecAsync(connection, crossTenant));
        error.SqlState.ShouldBe(PostgresErrorCodes.ForeignKeyViolation);
    }

    private static async Task ExecAsync(NpgsqlConnection connection, string sql)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync(Ct);
    }

    private static async Task<long> ScalarAsync(NpgsqlConnection connection, string sql) =>
        Convert.ToInt64(await ScalarObjectAsync(connection, sql), System.Globalization.CultureInfo.InvariantCulture);

    private static async Task<object?> ScalarObjectAsync(NpgsqlConnection connection, string sql)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        return await command.ExecuteScalarAsync(Ct);
    }
}
