# Database

PostgreSQL 16 with the PostGIS extension, started from the repo-root `docker-compose.yml`.

No schema is created in this phase. Migrations and seeds will be added from the existing technical documentation in a later step.

pgvector is planned later and is not enabled here.

## Run

From the repository root:

```bash
docker compose up -d postgres
```

Connection defaults are documented in `.env.example`. Data is stored in the Docker volume `abhedya_postgres_data`.
