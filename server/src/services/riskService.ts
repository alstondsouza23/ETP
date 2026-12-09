import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { pool } from '../db/pool.js';
import type { HazardType, RiskTier } from '../lib/domain.js';
import { type AlertRecord, alertsForRiskScore } from './alertService.js';

/** Feature overrides used to simulate a scenario (e.g. "72h rainfall 210 mm"). */
export interface RiskOverrides {
  rain_24h_mm?: number;
  rain_48h_mm?: number;
  rain_72h_mm?: number;
  rain_forecast_24h_mm?: number;
  river_level_m?: number;
  river_trend_m_per_hr?: number;
  soil_moisture?: number;
  wind_kmh?: number;
}

export interface RiskResult {
  zone_id: string;
  hazard_type: HazardType;
  score: number;
  tier: RiskTier;
  reason: string;
  features: Record<string, number | string | null>;
  data_source: 'LIVE' | 'SIMULATED' | 'FALLBACK';
  drivers?: Array<{ feature: string; contribution: number }>;
}

interface ZoneRow {
  id: string;
  name: string;
  hazard_type: HazardType;
  lat: number;
  lng: number;
  river_danger_level_m: number | null;
  slope_deg: number | null;
}

const TIER_FROM_SCORE = (s: number): RiskTier => (s >= 0.8 ? 'RED' : s >= 0.55 ? 'ORANGE' : s >= 0.3 ? 'YELLOW' : 'GREEN');

/**
 * Thresholds-only scorer used when the Python service is unreachable, so the
 * alert workflow can still be demonstrated. Mirrors the hard rules in risk/.
 */
function fallbackScore(zone: ZoneRow, o: RiskOverrides): RiskResult {
  const rain72 = o.rain_72h_mm ?? 0;
  const rain24 = o.rain_24h_mm ?? rain72 / 3;
  const danger = zone.river_danger_level_m ?? null;
  const river = o.river_level_m ?? null;
  const margin = danger != null && river != null ? danger - river : null;
  let score = Math.min(1, rain72 / 260) * 0.7 + Math.min(1, rain24 / 120) * 0.3;
  const reasons: string[] = [`72h rainfall ${Math.round(rain72)} mm`];
  if (zone.hazard_type === 'FLOOD' && margin != null) {
    reasons.push(margin <= 0 ? `river ${Math.abs(margin).toFixed(1)} m above danger mark` : `river ${margin.toFixed(1)} m below danger mark`);
    if (margin <= 0) score = Math.max(score, 0.9);
    else if (margin <= 0.5) score = Math.max(score, 0.8);
    else if (margin <= 1) score = Math.max(score, 0.6);
  }
  if (zone.hazard_type === 'LANDSLIDE' && (zone.slope_deg ?? 0) >= 25 && rain72 >= 150) score = Math.max(score, 0.85);
  if (zone.hazard_type === 'CYCLONE') {
    const wind = o.wind_kmh ?? 0;
    reasons.push(`wind ${Math.round(wind)} km/h`);
    score = Math.max(score, wind >= 90 ? 0.9 : wind >= 62 ? 0.65 : wind / 150);
  }
  score = Math.round(score * 1000) / 1000;
  return {
    zone_id: zone.id,
    hazard_type: zone.hazard_type,
    score,
    tier: TIER_FROM_SCORE(score),
    reason: reasons.join(', '),
    features: { ...o, river_danger_level_m: danger, slope_deg: zone.slope_deg },
    data_source: 'FALLBACK',
  };
}

export async function riskServiceHealth(): Promise<{ ok: boolean; detail?: unknown }> {
  try {
    const res = await fetch(`${env.riskServiceUrl}/health`, { signal: AbortSignal.timeout(3000) });
    return { ok: res.ok, detail: await res.json() };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

export async function runRiskAssessment(opts: {
  zoneIds?: string[];
  overrides?: Record<string, RiskOverrides>;
  useLiveWeather?: boolean;
}): Promise<{ results: Array<RiskResult & { zoneName: string; riskScoreId: number; previousTier: RiskTier | null }>; alerts: AlertRecord[]; modelVersion: string; engine: 'python' | 'fallback' }> {
  const { rows: zones } = await pool.query<ZoneRow>(
    `SELECT id, name, hazard_type, ST_Y(ST_Centroid(geom)) AS lat, ST_X(ST_Centroid(geom)) AS lng,
            river_danger_level_m, slope_deg
       FROM zones ${opts.zoneIds?.length ? 'WHERE id = ANY($1::uuid[])' : ''} ORDER BY name`,
    opts.zoneIds?.length ? [opts.zoneIds] : [],
  );
  if (zones.length === 0) return { results: [], alerts: [], modelVersion: 'none', engine: 'python' };

  const overrides = opts.overrides ?? {};
  let results: RiskResult[];
  let modelVersion = 'node-thresholds-1';
  let engine: 'python' | 'fallback' = 'python';

  try {
    const res = await fetch(`${env.riskServiceUrl}/score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        use_live_weather: opts.useLiveWeather ?? true,
        zones: zones.map((z) => ({
          zone_id: z.id,
          name: z.name,
          hazard_type: z.hazard_type,
          lat: z.lat,
          lng: z.lng,
          river_danger_level_m: z.river_danger_level_m,
          slope_deg: z.slope_deg,
          overrides: overrides[z.id] ?? null,
        })),
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) throw new Error(`risk service HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { model_version: string; results: RiskResult[] };
    results = body.results;
    modelVersion = body.model_version;
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Risk service unavailable; using threshold fallback');
    engine = 'fallback';
    results = zones.map((z) => fallbackScore(z, overrides[z.id] ?? {}));
  }

  const out: Array<RiskResult & { zoneName: string; riskScoreId: number; previousTier: RiskTier | null }> = [];
  const alerts: AlertRecord[] = [];
  for (const r of results) {
    const zone = zones.find((z) => z.id === r.zone_id);
    if (!zone) continue;
    const { rows: prev } = await pool.query<{ tier: RiskTier }>(
      `SELECT tier FROM risk_scores WHERE zone_id = $1 AND hazard_type = $2 ORDER BY computed_at DESC, id DESC LIMIT 1`,
      [r.zone_id, r.hazard_type],
    );
    const previousTier = prev[0]?.tier ?? null;
    const { rows: ins } = await pool.query<{ id: number }>(
      `INSERT INTO risk_scores (zone_id, hazard_type, score, tier, features, reason, model_version, data_source)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8) RETURNING id`,
      [
        r.zone_id,
        r.hazard_type,
        Math.min(1, Math.max(0, r.score)),
        r.tier,
        JSON.stringify({ ...r.features, drivers: r.drivers ?? [] }),
        r.reason,
        modelVersion,
        r.data_source,
      ],
    );
    const riskScoreId = ins[0]!.id;
    const alert = await alertsForRiskScore({
      riskScoreId,
      zoneId: r.zone_id,
      zoneName: zone.name,
      hazardType: r.hazard_type,
      tier: r.tier,
      previousTier,
      reason: r.reason,
    });
    if (alert) alerts.push(alert);
    out.push({ ...r, zoneName: zone.name, riskScoreId, previousTier });
  }
  return { results: out, alerts, modelVersion, engine };
}

export async function latestRiskScores() {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (r.zone_id, r.hazard_type)
            r.id, r.zone_id AS "zoneId", z.name AS "zoneName", r.hazard_type AS "hazardType", r.score, r.tier,
            r.reason, r.features, r.model_version AS "modelVersion", r.data_source AS "dataSource",
            r.computed_at AS "computedAt"
       FROM risk_scores r JOIN zones z ON z.id = r.zone_id
      ORDER BY r.zone_id, r.hazard_type, r.computed_at DESC, r.id DESC`,
  );
  return rows;
}
