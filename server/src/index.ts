import { createServer } from 'node:http';

import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { startDbListener, stopDbListener } from './db/listener.js';
import { ensureDatabase, runMigrations } from './db/migrate.js';
import { pool } from './db/pool.js';
import { llmStatus } from './services/llm.js';
import { startJobs, stopJobs } from './services/jobs.js';
import { attachSocketServer } from './sockets/index.js';

async function start() {
  try {
    await ensureDatabase();
    await runMigrations();
  } catch (err) {
    logger.fatal(
      { err: err instanceof Error ? err.message : String(err) },
      'Database is not reachable or migrations failed. Start PostgreSQL with `docker compose up -d` from the repo root.',
    );
    process.exit(1);
  }

  const app = createApp();
  const httpServer = createServer(app);
  const io = attachSocketServer(httpServer);
  await startDbListener();
  startJobs();

  httpServer.listen(env.port, () => {
    logger.info({ port: env.port }, 'Abhedya API listening');
    void llmStatus().then((s) =>
      logger.info(s.enabled ? { provider: s.provider, model: s.model } : {}, s.enabled ? 'LLM triage enabled' : 'LLM triage disabled (no LLM_API_KEY); using rule-based fallback'),
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    stopJobs();
    await stopDbListener();
    io.close();
    httpServer.close();
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void start();
