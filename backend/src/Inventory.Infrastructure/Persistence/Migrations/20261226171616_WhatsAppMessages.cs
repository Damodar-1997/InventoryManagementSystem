using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inventory.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class WhatsAppMessages : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications");

            migrationBuilder.CreateTable(
                name: "outbound_whatsapp",
                schema: "sys",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    to_number = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: false),
                    to_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    template_name = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    language_code = table.Column<string>(type: "character varying(15)", maxLength: 15, nullable: false),
                    parameters = table.Column<string[]>(type: "text[]", nullable: false),
                    entity_type = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
                    entity_id = table.Column<Guid>(type: "uuid", nullable: true),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    attempts = table.Column<int>(type: "integer", nullable: false),
                    next_attempt_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    last_error = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    provider_message_id = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: true),
                    sent_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_outbound_whatsapp", x => x.id);
                    table.CheckConstraint("ck_outbound_whatsapp_attempts", "attempts >= 0");
                    table.CheckConstraint("ck_outbound_whatsapp_kind", "kind IN ('invoice', 'receipt', 'reminder', 'test')");
                    table.CheckConstraint("ck_outbound_whatsapp_number", "to_number ~ '^91[6-9][0-9]{9}$'");
                    table.CheckConstraint("ck_outbound_whatsapp_status", "status IN ('pending', 'sent', 'failed')");
                    table.ForeignKey(
                        name: "fk_outbound_whatsapp_tenant_set_tenant_id",
                        column: x => x.tenant_id,
                        principalSchema: "platform",
                        principalTable: "tenants",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications",
                sql: "type IN ('new_bill', 'bill_cancelled', 'payment_received', 'low_stock', 'out_of_stock', 'daily_summary', 'stock_mismatch', 'email_failed', 'whatsapp_failed')");

            migrationBuilder.CreateIndex(
                name: "ix_outbound_whatsapp_due",
                schema: "sys",
                table: "outbound_whatsapp",
                column: "next_attempt_at",
                filter: "status = 'pending'");

            migrationBuilder.CreateIndex(
                name: "ix_outbound_whatsapp_entity",
                schema: "sys",
                table: "outbound_whatsapp",
                columns: new[] { "tenant_id", "entity_type", "entity_id" });

            // sys schema: default privileges already let ims_app read, add and update rows. RLS on the new table.
            SecuritySql.ApplyTenantRls(migrationBuilder);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "outbound_whatsapp",
                schema: "sys");

            migrationBuilder.DropCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications");

            migrationBuilder.AddCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications",
                sql: "type IN ('new_bill', 'bill_cancelled', 'payment_received', 'low_stock', 'out_of_stock', 'daily_summary', 'stock_mismatch', 'email_failed')");
        }
    }
}
