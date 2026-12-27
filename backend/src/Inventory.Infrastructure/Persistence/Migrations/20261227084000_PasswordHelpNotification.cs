using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inventory.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class PasswordHelpNotification : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications");

            migrationBuilder.AddCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications",
                sql: "type IN ('new_bill', 'bill_cancelled', 'payment_received', 'low_stock', 'out_of_stock', 'daily_summary', 'stock_mismatch', 'email_failed', 'whatsapp_failed', 'sync_conflict', 'password_help')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications");

            migrationBuilder.AddCheckConstraint(
                name: "ck_notifications_type",
                schema: "sys",
                table: "notifications",
                sql: "type IN ('new_bill', 'bill_cancelled', 'payment_received', 'low_stock', 'out_of_stock', 'daily_summary', 'stock_mismatch', 'email_failed', 'whatsapp_failed', 'sync_conflict')");
        }
    }
}
