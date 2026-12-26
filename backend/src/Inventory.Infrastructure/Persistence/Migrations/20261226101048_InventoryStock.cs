using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inventory.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class InventoryStock : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropUniqueConstraint(
                name: "ak_warehouses_tenant_id_id",
                schema: "org",
                table: "warehouses");

            migrationBuilder.EnsureSchema(
                name: "inventory");

            migrationBuilder.AddUniqueConstraint(
                name: "ak_warehouse_set_tenant_id_id",
                schema: "org",
                table: "warehouses",
                columns: new[] { "tenant_id", "id" });

            migrationBuilder.CreateTable(
                name: "document_sequences",
                schema: "sys",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: true),
                    device_id = table.Column<Guid>(type: "uuid", nullable: true),
                    document_type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    fiscal_year = table.Column<short>(type: "smallint", nullable: false),
                    prefix = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: false),
                    next_number = table.Column<long>(type: "bigint", nullable: false, defaultValue: 1L),
                    padding = table.Column<short>(type: "smallint", nullable: false, defaultValue: (short)4)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_document_sequences", x => x.id);
                    table.CheckConstraint("ck_document_sequences_next", "next_number > 0");
                    table.CheckConstraint("ck_document_sequences_padding", "padding BETWEEN 1 AND 10");
                    table.ForeignKey(
                        name: "fk_document_sequences_branches_tenant_id_branch_id",
                        columns: x => new { x.tenant_id, x.branch_id },
                        principalSchema: "org",
                        principalTable: "branches",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_document_sequences_tenant_set_tenant_id",
                        column: x => x.tenant_id,
                        principalSchema: "platform",
                        principalTable: "tenants",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "product_batches",
                schema: "inventory",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    product_id = table.Column<Guid>(type: "uuid", nullable: false),
                    batch_no = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    mfg_date = table.Column<DateOnly>(type: "date", nullable: true),
                    expiry_date = table.Column<DateOnly>(type: "date", nullable: true),
                    mrp = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: true),
                    unit_cost = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    updated_by = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_product_batches", x => x.id);
                    table.UniqueConstraint("ak_product_batches_tenant_id_id", x => new { x.tenant_id, x.id });
                    table.CheckConstraint("ck_product_batches_dates", "expiry_date IS NULL OR mfg_date IS NULL OR expiry_date >= mfg_date");
                    table.ForeignKey(
                        name: "fk_product_batches_products_tenant_id_product_id",
                        columns: x => new { x.tenant_id, x.product_id },
                        principalSchema: "catalog",
                        principalTable: "products",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "stock_adjustments",
                schema: "inventory",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    adjustment_no = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    adjustment_type = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    adjustment_date = table.Column<DateOnly>(type: "date", nullable: false),
                    category_id = table.Column<Guid>(type: "uuid", nullable: true),
                    request_id = table.Column<Guid>(type: "uuid", nullable: true),
                    posted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    posted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    cancelled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    cancelled_by = table.Column<Guid>(type: "uuid", nullable: true),
                    cancel_reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    updated_by = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_adjustments", x => x.id);
                    table.UniqueConstraint("ak_stock_adjustments_tenant_id_id", x => new { x.tenant_id, x.id });
                    table.CheckConstraint("ck_stock_adjustments_status", "status IN ('draft','posted','cancelled')");
                    table.CheckConstraint("ck_stock_adjustments_type", "adjustment_type IN ('opening','stock_in','stock_out','damage','expiry','correction','physical_count')");
                    table.ForeignKey(
                        name: "fk_stock_adjustments_categories_tenant_id_category_id",
                        columns: x => new { x.tenant_id, x.category_id },
                        principalSchema: "catalog",
                        principalTable: "categories",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_adjustments_warehouse_set_tenant_id_warehouse_id",
                        columns: x => new { x.tenant_id, x.warehouse_id },
                        principalSchema: "org",
                        principalTable: "warehouses",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "stock_balances",
                schema: "inventory",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    product_id = table.Column<Guid>(type: "uuid", nullable: false),
                    batch_id = table.Column<Guid>(type: "uuid", nullable: true),
                    qty_on_hand = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false, defaultValue: 0m),
                    qty_reserved = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false, defaultValue: 0m),
                    avg_unit_cost = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: false, defaultValue: 0m),
                    last_txn_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_balances", x => x.id);
                    table.CheckConstraint("ck_stock_balances_reserved", "qty_reserved >= 0");
                    table.ForeignKey(
                        name: "fk_stock_balances_product_batches_tenant_id_batch_id",
                        columns: x => new { x.tenant_id, x.batch_id },
                        principalSchema: "inventory",
                        principalTable: "product_batches",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_balances_products_tenant_id_product_id",
                        columns: x => new { x.tenant_id, x.product_id },
                        principalSchema: "catalog",
                        principalTable: "products",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_balances_warehouse_set_tenant_id_warehouse_id",
                        columns: x => new { x.tenant_id, x.warehouse_id },
                        principalSchema: "org",
                        principalTable: "warehouses",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "stock_transactions",
                schema: "inventory",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    warehouse_id = table.Column<Guid>(type: "uuid", nullable: false),
                    product_id = table.Column<Guid>(type: "uuid", nullable: false),
                    batch_id = table.Column<Guid>(type: "uuid", nullable: true),
                    txn_type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                    entered_unit_id = table.Column<Guid>(type: "uuid", nullable: true),
                    entered_quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: true),
                    conversion_factor = table.Column<decimal>(type: "numeric(18,6)", precision: 18, scale: 6, nullable: true),
                    unit_cost = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: false),
                    total_cost = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
                    balance_after = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                    reference_type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    reference_id = table.Column<Guid>(type: "uuid", nullable: false),
                    reference_line_id = table.Column<Guid>(type: "uuid", nullable: true),
                    reference_no = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    reason = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    reversal_of_id = table.Column<Guid>(type: "uuid", nullable: true),
                    occurred_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_transactions", x => x.id);
                    table.UniqueConstraint("ak_stock_transactions_tenant_id_id", x => new { x.tenant_id, x.id });
                    table.CheckConstraint("ck_stock_transactions_quantity", "quantity <> 0");
                    table.CheckConstraint("ck_stock_transactions_type", "txn_type IN ('opening','stock_in','stock_out','purchase_receipt','purchase_receipt_cancel','purchase_return','sale','sale_cancel','sales_return','damage','expiry_writeoff','correction','physical_count','transfer_out','transfer_in','transfer_cancel')");
                    table.ForeignKey(
                        name: "fk_stock_transactions_product_batches_tenant_id_batch_id",
                        columns: x => new { x.tenant_id, x.batch_id },
                        principalSchema: "inventory",
                        principalTable: "product_batches",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_transactions_products_tenant_id_product_id",
                        columns: x => new { x.tenant_id, x.product_id },
                        principalSchema: "catalog",
                        principalTable: "products",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_transactions_stock_transactions_tenant_id_reversal_of",
                        columns: x => new { x.tenant_id, x.reversal_of_id },
                        principalSchema: "inventory",
                        principalTable: "stock_transactions",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_transactions_units_tenant_id_entered_unit_id",
                        columns: x => new { x.tenant_id, x.entered_unit_id },
                        principalSchema: "catalog",
                        principalTable: "units",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_transactions_warehouse_set_tenant_id_warehouse_id",
                        columns: x => new { x.tenant_id, x.warehouse_id },
                        principalSchema: "org",
                        principalTable: "warehouses",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "stock_adjustment_items",
                schema: "inventory",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    adjustment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    line_no = table.Column<int>(type: "integer", nullable: false),
                    product_id = table.Column<Guid>(type: "uuid", nullable: false),
                    batch_id = table.Column<Guid>(type: "uuid", nullable: true),
                    entered_unit_id = table.Column<Guid>(type: "uuid", nullable: true),
                    entered_quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: true),
                    conversion_factor = table.Column<decimal>(type: "numeric(18,6)", precision: 18, scale: 6, nullable: false, defaultValue: 1m),
                    system_qty = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: true),
                    counted_qty = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: true),
                    quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: false),
                    unit_cost = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_adjustment_items", x => x.id);
                    table.CheckConstraint("ck_stock_adjustment_items_counted", "counted_qty IS NULL OR counted_qty >= 0");
                    table.ForeignKey(
                        name: "fk_stock_adjustment_items_product_batches_tenant_id_batch_id",
                        columns: x => new { x.tenant_id, x.batch_id },
                        principalSchema: "inventory",
                        principalTable: "product_batches",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_adjustment_items_products_tenant_id_product_id",
                        columns: x => new { x.tenant_id, x.product_id },
                        principalSchema: "catalog",
                        principalTable: "products",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_adjustment_items_stock_adjustments_tenant_id_adjustme",
                        columns: x => new { x.tenant_id, x.adjustment_id },
                        principalSchema: "inventory",
                        principalTable: "stock_adjustments",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_stock_adjustment_items_units_tenant_id_entered_unit_id",
                        columns: x => new { x.tenant_id, x.entered_unit_id },
                        principalSchema: "catalog",
                        principalTable: "units",
                        principalColumns: new[] { "tenant_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ux_document_sequences_series",
                schema: "sys",
                table: "document_sequences",
                columns: new[] { "tenant_id", "branch_id", "device_id", "document_type", "fiscal_year" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.CreateIndex(
                name: "ix_product_batches_expiry",
                schema: "inventory",
                table: "product_batches",
                columns: new[] { "tenant_id", "expiry_date" },
                filter: "expiry_date IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ux_product_batches_batch_no",
                schema: "inventory",
                table: "product_batches",
                columns: new[] { "tenant_id", "product_id", "batch_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustment_items_product",
                schema: "inventory",
                table: "stock_adjustment_items",
                columns: new[] { "tenant_id", "adjustment_id", "product_id", "batch_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustment_items_tenant_id_batch_id",
                schema: "inventory",
                table: "stock_adjustment_items",
                columns: new[] { "tenant_id", "batch_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustment_items_tenant_id_entered_unit_id",
                schema: "inventory",
                table: "stock_adjustment_items",
                columns: new[] { "tenant_id", "entered_unit_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustment_items_tenant_id_product_id",
                schema: "inventory",
                table: "stock_adjustment_items",
                columns: new[] { "tenant_id", "product_id" });

            migrationBuilder.CreateIndex(
                name: "ux_stock_adjustment_items_line",
                schema: "inventory",
                table: "stock_adjustment_items",
                columns: new[] { "tenant_id", "adjustment_id", "line_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustments_date",
                schema: "inventory",
                table: "stock_adjustments",
                columns: new[] { "tenant_id", "adjustment_date" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustments_tenant_id_category_id",
                schema: "inventory",
                table: "stock_adjustments",
                columns: new[] { "tenant_id", "category_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_adjustments_tenant_id_warehouse_id",
                schema: "inventory",
                table: "stock_adjustments",
                columns: new[] { "tenant_id", "warehouse_id" });

            migrationBuilder.CreateIndex(
                name: "ux_stock_adjustments_no",
                schema: "inventory",
                table: "stock_adjustments",
                columns: new[] { "tenant_id", "adjustment_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_stock_adjustments_request",
                schema: "inventory",
                table: "stock_adjustments",
                columns: new[] { "tenant_id", "request_id" },
                unique: true,
                filter: "request_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_stock_balances_product",
                schema: "inventory",
                table: "stock_balances",
                columns: new[] { "tenant_id", "product_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_balances_tenant_id_batch_id",
                schema: "inventory",
                table: "stock_balances",
                columns: new[] { "tenant_id", "batch_id" });

            migrationBuilder.CreateIndex(
                name: "ux_stock_balances_position",
                schema: "inventory",
                table: "stock_balances",
                columns: new[] { "tenant_id", "warehouse_id", "product_id", "batch_id" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.CreateIndex(
                name: "ix_stock_transactions_tenant_id_batch_id",
                schema: "inventory",
                table: "stock_transactions",
                columns: new[] { "tenant_id", "batch_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_transactions_tenant_id_entered_unit_id",
                schema: "inventory",
                table: "stock_transactions",
                columns: new[] { "tenant_id", "entered_unit_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_transactions_tenant_id_warehouse_id",
                schema: "inventory",
                table: "stock_transactions",
                columns: new[] { "tenant_id", "warehouse_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_txn_product_time",
                schema: "inventory",
                table: "stock_transactions",
                columns: new[] { "tenant_id", "product_id", "warehouse_id", "occurred_at" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_txn_reference",
                schema: "inventory",
                table: "stock_transactions",
                columns: new[] { "tenant_id", "reference_type", "reference_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_txn_time",
                schema: "inventory",
                table: "stock_transactions",
                columns: new[] { "tenant_id", "occurred_at" });

            migrationBuilder.CreateIndex(
                name: "ux_stock_txn_reversal",
                schema: "inventory",
                table: "stock_transactions",
                columns: new[] { "tenant_id", "reversal_of_id" },
                unique: true,
                filter: "reversal_of_id IS NOT NULL");

            // Grants, the append-only ledger trigger, then RLS on every new table with a tenant_id (see SecuritySql).
            SecuritySql.GrantInventory(migrationBuilder);
            SecuritySql.ApplyTenantRls(migrationBuilder);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "document_sequences",
                schema: "sys");

            migrationBuilder.DropTable(
                name: "stock_adjustment_items",
                schema: "inventory");

            migrationBuilder.DropTable(
                name: "stock_balances",
                schema: "inventory");

            migrationBuilder.DropTable(
                name: "stock_transactions",
                schema: "inventory");

            migrationBuilder.DropTable(
                name: "stock_adjustments",
                schema: "inventory");

            migrationBuilder.DropTable(
                name: "product_batches",
                schema: "inventory");

            migrationBuilder.DropUniqueConstraint(
                name: "ak_warehouse_set_tenant_id_id",
                schema: "org",
                table: "warehouses");

            migrationBuilder.AddUniqueConstraint(
                name: "ak_warehouses_tenant_id_id",
                schema: "org",
                table: "warehouses",
                columns: new[] { "tenant_id", "id" });
        }
    }
}
