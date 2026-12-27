using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Planning.Migrations
{
    /// <inheritdoc />
    public partial class TasksAndProjects : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_task_state",
                schema: "planning",
                table: "task");

            migrationBuilder.AddColumn<Instant>(
                name: "completed_at",
                schema: "planning",
                table: "task",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<LocalDate>(
                name: "due",
                schema: "planning",
                table: "task",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "estimate_minutes",
                schema: "planning",
                table: "task",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<LocalDate>(
                name: "planned",
                schema: "planning",
                table: "task",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "priority",
                schema: "planning",
                table: "task",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "waiting_reason",
                schema: "planning",
                table: "task",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "checklist_item",
                schema: "planning",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    text = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    done = table.Column<bool>(type: "boolean", nullable: false),
                    position = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_checklist_item", x => x.id);
                    table.ForeignKey(
                        name: "fk_checklist_item_task_entity_id",
                        column: x => x.entity_id,
                        principalSchema: "planning",
                        principalTable: "task",
                        principalColumn: "entity_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "project",
                schema: "planning",
                columns: table => new
                {
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    state = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    outcome = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    target_date = table.Column<LocalDate>(type: "date", nullable: true),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_project", x => x.entity_id);
                    table.CheckConstraint("ck_project_state", "state IN ('active', 'onHold', 'completed', 'cancelled')");
                });

            migrationBuilder.CreateTable(
                name: "status_change",
                schema: "planning",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    from_state = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    to_state = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    correction = table.Column<bool>(type: "boolean", nullable: false),
                    at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_status_change", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "project_item",
                schema: "planning",
                columns: table => new
                {
                    record_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    project_id = table.Column<Guid>(type: "uuid", nullable: false),
                    position = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_project_item", x => x.record_id);
                    table.ForeignKey(
                        name: "fk_project_item_project_project_id",
                        column: x => x.project_id,
                        principalSchema: "planning",
                        principalTable: "project",
                        principalColumn: "entity_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_task_estimate",
                schema: "planning",
                table: "task",
                sql: "estimate_minutes >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_task_priority",
                schema: "planning",
                table: "task",
                sql: "priority BETWEEN 1 AND 4");

            migrationBuilder.AddCheckConstraint(
                name: "ck_task_state",
                schema: "planning",
                table: "task",
                sql: "state IN ('open', 'doing', 'waiting', 'done', 'cancelled')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_task_waiting",
                schema: "planning",
                table: "task",
                sql: "state <> 'waiting' OR waiting_reason IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_checklist_item_entity_id_position",
                schema: "planning",
                table: "checklist_item",
                columns: new[] { "entity_id", "position" });

            migrationBuilder.CreateIndex(
                name: "ix_project_item_project_id_position",
                schema: "planning",
                table: "project_item",
                columns: new[] { "project_id", "position" });

            migrationBuilder.CreateIndex(
                name: "ix_status_change_entity_id",
                schema: "planning",
                table: "status_change",
                column: "entity_id");

            migrationBuilder.CreateIndex(
                name: "ix_status_change_owner_id_at",
                schema: "planning",
                table: "status_change",
                columns: new[] { "owner_id", "at" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "checklist_item",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "project_item",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "status_change",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "project",
                schema: "planning");

            migrationBuilder.DropCheckConstraint(
                name: "ck_task_estimate",
                schema: "planning",
                table: "task");

            migrationBuilder.DropCheckConstraint(
                name: "ck_task_priority",
                schema: "planning",
                table: "task");

            migrationBuilder.DropCheckConstraint(
                name: "ck_task_state",
                schema: "planning",
                table: "task");

            migrationBuilder.DropCheckConstraint(
                name: "ck_task_waiting",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "completed_at",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "due",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "estimate_minutes",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "planned",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "priority",
                schema: "planning",
                table: "task");

            migrationBuilder.DropColumn(
                name: "waiting_reason",
                schema: "planning",
                table: "task");

            migrationBuilder.AddCheckConstraint(
                name: "ck_task_state",
                schema: "planning",
                table: "task",
                sql: "state IN ('open')");
        }
    }
}
