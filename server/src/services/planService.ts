import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { pool } from '../db/pool.js';
import { conflict, notFound } from '../lib/errors.js';
import { listShelters } from './shelterService.js';
import { explainPlan } from './triage.js';

/**
 * Shelter assignment + resource plan. The solver (OR-Tools, in risk/) proposes,
 * the LLM explains, a human approves.
 */

const MEDICAL = ['DIABETES', 'CHRONIC_ILLNESS', 'PREGNANT', 'INFANT'];
const MOBILITY = ['MOBILITY', 'DISABILITY'];

interface HouseholdNeed {
  id: string;
  code: string;
  lat: number;
  lng: number;
  people: number;
  vulnerable: number;
  medical_needs: number;
  cold_storage_needs: number;
  mobility_needs: number;
}

export async function buildPlanInput(incidentId: string) {
  const { rows: inc } = await pool.query('SELECT id FROM incidents WHERE id = $1', [incidentId]);
  if (!inc.length) throw notFound('Incident not found');

  // People who still need a shelter place, grouped by household.
  const { rows: households } = await pool.query<HouseholdNeed>(
    `SELECT h.id, h.household_code AS code,
            COALESCE(ST_Y(h.geom), AVG(ST_Y(p.last_location))) AS lat,
            COALESCE(ST_X(h.geom), AVG(ST_X(p.last_location))) AS lng,
            COUNT(*)::int AS people,
            COUNT(*) FILTER (WHERE cardinality(p.vulnerabilities) > 0)::int AS vulnerable,
            COUNT(*) FILTER (WHERE p.vulnerabilities && $2::text[])::int AS medical_needs,
            COUNT(*) FILTER (WHERE 'DIABETES' = ANY (p.vulnerabilities))::int AS cold_storage_needs,
            COUNT(*) FILTER (WHERE p.vulnerabilities && $3::text[])::int AS mobility_needs
       FROM v_incident_persons ip
       JOIN persons p ON p.id = ip.person_id
       JOIN households h ON h.id = p.household_id
      WHERE ip.incident_id = $1 AND p.state NOT IN ('IN_SHELTER', 'CONFIRMED_SAFE')
      GROUP BY h.id, h.household_code, h.geom
     HAVING COALESCE(ST_Y(h.geom), AVG(ST_Y(p.last_location))) IS NOT NULL`,
    [incidentId, MEDICAL, MOBILITY],
  );

  // Registry-derived needs for everyone affected (sheltered or about to be).
  const { rows: needs } = await pool.query<Record<string, number>>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE 'DIABETES' = ANY (p.vulnerabilities))::int AS diabetes,
            COUNT(*) FILTER (WHERE 'INFANT' = ANY (p.vulnerabilities) OR p.age < 2)::int AS infants,
            COUNT(*) FILTER (WHERE 'ELDERLY' = ANY (p.vulnerabilities) OR p.age >= 60)::int AS elderly,
            COUNT(*) FILTER (WHERE 'PREGNANT' = ANY (p.vulnerabilities))::int AS pregnant,
            COUNT(*) FILTER (WHERE 'CHRONIC_ILLNESS' = ANY (p.vulnerabilities))::int AS chronic,
            COUNT(*) FILTER (WHERE 'DISABILITY' = ANY (p.vulnerabilities))::int AS disability,
            COUNT(*) FILTER (WHERE 'MOBILITY' = ANY (p.vulnerabilities))::int AS mobility,
            COUNT(*) FILTER (WHERE p.age < 14)::int AS children
       FROM v_incident_persons ip JOIN persons p ON p.id = ip.person_id
      WHERE ip.incident_id = $1 AND p.state NOT IN ('CONFIRMED_SAFE', 'REGISTERED')`,
    [incidentId],
  );

  const shelters = (await listShelters())
    .filter((s) => s.status !== 'CLOSED')
    .map((s) => ({
      id: s.id,
      name: s.name,
      lat: s.location.lat,
      lng: s.location.lng,
      capacity_remaining: s.available,
      capacity: s.capacity,
      has_medic: s.hasMedic,
      has_cold_storage: s.hasColdStorage,
      road_access: s.roadAccess,
    }));

  return { households, shelters, needs: needs[0] ?? {}, days: 3 };
}

export async function generatePlan(incidentId: string, actor: string) {
  const input = await buildPlanInput(incidentId);
  if (input.households.length === 0) {
    throw conflict('Nobody in this incident currently needs a shelter place');
  }

  const res = await fetch(`${env.riskServiceUrl}/optimize/shelters`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(60_000),
  }).catch((err: unknown) => {
    throw Object.assign(new Error(`Optimizer service unreachable: ${err instanceof Error ? err.message : String(err)}`), {
      status: 503,
    });
  });
  if (!res.ok) {
    throw Object.assign(new Error(`Optimizer failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`), { status: 502 });
  }
  const plan = (await res.json()) as {
    solver: string;
    status: string;
    shelter_summary: Array<{ shelter_id: string; name: string; people: number; vulnerable: number; medical: number; reasons: string[] }>;
    resources: Array<{ item: string; quantity: number; unit: string; reason: string }>;
    unassigned: Array<{ household_id: string; people: number }>;
  };

  const lines = plan.shelter_summary
    .filter((s) => s.people > 0)
    .map((s) => `- Send ${s.people} people to ${s.name}${s.reasons.length ? ` (${s.reasons.join('; ')})` : ''}.`);
  const top = plan.resources
    .slice(0, 4)
    .map((r) => `${r.quantity} ${r.unit} ${r.item}`)
    .join(', ');
  const unassignedPeople = plan.unassigned.reduce((n, u) => n + u.people, 0);
  const fallback = [
    ...lines,
    top ? `- Supplies for ${input.days} days: ${top}.` : '',
    unassignedPeople ? `- ${unassignedPeople} people could not be placed: shelter capacity is short.` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const explanation = await explainPlan({ ...plan, needs: input.needs }, fallback);
  const { rows } = await pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO resource_plans (incident_id, plan, explanation, explanation_source, created_by)
     VALUES ($1, $2::jsonb, $3, $4, $5) RETURNING id, created_at`,
    [incidentId, JSON.stringify({ ...plan, needs: input.needs, input_households: input.households.length }), explanation.text, explanation.source, actor],
  );
  logger.info({ incidentId, planId: rows[0]!.id, solver: plan.solver }, 'Resource plan generated');
  return getPlan(rows[0]!.id);
}

export async function getPlan(id: string) {
  const { rows } = await pool.query(
    `SELECT id, incident_id AS "incidentId", plan, explanation, explanation_source AS "explanationSource", status,
            created_by AS "createdBy", approved_by AS "approvedBy", approved_at AS "approvedAt", created_at AS "createdAt"
       FROM resource_plans WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw notFound('Plan not found');
  return rows[0];
}

export async function listPlans(incidentId: string) {
  const { rows } = await pool.query(
    `SELECT id, incident_id AS "incidentId", plan, explanation, explanation_source AS "explanationSource", status,
            created_by AS "createdBy", approved_by AS "approvedBy", approved_at AS "approvedAt", created_at AS "createdAt"
       FROM resource_plans WHERE incident_id = $1 ORDER BY created_at DESC LIMIT 20`,
    [incidentId],
  );
  return rows;
}

export async function decidePlan(id: string, decision: 'APPROVED' | 'REJECTED', actor: string) {
  const { rowCount } = await pool.query(
    `UPDATE resource_plans SET status = $2, approved_by = $3, approved_at = NOW() WHERE id = $1 AND status = 'PROPOSED'`,
    [id, decision, actor],
  );
  if (!rowCount) throw conflict('Only PROPOSED plans can be approved or rejected');
  return getPlan(id);
}
