using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inventory.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class CustomRoles : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "archived_at",
                schema: "identity",
                table: "roles",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "description",
                schema: "identity",
                table: "roles",
                type: "character varying(300)",
                maxLength: 300,
                nullable: true);

            // A business's own roles are edited by the business (ims_app): unticked permissions are removed. The rows are
            // reached only through the business's own role ids (the tenant query filter on roles), as user_roles already is.
            migrationBuilder.Sql("GRANT DELETE ON identity.role_permissions TO ims_app;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("REVOKE DELETE ON identity.role_permissions FROM ims_app;");

            migrationBuilder.DropColumn(
                name: "archived_at",
                schema: "identity",
                table: "roles");

            migrationBuilder.DropColumn(
                name: "description",
                schema: "identity",
                table: "roles");
        }
    }
}
