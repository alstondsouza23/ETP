import { Router } from 'express';
import { z } from 'zod';

import { UuidSchema, zUuid } from '../lib/domain.js';
import { actorLabel, requireAny, requireStaff, staffOf } from '../middleware/auth.js';
import { checkIn, checkOut, listShelters, shelterCheckins } from '../services/shelterService.js';

export const sheltersRouter = Router();

// GET /api/shelters — shelters with live occupancy
sheltersRouter.get('/shelters', requireStaff('ADMIN', 'SHELTER', 'RESCUE'), async (_req, res) => {
  res.json({ success: true, shelters: await listShelters() });
});

/** Citizen-facing list (shelter locations are public information). */
sheltersRouter.get('/shelters/public', requireAny, async (_req, res) => {
  const shelters = (await listShelters()).filter((s) => s.status !== 'CLOSED');
  res.json({
    success: true,
    shelters: shelters.map((s) => ({
      id: s.id,
      name: s.name,
      address: s.address,
      location: s.location,
      capacity: s.capacity,
      available: s.available,
      status: s.status,
      hasMedic: s.hasMedic,
      facilities: s.facilities,
      contactPhone: s.contactPhone,
    })),
  });
});

sheltersRouter.get('/shelters/:id/checkins', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  res.json({ success: true, checkins: await shelterCheckins(UuidSchema.parse(req.params.id)) });
});

const CheckinSchema = z.object({
  personId: zUuid(),
  method: z.enum(['FACE', 'QR', 'MANUAL']),
  note: z.string().max(500).optional(),
  matchDistance: z.number().min(0).max(10).optional(),
});

// POST /api/shelters/:id/checkin — FACE, QR or MANUAL; capacity enforced; human confirmed
sheltersRouter.post('/shelters/:id/checkin', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  const shelterId = UuidSchema.parse(req.params.id);
  const body = CheckinSchema.parse(req.body);
  const staff = staffOf(req);
  const result = await checkIn(shelterId, body.personId, body.method, actorLabel(req), {
    note: body.note,
    matchDistance: body.matchDistance,
    restrictToShelterId: staff.role === 'SHELTER' ? staff.shelterId : null,
  });
  res.status(result.alreadyCheckedIn ? 200 : 201).json({ success: true, ...result });
});

sheltersRouter.post('/shelters/:id/checkout', requireStaff('ADMIN', 'SHELTER'), async (req, res) => {
  const shelterId = UuidSchema.parse(req.params.id);
  const body = z
    .object({ personId: zUuid(), confirmSafe: z.boolean().optional(), note: z.string().max(500).optional() })
    .parse(req.body);
  const staff = staffOf(req);
  const result = await checkOut(shelterId, body.personId, actorLabel(req), {
    confirmSafe: body.confirmSafe,
    note: body.note,
    restrictToShelterId: staff.role === 'SHELTER' ? staff.shelterId : null,
  });
  res.json({ success: true, ...result });
});
