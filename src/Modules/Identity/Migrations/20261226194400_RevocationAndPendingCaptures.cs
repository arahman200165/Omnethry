using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Identity.Migrations
{
    /// <inheritdoc />
    public partial class RevocationAndPendingCaptures : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "pending_captures",
                schema: "identity_secrets",
                table: "device",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Instant>(
                name: "pending_reported_at",
                schema: "identity_secrets",
                table: "device",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "revoked_device",
                schema: "identity_secrets",
                columns: table => new
                {
                    device_id = table.Column<Guid>(type: "uuid", nullable: false),
                    public_key = table.Column<byte[]>(type: "bytea", nullable: false),
                    revoked_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_revoked_device", x => x.device_id);
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "revoked_device",
                schema: "identity_secrets");

            migrationBuilder.DropColumn(
                name: "pending_captures",
                schema: "identity_secrets",
                table: "device");

            migrationBuilder.DropColumn(
                name: "pending_reported_at",
                schema: "identity_secrets",
                table: "device");
        }
    }
}
