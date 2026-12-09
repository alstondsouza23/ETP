import { Router } from 'express';
import { z } from 'zod';

import { env } from '../config/env.js';
import { pool, withTransaction } from '../db/pool.js';
import { LatLngSchema, PERSON_STATES, type PersonState, UuidSchema, plainStatus } from '../lib/domain.js';
import { forbidden, notFound } from '../lib/errors.js';
import { actorLabel, citizenPersonId, requireAny, requireStaff, staffOf } from '../middleware/auth.js';
import { enrolledCount } from '../services/faceService.js';
import { autoResolveSos, getPersonStatus, transitionPerson } from '../services/personService.js';

export const personsRouter = Router();

const SafeSchema = z.object({
  location: LatLngSchema.nullish(),
  note: z.string().max(500).optional(),
});

/**
 * Citizens may act for themselves or a member of their own household.
 * Staff may act for anyone. Returns whether the actor is the person.
 */
async function authorizeForPerson(req: Parameters<typeof actorLabel>[0], personId: string): Promise<{ self: boolean }> {
  const auth = req.auth;
  if (auth?.kind === 'staff') return { self: false };
  if (auth?.kind !== 'citizen') throw forbidden();
  const mine = await citizenPersonId(auth.userId);
  if (!mine) throw forbidden('Your account is not linked to the registry yet');
  if (mine === personId) return { self: true };
  const { rows } = await pool.query(
    'SELECT 1 FROM persons a JOIN persons b ON a.household_id = b.household_id WHERE a.id = $1 AND b.id = $2',
    [mine, personId],
  );
  if (!rows.length) throw forbidden('You can only act for members of your own household');
  return { self: false };
}

// POST /api/persons/:id/safe — one-tap "I'm Safe" (self-reported, unverified)
personsRouter.post('/persons/:id/safe', requireAny, async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const body = SafeSchema.parse(req.body ?? {});
  const { self } = await authorizeForPerson(req, id);

  const result = await withTransaction(async (client) => {
    const { rows } = await client.query<{ state: PersonState; can: boolean; incident: string | null }>(
      `SELECT state, can_transition(state, 'CHECKED_IN_SAFE') AS can, person_active_incident(id) AS incident
         FROM persons WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const p = rows[0];
    if (!p) throw notFound('Person not found');

    // Already safe (or no incident): record contact, no state change.
    if (p.state === 'REGISTERED' || p.state === 'IN_SHELTER' || p.state === 'CONFIRMED_SAFE' || p.state === 'CHECKED_IN_SAFE') {
      if (self || body.location) {
        await transitionPerson(client, id, p.state, {
          source: 'CITIZEN',
          location: body.location ?? null,
          confidence: body.location ? 'LIVE' : null,
          contact: self,
        });
      }
      return {
        changed: false,
        state: p.state,
        message: p.state === 'REGISTERED' ? 'No active emergency in your area. Check-in recorded.' : 'Already recorded as safe.',
      };
    }

    // Anything else goes to the state machine (illegal moves -> 409).
    const r = await transitionPerson(client, id, 'CHECKED_IN_SAFE', {
      source: req.auth?.kind === 'staff' ? 'ADMIN' : 'CITIZEN',
      actor: actorLabel(req),
      location: body.location ?? null,
      confidence: body.location ? 'LIVE' : null,
      note: body.note ?? (self ? "Tapped I'm Safe" : 'Marked safe by a household member'),
      metadata: { reportedBySelf: self },
      contact: self,
    });
    await autoResolveSos(client, [id]);
    return { changed: r.changed, state: 'CHECKED_IN_SAFE' as PersonState, message: 'Marked as safe (self-reported).' };
  });

  res.json({ success: true, ...result, status: await getPersonStatus(id) });
});

// POST /api/persons/:id/location — GPS heartbeat without a state change
personsRouter.post('/persons/:id/location', requireAny, async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const loc = LatLngSchema.parse(req.body?.location ?? req.body);
  const { self } = await authorizeForPerson(req, id);
  if (!self && req.auth?.kind !== 'staff') throw forbidden('Location can only be shared by the person themselves');

  const outcome = await withTransaction(async (client) => {
    const { rows } = await client.query<{ state: PersonState }>('SELECT state FROM persons WHERE id = $1 FOR UPDATE', [id]);
    const state = rows[0]?.state;
    if (!state) throw notFound('Person not found');
    // Contact re-established: someone escalated to UNKNOWN for silence returns to AT_RISK.
    if (state === 'UNKNOWN') {
      await transitionPerson(client, id, 'AT_RISK', {
        source: 'CITIZEN',
        actor: actorLabel(req),
        location: loc,
        confidence: 'LIVE',
        note: 'Contact re-established (location ping)',
        contact: true,
      });
      return 'AT_RISK' as PersonState;
    }
    await transitionPerson(client, id, state, { source: 'CITIZEN', location: loc, confidence: 'LIVE', contact: true });
    return state;
  });
  res.json({ success: true, state: outcome, recordedAt: new Date().toISOString() });
});

// POST /api/persons/:id/confirm-safe — human-verified safe
personsRouter.post('/persons/:id/confirm-safe', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const note = z.object({ note: z.string().max(500).optional() }).parse(req.body ?? {}).note;
  const staff = staffOf(req);
  const r = await withTransaction(async (client) => {
    const out = await transitionPerson(client, id, 'CONFIRMED_SAFE', {
      source: staff.role === 'SHELTER' ? 'SHELTER' : 'ADMIN',
      actor: actorLabel(req),
      note: note ?? `Verified safe by ${staff.name}`,
      contact: true,
    });
    await autoResolveSos(client, [id]);
    return out;
  });
  res.json({ success: true, ...r, status: await getPersonStatus(id) });
});

// Generic admin transition (the database decides legality; illegal -> 409)
personsRouter.post('/persons/:id/state', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const body = z
    .object({ to: z.enum(PERSON_STATES), note: z.string().max(500).optional(), location: LatLngSchema.nullish() })
    .parse(req.body);
  const r = await transitionPerson(pool, id, body.to, {
    source: 'ADMIN',
    actor: actorLabel(req),
    note: body.note ?? null,
    location: body.location ?? null,
    confidence: body.location ? 'LIVE' : null,
  });
  res.json({ success: true, ...r, status: await getPersonStatus(id) });
});

// GET /api/persons/:id/timeline — full audit trail
personsRouter.get('/persons/:id/timeline', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const person = await personDetail(id);
  const { rows: events } = await pool.query(
    `SELECT e.id, e.from_state AS "fromState", e.to_state AS "toState", e.source, e.actor, e.note, e.metadata,
            e.confidence, ST_Y(e.location) AS lat, ST_X(e.location) AS lng, e.incident_id AS "incidentId",
            e.created_at AS "createdAt"
       FROM person_events e WHERE e.person_id = $1 ORDER BY e.id ASC`,
    [id],
  );
  const { rows: sos } = await pool.query(
    `SELECT id, status, need_code AS "needCode", urgency, channel, message, merged_into AS "mergedInto", created_at AS "createdAt"
       FROM sos_reports WHERE covered_person_ids @> ARRAY[$1::uuid] ORDER BY created_at`,
    [id],
  );
  const { rows: checkins } = await pool.query(
    `SELECT c.id, s.name AS "shelterName", c.method, c.confirmed_by AS "confirmedBy", c.checked_in_at AS "checkedInAt",
            c.checked_out_at AS "checkedOutAt"
       FROM shelter_checkins c JOIN shelters s ON s.id = c.shelter_id WHERE c.person_id = $1 ORDER BY c.checked_in_at`,
    [id],
  );
  res.json({ success: true, person, events, sos, checkins });
});

async function personDetail(id: string) {
  const { rows } = await pool.query(
    `SELECT p.id, p.full_name AS "fullName", p.age, p.gender, p.phone, p.id_last4 AS "idLast4", p.relationship,
            p.vulnerabilities, p.state, p.onboarded, p.last_contact_at AS "lastContactAt",
            ST_Y(p.last_location) AS "lastLat", ST_X(p.last_location) AS "lastLng", p.last_location_at AS "lastLocationAt",
            CASE WHEN p.last_location IS NOT NULL AND p.last_location_at > NOW() - make_interval(mins => $2) THEN 'LIVE'
                 WHEN p.last_location IS NOT NULL THEN 'STALE' ELSE 'ADDRESS' END AS "locationConfidence",
            missing_priority(p.state, p.vulnerabilities) AS priority,
            h.id AS "householdId", h.household_code AS "householdCode", h.address, h.ward, h.source AS "householdSource",
            ST_Y(h.geom) AS "homeLat", ST_X(h.geom) AS "homeLng",
            s.id AS "shelterId", s.name AS "shelterName", person_active_incident(p.id) AS "incidentId",
            (SELECT COUNT(*) FROM family_links f WHERE f.person_id = p.id AND f.verified_at IS NOT NULL)::int AS "verifiedRelatives"
       FROM persons p
       JOIN households h ON h.id = p.household_id
       LEFT JOIN shelter_checkins c ON c.person_id = p.id AND c.checked_out_at IS NULL
       LEFT JOIN shelters s ON s.id = c.shelter_id
      WHERE p.id = $1`,
    [id, Math.round(env.staleLocationMinutes)],
  );
  if (!rows[0]) throw notFound('Person not found');
  return { ...rows[0], statusText: plainStatus(rows[0].state, rows[0].shelterName), faceEnrolled: (await enrolledCount(id)) > 0 };
}

personsRouter.get('/persons/:id', requireStaff(), async (req, res) => {
  res.json({ success: true, person: await personDetail(UuidSchema.parse(req.params.id)) });
});

// Search for shelter desks and rescue teams: name, phone, household code, ID last 4 or person ID.
personsRouter.get('/persons', requireStaff(), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) {
    res.json({ success: true, people: [] });
    return;
  }
  const qrId = q.replace(/^abhedya:person:/i, '');
  const { rows } = await pool.query(
    `SELECT p.id, p.full_name AS "fullName", p.age, p.gender, p.phone, p.id_last4 AS "idLast4", p.state,
            p.vulnerabilities, h.household_code AS "householdCode", h.address, s.name AS "shelterName"
       FROM persons p
       JOIN households h ON h.id = p.household_id
       LEFT JOIN shelter_checkins c ON c.person_id = p.id AND c.checked_out_at IS NULL
       LEFT JOIN shelters s ON s.id = c.shelter_id
      WHERE p.id::text = $2
         OR p.full_name ILIKE '%' || $1 || '%'
         OR p.phone LIKE '%' || $1 || '%'
         OR h.household_code ILIKE '%' || $1 || '%'
         OR p.id_last4 = $1
      ORDER BY (p.id::text = $2) DESC, p.full_name LIMIT 25`,
    [q, qrId.toLowerCase()],
  );
  res.json({ success: true, people: rows });
});
