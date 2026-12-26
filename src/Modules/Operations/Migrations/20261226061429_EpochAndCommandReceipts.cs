using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Operations.Migrations
{
    /// <inheritdoc />
    public partial class EpochAndCommandReceipts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "epoch",
                schema: "operations",
                table: "installation",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"));

            // An installation upgraded from the first release starts its history here.
            migrationBuilder.Sql("UPDATE operations.installation SET epoch = gen_random_uuid();");

            migrationBuilder.CreateTable(
                name: "command_receipt",
                schema: "operations",
                columns: table => new
                {
                    command_id = table.Column<Guid>(type: "uuid", nullable: false),
                    actor_id = table.Column<Guid>(type: "uuid", nullable: false),
                    epoch = table.Column<Guid>(type: "uuid", nullable: false),
                    type = table.Column<string>(type: "text", nullable: false),
                    digest = table.Column<byte[]>(type: "bytea", nullable: false),
                    revision = table.Column<long>(type: "bigint", nullable: true),
                    recorded_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_command_receipt", x => x.command_id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_command_receipt_recorded_at",
                schema: "operations",
                table: "command_receipt",
                column: "recorded_at");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "command_receipt",
                schema: "operations");

            migrationBuilder.DropColumn(
                name: "epoch",
                schema: "operations",
                table: "installation");
        }
    }
}
