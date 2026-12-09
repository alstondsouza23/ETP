import type { PoolClient } from 'pg';

import { logger } from '../config/logger.js';
import { type Db, pool, withTransaction } from '../db/pool.js';
import { forbidden, notFound } from '../lib/errors.js';
import type { LatLng, NeedCode, PersonState } from '../lib/domain.js';
import { type EventSource, tryTransitionPerson } from './personService.js';
import { classifySos, findSemanticDuplicate, logTriageError } from './triage.js';

export type SosChannel = 'APP' | 'MESH' | 'SMS' | 'ADMIN' | 'API';
type Confidence = 'LIVE' | 'STALE' | 'ADDRESS';

export interface SosInput {
  clientUuid: string;
  personIds?: string[];
  reporterPhone?: string | null;
  householdCode?: string | null;
  needCode?: NeedCode | null;
  urgency?: number | null;
  message?: string | null;
  peopleCount?: number | null;
  location?: LatLng | null;
  incidentId?: string | null;
  clientCreatedAt?: string | null;
}

export interface SosContext {
  channel: SosChannel;
  actor: string;
  /** Registry person of the authenticated citizen (if any). */
  reporterPersonId?: string | null;
  /** Citizens may only list people from their own household. */
  restrictToOwnHousehold?: boolean;
  /** Skip the async LLM triage (tests). */
  skipTriage?: boolean;
}

export interface SosRecord {
  id: string;
  clientUuid: string;
  incidentId: string | null;
  reporterPersonId: string | null;
  reporterPhone: string | null;
  coveredPersonIds: string[];
  needCode: string;
  urgency: number;
  message: string | null;
  peopleCount: number | null;
  location: { lat: number; lng: number } | null;
  locationConfidence: Confidence | null;
  status: string;
  mergedInto: string | null;
  reportCount: number;
  channel: SosChannel;
  ai: { needCode: string | null; urgency: number | null; summary: string | null; source: string | null };
  possibleDuplicateOf: string | null;
  duplicateReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SosResult {
  sos: SosRecord;
  replay: boolean;
  merged: boolean;
  /** The row stored for audit when this report was merged into another. */
  mergedReportId?: string;
  transitioned: string[];
  skipped: Array<{ personId: string; state: PersonState }>;
}

export const SOS_COLUMNS = `
  s.id, s.client_uuid, s.incident_id, s.reporter_person_id, s.reporter_phone, s.covered_person_ids,
  s.need_code, s.urgency, s.message, s.people_count,
  ST_Y(s.location) AS lat, ST_X(s.location) AS lng, s.location_confidence,
  s.status, s.merged_into, s.report_count, s.channel,
  s.ai_need_code, s.ai_urgency, s.ai_summary, s.ai_source,
  s.possible_duplicate_of, s.duplicate_reason, s.created_at, s.updated_at`;

export interface SosRow {
  id: string;
  client_uuid: string;
  incident_id: string | null;
  reporter_person_id: string | null;
  reporter_phone: string | null;
  covered_person_ids: string[];
  need_code: string;
  urgency: number;
  message: string | null;
  people_count: number | null;
  lat: number | null;
  lng: number | null;
  location_confidence: Confidence | null;
  status: string;
  merged_into: string | null;
  report_count: number;
  channel: SosChannel;
  ai_need_code: string | null;
  ai_urgency: number | null;
  ai_summary: string | null;
  ai_source: string | null;
  possible_duplicate_of: string | null;
  duplicate_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export function formatSos(r: SosRow): SosRecord {
  return {
    id: r.id,
    clientUuid: r.client_uuid,
    incidentId: r.incident_id,
    reporterPersonId: r.reporter_person_id,
    reporterPhone: r.reporter_phone,
    coveredPersonIds: r.covered_person_ids ?? [],
    needCode: r.need_code,
    urgency: r.urgency,
    message: r.message,
    peopleCount: r.people_count,
    location: r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null,
    locationConfidence: r.location_confidence,
    status: r.status,
    mergedInto: r.merged_into,
    reportCount: r.report_count,
    channel: r.channel,
    ai: { needCode: r.ai_need_code, urgency: r.ai_urgency, summary: r.ai_summary, source: r.ai_source },
    possibleDuplicateOf: r.possible_duplicate_of,
    duplicateReason: r.duplicate_reason,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function getSos(id: string, db: Db = pool): Promise<SosRecord> {
  const { rows } = await db.query<SosRow>(`SELECT ${SOS_COLUMNS} FROM sos_reports s WHERE s.id = $1`, [id]);
  if (!rows[0]) throw notFound('SOS report not found');
  return formatSos(rows[0]);
}

const CHANNEL_SOURCE: Record<SosChannel, EventSource> = {
  APP: 'CITIZEN',
  MESH: 'MESH',
  SMS: 'SMS',
  ADMIN: 'ADMIN',
  API: 'API',
};

const CONFIDENCE_RANK: Record<Confidence, number> = { LIVE: 3, STALE: 2, ADDRESS: 1 };

async function resolveReporter(client: PoolClient, input: SosInput, ctx: SosContext): Promise<string | null> {
  if (ctx.reporterPersonId) return ctx.reporterPersonId;
  if (!input.reporterPhone) return null;
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM persons WHERE phone = $1
      ORDER BY (lower(relationship) = 'self') DESC NULLS LAST, created_at LIMIT 1`,
    [input.reporterPhone],
  );
  return rows[0]?.id ?? null;
}

async function resolveCovered(
  client: PoolClient,
  input: SosInput,
  ctx: SosContext,
  reporterId: string | null,
): Promise<string[]> {
  if (input.householdCode) {
    const { rows } = await client.query<{ id: string }>(
      `SELECT p.id FROM persons p JOIN households h ON h.id = p.household_id
        WHERE h.household_code = $1 ORDER BY p.created_at`,
      [input.householdCode],
    );
    if (rows.length === 0) throw notFound(`Household ${input.householdCode} not found`);
    return rows.map((r) => r.id);
  }

  if (input.personIds !== undefined) {
    const ids = [...new Set(input.personIds)];
    if (ids.length === 0) return [];
    const { rows } = await client.query<{ id: string; household_id: string }>(
      'SELECT id, household_id FROM persons WHERE id = ANY($1::uuid[])',
      [ids],
    );
    if (rows.length !== ids.length) throw notFound('One or more covered people are not in the registry');
    if (ctx.restrictToOwnHousehold) {
      if (!reporterId) throw forbidden('Link your account to a household before reporting for others');
      const { rows: own } = await client.query<{ household_id: string }>(
        'SELECT household_id FROM persons WHERE id = $1',
        [reporterId],
      );
      const hh = own[0]?.household_id;
      if (rows.some((r) => r.household_id !== hh)) {
        throw forbidden('You can only report for members of your own household');
      }
    }
    return ids;
  }

  return reporterId ? [reporterId] : [];
}

async function resolveLocation(
  client: PoolClient,
  input: SosInput,
  people: string[],
): Promise<{ loc: LatLng | null; confidence: Confidence | null }> {
  if (input.location) return { loc: input.location, confidence: 'LIVE' };
  if (people.length === 0) return { loc: null, confidence: null };

  const { rows: pings } = await client.query<{ lat: number; lng: number }>(
    `SELECT ST_Y(last_location) AS lat, ST_X(last_location) AS lng FROM persons
      WHERE id = ANY($1::uuid[]) AND last_location IS NOT NULL
      ORDER BY last_location_at DESC NULLS LAST LIMIT 1`,
    [people],
  );
  if (pings[0]) return { loc: { lat: pings[0].lat, lng: pings[0].lng }, confidence: 'STALE' };

  const { rows: addr } = await client.query<{ lat: number; lng: number }>(
    `SELECT ST_Y(h.geom) AS lat, ST_X(h.geom) AS lng
       FROM persons p JOIN households h ON h.id = p.household_id
      WHERE p.id = ANY($1::uuid[]) AND h.geom IS NOT NULL LIMIT 1`,
    [people],
  );
  if (addr[0]) return { loc: { lat: addr[0].lat, lng: addr[0].lng }, confidence: 'ADDRESS' };
  return { loc: null, confidence: null };
}

async function resolveIncident(
  client: PoolClient,
  input: SosInput,
  people: string[],
  loc: LatLng | null,
): Promise<string | null> {
  if (input.incidentId) return input.incidentId;
  if (people.length) {
    const { rows } = await client.query<{ id: string | null }>(
      `SELECT person_active_incident(pid) AS id FROM unnest($1::uuid[]) AS pid`,
      [people],
    );
    const hit = rows.find((r) => r.id);
    if (hit?.id) return hit.id;
  }
  if (loc) {
    const { rows } = await client.query<{ id: string }>(
      `SELECT i.id FROM incidents i
         JOIN incident_zones iz ON iz.incident_id = i.id
         JOIN zones z ON z.id = iz.zone_id
        WHERE i.status = 'ACTIVE' AND ST_Covers(z.geom, ST_SetSRID(ST_MakePoint($1, $2), 4326))
        ORDER BY i.activated_at DESC LIMIT 1`,
      [loc.lng, loc.lat],
    );
    if (rows[0]) return rows[0].id;
  }
  return null;
}

/**
 * Idempotent SOS ingest. Also the entry point for mesh and SMS gateways.
 */
export async function ingestSos(input: SosInput, ctx: SosContext): Promise<SosResult> {
  const result = await withTransaction(async (client) => {
    // Serialise ingestion so concurrent duplicates are detected reliably.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('abhedya_sos_ingest'))`);

    const existing = await client.query<SosRow>(`SELECT ${SOS_COLUMNS} FROM sos_reports s WHERE s.client_uuid = $1`, [
      input.clientUuid,
    ]);
    if (existing.rows[0]) {
      return {
        sos: formatSos(existing.rows[0]),
        replay: true,
        merged: existing.rows[0].status === 'MERGED',
        transitioned: [],
        skipped: [],
      } satisfies SosResult;
    }

    const reporterId = await resolveReporter(client, input, ctx);
    const covered = await resolveCovered(client, input, ctx, reporterId);
    const locPeople = covered.length ? covered : reporterId ? [reporterId] : [];
    const { loc, confidence } = await resolveLocation(client, input, locPeople);
    const incidentId = await resolveIncident(client, input, locPeople, loc);

    const urgency = Math.min(5, Math.max(1, Math.round(input.urgency ?? 3)));
    const needCode = input.needCode ?? 'RESCUE';
    const lng = loc?.lng ?? null;
    const lat = loc?.lat ?? null;

    // Duplicate: shares a person, or within 50 m and 20 minutes.
    const dup = await client.query<{
      id: string;
      status: string;
      covered_person_ids: string[];
      location_confidence: Confidence | null;
    }>(
      `WITH pt AS (
         SELECT CASE WHEN $2::float8 IS NULL THEN NULL
                     ELSE ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326) END AS g
       )
       SELECT s.id, s.status, s.covered_person_ids, s.location_confidence
         FROM sos_reports s, pt
        WHERE s.status IN ('OPEN', 'ASSIGNED')
          AND (
            (cardinality($1::uuid[]) > 0 AND s.covered_person_ids && $1::uuid[])
            OR (pt.g IS NOT NULL AND s.location IS NOT NULL
                AND s.created_at > NOW() - INTERVAL '20 minutes'
                AND ST_DWithin(s.location::geography, pt.g::geography, 50))
          )
        ORDER BY (s.covered_person_ids && $1::uuid[]) DESC,
                 CASE WHEN pt.g IS NULL OR s.location IS NULL THEN NULL
                      ELSE ST_Distance(s.location::geography, pt.g::geography) END ASC NULLS LAST,
                 s.created_at ASC
        LIMIT 1`,
      [covered, lng, lat],
    );

    const insertRow = async (status: 'OPEN' | 'MERGED', mergedInto: string | null) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO sos_reports (client_uuid, incident_id, reporter_person_id, reporter_phone, covered_person_ids,
                                  need_code, urgency, message, people_count, location, location_confidence,
                                  status, merged_into, channel, client_created_at)
         VALUES ($1, $2, $3, $4, $5::uuid[], $6, $7, $8, $9,
                 CASE WHEN $10::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($10::float8, $11::float8), 4326) END,
                 $12::location_confidence, $13, $14, $15, $16)
         RETURNING id`,
        [
          input.clientUuid,
          incidentId,
          reporterId,
          input.reporterPhone ?? null,
          covered,
          needCode,
          urgency,
          input.message ?? null,
          input.peopleCount ?? null,
          lng,
          lat,
          confidence,
          status,
          mergedInto,
          ctx.channel,
          input.clientCreatedAt ?? null,
        ],
      );
      return rows[0]!.id;
    };

    let targetId: string;
    let newlyCovered: string[];
    let targetAssigned = false;
    let mergedReportId: string | undefined;

    const original = dup.rows[0];
    if (original) {
      mergedReportId = await insertRow('MERGED', original.id);
      newlyCovered = covered.filter((p) => !original.covered_person_ids.includes(p));
      const upgradeLocation =
        confidence !== null &&
        (original.location_confidence === null || CONFIDENCE_RANK[confidence] > CONFIDENCE_RANK[original.location_confidence]);
      await client.query(
        `UPDATE sos_reports SET
           urgency = GREATEST(urgency, $2),
           report_count = report_count + 1,
           covered_person_ids = ARRAY(SELECT DISTINCT unnest(covered_person_ids || $3::uuid[])),
           people_count = CASE WHEN people_count IS NULL THEN $4 WHEN $4::int IS NULL THEN people_count
                               ELSE GREATEST(people_count, $4) END,
           incident_id = COALESCE(incident_id, $5),
           location = CASE WHEN $6 THEN ST_SetSRID(ST_MakePoint($7::float8, $8::float8), 4326) ELSE location END,
           location_confidence = CASE WHEN $6 THEN $9::location_confidence ELSE location_confidence END,
           updated_at = NOW()
         WHERE id = $1`,
        [original.id, urgency, covered, input.peopleCount ?? null, incidentId, upgradeLocation, lng, lat, confidence],
      );
      targetId = original.id;
      targetAssigned = original.status === 'ASSIGNED';
    } else {
      targetId = await insertRow('OPEN', null);
      newlyCovered = covered;
    }

    // Move covered people to SOS (skipping anyone the state machine does not allow).
    const transitioned: string[] = [];
    const skipped: Array<{ personId: string; state: PersonState }> = [];
    const source = CHANNEL_SOURCE[ctx.channel];
    for (const personId of newlyCovered) {
      const res = await tryTransitionPerson(client, personId, 'SOS', {
        source,
        actor: ctx.actor,
        incidentId,
        location: loc,
        confidence,
        note: input.message ? input.message.slice(0, 200) : 'SOS received',
        metadata: { sosId: targetId, channel: ctx.channel, merged: Boolean(original) },
        contact: personId === reporterId,
      });
      if (res) {
        transitioned.push(personId);
        if (targetAssigned) {
          await tryTransitionPerson(client, personId, 'RESCUE_ASSIGNED', {
            source: 'SYSTEM',
            actor: ctx.actor,
            incidentId,
            note: 'Added to an SOS that already has a rescue team',
            metadata: { sosId: targetId },
          });
        }
      } else {
        const { rows } = await client.query<{ state: PersonState }>('SELECT state FROM persons WHERE id = $1', [personId]);
        skipped.push({ personId, state: rows[0]?.state ?? 'REGISTERED' });
      }
    }

    // The reporter made contact even when reporting for someone else.
    if (reporterId && !covered.includes(reporterId)) {
      await client.query(
        `UPDATE persons SET last_contact_at = NOW(),
                last_location = CASE WHEN $2::float8 IS NULL THEN last_location ELSE ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326) END,
                last_location_at = CASE WHEN $2::float8 IS NULL THEN last_location_at ELSE NOW() END,
                location_confidence = CASE WHEN $2::float8 IS NULL THEN location_confidence ELSE 'LIVE' END
          WHERE id = $1`,
        [reporterId, confidence === 'LIVE' ? lng : null, confidence === 'LIVE' ? lat : null],
      );
    }

    const { rows } = await client.query<SosRow>(`SELECT ${SOS_COLUMNS} FROM sos_reports s WHERE s.id = $1`, [targetId]);
    return {
      sos: formatSos(rows[0]!),
      replay: false,
      merged: Boolean(original),
      mergedReportId,
      transitioned,
      skipped,
    } satisfies SosResult;
  });

  if (!result.replay && !ctx.skipTriage) {
    const triageId = result.mergedReportId ?? result.sos.id;
    void runTriage(triageId, input).catch((err) => logTriageError(err, 'runTriage'));
  }
  return result;
}

/**
 * Async AI triage: classify need/urgency and flag likely semantic duplicates.
 * Classification is advisory; it only fills need/urgency when the reporter did
 * not choose them, and urgency is never lowered.
 */
export async function runTriage(sosId: string, input: Pick<SosInput, 'message' | 'needCode' | 'urgency'>): Promise<void> {
  const classification = await classifySos(input.message ?? null, input.needCode ?? null);
  await pool.query(
    `UPDATE sos_reports SET
       ai_need_code = $2, ai_urgency = $3, ai_summary = $4, ai_source = $5,
       need_code = CASE WHEN $6 THEN $2 ELSE need_code END,
       urgency = CASE WHEN $7 THEN GREATEST(urgency, $3) ELSE urgency END,
       people_count = COALESCE(people_count, $8),
       updated_at = NOW()
     WHERE id = $1`,
    [
      sosId,
      classification.needCode,
      classification.urgency,
      classification.summary,
      classification.source,
      !input.needCode,
      input.urgency == null,
      classification.peopleCount,
    ],
  );

  // Raise the urgency of the report this one was merged into, if needed.
  await pool.query(
    `UPDATE sos_reports o SET urgency = GREATEST(o.urgency, m.urgency), updated_at = NOW()
       FROM sos_reports m WHERE m.id = $1 AND m.merged_into = o.id AND m.urgency > o.urgency`,
    [sosId],
  );

  if (!input.message || input.message.trim().length < 4) return;

  const { rows: me } = await pool.query<{ status: string }>('SELECT status FROM sos_reports WHERE id = $1', [sosId]);
  if (me[0]?.status !== 'OPEN') return; // already merged or handled

  const { rows: candidates } = await pool.query<{
    id: string;
    message: string | null;
    distance_m: number | null;
    minutes_apart: number;
  }>(
    `SELECT o.id, o.message,
            CASE WHEN o.location IS NULL OR s.location IS NULL THEN NULL
                 ELSE ST_Distance(o.location::geography, s.location::geography) END AS distance_m,
            ABS(EXTRACT(EPOCH FROM (s.created_at - o.created_at)) / 60.0) AS minutes_apart
       FROM sos_reports s
       JOIN sos_reports o ON o.id <> s.id AND o.status IN ('OPEN', 'ASSIGNED') AND o.message IS NOT NULL
      WHERE s.id = $1
        AND o.created_at > s.created_at - INTERVAL '2 hours'
        AND (o.location IS NULL OR s.location IS NULL
             OR ST_DWithin(o.location::geography, s.location::geography, 1000))
      ORDER BY o.created_at DESC LIMIT 8`,
    [sosId],
  );
  if (candidates.length === 0) return;

  const dup = await findSemanticDuplicate(
    input.message,
    candidates.map((c) => ({ id: c.id, message: c.message, distanceM: c.distance_m, minutesApart: c.minutes_apart })),
  );
  if (dup) {
    await pool.query(
      `UPDATE sos_reports SET possible_duplicate_of = $2, duplicate_reason = $3, updated_at = NOW() WHERE id = $1`,
      [sosId, dup.id, `${dup.reason} (${dup.source === 'LLM' ? 'AI' : 'text match'})`],
    );
    logger.info({ sosId, duplicateOf: dup.id }, 'Possible semantic duplicate flagged');
  }
}
