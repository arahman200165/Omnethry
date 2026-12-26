using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Identity.Migrations
{
    /// <inheritdoc />
    public partial class PairedDevices : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "device",
                schema: "identity_secrets",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    label = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    public_key = table.Column<byte[]>(type: "bytea", nullable: false),
                    paired_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    last_contact_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    authenticated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    refresh_token_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    previous_refresh_token_hash = table.Column<byte[]>(type: "bytea", nullable: true),
                    access_token_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    access_expires_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_device", x => x.id);
                    table.ForeignKey(
                        name: "fk_device_owner_owner_id",
                        column: x => x.owner_id,
                        principalSchema: "identity",
                        principalTable: "owner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_device_access_token_hash",
                schema: "identity_secrets",
                table: "device",
                column: "access_token_hash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_device_owner_id",
                schema: "identity_secrets",
                table: "device",
                column: "owner_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "device",
                schema: "identity_secrets");
        }
    }
}
