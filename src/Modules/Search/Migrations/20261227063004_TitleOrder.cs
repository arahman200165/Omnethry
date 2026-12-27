using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Omnethry.Modules.Search.Migrations
{
    /// <inheritdoc />
    public partial class TitleOrder : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Titles in order, for a view sorted by title. Only so much of one, or a very long title
            // would not fit in the index and could not be saved at all.
            foreach (var table in new[] { "document_a", "document_b" })
            {
                migrationBuilder.Sql(
                    $"CREATE INDEX ix_{table}_title_order ON search.{table} (owner_id, left(title_words, 200), record_id)");
            }
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            foreach (var table in new[] { "document_a", "document_b" })
            {
                migrationBuilder.Sql($"DROP INDEX search.ix_{table}_title_order");
            }
        }
    }
}
