import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { pool } from '../db/pool.js';
import { purgeExpiredBiometrics } from './faceService.js';
import { runRiskAssessment } from './riskService.js';

/**
 * Background jobs:
 *   - every minute: mark_silent() for each active incident (AT_RISK -> UNKNOWN)
 *   - hourly: purge expired face embeddings, old OTP rows
 *   - every RISK_INTERVAL_MINUTES: risk assessment with live weather
 */
const timers: NodeJS.Timeout[] = [];

export async function runSilenceEscalation(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(`SELECT id FROM incidents WHERE status = 'ACTIVE'`);
  let total = 0;
  for (const { id } of rows) {
    const res = await pool.query<{ n: number }>('SELECT mark_silent($1) AS n', [id]);
    const n = res.rows[0]?.n ?? 0;
    if (n > 0) logger.info({ incidentId: id, escalated: n }, 'Silence escalation: AT_RISK -> UNKNOWN');
    total += n;
  }
  return total;
}

async function hourlyCleanup(): Promise<void> {
  await purgeExpiredBiometrics();
  await pool.query(`DELETE FROM otp_verifications WHERE created_at < NOW() - INTERVAL '1 day'`);
  await pool.query(`DELETE FROM refresh_tokens WHERE expires_at < NOW() OR (revoked AND created_at < NOW() - INTERVAL '7 days')`);
}

function every(ms: number, name: string, fn: () => Promise<unknown>, runNow = false): void {
  const wrapped = () => {
    fn().catch((err) => logger.warn({ err: err instanceof Error ? err.message : String(err), job: name }, 'Job failed'));
  };
  if (runNow) setTimeout(wrapped, 5_000);
  timers.push(setInterval(wrapped, ms));
}

export function startJobs(): void {
  if (!env.jobsEnabled) {
    logger.info('Background jobs disabled (JOBS_ENABLED=false)');
    return;
  }
  every(env.silenceJobIntervalMs, 'silence-escalation', runSilenceEscalation);
  every(60 * 60 * 1000, 'cleanup', hourlyCleanup, true);
  if (env.riskIntervalMinutes > 0) {
    every(env.riskIntervalMinutes * 60 * 1000, 'risk-assessment', () => runRiskAssessment({ useLiveWeather: true }), true);
  }
  logger.info(
    { silenceMs: env.silenceJobIntervalMs, riskMinutes: env.riskIntervalMinutes },
    'Background jobs scheduled',
  );
}

export function stopJobs(): void {
  while (timers.length) clearInterval(timers.pop()!);
}
