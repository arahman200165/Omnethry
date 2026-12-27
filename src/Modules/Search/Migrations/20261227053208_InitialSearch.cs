using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;
using NpgsqlTypes;

#nullable disable

namespace Omnethry.Modules.Search.Migrations
{
    /// <inheritdoc />
    public partial class InitialSearch : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "search");

            migrationBuilder.AlterDatabase()
                .Annotation("Npgsql:PostgresExtension:pg_trgm", ",,");

            migrationBuilder.CreateTable(
                name: "document_a",
                schema: "search",
                columns: table => new
                {
                    record_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    sensitivity = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    archived = table.Column<bool>(type: "boolean", nullable: false),
                    trashed = table.Column<bool>(type: "boolean", nullable: false),
                    inbox_open = table.Column<bool>(type: "boolean", nullable: true),
                    inbox_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    source = table.Column<string>(type: "text", nullable: true),
                    title = table.Column<string>(type: "text", nullable: false),
                    title_words = table.Column<string>(type: "text", nullable: false),
                    body = table.Column<string>(type: "text", nullable: false),
                    words = table.Column<string>(type: "text", nullable: false),
                    past_words = table.Column<string>(type: "text", nullable: false),
                    history_words = table.Column<string>(type: "text", nullable: false),
                    history_version = table.Column<long>(type: "bigint", nullable: false),
                    tag_ids = table.Column<Guid[]>(type: "uuid[]", nullable: false),
                    title_vector = table.Column<NpgsqlTsVector>(type: "tsvector", nullable: false),
                    text_vector = table.Column<NpgsqlTsVector>(type: "tsvector", nullable: false),
                    stem_vector = table.Column<NpgsqlTsVector>(type: "tsvector", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_document_a", x => x.record_id);
                });

            migrationBuilder.CreateTable(
                name: "document_b",
                schema: "search",
                columns: table => new
                {
                    record_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    sensitivity = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    archived = table.Column<bool>(type: "boolean", nullable: false),
                    trashed = table.Column<bool>(type: "boolean", nullable: false),
                    inbox_open = table.Column<bool>(type: "boolean", nullable: true),
                    inbox_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    source = table.Column<string>(type: "text", nullable: true),
                    title = table.Column<string>(type: "text", nullable: false),
                    title_words = table.Column<string>(type: "text", nullable: false),
                    body = table.Column<string>(type: "text", nullable: false),
                    words = table.Column<string>(type: "text", nullable: false),
                    past_words = table.Column<string>(type: "text", nullable: false),
                    history_words = table.Column<string>(type: "text", nullable: false),
                    history_version = table.Column<long>(type: "bigint", nullable: false),
                    tag_ids = table.Column<Guid[]>(type: "uuid[]", nullable: false),
                    title_vector = table.Column<NpgsqlTsVector>(type: "tsvector", nullable: false),
                    text_vector = table.Column<NpgsqlTsVector>(type: "tsvector", nullable: false),
                    stem_vector = table.Column<NpgsqlTsVector>(type: "tsvector", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_document_b", x => x.record_id);
                });

            migrationBuilder.CreateTable(
                name: "index_state",
                schema: "search",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false),
                    active = table.Column<string>(type: "text", nullable: false),
                    state = table.Column<string>(type: "text", nullable: false),
                    run_id = table.Column<Guid>(type: "uuid", nullable: false),
                    cursor = table.Column<Guid>(type: "uuid", nullable: false),
                    done = table.Column<long>(type: "bigint", nullable: false),
                    built_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_index_state", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "saved_view",
                schema: "search",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    definition = table.Column<string>(type: "jsonb", nullable: false),
                    definition_version = table.Column<int>(type: "integer", nullable: false),
                    revision = table.Column<long>(type: "bigint", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_saved_view", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "tag",
                schema: "search",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    path = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_tag", x => x.id);
                });

            migrationBuilder.InsertData(
                schema: "search",
                table: "index_state",
                columns: new[] { "id", "active", "built_at", "cursor", "done", "run_id", "state" },
                values: new object[] { 1, "a", null, new Guid("00000000-0000-0000-0000-000000000000"), 0L, new Guid("00000000-0000-0000-0000-000000000000"), "idle" });

            migrationBuilder.CreateIndex(
                name: "ix_document_a_history_words",
                schema: "search",
                table: "document_a",
                column: "history_words")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "ix_document_a_owner_id_created_at_record_id",
                schema: "search",
                table: "document_a",
                columns: new[] { "owner_id", "created_at", "record_id" });

            migrationBuilder.CreateIndex(
                name: "ix_document_a_owner_id_updated_at_record_id",
                schema: "search",
                table: "document_a",
                columns: new[] { "owner_id", "updated_at", "record_id" });

            migrationBuilder.CreateIndex(
                name: "ix_document_a_stem_vector",
                schema: "search",
                table: "document_a",
                column: "stem_vector")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_a_tag_ids",
                schema: "search",
                table: "document_a",
                column: "tag_ids")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_a_text_vector",
                schema: "search",
                table: "document_a",
                column: "text_vector")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_a_title_near",
                schema: "search",
                table: "document_a",
                column: "title_words")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "ix_document_a_title_start",
                schema: "search",
                table: "document_a",
                column: "title_words")
                .Annotation("Npgsql:IndexOperators", new[] { "text_pattern_ops" });

            migrationBuilder.CreateIndex(
                name: "ix_document_a_title_vector",
                schema: "search",
                table: "document_a",
                column: "title_vector")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_a_words",
                schema: "search",
                table: "document_a",
                column: "words")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "ix_document_b_history_words",
                schema: "search",
                table: "document_b",
                column: "history_words")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "ix_document_b_owner_id_created_at_record_id",
                schema: "search",
                table: "document_b",
                columns: new[] { "owner_id", "created_at", "record_id" });

            migrationBuilder.CreateIndex(
                name: "ix_document_b_owner_id_updated_at_record_id",
                schema: "search",
                table: "document_b",
                columns: new[] { "owner_id", "updated_at", "record_id" });

            migrationBuilder.CreateIndex(
                name: "ix_document_b_stem_vector",
                schema: "search",
                table: "document_b",
                column: "stem_vector")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_b_tag_ids",
                schema: "search",
                table: "document_b",
                column: "tag_ids")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_b_text_vector",
                schema: "search",
                table: "document_b",
                column: "text_vector")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_b_title_near",
                schema: "search",
                table: "document_b",
                column: "title_words")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "ix_document_b_title_start",
                schema: "search",
                table: "document_b",
                column: "title_words")
                .Annotation("Npgsql:IndexOperators", new[] { "text_pattern_ops" });

            migrationBuilder.CreateIndex(
                name: "ix_document_b_title_vector",
                schema: "search",
                table: "document_b",
                column: "title_vector")
                .Annotation("Npgsql:IndexMethod", "gin");

            migrationBuilder.CreateIndex(
                name: "ix_document_b_words",
                schema: "search",
                table: "document_b",
                column: "words")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "ix_saved_view_owner_id",
                schema: "search",
                table: "saved_view",
                column: "owner_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "document_a",
                schema: "search");

            migrationBuilder.DropTable(
                name: "document_b",
                schema: "search");

            migrationBuilder.DropTable(
                name: "index_state",
                schema: "search");

            migrationBuilder.DropTable(
                name: "saved_view",
                schema: "search");

            migrationBuilder.DropTable(
                name: "tag",
                schema: "search");
        }
    }
}
