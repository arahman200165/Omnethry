using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Omnethry.Modules.Identity.Migrations
{
    /// <inheritdoc />
    public partial class DeviceNames : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "device_name",
                schema: "identity",
                columns: table => new
                {
                    device_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    label = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_device_name", x => x.device_id);
                });

            // Phones already paired keep their names in history too.
            migrationBuilder.Sql(
                "INSERT INTO identity.device_name (device_id, owner_id, label) "
                + "SELECT id, owner_id, label FROM identity_secrets.device");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "device_name",
                schema: "identity");
        }
    }
}
