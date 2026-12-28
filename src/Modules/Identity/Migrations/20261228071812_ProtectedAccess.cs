using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Identity.Migrations
{
    /// <inheritdoc />
    public partial class ProtectedAccess : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Instant>(
                name: "approved_until",
                schema: "identity_secrets",
                table: "session",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Instant>(
                name: "protected_until",
                schema: "identity_secrets",
                table: "session",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Instant>(
                name: "approved_until",
                schema: "identity_secrets",
                table: "device",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Instant>(
                name: "protected_until",
                schema: "identity_secrets",
                table: "device",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "approved_until",
                schema: "identity_secrets",
                table: "session");

            migrationBuilder.DropColumn(
                name: "protected_until",
                schema: "identity_secrets",
                table: "session");

            migrationBuilder.DropColumn(
                name: "approved_until",
                schema: "identity_secrets",
                table: "device");

            migrationBuilder.DropColumn(
                name: "protected_until",
                schema: "identity_secrets",
                table: "device");
        }
    }
}
