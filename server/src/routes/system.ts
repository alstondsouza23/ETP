import { Router } from 'express';

import { env } from '../config/env.js';
import { pool, testDbConnection } from '../db/pool.js';
import { requireStaff } from '../middleware/auth.js';
import { llmStatus } from '../services/llm.js';
import { riskServiceHealth } from '../services/riskService.js';

export const systemRouter = Router();

systemRouter.get('/system/status', requireStaff(), async (_req, res) => {
  const [db, risk, llm] = await Promise.all([testDbConnection(), riskServiceHealth(), llmStatus()]);
  res.json({
    success: true,
    database: { ok: db },
    riskService: { url: env.riskServiceUrl, ...risk },
    llm,
    sms: { provider: env.smsProvider },
    jobs: {
      enabled: env.jobsEnabled,
      silenceIntervalMs: env.silenceJobIntervalMs,
      riskIntervalMinutes: env.riskIntervalMinutes,
    },
  });
});

// Audit log of every family status request (allowed or refused).
systemRouter.get('/audit/family-lookups', requireStaff('ADMIN'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT f.id, f.requester_phone AS "requesterPhone", f.person_id AS "personId", p.full_name AS "personName",
            f.allowed, f.reason, f.created_at AS "createdAt"
       FROM family_lookups f LEFT JOIN persons p ON p.id = f.person_id
      ORDER BY f.id DESC LIMIT 300`,
  );
  res.json({ success: true, lookups: rows });
});
