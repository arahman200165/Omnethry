using System;
using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Operations.Migrations
{
    /// <inheritdoc />
    public partial class EventsJobsAndReceiptKey : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropPrimaryKey(
                name: "pk_command_receipt",
                schema: "operations",
                table: "command_receipt");

            // The actor of an earlier receipt is the owner, and could only have used a browser.
            migrationBuilder.RenameColumn(
                name: "actor_id",
                schema: "operations",
                table: "command_receipt",
                newName: "owner_id");

            migrationBuilder.AddColumn<Guid>(
                name: "device_id",
                schema: "operations",
                table: "command_receipt",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("0193f000-0000-7000-8000-000000000001"));

            // The default only fills existing rows.
            migrationBuilder.Sql("ALTER TABLE operations.command_receipt ALTER COLUMN device_id DROP DEFAULT");

            migrationBuilder.AddColumn<List<Guid>>(
                name: "event_ids",
                schema: "operations",
                table: "command_receipt",
                type: "uuid[]",
                nullable: false,
                defaultValueSql: "'{}'::uuid[]");

            migrationBuilder.Sql("ALTER TABLE operations.command_receipt ALTER COLUMN event_ids DROP DEFAULT");

            migrationBuilder.AddColumn<Guid>(
                name: "subject_id",
                schema: "operations",
                table: "command_receipt",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddPrimaryKey(
                name: "pk_command_receipt",
                schema: "operations",
                table: "command_receipt",
                columns: new[] { "epoch", "owner_id", "device_id", "command_id" });

            migrationBuilder.CreateTable(
                name: "event",
                schema: "operations",
                columns: table => new
                {
                    event_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    schema_version = table.Column<int>(type: "integer", nullable: false),
                    subject_id = table.Column<Guid>(type: "uuid", nullable: false),
                    revision = table.Column<long>(type: "bigint", nullable: false),
                    occurred_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    recorded_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    correlation_id = table.Column<string>(type: "text", nullable: false),
                    cause_id = table.Column<Guid>(type: "uuid", nullable: false),
                    origin = table.Column<string>(type: "text", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    changed_fields = table.Column<List<string>>(type: "text[]", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_event", x => x.event_id);
                });

            migrationBuilder.CreateTable(
                name: "job",
                schema: "operations",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    payload = table.Column<string>(type: "jsonb", nullable: false),
                    effect_key = table.Column<string>(type: "text", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: true),
                    correlation_id = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    due_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    next_try_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    lease_until = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    lease_token = table.Column<Guid>(type: "uuid", nullable: true),
                    started_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    attempts = table.Column<int>(type: "integer", nullable: false),
                    state = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    finished_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    error_code = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_job", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_event_recorded_at",
                schema: "operations",
                table: "event",
                column: "recorded_at");

            migrationBuilder.CreateIndex(
                name: "ix_event_subject_id_revision",
                schema: "operations",
                table: "event",
                columns: new[] { "subject_id", "revision" });

            migrationBuilder.CreateIndex(
                name: "ix_job_effect_key",
                schema: "operations",
                table: "job",
                column: "effect_key",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_job_next_try_at",
                schema: "operations",
                table: "job",
                column: "next_try_at",
                filter: "state IN ('pending', 'running')");

            // History is only added to. Purge will delete, not rewrite.
            migrationBuilder.Sql("REVOKE UPDATE ON operations.event FROM omnethry_app");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "event",
                schema: "operations");

            migrationBuilder.DropTable(
                name: "job",
                schema: "operations");

            migrationBuilder.DropPrimaryKey(
                name: "pk_command_receipt",
                schema: "operations",
                table: "command_receipt");

            migrationBuilder.DropColumn(
                name: "device_id",
                schema: "operations",
                table: "command_receipt");

            migrationBuilder.DropColumn(
                name: "event_ids",
                schema: "operations",
                table: "command_receipt");

            migrationBuilder.DropColumn(
                name: "subject_id",
                schema: "operations",
                table: "command_receipt");

            migrationBuilder.RenameColumn(
                name: "owner_id",
                schema: "operations",
                table: "command_receipt",
                newName: "actor_id");

            migrationBuilder.AddPrimaryKey(
                name: "pk_command_receipt",
                schema: "operations",
                table: "command_receipt",
                column: "command_id");
        }
    }
}
