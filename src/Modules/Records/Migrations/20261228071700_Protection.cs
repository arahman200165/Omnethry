using System;
using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Omnethry.Modules.Records.Migrations
{
    /// <inheritdoc />
    public partial class Protection : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "own_sensitivity",
                schema: "records",
                table: "entity",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "");

            // Until now what was chosen for a record was all that protected it.
            migrationBuilder.Sql("UPDATE records.entity SET own_sensitivity = sensitivity");

            migrationBuilder.CreateTable(
                name: "link_label",
                schema: "records",
                columns: table => new
                {
                    source_id = table.Column<Guid>(type: "uuid", nullable: false),
                    part = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    target_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    holder_id = table.Column<Guid>(type: "uuid", nullable: false),
                    labels = table.Column<List<string>>(type: "text[]", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_link_label", x => new { x.source_id, x.part, x.target_id });
                    table.CheckConstraint("ck_link_label_part", "part IN ('body', 'title', 'capture')");
                    table.ForeignKey(
                        name: "fk_link_label_entity_holder_id",
                        column: x => x.holder_id,
                        principalSchema: "records",
                        principalTable: "entity",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_entity_restricted",
                schema: "records",
                table: "entity",
                column: "owner_id",
                filter: "sensitivity = 'restricted'");

            migrationBuilder.AddCheckConstraint(
                name: "ck_entity_own_sensitivity",
                schema: "records",
                table: "entity",
                sql: "own_sensitivity IN ('ordinary', 'private', 'restricted')");

            migrationBuilder.CreateIndex(
                name: "ix_link_label_holder_id",
                schema: "records",
                table: "link_label",
                column: "holder_id");

            migrationBuilder.CreateIndex(
                name: "ix_link_label_target_id",
                schema: "records",
                table: "link_label",
                column: "target_id");

            // Versions are rewritten only to replace the label of a link to a protected or purged record.
            migrationBuilder.Sql("GRANT UPDATE (body, title) ON records.note_revision TO omnethry_app");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("REVOKE UPDATE (body, title) ON records.note_revision FROM omnethry_app");

            migrationBuilder.DropTable(
                name: "link_label",
                schema: "records");

            migrationBuilder.DropIndex(
                name: "ix_entity_restricted",
                schema: "records",
                table: "entity");

            migrationBuilder.DropCheckConstraint(
                name: "ck_entity_own_sensitivity",
                schema: "records",
                table: "entity");

            migrationBuilder.DropColumn(
                name: "own_sensitivity",
                schema: "records",
                table: "entity");
        }
    }
}
