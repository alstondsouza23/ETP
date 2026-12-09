import fs from 'node:fs/promises';
import path from 'node:path';

import express, { Router } from 'express';
import { z } from 'zod';

import { pool } from '../db/pool.js';
import { DB_DIR } from '../db/migrate.js';
import { HAZARD_TYPES, UuidSchema } from '../lib/domain.js';
import { badRequest, notFound } from '../lib/errors.js';
import { requireStaff } from '../middleware/auth.js';
import { importHouseholdsCsv } from '../services/registryService.js';

export const registryRouter = Router();

// ---------------------------------------------------------------------------
// POST /api/admin/import/households  (text/csv)
// ---------------------------------------------------------------------------
registryRouter.post(
  '/admin/import/households',
  requireStaff('ADMIN'),
  express.text({ type: ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel'], limit: '20mb' }),
  async (req, res) => {
    const body = typeof req.body === 'string' ? req.body : '';
    if (!body.trim()) throw badRequest('Send the CSV as the request body with Content-Type: text/csv');
    const summary = await importHouseholdsCsv(body);
    res.json({ success: true, summary });
  },
);

/** Load the bundled 24-person demo registry (db/seeds/demo_panchayat.csv). */
registryRouter.post('/admin/import/demo', requireStaff('ADMIN'), async (_req, res) => {
  const csv = await fs.readFile(path.join(DB_DIR, 'seeds', 'demo_panchayat.csv'), 'utf-8');
  const summary = await importHouseholdsCsv(csv);
  res.json({ success: true, summary });
});

// ---------------------------------------------------------------------------
// Registry views
// ---------------------------------------------------------------------------
registryRouter.get('/registry/stats', requireStaff('ADMIN'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT (SELECT COUNT(*) FROM households)::int AS households,
            (SELECT COUNT(*) FROM persons)::int AS persons,
            (SELECT COUNT(*) FROM persons WHERE onboarded)::int AS onboarded,
            (SELECT COUNT(*) FROM persons WHERE NOT onboarded)::int AS "notOnboarded",
            (SELECT COUNT(*) FROM persons WHERE cardinality(vulnerabilities) > 0)::int AS vulnerable,
            (SELECT COUNT(*) FROM persons WHERE phone IS NULL)::int AS "withoutPhone",
            (SELECT COUNT(*) FROM households WHERE geom IS NULL)::int AS "householdsWithoutLocation",
            (SELECT COUNT(*) FROM households WHERE source = 'SELF_REPORTED')::int AS "selfReportedHouseholds"`,
  );
  const { rows: byZone } = await pool.query(
    `SELECT z.id, z.name, z.hazard_type AS "hazardType",
            COUNT(DISTINCT hz.household_id)::int AS households,
            COUNT(p.id)::int AS persons,
            COUNT(p.id) FILTER (WHERE p.onboarded)::int AS onboarded,
            COUNT(p.id) FILTER (WHERE NOT p.onboarded)::int AS "notOnboarded"
       FROM zones z
       LEFT JOIN household_zones hz ON hz.zone_id = z.id
       LEFT JOIN persons p ON p.household_id = hz.household_id
      GROUP BY z.id ORDER BY z.name`,
  );
  const { rows: vulns } = await pool.query(
    `SELECT v AS flag, COUNT(*)::int AS count FROM persons, unnest(vulnerabilities) AS v GROUP BY v ORDER BY count DESC`,
  );
  res.json({ success: true, stats: rows[0], byZone, vulnerabilities: vulns });
});

registryRouter.get('/registry/households', requireStaff('ADMIN'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const zoneId = typeof req.query.zoneId === 'string' && req.query.zoneId ? UuidSchema.parse(req.query.zoneId) : null;
  const notOnboarded = req.query.notOnboarded === 'true';
  const { rows } = await pool.query(
    `SELECT h.id, h.household_code AS "householdCode", h.address, h.ward, h.village, h.district, h.pin_code AS "pinCode",
            h.source, h.verified, ST_Y(h.geom) AS lat, ST_X(h.geom) AS lng,
            COALESCE((SELECT json_agg(json_build_object('id', z.id, 'name', z.name, 'hazardType', z.hazard_type))
                        FROM household_zones hz JOIN zones z ON z.id = hz.zone_id WHERE hz.household_id = h.id), '[]') AS zones,
            (SELECT json_agg(json_build_object(
                      'id', p.id, 'fullName', p.full_name, 'age', p.age, 'gender', p.gender, 'phone', p.phone,
                      'idLast4', p.id_last4, 'relationship', p.relationship, 'vulnerabilities', p.vulnerabilities,
                      'state', p.state, 'onboarded', p.onboarded) ORDER BY p.created_at)
               FROM persons p WHERE p.household_id = h.id) AS persons
       FROM households h
      WHERE ($1 = '' OR h.household_code ILIKE '%' || $1 || '%' OR h.address ILIKE '%' || $1 || '%'
             OR EXISTS (SELECT 1 FROM persons p WHERE p.household_id = h.id
                         AND (p.full_name ILIKE '%' || $1 || '%' OR p.phone LIKE '%' || $1 || '%')))
        AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM household_zones hz WHERE hz.household_id = h.id AND hz.zone_id = $2))
        AND (NOT $3 OR EXISTS (SELECT 1 FROM persons p WHERE p.household_id = h.id AND NOT p.onboarded))
      ORDER BY h.household_code
      LIMIT 500`,
    [q, zoneId, notOnboarded],
  );
  res.json({ success: true, households: rows });
});

// ---------------------------------------------------------------------------
// GET /api/registry/households/map — all households with coords (not incident-scoped)
// Used by Data Entry page to confirm saves, independent of any active incident.
// ---------------------------------------------------------------------------
registryRouter.get('/registry/households/map', requireStaff('ADMIN'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT h.id, h.household_code AS "householdCode", h.address,
            ST_Y(h.geom) AS lat, ST_X(h.geom) AS lng,
            COUNT(p.id)::int AS "personCount",
            COALESCE(
              (SELECT json_agg(json_build_object('id', z.id, 'name', z.name))
                 FROM household_zones hz JOIN zones z ON z.id = hz.zone_id
                WHERE hz.household_id = h.id), '[]') AS zones
       FROM households h
       LEFT JOIN persons p ON p.household_id = h.id
      WHERE h.geom IS NOT NULL
      GROUP BY h.id
      ORDER BY h.created_at DESC
      LIMIT 2000`,
  );
  res.json({
    type: 'FeatureCollection',
    features: rows.map((r) => ({
      type: 'Feature',
      id: r.id,
      geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
      properties: {
        householdCode: r.householdCode,
        address: r.address,
        personCount: r.personCount,
        zones: r.zones,
      },
    })),
    total: rows.length,
  });
});

// ---------------------------------------------------------------------------
// Zones (GeoJSON)
// ---------------------------------------------------------------------------
const GeometrySchema = z.object({
  type: z.enum(['Polygon', 'MultiPolygon']),
  coordinates: z.array(z.unknown()).min(1),
});

const ZoneSchema = z.object({
  name: z.string().trim().min(2).max(150),
  hazardType: z.enum(HAZARD_TYPES),
  geometry: GeometrySchema,
  description: z.string().max(2000).optional().nullable(),
  riverDangerLevelM: z.number().min(0).max(100).optional().nullable(),
  slopeDeg: z.number().min(0).max(90).optional().nullable(),
});

registryRouter.get('/zones', requireStaff(), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT z.id, z.name, z.hazard_type, z.description, z.river_danger_level_m, z.slope_deg,
            ST_AsGeoJSON(z.geom)::json AS geometry,
            (SELECT COUNT(*) FROM household_zones hz WHERE hz.zone_id = z.id)::int AS households,
            (SELECT COUNT(*) FROM household_zones hz JOIN persons p ON p.household_id = hz.household_id
              WHERE hz.zone_id = z.id)::int AS persons,
            r.tier AS risk_tier, r.score AS risk_score, r.reason AS risk_reason, r.computed_at AS risk_computed_at
       FROM zones z
       LEFT JOIN LATERAL (
         SELECT tier, score, reason, computed_at FROM risk_scores
          WHERE zone_id = z.id ORDER BY computed_at DESC, id DESC LIMIT 1
       ) r ON TRUE
      ORDER BY z.name`,
  );
  res.json({
    type: 'FeatureCollection',
    features: rows.map((r) => ({
      type: 'Feature',
      id: r.id,
      geometry: r.geometry,
      properties: {
        id: r.id,
        name: r.name,
        hazardType: r.hazard_type,
        description: r.description,
        riverDangerLevelM: r.river_danger_level_m,
        slopeDeg: r.slope_deg,
        households: r.households,
        persons: r.persons,
        riskTier: r.risk_tier,
        riskScore: r.risk_score,
        riskReason: r.risk_reason,
        riskComputedAt: r.risk_computed_at,
      },
    })),
  });
});

async function validGeometry(geometry: unknown): Promise<string> {
  const json = JSON.stringify(geometry);
  const { rows } = await pool.query<{ valid: boolean; reason: string }>(
    `SELECT ST_IsValid(g) AS valid, ST_IsValidReason(g) AS reason
       FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g) t`,
    [json],
  ).catch(() => {
    throw badRequest('geometry is not valid GeoJSON');
  });
  if (!rows[0]?.valid) throw badRequest(`Invalid polygon: ${rows[0]?.reason ?? 'unknown reason'}`);
  return json;
}

registryRouter.post('/zones', requireStaff('ADMIN'), async (req, res) => {
  const z1 = ZoneSchema.parse(req.body);
  const geo = await validGeometry(z1.geometry);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO zones (name, hazard_type, geom, description, river_danger_level_m, slope_deg)
     VALUES ($1, $2, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)), $4, $5, $6) RETURNING id`,
    [z1.name, z1.hazardType, geo, z1.description ?? null, z1.riverDangerLevelM ?? null, z1.slopeDeg ?? null],
  );
  const { rows: count } = await pool.query<{ n: number }>(
    'SELECT COUNT(*)::int AS n FROM household_zones WHERE zone_id = $1',
    [rows[0]!.id],
  );
  res.status(201).json({ success: true, id: rows[0]!.id, householdsInZone: count[0]?.n ?? 0 });
});

registryRouter.patch('/zones/:id', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const patch = ZoneSchema.partial().parse(req.body);
  const geo = patch.geometry ? await validGeometry(patch.geometry) : null;
  const { rowCount } = await pool.query(
    `UPDATE zones SET
       name = COALESCE($2, name), hazard_type = COALESCE($3::hazard_type, hazard_type),
       geom = COALESCE(ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)), geom),
       description = COALESCE($5, description),
       river_danger_level_m = COALESCE($6, river_danger_level_m), slope_deg = COALESCE($7, slope_deg),
       updated_at = NOW()
     WHERE id = $1`,
    [id, patch.name ?? null, patch.hazardType ?? null, geo, patch.description ?? null, patch.riverDangerLevelM ?? null, patch.slopeDeg ?? null],
  );
  if (!rowCount) throw notFound('Zone not found');
  res.json({ success: true });
});

registryRouter.delete('/zones/:id', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const { rowCount } = await pool.query('DELETE FROM zones WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Zone not found');
  res.json({ success: true });
});
