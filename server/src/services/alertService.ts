import { logger } from '../config/logger.js';
import { type Db, pool } from '../db/pool.js';
import { conflict, notFound } from '../lib/errors.js';
import type { HazardType, RiskTier } from '../lib/domain.js';
import { realtime } from './realtime.js';
import { getSmsProvider } from './sms/providers.js';

export interface AlertRecord {
  id: string;
  zoneId: string | null;
  zoneName: string | null;
  incidentId: string | null;
  riskScoreId: number | null;
  hazardType: HazardType | null;
  tier: RiskTier;
  kind: string;
  audience: 'ADMINS' | 'CITIZENS';
  title: string;
  message: string;
  reason: string;
  status: string;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  sentAt: string | null;
  recipientsCount: number | null;
  createdAt: string;
}

const ALERT_SELECT = `
  SELECT a.id, a.zone_id, z.name AS zone_name, a.incident_id, a.risk_score_id, a.hazard_type, a.tier, a.kind,
         a.audience, a.title, a.message, a.reason, a.status, a.created_by, a.approved_by, a.approved_at,
         a.sent_at, a.recipients_count, a.created_at
    FROM alerts a LEFT JOIN zones z ON z.id = a.zone_id`;

interface AlertRow {
  id: string;
  zone_id: string | null;
  zone_name: string | null;
  incident_id: string | null;
  risk_score_id: number | null;
  hazard_type: HazardType | null;
  tier: RiskTier;
  kind: string;
  audience: 'ADMINS' | 'CITIZENS';
  title: string;
  message: string;
  reason: string;
  status: string;
  created_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  sent_at: Date | null;
  recipients_count: number | null;
  created_at: Date;
}

function formatAlert(r: AlertRow): AlertRecord {
  return {
    id: r.id,
    zoneId: r.zone_id,
    zoneName: r.zone_name,
    incidentId: r.incident_id,
    riskScoreId: r.risk_score_id,
    hazardType: r.hazard_type,
    tier: r.tier,
    kind: r.kind,
    audience: r.audience,
    title: r.title,
    message: r.message,
    reason: r.reason,
    status: r.status,
    createdBy: r.created_by,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at?.toISOString() ?? null,
    sentAt: r.sent_at?.toISOString() ?? null,
    recipientsCount: r.recipients_count,
    createdAt: r.created_at.toISOString(),
  };
}

export async function getAlert(id: string, db: Db = pool): Promise<AlertRecord> {
  const { rows } = await db.query<AlertRow>(`${ALERT_SELECT} WHERE a.id = $1`, [id]);
  if (!rows[0]) throw notFound('Alert not found');
  return formatAlert(rows[0]);
}

export async function listAlerts(filter: { status?: string; audience?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status) {
    params.push(filter.status);
    where.push(`a.status = $${params.length}`);
  }
  if (filter.audience) {
    params.push(filter.audience);
    where.push(`a.audience = $${params.length}`);
  }
  params.push(Math.min(filter.limit ?? 100, 500));
  const { rows } = await pool.query<AlertRow>(
    `${ALERT_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map(formatAlert);
}

/** Alerts a citizen should see: sent to their zones, or broadcast to everyone. */
export async function alertsForPerson(personId: string | null) {
  const { rows } = await pool.query<AlertRow>(
    `${ALERT_SELECT}
      WHERE a.status = 'SENT' AND a.audience = 'CITIZENS'
        AND (a.zone_id IS NULL OR a.zone_id IN (
              SELECT hz.zone_id FROM persons p JOIN household_zones hz ON hz.household_id = p.household_id
               WHERE p.id = $1))
      ORDER BY a.sent_at DESC NULLS LAST LIMIT 50`,
    [personId],
  );
  return rows.map(formatAlert);
}

const HAZARD_WORD: Record<HazardType, string> = { FLOOD: 'flood', LANDSLIDE: 'landslide', CYCLONE: 'cyclone' };

function draftAlert(tier: RiskTier, hazard: HazardType, zoneName: string, reason: string) {
  const h = HAZARD_WORD[hazard];
  switch (tier) {
    case 'RED':
      return {
        kind: 'EVACUATION',
        audience: 'CITIZENS' as const,
        status: 'PENDING_APPROVAL',
        title: `EVACUATE NOW: severe ${h} risk in ${zoneName}`,
        message: `Severe ${h} risk in ${zoneName}. Move to the nearest shelter or higher ground now. Take medicines, ID and water. Help elderly neighbours. Tap "I'm Safe" in the app once you are safe, or SOS if you need help.`,
      };
    case 'ORANGE':
      return {
        kind: 'ADVISORY',
        audience: 'CITIZENS' as const,
        status: 'SENT',
        title: `${h[0]!.toUpperCase()}${h.slice(1)} advisory for ${zoneName}`,
        message: `High ${h} risk in ${zoneName}. Prepare to evacuate: keep medicines, documents, water and a torch ready, charge your phone, and avoid low-lying roads and underpasses.`,
      };
    case 'YELLOW':
      return {
        kind: 'STANDBY',
        audience: 'ADMINS' as const,
        status: 'STANDBY',
        title: `Standby: elevated ${h} risk in ${zoneName}`,
        message: `Risk for ${zoneName} has risen to YELLOW. Review shelters and team availability.`,
      };
    default:
      return {
        kind: 'STANDBY',
        audience: 'ADMINS' as const,
        status: 'STANDBY',
        title: `${zoneName}: ${h} risk back to GREEN`,
        message: `Risk for ${zoneName} has dropped to GREEN.`,
      };
  }
}

const TIER_RANK: Record<RiskTier, number> = { GREEN: 0, YELLOW: 1, ORANGE: 2, RED: 3 };

/**
 * Apply the alert rules to a new risk score, comparing with the zone's previous
 * tier for that hazard. Only tier changes produce alerts.
 *   GREEN / YELLOW  -> admins notified on standby
 *   ORANGE          -> citizen advisory sent automatically
 *   RED             -> evacuation alert drafted, sent only after admin approval
 */
export async function alertsForRiskScore(args: {
  riskScoreId: number;
  zoneId: string;
  zoneName: string;
  hazardType: HazardType;
  tier: RiskTier;
  previousTier: RiskTier | null;
  reason: string;
}): Promise<AlertRecord | null> {
  const { tier, previousTier } = args;
  if (previousTier === tier) return null;
  if (previousTier === null && tier === 'GREEN') return null;

  if (tier === 'RED') {
    const { rows: pending } = await pool.query(
      `SELECT 1 FROM alerts WHERE zone_id = $1 AND hazard_type = $2 AND status = 'PENDING_APPROVAL'`,
      [args.zoneId, args.hazardType],
    );
    if (pending.length) return null;
  }

  const draft = draftAlert(tier, args.hazardType, args.zoneName, args.reason);
  // A drop from ORANGE/RED to GREEN/YELLOW is an all-clear for admins.
  const kind = previousTier && TIER_RANK[tier] < TIER_RANK[previousTier] && tier !== 'ORANGE' ? 'ALL_CLEAR' : draft.kind;

  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO alerts (zone_id, risk_score_id, hazard_type, tier, kind, audience, title, message, reason, status,
                         created_by, incident_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'risk-model',
             (SELECT i.id FROM incidents i JOIN incident_zones iz ON iz.incident_id = i.id
               WHERE iz.zone_id = $1 AND i.status <> 'CLOSED' ORDER BY i.created_at DESC LIMIT 1))
     RETURNING id`,
    [args.zoneId, args.riskScoreId, args.hazardType, tier, kind, draft.audience, draft.title, draft.message, args.reason, draft.status],
  );
  const id = rows[0]!.id;
  if (draft.status === 'SENT') await deliverAlert(id);
  const alert = await getAlert(id);
  realtime.toAdmins('alert_created', alert);
  return alert;
}

/** Push a SENT alert to citizens: socket rooms plus SMS to registered phones. */
export async function deliverAlert(alertId: string): Promise<number> {
  const alert = await getAlert(alertId);
  const { rows: phones } = await pool.query<{ phone: string }>(
    alert.zoneId
      ? `SELECT DISTINCT p.phone FROM persons p JOIN household_zones hz ON hz.household_id = p.household_id
          WHERE hz.zone_id = $1 AND p.phone IS NOT NULL`
      : `SELECT DISTINCT phone FROM persons WHERE phone IS NOT NULL AND $1::uuid IS NULL`,
    [alert.zoneId],
  );

  await pool.query(`UPDATE alerts SET sent_at = NOW(), recipients_count = $2 WHERE id = $1`, [alertId, phones.length]);
  const sent = await getAlert(alertId);

  if (sent.zoneId) realtime.toZones([sent.zoneId], 'alert', sent);
  else realtime.toCitizens('alert', sent);

  const sms = getSmsProvider();
  const text = `${sent.title}. ${sent.message} Reason: ${sent.reason}`.slice(0, 600);
  let failures = 0;
  await Promise.all(
    phones.map(async ({ phone }) => {
      const r = await sms.sendMessage(phone, text);
      if (!r.success) failures += 1;
    }),
  );
  logger.info({ alertId, recipients: phones.length, failures, provider: sms.name }, 'Alert delivered');
  return phones.length;
}

export async function approveAlert(alertId: string, actor: string): Promise<AlertRecord> {
  const { rowCount } = await pool.query(
    `UPDATE alerts SET status = 'SENT', approved_by = $2, approved_at = NOW()
      WHERE id = $1 AND status = 'PENDING_APPROVAL'`,
    [alertId, actor],
  );
  if (!rowCount) {
    const existing = await getAlert(alertId);
    throw conflict(`Alert is ${existing.status}; only PENDING_APPROVAL alerts can be approved`);
  }
  await deliverAlert(alertId);
  return getAlert(alertId);
}

export async function rejectAlert(alertId: string, actor: string): Promise<AlertRecord> {
  const { rowCount } = await pool.query(
    `UPDATE alerts SET status = 'REJECTED', approved_by = $2, approved_at = NOW()
      WHERE id = $1 AND status = 'PENDING_APPROVAL'`,
    [alertId, actor],
  );
  if (!rowCount) {
    const existing = await getAlert(alertId);
    throw conflict(`Alert is ${existing.status}; only PENDING_APPROVAL alerts can be rejected`);
  }
  return getAlert(alertId);
}

/** A coordinator-written alert. It is human-authored, so it is sent immediately. */
export async function createManualAlert(args: {
  zoneIds: string[];
  title: string;
  message: string;
  reason: string;
  tier: RiskTier;
  actor: string;
}): Promise<AlertRecord[]> {
  const targets = args.zoneIds.length ? args.zoneIds : [null];
  const out: AlertRecord[] = [];
  for (const zoneId of targets) {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO alerts (zone_id, hazard_type, tier, kind, audience, title, message, reason, status, created_by,
                           approved_by, approved_at)
       VALUES ($1, (SELECT hazard_type FROM zones WHERE id = $1), $2, 'MANUAL', 'CITIZENS', $3, $4, $5, 'SENT', $6, $6, NOW())
       RETURNING id`,
      [zoneId, args.tier, args.title, args.message, args.reason, args.actor],
    );
    await deliverAlert(rows[0]!.id);
    out.push(await getAlert(rows[0]!.id));
  }
  return out;
}
