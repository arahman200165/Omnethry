using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Records.Migrations
{
    /// <inheritdoc />
    public partial class CapturesAndInbox : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "capture",
                schema: "records",
                columns: table => new
                {
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    text = table.Column<string>(type: "character varying(50000)", maxLength: 50000, nullable: false),
                    source = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    source_title = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    source_app = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    captured_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    received_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_capture", x => x.entity_id);
                    table.CheckConstraint("ck_capture_source", "source IN ('web', 'android', 'androidshare')");
                    table.ForeignKey(
                        name: "fk_capture_entity_entity_id",
                        column: x => x.entity_id,
                        principalSchema: "records",
                        principalTable: "entity",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "inbox_entry",
                schema: "records",
                columns: table => new
                {
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    filed_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    closed_by_conversion = table.Column<bool>(type: "boolean", nullable: false),
                    defer_until = table.Column<LocalDate>(type: "date", nullable: true),
                    surfaced_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_inbox_entry", x => x.entity_id);
                    table.ForeignKey(
                        name: "fk_inbox_entry_entity_entity_id",
                        column: x => x.entity_id,
                        principalSchema: "records",
                        principalTable: "entity",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_entity_owner_id_created_at_id",
                schema: "records",
                table: "entity",
                columns: new[] { "owner_id", "created_at", "id" });

            migrationBuilder.CreateIndex(
                name: "ix_inbox_entry_owner_id_surfaced_at_entity_id",
                schema: "records",
                table: "inbox_entry",
                columns: new[] { "owner_id", "surfaced_at", "entity_id" },
                filter: "filed_at IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "capture",
                schema: "records");

            migrationBuilder.DropTable(
                name: "inbox_entry",
                schema: "records");

            migrationBuilder.DropIndex(
                name: "ix_entity_owner_id_created_at_id",
                schema: "records",
                table: "entity");
        }
    }
}
