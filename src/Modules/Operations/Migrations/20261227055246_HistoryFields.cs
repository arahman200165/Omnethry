using System;
using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Omnethry.Modules.Operations.Migrations
{
    /// <inheritdoc />
    public partial class HistoryFields : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "action",
                schema: "operations",
                table: "event",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<List<Guid>>(
                name: "reference_ids",
                schema: "operations",
                table: "event",
                type: "uuid[]",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "subject_kind",
                schema: "operations",
                table: "event",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_event_owner_id_occurred_at_event_id",
                schema: "operations",
                table: "event",
                columns: new[] { "owner_id", "occurred_at", "event_id" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_event_owner_id_occurred_at_event_id",
                schema: "operations",
                table: "event");

            migrationBuilder.DropColumn(
                name: "action",
                schema: "operations",
                table: "event");

            migrationBuilder.DropColumn(
                name: "reference_ids",
                schema: "operations",
                table: "event");

            migrationBuilder.DropColumn(
                name: "subject_kind",
                schema: "operations",
                table: "event");
        }
    }
}
