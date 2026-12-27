using Microsoft.EntityFrameworkCore.Migrations;

namespace Inventory.Infrastructure.Persistence.Migrations;

/// <summary>
/// Change tracking for the phone's offline download (docs/design/05 §4.1, SyncPullService). Not in the EF model:
/// a trigger stamps sync_xid (the id of the transaction that inserted or updated the row) on every synced table, and
/// deleting a product unit or barcode leaves a tombstone, so the product is sent again. RLS covers the tombstones.
/// </summary>
internal static class SyncSql
{
    /// <summary>Tables the phone downloads; each gets sync_xid, an index and the stamping trigger.</summary>
    private static readonly string[] Tracked =
    [
        "catalog.products",
        "catalog.product_units",
        "catalog.product_barcodes",
        "inventory.stock_balances",
        "sales.customers",
    ];

    private static readonly string[] ProductChildren = ["catalog.product_units", "catalog.product_barcodes"];

    public static void Apply(MigrationBuilder mb)
    {
        ArgumentNullException.ThrowIfNull(mb);
        mb.Sql("""
            CREATE OR REPLACE FUNCTION sys.stamp_sync_xid() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                NEW.sync_xid := pg_current_xact_id()::text::bigint;
                RETURN NEW;
            END $$;
            """);

        mb.Sql("""
            CREATE TABLE sys.sync_tombstones (
                id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                tenant_id  uuid NOT NULL REFERENCES platform.tenants (id),
                entity     varchar(20) NOT NULL,
                entity_id  uuid NOT NULL,
                sync_xid   bigint NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now()
            );
            CREATE INDEX ix_sync_tombstones_xid ON sys.sync_tombstones (tenant_id, entity, sync_xid);
            """);

        mb.Sql("""
            CREATE OR REPLACE FUNCTION sys.tombstone_product_child() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                INSERT INTO sys.sync_tombstones (tenant_id, entity, entity_id, sync_xid)
                VALUES (OLD.tenant_id, 'product', OLD.product_id, pg_current_xact_id()::text::bigint);
                RETURN OLD;
            END $$;
            """);

        foreach (var table in Tracked)
        {
            var name = table.Split('.')[1];
            mb.Sql($"""
                ALTER TABLE {table} ADD COLUMN sync_xid bigint NOT NULL DEFAULT 0;
                CREATE INDEX ix_{name}_sync ON {table} (tenant_id, sync_xid);
                CREATE TRIGGER trg_{name}_sync BEFORE INSERT OR UPDATE ON {table}
                    FOR EACH ROW EXECUTE FUNCTION sys.stamp_sync_xid();
                """);
        }

        foreach (var table in ProductChildren)
        {
            var name = table.Split('.')[1];
            mb.Sql($"""
                CREATE TRIGGER trg_{name}_tombstone AFTER DELETE ON {table}
                    FOR EACH ROW EXECUTE FUNCTION sys.tombstone_product_child();
                """);
        }

        // sys schema: the default privileges let ims_app read and add tombstones. Puts them (and the new tables) under RLS.
        SecuritySql.ApplyTenantRls(mb);
    }

    public static void Remove(MigrationBuilder mb)
    {
        ArgumentNullException.ThrowIfNull(mb);
        foreach (var table in ProductChildren)
        {
            mb.Sql($"DROP TRIGGER IF EXISTS trg_{table.Split('.')[1]}_tombstone ON {table};");
        }

        foreach (var table in Tracked)
        {
            var name = table.Split('.')[1];
            mb.Sql($"""
                DROP TRIGGER IF EXISTS trg_{name}_sync ON {table};
                DROP INDEX IF EXISTS {table.Split('.')[0]}.ix_{name}_sync;
                ALTER TABLE {table} DROP COLUMN IF EXISTS sync_xid;
                """);
        }

        mb.Sql("""
            DROP FUNCTION IF EXISTS sys.tombstone_product_child();
            DROP TABLE IF EXISTS sys.sync_tombstones;
            DROP FUNCTION IF EXISTS sys.stamp_sync_xid();
            """);
    }
}
