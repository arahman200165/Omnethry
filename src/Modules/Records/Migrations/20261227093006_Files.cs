using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Records.Migrations
{
    /// <inheritdoc />
    public partial class Files : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "attachment",
                schema: "records",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    entity_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    content_type = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    bytes = table.Column<long>(type: "bigint", nullable: false),
                    digest = table.Column<string>(type: "character(64)", fixedLength: true, maxLength: 64, nullable: false),
                    state = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    problem = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    with_capture = table.Column<bool>(type: "boolean", nullable: false),
                    added_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    position = table.Column<int>(type: "integer", nullable: false),
                    removed_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_attachment", x => x.id);
                    table.CheckConstraint("ck_attachment_bytes", "bytes > 0 AND bytes <= 26214400");
                    table.CheckConstraint("ck_attachment_state", "state IN ('pending', 'ready', 'quarantined')");
                    table.ForeignKey(
                        name: "fk_attachment_entity_entity_id",
                        column: x => x.entity_id,
                        principalSchema: "records",
                        principalTable: "entity",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "blob",
                schema: "records",
                columns: table => new
                {
                    digest = table.Column<string>(type: "character(64)", fixedLength: true, maxLength: 64, nullable: false),
                    bytes = table.Column<long>(type: "bigint", nullable: false),
                    content_type = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    has_preview = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_blob", x => x.digest);
                });

            migrationBuilder.CreateTable(
                name: "file_settings",
                schema: "records",
                columns: table => new
                {
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    cap_bytes = table.Column<long>(type: "bigint", nullable: false),
                    remove_location = table.Column<bool>(type: "boolean", nullable: false),
                    revision = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_file_settings", x => x.owner_id);
                });

            migrationBuilder.CreateTable(
                name: "upload",
                schema: "records",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    attachment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    epoch = table.Column<Guid>(type: "uuid", nullable: false),
                    part_bytes = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    touched_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    checks = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_upload", x => x.id);
                    table.ForeignKey(
                        name: "fk_upload_attachment_attachment_id",
                        column: x => x.attachment_id,
                        principalSchema: "records",
                        principalTable: "attachment",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_attachment_digest",
                schema: "records",
                table: "attachment",
                column: "digest");

            migrationBuilder.CreateIndex(
                name: "ix_attachment_entity_id",
                schema: "records",
                table: "attachment",
                column: "entity_id");

            migrationBuilder.CreateIndex(
                name: "ix_attachment_owner_id",
                schema: "records",
                table: "attachment",
                column: "owner_id",
                filter: "state = 'quarantined'");

            migrationBuilder.CreateIndex(
                name: "ix_upload_attachment_id",
                schema: "records",
                table: "upload",
                column: "attachment_id",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "blob",
                schema: "records");

            migrationBuilder.DropTable(
                name: "file_settings",
                schema: "records");

            migrationBuilder.DropTable(
                name: "upload",
                schema: "records");

            migrationBuilder.DropTable(
                name: "attachment",
                schema: "records");
        }
    }
}
