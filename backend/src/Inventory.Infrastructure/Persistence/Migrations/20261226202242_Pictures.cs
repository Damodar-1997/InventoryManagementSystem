using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inventory.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class Pictures : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "photo_file_id",
                schema: "identity",
                table: "users",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "logo_file_id",
                schema: "platform",
                table: "tenants",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_tenant_id_photo_file_id",
                schema: "identity",
                table: "users",
                columns: new[] { "tenant_id", "photo_file_id" });

            migrationBuilder.CreateIndex(
                name: "ix_tenants_id_logo_file_id",
                schema: "platform",
                table: "tenants",
                columns: new[] { "id", "logo_file_id" });

            migrationBuilder.AddForeignKey(
                name: "fk_tenants_file_attachments_id_logo_file_id",
                schema: "platform",
                table: "tenants",
                columns: new[] { "id", "logo_file_id" },
                principalSchema: "sys",
                principalTable: "file_attachments",
                principalColumns: new[] { "tenant_id", "id" },
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_users_file_attachments_tenant_id_photo_file_id",
                schema: "identity",
                table: "users",
                columns: new[] { "tenant_id", "photo_file_id" },
                principalSchema: "sys",
                principalTable: "file_attachments",
                principalColumns: new[] { "tenant_id", "id" },
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_tenants_file_attachments_id_logo_file_id",
                schema: "platform",
                table: "tenants");

            migrationBuilder.DropForeignKey(
                name: "fk_users_file_attachments_tenant_id_photo_file_id",
                schema: "identity",
                table: "users");

            migrationBuilder.DropIndex(
                name: "ix_users_tenant_id_photo_file_id",
                schema: "identity",
                table: "users");

            migrationBuilder.DropIndex(
                name: "ix_tenants_id_logo_file_id",
                schema: "platform",
                table: "tenants");

            migrationBuilder.DropColumn(
                name: "photo_file_id",
                schema: "identity",
                table: "users");

            migrationBuilder.DropColumn(
                name: "logo_file_id",
                schema: "platform",
                table: "tenants");
        }
    }
}
