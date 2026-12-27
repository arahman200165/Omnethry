using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Omnethry.Modules.Search.Migrations
{
    /// <inheritdoc />
    public partial class FileKinds : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string[]>(
                name: "file_kinds",
                schema: "search",
                table: "document_b",
                type: "text[]",
                nullable: false,
                defaultValueSql: "'{}'::text[]");

            migrationBuilder.AddColumn<string[]>(
                name: "file_kinds",
                schema: "search",
                table: "document_a",
                type: "text[]",
                nullable: false,
                defaultValueSql: "'{}'::text[]");

            migrationBuilder.CreateIndex(
                name: "ix_document_b_file_kinds",
                schema: "search",
                table: "document_b",
                column: "file_kinds")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_a_file_kinds",
                schema: "search",
                table: "document_a",
                column: "file_kinds")
                .Annotation("Npgsql:IndexMethod", "gin");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_document_b_file_kinds",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropIndex(
                name: "ix_document_a_file_kinds",
                schema: "search",
                table: "document_a");

            migrationBuilder.DropColumn(
                name: "file_kinds",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropColumn(
                name: "file_kinds",
                schema: "search",
                table: "document_a");
        }
    }
}
