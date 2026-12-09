import crypto from 'node:crypto';

import { Router } from 'express';
import { z } from 'zod';

import { pool, withTransaction } from '../db/pool.js';
import { LatLngSchema, NEED_CODES, normalizePhone, UuidSchema, zUuid } from '../lib/domain.js';
import { conflict, notFound } from '../lib/errors.js';
import { actorLabel, citizenPersonId, requireAny, requireStaff } from '../middleware/auth.js';
import { transitionPerson, tryTransitionPerson } from '../services/personService.js';
import { formatSos, getSos, ingestSos, SOS_COLUMNS, type SosChannel, type SosContext, type SosRow } from '../services/sosService.js';

export const sosRouter = Router();

const SosSchema = z.object({
  clientUuid: zUuid('clientUuid must be a UUID generated on the device'),
  personIds: z.array(zUuid()).max(50).optional(),
  reporterPhone: z.string().min(10).max(20).optional(),
  householdCode: z.string().max(50).optional(),
  needCode: z.enum(NEED_CODES).optional(),
  urgency: z.number().int().min(1).max(5).optional(),
  message: z.string().max(2000).optional(),
  peopleCount: z.number().int().min(0).max(1000).optional(),
  location: LatLngSchema.nullish(),
  incidentId: zUuid().optional(),
  clientCreatedAt: z.string().datetime({ offset: true }).optional(),
  channel: z.enum(['APP', 'MESH', 'SMS', 'ADMIN', 'API']).optional(),
});

// POST /api/sos — idempotent ingest with duplicate merge and location fallback.
// Also the entry point for mesh and SMS gateways (x-gateway-key).
sosRouter.post('/sos', requireAny, async (req, res) => {
  const body = SosSchema.parse(req.body);
  const auth = req.auth!;
  let ctx: SosContext;
  let reporterPhone = body.reporterPhone ? normalizePhone(body.reporterPhone) : null;

  if (auth.kind === 'citizen') {
    ctx = {
      channel: 'APP',
      actor: actorLabel(req),
      reporterPersonId: await citizenPersonId(auth.userId),
      restrictToOwnHousehold: true,
    };
    reporterPhone = auth.phone;
  } else if (auth.kind === 'staff') {
    ctx = { channel: 'ADMIN', actor: actorLabel(req) };
  } else {
    const channel: SosChannel = body.channel && body.channel !== 'APP' && body.channel !== 'ADMIN' ? body.channel : 'API';
    ctx = { channel, actor: `gateway:${channel.toLowerCase()}` };
  }

  const result = await ingestSos({ ...body, reporterPhone }, ctx);
  res.status(result.replay ? 200 : 201).json({ success: true, ...result });
});

sosRouter.get('/sos', requireStaff(), async (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : null;
  const incidentId = typeof req.query.incidentId === 'string' && req.query.incidentId ? UuidSchema.parse(req.query.incidentId) : null;
  const { rows } = await pool.query<SosRow>(
    `SELECT ${SOS_COLUMNS} FROM sos_reports s
      WHERE ($1::text IS NULL OR s.status = $1) AND ($2::uuid IS NULL OR s.incident_id = $2)
      ORDER BY s.created_at DESC LIMIT 300`,
    [status, incidentId],
  );
  res.json({ success: true, sos: rows.map(formatSos) });
});

sosRouter.get('/sos/:id', requireStaff(), async (req, res) => {
  const sos = await getSos(UuidSchema.parse(req.params.id));
  const { rows: people } = await pool.query(
    `SELECT id, full_name AS "fullName", age, state, vulnerabilities, phone FROM persons WHERE id = ANY($1::uuid[])`,
    [sos.coveredPersonIds],
  );
  const { rows: merged } = await pool.query<SosRow>(`SELECT ${SOS_COLUMNS} FROM sos_reports s WHERE s.merged_into = $1 ORDER BY s.created_at`, [
    sos.id,
  ]);
  res.json({ success: true, sos, people, mergedReports: merged.map(formatSos) });
});

// Coordinator actions on an SOS: LOCATE (position established), CANCEL (false alarm), edit urgency/need.
sosRouter.patch('/sos/:id', requireStaff('ADMIN'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const body = z
    .object({
      action: z.enum(['LOCATE', 'CANCEL']).optional(),
      urgency: z.number().int().min(1).max(5).optional(),
      needCode: z.enum(NEED_CODES).optional(),
      location: LatLngSchema.optional(),
      note: z.string().max(500).optional(),
    })
    .parse(req.body);

  await withTransaction(async (client) => {
    const { rows } = await client.query<{ status: string; covered_person_ids: string[]; incident_id: string | null }>(
      'SELECT status, covered_person_ids, incident_id FROM sos_reports WHERE id = $1 FOR UPDATE',
      [id],
    );
    const sos = rows[0];
    if (!sos) throw notFound('SOS report not found');

    if (body.urgency || body.needCode || body.location) {
      await client.query(
        `UPDATE sos_reports SET urgency = COALESCE($2, urgency), need_code = COALESCE($3, need_code),
                location = COALESCE(CASE WHEN $4::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($4::float8, $5::float8), 4326) END, location),
                location_confidence = CASE WHEN $4::float8 IS NULL THEN location_confidence ELSE 'LIVE' END,
                updated_at = NOW()
          WHERE id = $1`,
        [id, body.urgency ?? null, body.needCode ?? null, body.location?.lng ?? null, body.location?.lat ?? null],
      );
    }

    if (body.action === 'LOCATE') {
      if (!['OPEN', 'ASSIGNED'].includes(sos.status)) throw conflict(`SOS is ${sos.status}`);
      for (const pid of sos.covered_person_ids) {
        await tryTransitionPerson(client, pid, 'LOCATED', {
          source: 'ADMIN',
          actor: actorLabel(req),
          incidentId: sos.incident_id,
          location: body.location ?? null,
          confidence: body.location ? 'LIVE' : null,
          note: body.note ?? 'Position established by coordinator',
          metadata: { sosId: id },
        });
      }
    } else if (body.action === 'CANCEL') {
      if (sos.status !== 'OPEN') throw conflict('Only OPEN reports can be cancelled');
      await client.query(`UPDATE sos_reports SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1`, [id]);
      for (const pid of sos.covered_person_ids) {
        const { rows: p } = await client.query<{ state: string }>('SELECT state FROM persons WHERE id = $1', [pid]);
        if (p[0]?.state !== 'SOS' && p[0]?.state !== 'LOCATED') continue;
        await transitionPerson(client, pid, 'AT_RISK', {
          source: 'ADMIN',
          actor: actorLabel(req),
          incidentId: sos.incident_id,
          note: body.note ?? 'SOS cancelled (false alarm)',
          metadata: { sosId: id },
        });
      }
    }
  });
  res.json({ success: true, sos: await getSos(id) });
});

// ---------------------------------------------------------------------------
// SMS gateway: an SMS-to-HTTP gateway forwards inbound texts here.
//   "SOS"                                        -> SOS for the sender's household member record
//   "ABHEDYA SOS id=<uuid> need=TRAPPED loc=12.93,77.62 n=3 msg=water rising"
//   "SAFE"                                       -> I'm safe
// ---------------------------------------------------------------------------
const SmsSchema = z.object({ from: z.string().min(10).max(20), body: z.string().min(1).max(1000) });

export function parseSmsBody(body: string): {
  kind: 'SOS' | 'SAFE' | 'UNKNOWN';
  id?: string;
  need?: (typeof NEED_CODES)[number];
  location?: { lat: number; lng: number };
  people?: number;
  message?: string;
  family?: boolean;
} {
  const text = body.trim().replace(/^abhedya\s+/i, '');
  if (/^safe\b/i.test(text)) return { kind: 'SAFE' };
  if (!/^sos\b/i.test(text)) return { kind: 'UNKNOWN', message: text };
  const rest = text.replace(/^sos\b/i, '').trim();
  const out: ReturnType<typeof parseSmsBody> = { kind: 'SOS' };
  const msgMatch = rest.match(/\bmsg=(.*)$/i);
  const head = msgMatch ? rest.slice(0, msgMatch.index) : rest;
  for (const tok of head.split(/\s+/).filter(Boolean)) {
    const [k, v] = tok.split('=');
    if (!v) continue;
    const key = k!.toLowerCase();
    if (key === 'id' && UuidSchema.safeParse(v).success) out.id = v;
    else if (key === 'need' && (NEED_CODES as readonly string[]).includes(v.toUpperCase())) out.need = v.toUpperCase() as (typeof NEED_CODES)[number];
    else if (key === 'loc') {
      const [la, lo] = v.split(',').map(Number);
      if (Number.isFinite(la) && Number.isFinite(lo)) out.location = { lat: la!, lng: lo! };
    } else if (key === 'n') out.people = Number.parseInt(v, 10) || undefined;
    else if (key === 'fam') out.family = v === '1';
  }
  out.message = msgMatch?.[1]?.trim() || (head && !head.includes('=') ? head : undefined);
  return out;
}

/** Deterministic UUID so a gateway re-delivering the same SMS is a replay. */
function uuidFromText(text: string): string {
  const h = crypto.createHash('sha256').update(text).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

sosRouter.post('/gateway/sms', requireAny, async (req, res) => {
  const { from, body } = SmsSchema.parse(req.body);
  const phone = normalizePhone(from);
  const parsed = parseSmsBody(body);

  if (parsed.kind === 'SAFE') {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM persons WHERE phone = $1 ORDER BY (lower(relationship) = 'self') DESC NULLS LAST LIMIT 1`,
      [phone],
    );
    if (!rows[0]) {
      res.json({ success: false, reply: 'Abhedya: this number is not in the registry. Reply SOS if you need help.' });
      return;
    }
    const r = await tryTransitionPerson(pool, rows[0].id, 'CHECKED_IN_SAFE', {
      source: 'SMS',
      actor: `sms:${phone}`,
      note: 'SAFE by SMS',
      contact: true,
    });
    res.json({ success: true, reply: r ? 'Abhedya: marked SAFE. Stay where you are safe.' : 'Abhedya: status noted.' });
    return;
  }
  if (parsed.kind === 'UNKNOWN') {
    res.json({ success: false, reply: 'Abhedya: reply SOS for help or SAFE if you are safe.' });
    return;
  }

  let householdCode: string | null = null;
  if (parsed.family) {
    const { rows } = await pool.query<{ code: string }>(
      `SELECT h.household_code AS code FROM persons p JOIN households h ON h.id = p.household_id WHERE p.phone = $1 LIMIT 1`,
      [phone],
    );
    householdCode = rows[0]?.code ?? null;
  }
  const result = await ingestSos(
    {
      clientUuid: parsed.id ?? uuidFromText(`${phone}|${body.trim()}`),
      reporterPhone: phone,
      householdCode,
      needCode: parsed.need ?? null,
      message: parsed.message ?? null,
      peopleCount: parsed.people ?? null,
      location: parsed.location ?? null,
    },
    { channel: 'SMS', actor: `sms:${phone}` },
  );
  res.status(result.replay ? 200 : 201).json({
    success: true,
    ...result,
    reply: `Abhedya: SOS received (ref ${result.sos.id.slice(0, 8).toUpperCase()}). Help is being arranged. Reply SAFE when safe.`,
  });
});
