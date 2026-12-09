import { Router } from 'express';
import { z } from 'zod';

import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { HAZARD_TYPES, UuidSchema, zUuid } from '../lib/domain.js';
import { notFound } from '../lib/errors.js';
import { actorLabel, requireStaff } from '../middleware/auth.js';
import { decidePlan, generatePlan, listPlans } from '../services/planService.js';
import { latestRiskScores } from '../services/riskService.js';
import { listShelters } from '../services/shelterService.js';
import { writeSituationSummary } from '../services/triage.js';

export const incidentsRouter = Router();

const IncidentSchema = z.object({
  name: z.string().trim().min(3).max(150),
  hazardType: z.enum(HAZARD_TYPES),
  description: z.string().max(2000).optional().nullable(),
  zoneIds: z.array(zUuid()).min(1, 'Pick at least one affected zone'),
  silenceMinutes: z.number().int().min(1).max(24 * 60).optional(),
});

const EMPTY_HEADCOUNT = {
  total: 0,
  onboarded: 0,
  not_onboarded: 0,
  registered: 0,
  at_risk: 0,
  checked_in_safe: 0,
  unknown: 0,
  sos: 0,
  located: 0,
  rescue_assigned: 0,
  rescued: 0,
  in_shelter: 0,
  confirmed_safe: 0,
  unaccounted: 0,
  unaccounted_vulnerable: 0,
};

async function headcount(incidentId: string) {
  const { rows } = await pool.query('SELECT * FROM v_incident_headcount WHERE incident_id = $1', [incidentId]);
  const { incident_id: _id, ...counts } = rows[0] ?? { incident_id: incidentId, ...EMPTY_HEADCOUNT };
  return counts as typeof EMPTY_HEADCOUNT;
}

async function ensureIncident(id: string) {
  const { rows } = await pool.query(
    `SELECT i.id, i.name, i.hazard_type AS "hazardType", i.description, i.status, i.silence_minutes AS "silenceMinutes",
            i.activated_at AS "activatedAt", i.closed_at AS "closedAt", i.created_by AS "createdBy", i.created_at AS "createdAt",
            COALESCE((SELECT json_agg(json_build_object('id', z.id, 'name', z.name, 'hazardType', z.hazard_type) ORDER BY z.name)
                        FROM incident_zones iz JOIN zones z ON z.id = iz.zone_id WHERE iz.incident_id = i.id), '[]') AS zones
       FROM incidents i WHERE i.id = $1`,
    [id],
  );
  if (!rows[0]) throw notFound('Incident not found');
  return rows[0];
}

incidentsRouter.get('/incidents', requireStaff(), async (_req, res) => {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM incidents ORDER BY (status = 'ACTIVE') DESC, (status = 'DRAFT') DESC, created_at DESC`,
  );
  const incidents = await Promise.all(
    rows.map(async (r) => ({ ...(await ensureIncident(r.id)), headcount: await headcount(r.id) })),
  );
  res.json({ success: true, incidents });
});

incidentsRouter.post('/incidents', requireStaff('ADMIN'), async (req, res) => {
  const body = IncidentSchema.parse(req.body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO incidents (name, hazard_type, description, silence_minutes, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [body.name, body.hazardType, body.description ?? null, body.silenceMinutes ?? 15, actorLabel(req)],
    );
    const id = rows[0]!.id;
    await client.query(
      'INSERT INTO incident_zones (incident_id, zone_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING',
      [id, body.zoneIds],
    );
    await client.query('COMMIT');
    res.status(201).json({ success: true, incident: await ensureIncident(id) });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

incidentsRouter.get('/incidents/:id', requireStaff(), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  res.json({ success: true, incident: { ...(await ensureIncident(id)), headcount: await headcount(id) } });
});

incidentsRouter.patch('/incidents/:id', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const patch = IncidentSchema.partial().parse(req.body);
  await ensureIncident(id);
  await pool.query(
    `UPDATE incidents SET name = COALESCE($2, name), description = COALESCE($3, description),
            silence_minutes = COALESCE($4, silence_minutes) WHERE id = $1`,
    [id, patch.name ?? null, patch.description ?? null, patch.silenceMinutes ?? null],
  );
  if (patch.zoneIds) {
    await pool.query('DELETE FROM incident_zones WHERE incident_id = $1 AND zone_id <> ALL($2::uuid[])', [id, patch.zoneIds]);
    await pool.query(
      'INSERT INTO incident_zones (incident_id, zone_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING',
      [id, patch.zoneIds],
    );
  }
  res.json({ success: true, incident: await ensureIncident(id) });
});

// POST /api/incidents/:id/activate — everyone in the affected zones -> AT_RISK
incidentsRouter.post('/incidents/:id/activate', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const { rows } = await pool.query<{ n: number }>('SELECT activate_incident($1, $2) AS n', [id, actorLabel(req)]);
  res.json({
    success: true,
    movedToAtRisk: rows[0]?.n ?? 0,
    incident: await ensureIncident(id),
    headcount: await headcount(id),
  });
});

incidentsRouter.post('/incidents/:id/close', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const { rows } = await pool.query<{ n: number }>('SELECT close_incident($1, $2) AS n', [id, actorLabel(req)]);
  res.json({ success: true, resetToRegistered: rows[0]?.n ?? 0, incident: await ensureIncident(id) });
});

/** Run silence escalation now (normally a background job every minute). */
incidentsRouter.post('/incidents/:id/mark-silent', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const { rows } = await pool.query<{ n: number }>('SELECT mark_silent($1) AS n', [id]);
  res.json({ success: true, escalatedToUnknown: rows[0]?.n ?? 0 });
});

// GET /api/incidents/:id/headcount
incidentsRouter.get('/incidents/:id/headcount', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  await ensureIncident(id);
  res.json({ success: true, incidentId: id, headcount: await headcount(id) });
});

// GET /api/incidents/:id/map — GeoJSON of people with state and location confidence
incidentsRouter.get('/incidents/:id/map', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  await ensureIncident(id);
  const { rows } = await pool.query(
    `SELECT p.id, p.full_name, p.age, p.gender, p.state, p.vulnerabilities, p.onboarded, p.phone,
            h.household_code, h.address, s.name AS shelter_name, p.last_contact_at, p.last_location_at,
            missing_priority(p.state, p.vulnerabilities) AS priority, is_unaccounted(p.state) AS unaccounted,
            CASE WHEN c.id IS NOT NULL THEN ST_X(s.geom) WHEN p.last_location IS NOT NULL THEN ST_X(p.last_location) ELSE ST_X(h.geom) END AS lng,
            CASE WHEN c.id IS NOT NULL THEN ST_Y(s.geom) WHEN p.last_location IS NOT NULL THEN ST_Y(p.last_location) ELSE ST_Y(h.geom) END AS lat,
            CASE WHEN c.id IS NOT NULL THEN 'LIVE'
                 WHEN p.last_location IS NOT NULL AND p.last_location_at > NOW() - make_interval(mins => $2) THEN 'LIVE'
                 WHEN p.last_location IS NOT NULL THEN 'STALE'
                 WHEN h.geom IS NOT NULL THEN 'ADDRESS' END AS confidence
       FROM v_incident_persons ip
       JOIN persons p ON p.id = ip.person_id
       JOIN households h ON h.id = p.household_id
       LEFT JOIN shelter_checkins c ON c.person_id = p.id AND c.checked_out_at IS NULL
       LEFT JOIN shelters s ON s.id = c.shelter_id
      WHERE ip.incident_id = $1`,
    [id, Math.round(env.staleLocationMinutes)],
  );
  res.json({
    type: 'FeatureCollection',
    features: rows
      .filter((r) => r.lat != null && r.lng != null)
      .map((r) => ({
        type: 'Feature',
        id: r.id,
        geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
        properties: {
          id: r.id,
          fullName: r.full_name,
          age: r.age,
          gender: r.gender,
          state: r.state,
          confidence: r.confidence,
          vulnerabilities: r.vulnerabilities,
          onboarded: r.onboarded,
          phone: r.phone,
          householdCode: r.household_code,
          address: r.address,
          shelterName: r.shelter_name,
          priority: r.priority,
          unaccounted: r.unaccounted,
          lastContactAt: r.last_contact_at,
          lastLocationAt: r.last_location_at,
        },
      })),
    withoutLocation: rows.filter((r) => r.lat == null || r.lng == null).length,
  });
});

// GET /api/incidents/:id/unaccounted — priority-ranked missing list
incidentsRouter.get('/incidents/:id/unaccounted', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  await ensureIncident(id);
  const { rows } = await pool.query(
    `SELECT p.id, p.full_name AS "fullName", p.age, p.gender, p.phone, p.state, p.vulnerabilities, p.onboarded,
            missing_priority(p.state, p.vulnerabilities) AS priority,
            h.household_code AS "householdCode", h.address, h.ward,
            p.last_contact_at AS "lastContactAt",
            ROUND(EXTRACT(EPOCH FROM (NOW() - COALESCE(p.last_contact_at, i.activated_at))) / 60)::int AS "minutesSilent",
            CASE WHEN p.last_location IS NOT NULL AND p.last_location_at > NOW() - make_interval(mins => $2) THEN 'LIVE'
                 WHEN p.last_location IS NOT NULL THEN 'STALE' ELSE 'ADDRESS' END AS "locationConfidence",
            COALESCE(ST_Y(p.last_location), ST_Y(h.geom)) AS lat, COALESCE(ST_X(p.last_location), ST_X(h.geom)) AS lng,
            (SELECT s.id FROM sos_reports s WHERE s.covered_person_ids @> ARRAY[p.id] AND s.status IN ('OPEN', 'ASSIGNED')
              ORDER BY s.created_at DESC LIMIT 1) AS "openSosId"
       FROM v_incident_persons ip
       JOIN incidents i ON i.id = ip.incident_id
       JOIN persons p ON p.id = ip.person_id
       JOIN households h ON h.id = p.household_id
      WHERE ip.incident_id = $1 AND is_unaccounted(p.state)
      ORDER BY priority DESC, COALESCE(p.last_contact_at, 'epoch'::timestamptz) ASC, p.full_name`,
    [id, Math.round(env.staleLocationMinutes)],
  );
  res.json({ success: true, count: rows.length, people: rows });
});

incidentsRouter.get('/incidents/:id/events', requireStaff(), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const limit = Math.min(Number.parseInt(String(req.query.limit ?? '50'), 10) || 50, 500);
  const { rows } = await pool.query(
    `SELECT e.id, e.person_id AS "personId", p.full_name AS "fullName", e.from_state AS "fromState",
            e.to_state AS "toState", e.source, e.actor, e.note, e.confidence, e.created_at AS "createdAt"
       FROM person_events e JOIN persons p ON p.id = e.person_id
      WHERE e.incident_id = $1 ORDER BY e.id DESC LIMIT $2`,
    [id, limit],
  );
  res.json({ success: true, events: rows });
});

// AI situation summary for coordinators (LLM, with a template fallback)
incidentsRouter.get('/incidents/:id/summary', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const incident = await ensureIncident(id);
  const hc = await headcount(id);
  const { rows: sosByNeed } = await pool.query<{ need: string; open: number; max_urgency: number }>(
    `SELECT need_code AS need, COUNT(*)::int AS open, MAX(urgency)::int AS max_urgency FROM sos_reports
      WHERE incident_id = $1 AND status = 'OPEN' GROUP BY need_code ORDER BY open DESC`,
    [id],
  );
  const { rows: teams } = await pool.query<{ status: string; n: number }>(
    'SELECT status, COUNT(*)::int AS n FROM rescue_teams GROUP BY status',
  );
  const { rows: dupes } = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM sos_reports WHERE incident_id = $1 AND status = 'MERGED'`,
    [id],
  );
  const shelters = (await listShelters()).map((s) => ({ name: s.name, occupancy: s.occupancy, capacity: s.capacity, medic: s.hasMedic }));
  const risks = (await latestRiskScores()).map((r: Record<string, unknown>) => ({ zone: r.zoneName, tier: r.tier, reason: r.reason }));

  const facts = {
    incident: { name: incident.name, status: incident.status, hazard: incident.hazardType, activatedAt: incident.activatedAt },
    headcount: hc,
    openSosByNeed: sosByNeed,
    mergedDuplicateReports: dupes[0]?.n ?? 0,
    rescueTeams: Object.fromEntries(teams.map((t) => [t.status, t.n])),
    shelters,
    riskByZone: risks,
  };
  const openSos = sosByNeed.reduce((n, s) => n + s.open, 0);
  const fallback = [
    `- ${hc.unaccounted} of ${hc.total} people are still unaccounted for (${hc.unaccounted_vulnerable} vulnerable).`,
    `- ${hc.sos} people have asked for help; ${openSos} SOS reports are waiting for a team${sosByNeed[0] ? ` (most common need: ${sosByNeed[0].need})` : ''}.`,
    `- ${hc.unknown} people have gone silent and ${hc.rescue_assigned} have a team on the way.`,
    `- ${hc.in_shelter} people are in shelters, ${hc.checked_in_safe} self-reported safe, ${hc.confirmed_safe} confirmed safe.`,
    `- Shelters: ${shelters.map((s) => `${s.name} ${s.occupancy}/${s.capacity}`).join(', ')}.`,
  ].join('\n');

  const summary = await writeSituationSummary(facts, fallback);
  res.json({ success: true, summary: summary.text, source: summary.source, facts, generatedAt: new Date().toISOString() });
});

// Resource plans (optimizer + LLM explanation + human approval)
incidentsRouter.post('/incidents/:id/plan', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  res.status(201).json({ success: true, plan: await generatePlan(id, actorLabel(req)) });
});

incidentsRouter.get('/incidents/:id/plans', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  res.json({ success: true, plans: await listPlans(id) });
});

incidentsRouter.post('/plans/:id/approve', requireStaff('ADMIN'), async (req, res) => {
  res.json({ success: true, plan: await decidePlan(UuidSchema.parse(req.params.id), 'APPROVED', actorLabel(req)) });
});

incidentsRouter.post('/plans/:id/reject', requireStaff('ADMIN'), async (req, res) => {
  res.json({ success: true, plan: await decidePlan(UuidSchema.parse(req.params.id), 'REJECTED', actorLabel(req)) });
});
