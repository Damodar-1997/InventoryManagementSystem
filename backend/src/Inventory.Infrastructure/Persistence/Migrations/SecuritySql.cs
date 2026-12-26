using Microsoft.EntityFrameworkCore.Migrations;

namespace Inventory.Infrastructure.Persistence.Migrations;

/// <summary>
/// Raw SQL that EF Core cannot express (docs/design/schema/initial-schema.sql, last section): database roles and grants,
/// append-only triggers, and row-level security. Idempotent, so later migrations that add tenant tables call
/// <see cref="ApplyTenantRls"/> and <see cref="Grant"/> again.
/// </summary>
internal static class SecuritySql
{
    /// <summary>Schemas whose tables with a tenant_id column are put under RLS.</summary>
    private const string TenantSchemas = "'org','catalog','inventory','purchasing','sales','finance','sys'";

    public static void Apply(MigrationBuilder migrationBuilder)
    {
        CreateRoles(migrationBuilder);
        CreateFunctions(migrationBuilder);
        AddCompositeForeignKeys(migrationBuilder);
        AddAppendOnlyTriggers(migrationBuilder);
        Grant(migrationBuilder);
        ApplyTenantRls(migrationBuilder);
    }

    /// <summary>
    /// ims_app (tenant requests, subject to RLS) and ims_platform (cross-tenant, BYPASSRLS). Created without LOGIN:
    /// deployment gives them a login and a password from its secret store (deploy/postgres/init, test fixtures).
    /// </summary>
    private static void CreateRoles(MigrationBuilder mb) => mb.Sql("""
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_app') THEN
                CREATE ROLE ims_app NOLOGIN;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_platform') THEN
                CREATE ROLE ims_platform NOLOGIN BYPASSRLS;
            END IF;
        END $$;
        """);

    private static void CreateFunctions(MigrationBuilder mb)
    {
        mb.Sql("""
            CREATE OR REPLACE FUNCTION sys.current_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS $$
                SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
            $$;
            """);

        mb.Sql("""
            CREATE OR REPLACE FUNCTION sys.forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION '% is append-only', TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
            END $$;
            """);

        // Puts every table that has a tenant_id column in a tenant schema under RLS (FORCE: applies to the owner too).
        mb.Sql($$"""
            CREATE OR REPLACE FUNCTION sys.apply_tenant_rls() RETURNS void LANGUAGE plpgsql AS $fn$
            DECLARE r record;
            BEGIN
                FOR r IN
                    SELECT c.table_schema, c.table_name
                    FROM information_schema.columns c
                    JOIN information_schema.tables t
                      ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
                    WHERE c.column_name = 'tenant_id'
                      AND (c.table_schema IN ({{TenantSchemas}}) OR (c.table_schema = 'identity' AND c.table_name = 'user_branches'))
                LOOP
                    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', r.table_schema, r.table_name);
                    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', r.table_schema, r.table_name);
                    IF NOT EXISTS (SELECT 1 FROM pg_policies
                                   WHERE schemaname = r.table_schema AND tablename = r.table_name AND policyname = 'tenant_isolation') THEN
                        EXECUTE format('CREATE POLICY tenant_isolation ON %I.%I
                                        USING (tenant_id = sys.current_tenant_id())
                                        WITH CHECK (tenant_id = sys.current_tenant_id())', r.table_schema, r.table_name);
                    END IF;
                END LOOP;
            END $fn$;
            """);
    }

    /// <summary>identity.users.tenant_id is nullable (platform users), so EF can't model this composite FK.</summary>
    private static void AddCompositeForeignKeys(MigrationBuilder mb) => mb.Sql("""
        ALTER TABLE identity.user_branches
            ADD CONSTRAINT fk_user_branches_users_tenant_id_user_id
            FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users (tenant_id, id);
        """);

    private static void AddAppendOnlyTriggers(MigrationBuilder mb) => mb.Sql("""
        CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON sys.audit_logs
            FOR EACH ROW EXECUTE FUNCTION sys.forbid_change();
        CREATE TRIGGER trg_feature_hist_immutable BEFORE UPDATE OR DELETE ON platform.tenant_feature_history
            FOR EACH ROW EXECUTE FUNCTION sys.forbid_change();
        """);

    /// <summary>
    /// Least privilege: no DELETE on business tables (soft delete / cancellation instead), only on assignment tables
    /// that are replaced as a whole. Append-only tables get no UPDATE. Safe to re-run.
    /// </summary>
    public static void Grant(MigrationBuilder migrationBuilder)
    {
        ArgumentNullException.ThrowIfNull(migrationBuilder);
        migrationBuilder.Sql("""
            GRANT USAGE ON SCHEMA platform, identity, org, sys TO ims_app, ims_platform;
            GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA platform, identity, org, sys TO ims_app, ims_platform;
            GRANT EXECUTE ON FUNCTION sys.current_tenant_id() TO ims_app, ims_platform;

            GRANT DELETE ON identity.user_roles, identity.user_permissions, identity.user_branches,
                            identity.user_tokens, identity.user_claims, identity.user_logins
                TO ims_app, ims_platform;
            GRANT DELETE ON identity.role_permissions, identity.role_claims, platform.feature_dependencies
                TO ims_platform;

            REVOKE UPDATE, DELETE ON sys.audit_logs, platform.tenant_feature_history FROM ims_app, ims_platform;

            ALTER DEFAULT PRIVILEGES IN SCHEMA platform, identity, org, sys
                GRANT SELECT, INSERT, UPDATE ON TABLES TO ims_app, ims_platform;
            """);
    }

    /// <summary>
    /// Phase 2 catalog schema. Products, categories and units are never deleted (archived or deactivated instead);
    /// a product's alternate units and barcodes are replaced as a whole, so those two tables allow DELETE.
    /// </summary>
    public static void GrantCatalog(MigrationBuilder migrationBuilder)
    {
        ArgumentNullException.ThrowIfNull(migrationBuilder);
        migrationBuilder.Sql("""
            GRANT USAGE ON SCHEMA catalog TO ims_app, ims_platform;
            GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA catalog TO ims_app, ims_platform;
            GRANT SELECT, INSERT, UPDATE ON sys.file_attachments TO ims_app, ims_platform;
            GRANT DELETE ON catalog.product_units, catalog.product_barcodes TO ims_app, ims_platform;
            ALTER DEFAULT PRIVILEGES IN SCHEMA catalog
                GRANT SELECT, INSERT, UPDATE ON TABLES TO ims_app, ims_platform;
            """);
    }

    /// <summary>
    /// Phase 3 inventory schema. Nothing is deleted. The stock ledger is append-only: no UPDATE grant and a trigger
    /// that rejects UPDATE and DELETE even for the owner (docs/design/04 §1.1).
    /// </summary>
    public static void GrantInventory(MigrationBuilder migrationBuilder)
    {
        ArgumentNullException.ThrowIfNull(migrationBuilder);
        migrationBuilder.Sql("""
            GRANT USAGE ON SCHEMA inventory TO ims_app, ims_platform;
            GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA inventory TO ims_app, ims_platform;
            GRANT SELECT, INSERT, UPDATE ON sys.document_sequences TO ims_app, ims_platform;
            REVOKE UPDATE, DELETE ON inventory.stock_transactions FROM ims_app, ims_platform;
            ALTER DEFAULT PRIVILEGES IN SCHEMA inventory
                GRANT SELECT, INSERT, UPDATE ON TABLES TO ims_app, ims_platform;

            CREATE TRIGGER trg_stock_txn_immutable BEFORE UPDATE OR DELETE ON inventory.stock_transactions
                FOR EACH ROW EXECUTE FUNCTION sys.forbid_change();
            """);
    }

    public static void ApplyTenantRls(MigrationBuilder migrationBuilder)
    {
        ArgumentNullException.ThrowIfNull(migrationBuilder);
        migrationBuilder.Sql("SELECT sys.apply_tenant_rls();");
    }

    public static void Remove(MigrationBuilder migrationBuilder)
    {
        ArgumentNullException.ThrowIfNull(migrationBuilder);
        migrationBuilder.Sql("""
            DROP FUNCTION IF EXISTS sys.apply_tenant_rls();
            DROP FUNCTION IF EXISTS sys.forbid_change() CASCADE;
            DROP FUNCTION IF EXISTS sys.current_tenant_id() CASCADE;
            """);
    }
}
