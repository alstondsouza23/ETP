import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { pool } from './pool.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DB_DIR = path.resolve(here, '../../../db');

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

function maintenanceUrl(url: string): string {
  const u = new URL(url);
  u.pathname = '/postgres';
  return u.toString();
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Create the configured database if it does not exist yet. */
export async function ensureDatabase(url = env.databaseUrl): Promise<void> {
  const name = databaseName(url);
  const client = new pg.Client({ connectionString: maintenanceUrl(url) });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (!rowCount) {
      await client.query(`CREATE DATABASE ${quoteIdent(name)}`);
      logger.info({ database: name }, 'Created database');
    }
  } finally {
    await client.end();
  }
}

/** Drop and recreate a database. Used by the test suite and `npm run db:reset`. */
export async function recreateDatabase(url = env.databaseUrl): Promise<void> {
  const name = databaseName(url);
  const client = new pg.Client({ connectionString: maintenanceUrl(url) });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${quoteIdent(name)}`);
  } finally {
    await client.end();
  }
}

async function sqlFiles(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir);
    return entries.filter((f) => f.endsWith('.sql')).sort();
  } catch {
    return [];
  }
}

/**
 * Apply db/migrations/*.sql, then db/seeds/*.sql, each once and each in its own
 * transaction. Applied files are recorded in schema_migrations.
 */
export async function runMigrations(db: pg.Pool = pool): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     VARCHAR(255) PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const { rows } = await db.query<{ version: string }>('SELECT version FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.version));

  const plan: Array<{ version: string; file: string }> = [];
  for (const f of await sqlFiles(path.join(DB_DIR, 'migrations'))) {
    plan.push({ version: f, file: path.join(DB_DIR, 'migrations', f) });
  }
  for (const f of await sqlFiles(path.join(DB_DIR, 'seeds'))) {
    plan.push({ version: `seed:${f}`, file: path.join(DB_DIR, 'seeds', f) });
  }

  for (const step of plan) {
    if (applied.has(step.version)) continue;
    const sql = await fs.readFile(step.file, 'utf-8');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [step.version]);
      await client.query('COMMIT');
      logger.info({ version: step.version }, 'Applied migration');
    } catch (err) {
      await client.query('ROLLBACK');
      logger.error({ err, version: step.version }, 'Migration failed');
      throw err;
    } finally {
      client.release();
    }
  }
}
