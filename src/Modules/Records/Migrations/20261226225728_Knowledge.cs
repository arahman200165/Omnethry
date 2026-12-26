using System;
using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Records.Migrations
{
    /// <inheritdoc />
    public partial class Knowledge : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "lens",
                schema: "records",
                columns: table => new
                {
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    lens = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    tag_ids = table.Column<List<Guid>>(type: "uuid[]", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_lens", x => new { x.owner_id, x.lens });
                });

            migrationBuilder.CreateTable(
                name: "note",
                schema: "records",
                columns: table => new
                {
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    body = table.Column<string>(type: "text", nullable: false),
                    version = table.Column<long>(type: "bigint", nullable: false),
                    edited_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    device_id = table.Column<Guid>(type: "uuid", nullable: false),
                    editor_id = table.Column<Guid>(type: "uuid", nullable: true),
                    session_started_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    kept_version = table.Column<long>(type: "bigint", nullable: false),
                    kept_title = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_note", x => x.entity_id);
                    table.ForeignKey(
                        name: "fk_note_entity_entity_id",
                        column: x => x.entity_id,
                        principalSchema: "records",
                        principalTable: "entity",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "note_revision",
                schema: "records",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    version = table.Column<long>(type: "bigint", nullable: false),
                    title = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    body = table.Column<string>(type: "text", nullable: false),
                    authored_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    device_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    pinned = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_note_revision", x => x.id);
                    table.ForeignKey(
                        name: "fk_note_revision_entity_entity_id",
                        column: x => x.entity_id,
                        principalSchema: "records",
                        principalTable: "entity",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "relation",
                schema: "records",
                columns: table => new
                {
                    from_id = table.Column<Guid>(type: "uuid", nullable: false),
                    predicate = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    to_id = table.Column<Guid>(type: "uuid", nullable: false),
                    origin = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_relation", x => new { x.from_id, x.predicate, x.to_id, x.origin });
                    table.CheckConstraint("ck_relation_origin", "origin IN ('manual', 'text')");
                    table.ForeignKey(
                        name: "fk_relation_entity_from_id",
                        column: x => x.from_id,
                        principalSchema: "records",
                        principalTable: "entity",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "tag",
                schema: "records",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    path = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: false),
                    key = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_tag", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "tag_membership",
                schema: "records",
                columns: table => new
                {
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    tag_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_tag_membership", x => new { x.entity_id, x.tag_id });
                    table.ForeignKey(
                        name: "fk_tag_membership_entity_entity_id",
                        column: x => x.entity_id,
                        principalSchema: "records",
                        principalTable: "entity",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_tag_membership_tag_tag_id",
                        column: x => x.tag_id,
                        principalSchema: "records",
                        principalTable: "tag",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_note_revision_entity_id_version",
                schema: "records",
                table: "note_revision",
                columns: new[] { "entity_id", "version" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_relation_to_id",
                schema: "records",
                table: "relation",
                column: "to_id");

            migrationBuilder.CreateIndex(
                name: "ix_tag_owner_id_key",
                schema: "records",
                table: "tag",
                columns: new[] { "owner_id", "key" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_tag_membership_tag_id",
                schema: "records",
                table: "tag_membership",
                column: "tag_id");

            // Notes made by converting a capture had no text of their own. It starts as the captured text.
            migrationBuilder.Sql(
                """
                INSERT INTO records.note
                    (entity_id, owner_id, body, version, edited_at, device_id, editor_id, session_started_at, kept_version)
                SELECT e.id, e.owner_id, c.text, 1, e.updated_at, '0193f000-0000-7000-8000-000000000001', NULL,
                    e.updated_at, 0
                FROM records.entity e JOIN records.capture c ON c.entity_id = e.id
                WHERE e.kind = 'note'
                """);

            // A kept version is never rewritten; only its name and whether it is pinned may change.
            migrationBuilder.Sql("REVOKE UPDATE ON records.note_revision FROM omnethry_app");
            migrationBuilder.Sql("GRANT UPDATE (name, pinned) ON records.note_revision TO omnethry_app");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "lens",
                schema: "records");

            migrationBuilder.DropTable(
                name: "note",
                schema: "records");

            migrationBuilder.DropTable(
                name: "note_revision",
                schema: "records");

            migrationBuilder.DropTable(
                name: "relation",
                schema: "records");

            migrationBuilder.DropTable(
                name: "tag_membership",
                schema: "records");

            migrationBuilder.DropTable(
                name: "tag",
                schema: "records");
        }
    }
}
