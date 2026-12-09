/**
 * Database utilities.
 *   npm run db:migrate      apply pending migrations + seeds
 *   npm run db:reset        DROP and recreate the database, then migrate (destroys all data)
 *   npm run demo:import     load the 24-person demo registry (db/seeds/demo_panchayat.csv)
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { env } from '../src/config/env.js';
import { DB_DIR, ensureDatabase, recreateDatabase, runMigrations } from '../src/db/migrate.js';
import { pool } from '../src/db/pool.js';
import { importHouseholdsCsv } from '../src/services/registryService.js';

const command = process.argv[2];
const dbName = new URL(env.databaseUrl).pathname.slice(1);

async function main() {
  switch (command) {
    case 'migrate':
      await ensureDatabase();
      await runMigrations();
      console.log(`Database "${dbName}" is up to date.`);
      break;
    case 'reset':
      await recreateDatabase();
      await runMigrations();
      console.log(`Database "${dbName}" was dropped, recreated and migrated.`);
      break;
    case 'import-demo': {
      await ensureDatabase();
      await runMigrations();
      const csv = await fs.readFile(path.join(DB_DIR, 'seeds', 'demo_panchayat.csv'), 'utf-8');
      const summary = await importHouseholdsCsv(csv);
      console.log(JSON.stringify(summary, null, 2));
      break;
    }
    default:
      console.error('Usage: tsx scripts/db.ts <migrate|reset|import-demo>');
      process.exitCode = 1;
  }
  await pool.end();
}

main().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
