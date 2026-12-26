# 0002 Database conventions

**Context.** The PRD fixes PostgreSQL, per-area schemas and separate runtime and migration rights, but not the version, naming or how migrations run.

**Decision.** PostgreSQL 18. Each module owns a schema, a `DbContext` and its migration history. Names are snake_case. Timestamps are NodaTime `Instant`; identifiers are UUIDv7. The request path connects as `omnethry_app`, which cannot change the schema. `omnethry_migrator` applies migrations, under one advisory lock, through `Omnethry.Host migrate` (and at startup in Development). A database migrated by a newer release is refused.

**Development database.** A Docker container published on loopback port 54329 with trust authentication, so that no password exists to commit. It holds dummy data only. Installers and Compose releases must not copy this.

**Alternatives.** A private cluster from locally installed binaries is closer to the Windows installer (M16) but harder to reset and differs from CI.

**Consequences.** Windows CI cannot start Linux containers, so database tests run on Linux only until the installer work brings a Windows PostgreSQL.
