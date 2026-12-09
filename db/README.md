# Database

PostgreSQL 16 with PostGIS and pgcrypto. Spatial coordinates use EPSG:4326.

## Run

From the repository root:

```bash
docker compose up -d postgres
```

Connection defaults are documented in `.env.example`. Do not commit `.env`.
Data is stored in the Docker volume `abhedya_postgres_data`.

## Migration order

Apply each migration once, in numerical order, using the project's migration runner or a PostgreSQL client configured for the development database.

- `001_schema.sql`: core tables, types and indexes.
- `002_state_machine.sql`: state transitions and database functions.
- `003_close_incident_frees_teams.sql`: incident closure and team release.
- `004_integrity_and_indexes.sql`: counter validation and history/spatial indexes.

After migrations, `seeds/001_base.sql` supplies development reference data. Review demo credentials and CSV records before sharing; never use real personal data in demo seeds.

## Migration 004 verification

Run `tests/004_verify.sql` against a disposable development database after applying migration 004. The checks in migration 004 are initially NOT VALID: new writes are checked, but existing rows must be reviewed before validating the constraints. Index creation may lock writes; schedule deployment appropriately.

No existing tables or columns are renamed or removed. pgvector is not enabled.
