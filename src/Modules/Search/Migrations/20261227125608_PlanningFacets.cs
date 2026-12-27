using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Search.Migrations
{
    /// <inheritdoc />
    public partial class PlanningFacets : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "container_id",
                schema: "search",
                table: "document_b",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<LocalDate>(
                name: "due",
                schema: "search",
                table: "document_b",
                type: "date",
                nullable: false,
                defaultValueSql: "'9999-12-31'");

            migrationBuilder.AddColumn<int>(
                name: "estimate",
                schema: "search",
                table: "document_b",
                type: "integer",
                nullable: false,
                defaultValue: 2147483647);

            migrationBuilder.AddColumn<string>(
                name: "note",
                schema: "search",
                table: "document_b",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<LocalDate>(
                name: "planned",
                schema: "search",
                table: "document_b",
                type: "date",
                nullable: false,
                defaultValueSql: "'9999-12-31'");

            migrationBuilder.AddColumn<int>(
                name: "rank",
                schema: "search",
                table: "document_b",
                type: "integer",
                nullable: false,
                defaultValue: 9);

            migrationBuilder.AddColumn<long>(
                name: "revision",
                schema: "search",
                table: "document_b",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddColumn<string>(
                name: "status",
                schema: "search",
                table: "document_b",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "steps_done",
                schema: "search",
                table: "document_b",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "steps_total",
                schema: "search",
                table: "document_b",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<Guid>(
                name: "container_id",
                schema: "search",
                table: "document_a",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<LocalDate>(
                name: "due",
                schema: "search",
                table: "document_a",
                type: "date",
                nullable: false,
                defaultValueSql: "'9999-12-31'");

            migrationBuilder.AddColumn<int>(
                name: "estimate",
                schema: "search",
                table: "document_a",
                type: "integer",
                nullable: false,
                defaultValue: 2147483647);

            migrationBuilder.AddColumn<string>(
                name: "note",
                schema: "search",
                table: "document_a",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<LocalDate>(
                name: "planned",
                schema: "search",
                table: "document_a",
                type: "date",
                nullable: false,
                defaultValueSql: "'9999-12-31'");

            migrationBuilder.AddColumn<int>(
                name: "rank",
                schema: "search",
                table: "document_a",
                type: "integer",
                nullable: false,
                defaultValue: 9);

            migrationBuilder.AddColumn<long>(
                name: "revision",
                schema: "search",
                table: "document_a",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddColumn<string>(
                name: "status",
                schema: "search",
                table: "document_a",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "steps_done",
                schema: "search",
                table: "document_a",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "steps_total",
                schema: "search",
                table: "document_a",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateIndex(
                name: "ix_document_b_container_id",
                schema: "search",
                table: "document_b",
                column: "container_id");

            migrationBuilder.CreateIndex(
                name: "ix_document_b_owner_id_rank_estimate_planned_record_id",
                schema: "search",
                table: "document_b",
                columns: new[] { "owner_id", "rank", "estimate", "planned", "record_id" });

            migrationBuilder.CreateIndex(
                name: "ix_document_a_container_id",
                schema: "search",
                table: "document_a",
                column: "container_id");

            migrationBuilder.CreateIndex(
                name: "ix_document_a_owner_id_rank_estimate_planned_record_id",
                schema: "search",
                table: "document_a",
                columns: new[] { "owner_id", "rank", "estimate", "planned", "record_id" });

            // What is indexed lacks these, so the index is built again from the records.
            migrationBuilder.Sql("UPDATE search.index_state SET built_at = NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_document_b_container_id",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropIndex(
                name: "ix_document_b_owner_id_rank_estimate_planned_record_id",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropIndex(
                name: "ix_document_a_container_id",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropIndex(
                name: "ix_document_a_owner_id_rank_estimate_planned_record_id",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "container_id",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "due",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "estimate",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "note",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "planned",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "rank",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "revision",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "status",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "steps_done",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "steps_total",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "container_id",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "due",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "estimate",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "note",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "planned",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "rank",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "revision",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "status",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "steps_done",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "steps_total",
                schema: "search",
                table: "document_a");
        }
    }
}
