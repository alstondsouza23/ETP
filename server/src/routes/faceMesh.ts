import { Router } from 'express';
import { z } from 'zod';

import { pool } from '../db/pool.js';
import { normalizePhone, UuidSchema, zUuid } from '../lib/domain.js';
import { badRequest } from '../lib/errors.js';
import { actorLabel, citizenPersonId, requireAny, requireStaff } from '../middleware/auth.js';
import {
  createMissingReport,
  deleteFaceData,
  enrolFace,
  enrolledCount,
  listMissingReports,
  matchFace,
  rematchMissingReport,
  resolveMissingReport,
} from '../services/faceService.js';
import { processUpload, registerDevice } from '../services/meshService.js';

export const faceMeshRouter = Router();

const Embedding = z.array(z.number()).length(128);

// ---------------------------------------------------------------------------
// Face (embeddings only; computed on the shelter laptop)
// ---------------------------------------------------------------------------
faceMeshRouter.post('/face/enrol', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  const body = z.object({ personId: zUuid(), embedding: Embedding, consent: z.boolean() }).parse(req.body);
  res.status(201).json({ success: true, ...(await enrolFace(body.personId, body.embedding, body.consent, actorLabel(req))) });
});

faceMeshRouter.post('/face/match', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  const body = z.object({ embedding: Embedding, limit: z.number().int().min(1).max(20).optional() }).parse(req.body);
  res.json({ success: true, candidates: await matchFace(body.embedding, body.limit ?? 5) });
});

faceMeshRouter.get('/face/persons/:personId', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  res.json({ success: true, enrolled: await enrolledCount(UuidSchema.parse(req.params.personId)) });
});

faceMeshRouter.delete('/face/persons/:personId', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  res.json({ success: true, deleted: await deleteFaceData(UuidSchema.parse(req.params.personId)) });
});

faceMeshRouter.get('/missing-reports', requireStaff('ADMIN', 'SHELTER'), async (_req, res) => {
  res.json({ success: true, reports: await listMissingReports() });
});

faceMeshRouter.post('/missing-reports', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  const body = z
    .object({
      reporterName: z.string().max(150).optional(),
      reporterPhone: z.string().min(10).max(20),
      missingName: z.string().trim().min(2).max(150),
      description: z.string().max(2000).optional(),
      personId: zUuid().optional(),
      embedding: Embedding.optional(),
      consent: z.boolean().default(false),
    })
    .parse(req.body);
  const result = await createMissingReport({ ...body, reporterPhone: normalizePhone(body.reporterPhone), actor: actorLabel(req) });
  res.status(201).json({ success: true, ...result });
});

faceMeshRouter.post('/missing-reports/:id/rematch', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  res.json({ success: true, candidates: await rematchMissingReport(UuidSchema.parse(req.params.id)) });
});

faceMeshRouter.post('/missing-reports/:id/resolve', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  const body = z
    .object({ matchedPersonId: zUuid().nullable().optional(), status: z.enum(['MATCHED', 'CLOSED']) })
    .parse(req.body);
  if (body.status === 'MATCHED' && !body.matchedPersonId) throw badRequest('matchedPersonId is required for MATCHED');
  await resolveMissingReport(UuidSchema.parse(req.params.id), body.matchedPersonId ?? null, body.status);
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Mesh
// ---------------------------------------------------------------------------
faceMeshRouter.post('/mesh/devices', requireAny, async (req, res) => {
  const body = z
    .object({
      deviceId: z.string().min(3).max(64),
      publicKey: z.record(z.string(), z.unknown()),
      personId: zUuid().optional(),
    })
    .parse(req.body);
  let personId: string | null = null;
  if (req.auth?.kind === 'citizen') personId = await citizenPersonId(req.auth.userId);
  else if (req.auth?.kind === 'staff') personId = body.personId ?? null;
  else throw badRequest('Devices register while online with a citizen or staff login');
  res.status(201).json({ success: true, ...(await registerDevice(body.deviceId, body.publicKey, personId)) });
});

// A device that regained internet uploads what it carried; acks flow back through the mesh.
faceMeshRouter.post('/mesh/upload', requireAny, async (req, res) => {
  const body = z
    .object({ gatewayDeviceId: z.string().min(3).max(64), messages: z.array(z.unknown()).min(1).max(500) })
    .parse(req.body);
  const acks = await processUpload(body.gatewayDeviceId, body.messages);
  res.json({ success: true, acks });
});

faceMeshRouter.get('/mesh/messages', requireStaff(), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT message_uuid AS "messageUuid", type, payload, ttl, hop_count AS "hopCount", origin_device AS "originDevice",
            gateway_device AS "gatewayDevice", sos_id AS "sosId", received_at AS "receivedAt"
       FROM mesh_messages ORDER BY received_at DESC LIMIT 200`,
  );
  res.json({ success: true, messages: rows });
});
