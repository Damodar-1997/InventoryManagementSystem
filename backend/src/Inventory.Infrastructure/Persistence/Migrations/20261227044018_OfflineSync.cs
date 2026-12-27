using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inventory.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class OfflineSync : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications");

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "device_created_at",
                schema: "sales",
                table: "sales_invoices",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "device_id",
                schema: "sales",
                table: "sales_invoices",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "devices",
                schema: "org",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    device_uid = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    platform = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    app_version = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    series_code = table.Column<string>(type: "character varying(6)", maxLength: 6, nullable: false),
                    last_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    last_sync_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    revoked_by = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_devices", x => x.id);
                    table.CheckConstraint("ck_devices_platform", "platform IN ('android', 'ios')");
                    table.ForeignKey(
                        name: "fk_devices_asp_net_users_user_id",
                        column: x => x.user_id,
                        principalSchema: "identity",
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_devices_tenant_set_tenant_id",
                        column: x => x.tenant_id,
                        principalSchema: "platform",
                        principalTable: "tenants",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "sync_transactions",
                schema: "sys",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    device_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    client_transaction_id = table.Column<Guid>(type: "uuid", nullable: false),
                    operation = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    subject_id = table.Column<Guid>(type: "uuid", nullable: true),
                    device_sequence = table.Column<long>(type: "bigint", nullable: false),
                    payload = table.Column<string>(type: "jsonb", nullable: false),
                    payload_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    status = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: false),
                    result = table.Column<string>(type: "jsonb", nullable: true),
                    conflict = table.Column<string>(type: "jsonb", nullable: true),
                    conflict_type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    attempts = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    device_created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    received_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    processed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    resolved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    resolved_by = table.Column<Guid>(type: "uuid", nullable: true),
                    resolution = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    resolution_notes = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sync_transactions", x => x.id);
                    table.CheckConstraint("ck_sync_transactions_operation", "operation IN ('customer.create', 'sales_invoice.create', 'sales_payment.create')");
                    table.CheckConstraint("ck_sync_transactions_resolution", "resolution IS NULL OR resolution IN ('accepted', 'rejected')");
                    table.CheckConstraint("ck_sync_transactions_status", "status IN ('received', 'applied', 'duplicate', 'conflict', 'rejected', 'resolved')");
                    table.ForeignKey(
                        name: "fk_sync_transactions_asp_net_users_user_id",
                        column: x => x.user_id,
                        principalSchema: "identity",
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_sync_transactions_devices_device_id",
                        column: x => x.device_id,
                        principalSchema: "org",
                        principalTable: "devices",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_sync_transactions_tenant_set_tenant_id",
                        column: x => x.tenant_id,
                        principalSchema: "platform",
                        principalTable: "tenants",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_sales_invoices_device_id",
                schema: "sales",
                table: "sales_invoices",
                column: "device_id");

            migrationBuilder.AddCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications",
                sql: "type IN ('new_bill', 'bill_cancelled', 'payment_received', 'low_stock', 'out_of_stock', 'daily_summary', 'stock_mismatch', 'email_failed', 'whatsapp_failed', 'sync_conflict')");

            migrationBuilder.CreateIndex(
                name: "ix_devices_user_id",
                schema: "org",
                table: "devices",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ux_devices_series",
                schema: "org",
                table: "devices",
                columns: new[] { "tenant_id", "series_code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_devices_uid",
                schema: "org",
                table: "devices",
                columns: new[] { "tenant_id", "device_uid" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_sync_transactions_device",
                schema: "sys",
                table: "sync_transactions",
                columns: new[] { "tenant_id", "device_id", "device_sequence" });

            migrationBuilder.CreateIndex(
                name: "ix_sync_transactions_device_id",
                schema: "sys",
                table: "sync_transactions",
                column: "device_id");

            migrationBuilder.CreateIndex(
                name: "ix_sync_transactions_open_conflicts",
                schema: "sys",
                table: "sync_transactions",
                columns: new[] { "tenant_id", "status" },
                filter: "status = 'conflict'");

            migrationBuilder.CreateIndex(
                name: "ix_sync_transactions_subject",
                schema: "sys",
                table: "sync_transactions",
                columns: new[] { "tenant_id", "subject_id" },
                filter: "subject_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_sync_transactions_user_id",
                schema: "sys",
                table: "sync_transactions",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ux_sync_transactions_client_txn",
                schema: "sys",
                table: "sync_transactions",
                columns: new[] { "tenant_id", "client_transaction_id" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "fk_sales_invoices_devices_device_id",
                schema: "sales",
                table: "sales_invoices",
                column: "device_id",
                principalSchema: "org",
                principalTable: "devices",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            SyncSql.Apply(migrationBuilder);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            SyncSql.Remove(migrationBuilder);

            migrationBuilder.DropForeignKey(
                name: "fk_sales_invoices_devices_device_id",
                schema: "sales",
                table: "sales_invoices");

            migrationBuilder.DropTable(
                name: "sync_transactions",
                schema: "sys");

            migrationBuilder.DropTable(
                name: "devices",
                schema: "org");

            migrationBuilder.DropIndex(
                name: "ix_sales_invoices_device_id",
                schema: "sales",
                table: "sales_invoices");

            migrationBuilder.DropCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications");

            migrationBuilder.DropColumn(
                name: "device_created_at",
                schema: "sales",
                table: "sales_invoices");

            migrationBuilder.DropColumn(
                name: "device_id",
                schema: "sales",
                table: "sales_invoices");

            migrationBuilder.AddCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications",
                sql: "type IN ('new_bill', 'bill_cancelled', 'payment_received', 'low_stock', 'out_of_stock', 'daily_summary', 'stock_mismatch', 'email_failed', 'whatsapp_failed')");
        }
    }
}
