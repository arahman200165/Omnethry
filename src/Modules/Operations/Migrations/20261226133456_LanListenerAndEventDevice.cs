using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Operations.Migrations
{
    /// <inheritdoc />
    public partial class LanListenerAndEventDevice : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "device_id",
                schema: "operations",
                table: "event",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "lan_listener",
                schema: "operations",
                columns: table => new
                {
                    singleton = table.Column<bool>(type: "boolean", nullable: false),
                    address = table.Column<string>(type: "character varying(45)", maxLength: 45, nullable: false),
                    port = table.Column<int>(type: "integer", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_lan_listener", x => x.singleton);
                    table.CheckConstraint("ck_lan_listener_singleton", "singleton");
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "lan_listener",
                schema: "operations");

            migrationBuilder.DropColumn(
                name: "device_id",
                schema: "operations",
                table: "event");
        }
    }
}
