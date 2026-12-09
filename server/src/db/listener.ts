import pg from 'pg';

import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { getPersonStatus } from '../services/personService.js';
import { realtime } from '../services/realtime.js';
import { pool } from './pool.js';

/**
 * LISTENs for database NOTIFYs and forwards them over Socket.IO. Because the
 * triggers live in PostgreSQL, a change made by any writer (API, background
 * job or manual SQL) reaches the dashboards.
 */
let client: pg.Client | null = null;
let stopped = false;
let retryTimer: NodeJS.Timeout | null = null;

async function onPersonEvent(raw: string): Promise<void> {
  const payload = JSON.parse(raw) as { person_id: string; to_state: string };
  realtime.toAdmins('person_event', payload);
  try {
    const status = await getPersonStatus(payload.person_id);
    realtime.toPerson(payload.person_id, 'my_status', status);

    // Verified relatives get the plain-language status (never coordinates).
    const { rows } = await pool.query<{ relative_phone: string }>(
      'SELECT relative_phone FROM family_links WHERE person_id = $1 AND verified_at IS NOT NULL',
      [payload.person_id],
    );
    const familyPayload = {
      personId: status.personId,
      fullName: status.fullName,
      state: status.state,
      statusText: status.statusText,
      shelterName: status.shelterName,
      updatedAt: status.updatedAt,
    };
    for (const r of rows) realtime.toPhone(r.relative_phone, 'family_status', familyPayload);
  } catch (err) {
    logger.warn({ err }, 'Failed to build status for realtime update');
  }
}

async function connect(): Promise<void> {
  if (stopped) return;
  const c = new pg.Client({ connectionString: env.databaseUrl });
  c.on('notification', (msg) => {
    if (!msg.payload) return;
    if (msg.channel === 'person_event') {
      void onPersonEvent(msg.payload);
    } else if (msg.channel === 'entity_change') {
      try {
        realtime.toAdmins('entity_change', JSON.parse(msg.payload));
      } catch {
        /* ignore malformed payloads */
      }
    }
  });
  const scheduleReconnect = (err?: unknown) => {
    if (stopped || retryTimer) return;
    if (err) logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'DB listener lost; reconnecting');
    client = null;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connect();
    }, 2000);
  };
  c.on('error', scheduleReconnect);
  c.on('end', () => scheduleReconnect());
  try {
    await c.connect();
    await c.query('LISTEN person_event');
    await c.query('LISTEN entity_change');
    client = c;
    logger.info('Realtime DB listener active');
  } catch (err) {
    scheduleReconnect(err);
  }
}

export async function startDbListener(): Promise<void> {
  stopped = false;
  await connect();
}

export async function stopDbListener(): Promise<void> {
  stopped = true;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (client) {
    const c = client;
    client = null;
    await c.end().catch(() => undefined);
  }
}
