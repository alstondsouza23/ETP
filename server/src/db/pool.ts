import pg from 'pg';

import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const { Pool, types } = pg;

// Return BIGINT/COUNT(*) as numbers and NUMERIC as floats (values here are small).
types.setTypeParser(20, (v) => Number.parseInt(v, 10));
types.setTypeParser(1700, (v) => Number.parseFloat(v));

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
  logger.error({ err }, 'Unexpected PostgreSQL client error');
});

export type Db = pg.Pool | pg.PoolClient;

export async function testDbConnection(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ message }, 'PostgreSQL connection failed');
    return false;
  }
}

/** Run fn inside a transaction on a dedicated client. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors; the original error is more useful
    }
    throw err;
  } finally {
    client.release();
  }
}
