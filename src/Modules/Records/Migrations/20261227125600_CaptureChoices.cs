using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Records.Migrations
{
    /// <inheritdoc />
    public partial class CaptureChoices : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<LocalDate>(
                name: "chosen_due",
                schema: "records",
                table: "capture",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "chosen_project",
                schema: "records",
                table: "capture",
                type: "uuid",
                nullable: true);

            // A task now has text. One made before this starts with what was captured.
            migrationBuilder.Sql(
                """
                INSERT INTO records.note
                    (entity_id, owner_id, body, version, edited_at, device_id, editor_id, session_started_at,
                     kept_version, kept_title)
                SELECT e.id, e.owner_id, COALESCE(c.text, ''), 1, e.updated_at,
                    '0193f000-0000-7000-8000-000000000001', NULL, e.updated_at, 0, NULL
                FROM records.entity e
                LEFT JOIN records.capture c ON c.entity_id = e.id
                WHERE e.kind = 'task' AND NOT EXISTS (SELECT 1 FROM records.note n WHERE n.entity_id = e.id);
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "chosen_due",
                schema: "records",
                table: "capture");

            migrationBuilder.DropColumn(
                name: "chosen_project",
                schema: "records",
                table: "capture");
        }
    }
}
