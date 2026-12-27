using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Omnethry.Modules.Search.Migrations
{
    /// <inheritdoc />
    public partial class ProjectIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "ix_document_b_projects",
                schema: "search",
                table: "document_b",
                columns: new[] { "owner_id", "record_id" },
                filter: "kind = 'project'");

            migrationBuilder.CreateIndex(
                name: "ix_document_a_projects",
                schema: "search",
                table: "document_a",
                columns: new[] { "owner_id", "record_id" },
                filter: "kind = 'project'");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_document_b_projects",
                schema: "search",
                table: "document_b");

            migrationBuilder.DropIndex(
                name: "ix_document_a_projects",
                schema: "search",
                table: "document_a");
        }
    }
}
