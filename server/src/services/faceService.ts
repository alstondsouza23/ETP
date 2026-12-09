import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { pool } from '../db/pool.js';
import { badRequest, notFound } from '../lib/errors.js';

/**
 * Face recognition at shelters. Embeddings (128 floats from face-api.js) are
 * computed on the shelter laptop; photos never reach the server. Every match is
 * a suggestion that a human must confirm.
 */

function validateEmbedding(e: number[]): number[] {
  if (e.length !== 128 || e.some((x) => !Number.isFinite(x))) {
    throw badRequest('embedding must be an array of 128 finite numbers');
  }
  return e;
}

export async function enrolFace(personId: string, embedding: number[], consent: boolean, actor: string) {
  if (!consent) throw badRequest('Explicit consent is required before storing a face embedding');
  validateEmbedding(embedding);
  const { rows: p } = await pool.query('SELECT 1 FROM persons WHERE id = $1', [personId]);
  if (!p.length) throw notFound('Person not found');
  const { rows } = await pool.query<{ id: string; delete_after: Date }>(
    `INSERT INTO face_embeddings (person_id, embedding, consent_at, delete_after, enrolled_by)
     VALUES ($1, $2::real[], NOW(), NOW() + make_interval(days => $3), $4)
     RETURNING id, delete_after`,
    [personId, embedding, Math.round(env.faceRetentionDays), actor],
  );
  return { id: rows[0]!.id, personId, deleteAfter: rows[0]!.delete_after.toISOString() };
}

export interface FaceCandidate {
  personId: string;
  fullName: string;
  age: number | null;
  householdCode: string;
  state: string;
  distance: number;
  isMatch: boolean;
}

/** One-to-many match against non-expired enrolments, best first. */
export async function matchFace(embedding: number[], limit = 5): Promise<FaceCandidate[]> {
  validateEmbedding(embedding);
  const { rows } = await pool.query<{
    person_id: string;
    full_name: string;
    age: number | null;
    household_code: string;
    state: string;
    distance: number;
  }>(
    `SELECT DISTINCT ON (f.person_id) f.person_id, p.full_name, p.age, h.household_code, p.state,
            embedding_distance(f.embedding, $1::real[]) AS distance
       FROM face_embeddings f
       JOIN persons p ON p.id = f.person_id
       JOIN households h ON h.id = p.household_id
      WHERE f.delete_after > NOW()
      ORDER BY f.person_id, distance ASC`,
    [embedding],
  );
  return rows
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit)
    .map((r) => ({
      personId: r.person_id,
      fullName: r.full_name,
      age: r.age,
      householdCode: r.household_code,
      state: r.state,
      distance: Math.round(r.distance * 1000) / 1000,
      isMatch: r.distance < env.faceMatchThreshold,
    }));
}

export async function deleteFaceData(personId: string): Promise<number> {
  const { rowCount } = await pool.query('DELETE FROM face_embeddings WHERE person_id = $1', [personId]);
  return rowCount ?? 0;
}

export async function enrolledCount(personId: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    'SELECT COUNT(*)::int AS n FROM face_embeddings WHERE person_id = $1 AND delete_after > NOW()',
    [personId],
  );
  return rows[0]?.n ?? 0;
}

/** Retention: delete expired embeddings and strip expired missing-report embeddings. */
export async function purgeExpiredBiometrics(): Promise<{ embeddings: number; missingReports: number }> {
  const a = await pool.query('DELETE FROM face_embeddings WHERE delete_after <= NOW()');
  const b = await pool.query(
    `UPDATE missing_reports SET embedding = NULL WHERE embedding IS NOT NULL AND delete_after <= NOW()`,
  );
  const result = { embeddings: a.rowCount ?? 0, missingReports: b.rowCount ?? 0 };
  if (result.embeddings || result.missingReports) logger.info(result, 'Purged expired biometric data');
  return result;
}

export async function createMissingReport(args: {
  reporterName?: string | null;
  reporterPhone: string;
  missingName: string;
  description?: string | null;
  personId?: string | null;
  embedding?: number[] | null;
  consent: boolean;
  actor: string;
}) {
  if (args.embedding && !args.consent) throw badRequest('Consent is required to process a photo');
  if (args.embedding) validateEmbedding(args.embedding);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO missing_reports (reporter_name, reporter_phone, missing_name, description, person_id, embedding,
                                  delete_after, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::real[], NOW() + make_interval(days => $7), $8) RETURNING id`,
    [
      args.reporterName ?? null,
      args.reporterPhone,
      args.missingName,
      args.description ?? null,
      args.personId ?? null,
      args.embedding ?? null,
      Math.round(env.faceRetentionDays),
      args.actor,
    ],
  );
  const candidates = args.embedding ? await matchFace(args.embedding) : [];
  return { id: rows[0]!.id, candidates };
}

export async function listMissingReports() {
  const { rows } = await pool.query(
    `SELECT m.id, m.reporter_name AS "reporterName", m.reporter_phone AS "reporterPhone",
            m.missing_name AS "missingName", m.description, m.status, m.person_id AS "personId",
            m.matched_person_id AS "matchedPersonId", mp.full_name AS "matchedName", mp.state AS "matchedState",
            (m.embedding IS NOT NULL) AS "hasEmbedding", m.created_at AS "createdAt"
       FROM missing_reports m LEFT JOIN persons mp ON mp.id = m.matched_person_id
      ORDER BY m.created_at DESC LIMIT 200`,
  );
  return rows;
}

export async function resolveMissingReport(id: string, matchedPersonId: string | null, status: 'MATCHED' | 'CLOSED') {
  const { rowCount } = await pool.query(
    `UPDATE missing_reports SET status = $2, matched_person_id = $3,
            embedding = CASE WHEN $2 = 'OPEN' THEN embedding ELSE NULL END
      WHERE id = $1`,
    [id, status, matchedPersonId],
  );
  if (!rowCount) throw notFound('Missing report not found');
}

/** Re-run matching for an open report (e.g. after new shelter enrolments). */
export async function rematchMissingReport(id: string): Promise<FaceCandidate[]> {
  const { rows } = await pool.query<{ embedding: number[] | null }>('SELECT embedding FROM missing_reports WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Missing report not found');
  if (!rows[0].embedding) return [];
  return matchFace(rows[0].embedding);
}
