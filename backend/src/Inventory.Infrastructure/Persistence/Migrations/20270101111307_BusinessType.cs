using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inventory.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class BusinessType : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "business_type",
                schema: "platform",
                table: "tenants",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "general");

            migrationBuilder.AddCheckConstraint(
                name: "ck_tenants_business_type",
                schema: "platform",
                table: "tenants",
                sql: "business_type IN ('general','grocery','food','electrical')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_tenants_business_type",
                schema: "platform",
                table: "tenants");

            migrationBuilder.DropColumn(
                name: "business_type",
                schema: "platform",
                table: "tenants");
        }
    }
}
