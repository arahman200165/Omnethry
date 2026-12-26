using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Omnethry.Modules.Operations.Migrations
{
    /// <inheritdoc />
    public partial class ReceiptItems : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "items",
                schema: "operations",
                table: "command_receipt",
                type: "jsonb",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "items",
                schema: "operations",
                table: "command_receipt");
        }
    }
}
