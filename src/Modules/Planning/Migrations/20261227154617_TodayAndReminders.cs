using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Planning.Migrations
{
    /// <inheritdoc />
    public partial class TodayAndReminders : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Instant>(
                name: "due_at",
                schema: "planning",
                table: "task",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<LocalTime>(
                name: "due_time",
                schema: "planning",
                table: "task",
                type: "time",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "due_zone",
                schema: "planning",
                table: "task",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "commitment",
                schema: "planning",
                columns: table => new
                {
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    date = table.Column<LocalDate>(type: "date", nullable: false),
                    record_id = table.Column<Guid>(type: "uuid", nullable: false),
                    slot = table.Column<int>(type: "integer", nullable: false),
                    pinned_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_commitment", x => new { x.owner_id, x.date, x.record_id });
                    table.CheckConstraint("ck_commitment_slot", "slot BETWEEN 0 AND 2");
                });

            migrationBuilder.CreateTable(
                name: "reminder",
                schema: "planning",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    record_id = table.Column<Guid>(type: "uuid", nullable: false),
                    at_date = table.Column<LocalDate>(type: "date", nullable: true),
                    at_time = table.Column<LocalTime>(type: "time", nullable: true),
                    at_zone = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    days_before = table.Column<int>(type: "integer", nullable: true),
                    minutes_before = table.Column<int>(type: "integer", nullable: true),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    snoozed_from = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    snoozed_until = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    dismissed_for = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    cleared_before = table.Column<Instant>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_reminder", x => x.id);
                    table.CheckConstraint("ck_reminder_when", "(at IS NULL) <> (days_before IS NULL) AND (days_before IS NULL) = (minutes_before IS NULL)");
                });

            migrationBuilder.CreateTable(
                name: "work_week",
                schema: "planning",
                columns: table => new
                {
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    revision = table.Column<long>(type: "bigint", nullable: false),
                    buffer_minutes = table.Column<int>(type: "integer", nullable: false),
                    starts = table.Column<int[]>(type: "integer[]", nullable: false),
                    ends = table.Column<int[]>(type: "integer[]", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_work_week", x => x.owner_id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_task_owner_id_due",
                schema: "planning",
                table: "task",
                columns: new[] { "owner_id", "due" });

            migrationBuilder.CreateIndex(
                name: "ix_task_owner_id_planned",
                schema: "planning",
                table: "task",
                columns: new[] { "owner_id", "planned" });

            migrationBuilder.AddCheckConstraint(
                name: "ck_task_due_time",
                schema: "planning",
                table: "task",
                sql: "(due_time IS NULL) = (due_zone IS NULL) AND (due_time IS NULL) = (due_at IS NULL) AND (due_time IS NULL OR due IS NOT NULL)");

            migrationBuilder.CreateIndex(
                name: "ix_commitment_owner_id_date_slot",
                schema: "planning",
                table: "commitment",
                columns: new[] { "owner_id", "date", "slot" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_reminder_owner_id",
                schema: "planning",
                table: "reminder",
                column: "owner_id");

            migrationBuilder.CreateIndex(
                name: "ix_reminder_record_id",
                schema: "planning",
                table: "reminder",
                column: "record_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "commitment",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "reminder",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "work_week",
                schema: "planning");

            migrationBuilder.DropIndex(
                name: "ix_task_owner_id_due",
                schema: "planning",
                table: "task");

            migrationBuilder.DropIndex(
                name: "ix_task_owner_id_planned",
                schema: "planning",
                table: "task");

            migrationBuilder.DropCheckConstraint(
                name: "ck_task_due_time",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "due_at",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "due_time",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "due_zone",
                schema: "planning",
                table: "task");
        }
    }
}
