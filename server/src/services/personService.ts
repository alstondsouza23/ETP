import type { Db } from '../db/pool.js';
import { pool } from '../db/pool.js';
import { notFound } from '../lib/errors.js';
import { type LatLng, type PersonState, plainStatus } from '../lib/domain.js';

export type EventSource =
  | 'CITIZEN'
  | 'ADMIN'
  | 'RESCUE'
  | 'SHELTER'
  | 'SYSTEM'
  | 'JOB'
  | 'MESH'
  | 'SMS'
  | 'API';

export interface TransitionOptions {
  source: EventSource;
  actor?: string | null;
  incidentId?: string | null;
  location?: LatLng | null;
  confidence?: 'LIVE' | 'STALE' | 'ADDRESS' | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
  /** True when the person themselves made contact (resets silence timer). */
  contact?: boolean;
}

export interface TransitionResult {
  changed: boolean;
  from: PersonState;
  to: PersonState;
  event_id?: number;
}

/** Calls the database's transition_person(), the only way to change state. */
export async function transitionPerson(
  db: Db,
  personId: string,
  to: PersonState,
  opts: TransitionOptions,
): Promise<TransitionResult> {
  const loc = opts.location ?? null;
  const { rows } = await db.query<{ result: TransitionResult }>(
    `SELECT transition_person(
       $1::uuid, $2::person_state, $3, $4,
       COALESCE($5::uuid, person_active_incident($1::uuid)),
       CASE WHEN $6::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($6::float8, $7::float8), 4326) END,
       $8::location_confidence, $9, $10::jsonb, $11
     ) AS result`,
    [
      personId,
      to,
      opts.source,
      opts.actor ?? null,
      opts.incidentId ?? null,
      loc ? loc.lng : null,
      loc ? loc.lat : null,
      loc ? (opts.confidence ?? 'LIVE') : (opts.confidence ?? null),
      opts.note ?? null,
      JSON.stringify(opts.metadata ?? {}),
      opts.contact ?? false,
    ],
  );
  return rows[0]!.result;
}

/** Transition only if the state machine allows it; returns null when skipped. */
export async function tryTransitionPerson(
  db: Db,
  personId: string,
  to: PersonState,
  opts: TransitionOptions,
): Promise<TransitionResult | null> {
  const { rows } = await db.query<{ state: PersonState; ok: boolean }>(
    `SELECT state, can_transition(state, $2::person_state) AS ok FROM persons WHERE id = $1`,
    [personId, to],
  );
  const row = rows[0];
  if (!row || !row.ok) return null;
  return transitionPerson(db, personId, to, opts);
}

export interface PersonStatus {
  personId: string;
  fullName: string;
  state: PersonState;
  statusText: string;
  shelterName: string | null;
  incidentId: string | null;
  lastContactAt: string | null;
  updatedAt: string;
}

export async function getPersonStatus(personId: string, db: Db = pool): Promise<PersonStatus> {
  const { rows } = await db.query<{
    id: string;
    full_name: string;
    state: PersonState;
    shelter_name: string | null;
    incident_id: string | null;
    last_contact_at: Date | null;
    updated_at: Date;
  }>(
    `SELECT p.id, p.full_name, p.state, s.name AS shelter_name,
            person_active_incident(p.id) AS incident_id, p.last_contact_at, p.updated_at
       FROM persons p
       LEFT JOIN shelter_checkins c ON c.person_id = p.id AND c.checked_out_at IS NULL
       LEFT JOIN shelters s ON s.id = c.shelter_id
      WHERE p.id = $1`,
    [personId],
  );
  const r = rows[0];
  if (!r) throw notFound('Person not found');
  return {
    personId: r.id,
    fullName: r.full_name,
    state: r.state,
    statusText: plainStatus(r.state, r.shelter_name),
    shelterName: r.shelter_name,
    incidentId: r.incident_id,
    lastContactAt: r.last_contact_at?.toISOString() ?? null,
    updatedAt: r.updated_at.toISOString(),
  };
}

/**
 * Resolve OPEN SOS reports whose covered people are all accounted for
 * (self-reported safe, in a shelter or confirmed safe). Assigned reports are
 * left to the rescue workflow.
 */
export async function autoResolveSos(db: Db, personIds: string[]): Promise<number> {
  if (personIds.length === 0) return 0;
  const { rowCount } = await db.query(
    `UPDATE sos_reports s SET status = 'RESOLVED', updated_at = NOW()
      WHERE s.status = 'OPEN'
        AND s.covered_person_ids && $1::uuid[]
        AND cardinality(s.covered_person_ids) > 0
        AND NOT EXISTS (
          SELECT 1 FROM persons p
           WHERE p.id = ANY (s.covered_person_ids) AND is_unaccounted(p.state)
        )`,
    [personIds],
  );
  return rowCount ?? 0;
}
