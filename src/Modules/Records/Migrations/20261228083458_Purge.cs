using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Records.Migrations
{
    /// <inheritdoc />
    public partial class Purge : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "tombstone",
                schema: "records",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    restricted = table.Column<bool>(type: "boolean", nullable: false),
                    purged_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_tombstone", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_tombstone_owner_id",
                schema: "records",
                table: "tombstone",
                column: "owner_id",
                filter: "restricted");

            // A tombstone stays for good, so that an ID is never used again.
            migrationBuilder.Sql("REVOKE UPDATE, DELETE ON records.tombstone FROM omnethry_app");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "tombstone",
                schema: "records");
        }
    }
}
