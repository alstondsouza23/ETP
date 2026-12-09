import { Router } from 'express';
import { z } from 'zod';

import { pool } from '../db/pool.js';
import { RISK_TIERS, UuidSchema, zUuid } from '../lib/domain.js';
import { actorLabel, requireStaff } from '../middleware/auth.js';
import { approveAlert, createManualAlert, listAlerts, rejectAlert } from '../services/alertService.js';
import { latestRiskScores, riskServiceHealth, runRiskAssessment } from '../services/riskService.js';

export const alertsRiskRouter = Router();

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------
alertsRiskRouter.get('/alerts', requireStaff(), async (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
  const audience = typeof req.query.audience === 'string' ? req.query.audience.toUpperCase() : undefined;
  res.json({ success: true, alerts: await listAlerts({ status, audience }) });
});

alertsRiskRouter.post('/alerts', requireStaff('ADMIN'), async (req, res) => {
  const body = z
    .object({
      zoneIds: z.array(zUuid()).default([]),
      title: z.string().trim().min(3).max(200),
      message: z.string().trim().min(5).max(1000),
      reason: z.string().trim().min(3).max(500),
      tier: z.enum(RISK_TIERS).default('ORANGE'),
    })
    .parse(req.body);
  const alerts = await createManualAlert({ ...body, actor: actorLabel(req) });
  res.status(201).json({ success: true, alerts });
});

// Red-tier evacuation alerts go to citizens only after a coordinator approves them.
alertsRiskRouter.post('/alerts/:id/approve', requireStaff('ADMIN'), async (req, res) => {
  res.json({ success: true, alert: await approveAlert(UuidSchema.parse(req.params.id), actorLabel(req)) });
});

alertsRiskRouter.post('/alerts/:id/reject', requireStaff('ADMIN'), async (req, res) => {
  res.json({ success: true, alert: await rejectAlert(UuidSchema.parse(req.params.id), actorLabel(req)) });
});

// ---------------------------------------------------------------------------
// Risk
// ---------------------------------------------------------------------------
alertsRiskRouter.get('/risk/scores', requireStaff(), async (_req, res) => {
  res.json({ success: true, scores: await latestRiskScores() });
});

alertsRiskRouter.get('/risk/history', requireStaff(), async (req, res) => {
  const zoneId = UuidSchema.parse(req.query.zoneId);
  const hours = Math.min(Number.parseInt(String(req.query.hours ?? '72'), 10) || 72, 24 * 30);
  const { rows } = await pool.query(
    `SELECT id, hazard_type AS "hazardType", score, tier, reason, data_source AS "dataSource", computed_at AS "computedAt"
       FROM risk_scores WHERE zone_id = $1 AND computed_at > NOW() - make_interval(hours => $2)
      ORDER BY computed_at ASC`,
    [zoneId, hours],
  );
  res.json({ success: true, history: rows });
});

const OverrideSchema = z
  .object({
    rain_24h_mm: z.number().min(0).max(2000),
    rain_48h_mm: z.number().min(0).max(3000),
    rain_72h_mm: z.number().min(0).max(4000),
    rain_forecast_24h_mm: z.number().min(0).max(2000),
    river_level_m: z.number().min(0).max(100),
    river_trend_m_per_hr: z.number().min(-10).max(10),
    soil_moisture: z.number().min(0).max(1),
    wind_kmh: z.number().min(0).max(400),
  })
  .partial();

alertsRiskRouter.post('/risk/run', requireStaff('ADMIN'), async (req, res) => {
  const body = z
    .object({
      zoneIds: z.array(zUuid()).optional(),
      overrides: z.record(zUuid(), OverrideSchema).optional(),
      useLiveWeather: z.boolean().optional(),
    })
    .parse(req.body ?? {});
  const result = await runRiskAssessment(body);
  res.json({ success: true, ...result });
});

alertsRiskRouter.get('/risk/status', requireStaff(), async (_req, res) => {
  res.json({ success: true, service: await riskServiceHealth() });
});
