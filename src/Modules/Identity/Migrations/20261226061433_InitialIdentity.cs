using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace Omnethry.Modules.Identity.Migrations
{
    /// <inheritdoc />
    public partial class InitialIdentity : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "identity_secrets");

            migrationBuilder.EnsureSchema(
                name: "identity");

            migrationBuilder.CreateTable(
                name: "host_code",
                schema: "identity_secrets",
                columns: table => new
                {
                    purpose = table.Column<string>(type: "text", nullable: false),
                    code_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    expires_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    failed_attempts = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_host_code", x => x.purpose);
                });

            migrationBuilder.CreateTable(
                name: "owner",
                schema: "identity",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    singleton = table.Column<bool>(type: "boolean", nullable: false),
                    user_name = table.Column<string>(type: "text", nullable: false),
                    normalized_user_name = table.Column<string>(type: "text", nullable: false),
                    claimed_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    recovery_codes_confirmed_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    setup_completed_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_owner", x => x.id);
                    table.CheckConstraint("ck_owner_singleton", "singleton");
                });

            migrationBuilder.CreateTable(
                name: "security_event",
                schema: "identity",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    occurred_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    type = table.Column<string>(type: "text", nullable: false),
                    actor = table.Column<string>(type: "text", nullable: false),
                    session_id = table.Column<Guid>(type: "uuid", nullable: true),
                    client_label = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_security_event", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "throttle",
                schema: "identity_secrets",
                columns: table => new
                {
                    scope = table.Column<string>(type: "text", nullable: false),
                    failures = table.Column<int>(type: "integer", nullable: false),
                    blocked_until = table.Column<Instant>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_throttle", x => x.scope);
                });

            migrationBuilder.CreateTable(
                name: "credential",
                schema: "identity_secrets",
                columns: table => new
                {
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    password_hash = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_credential", x => x.owner_id);
                    table.ForeignKey(
                        name: "fk_credential_owner_owner_id",
                        column: x => x.owner_id,
                        principalSchema: "identity",
                        principalTable: "owner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "preferences",
                schema: "identity",
                columns: table => new
                {
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    language = table.Column<string>(type: "text", nullable: false),
                    region = table.Column<string>(type: "text", nullable: false),
                    time_zone = table.Column<string>(type: "text", nullable: false),
                    week_start = table.Column<string>(type: "text", nullable: false),
                    currency = table.Column<string>(type: "text", nullable: false),
                    theme = table.Column<string>(type: "text", nullable: false),
                    revision = table.Column<long>(type: "bigint", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_preferences", x => x.owner_id);
                    table.ForeignKey(
                        name: "fk_preferences_owner_owner_id",
                        column: x => x.owner_id,
                        principalSchema: "identity",
                        principalTable: "owner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "recovery_code",
                schema: "identity_secrets",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    code_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    used_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_recovery_code", x => x.id);
                    table.ForeignKey(
                        name: "fk_recovery_code_owner_owner_id",
                        column: x => x.owner_id,
                        principalSchema: "identity",
                        principalTable: "owner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "session",
                schema: "identity_secrets",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    token_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    client_label = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    authenticated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    last_active_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    locked_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    expires_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_session", x => x.id);
                    table.ForeignKey(
                        name: "fk_session_owner_owner_id",
                        column: x => x.owner_id,
                        principalSchema: "identity",
                        principalTable: "owner",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_owner_singleton",
                schema: "identity",
                table: "owner",
                column: "singleton",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_recovery_code_owner_id",
                schema: "identity_secrets",
                table: "recovery_code",
                column: "owner_id");

            migrationBuilder.CreateIndex(
                name: "ix_security_event_occurred_at",
                schema: "identity",
                table: "security_event",
                column: "occurred_at");

            migrationBuilder.CreateIndex(
                name: "ix_session_owner_id",
                schema: "identity_secrets",
                table: "session",
                column: "owner_id");

            migrationBuilder.CreateIndex(
                name: "ix_session_token_hash",
                schema: "identity_secrets",
                table: "session",
                column: "token_hash",
                unique: true);

            // The security log is append-only for the running host; retention still deletes.
            migrationBuilder.Sql("REVOKE UPDATE ON identity.security_event FROM omnethry_app;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "credential",
                schema: "identity_secrets");

            migrationBuilder.DropTable(
                name: "host_code",
                schema: "identity_secrets");

            migrationBuilder.DropTable(
                name: "preferences",
                schema: "identity");

            migrationBuilder.DropTable(
                name: "recovery_code",
                schema: "identity_secrets");

            migrationBuilder.DropTable(
                name: "security_event",
                schema: "identity");

            migrationBuilder.DropTable(
                name: "session",
                schema: "identity_secrets");

            migrationBuilder.DropTable(
                name: "throttle",
                schema: "identity_secrets");

            migrationBuilder.DropTable(
                name: "owner",
                schema: "identity");
        }
    }
}
