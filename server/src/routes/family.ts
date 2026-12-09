import { Router } from 'express';
import { z } from 'zod';

import { pool } from '../db/pool.js';
import { normalizePhone, UuidSchema, zUuid } from '../lib/domain.js';
import { forbidden, notFound } from '../lib/errors.js';
import { citizenOf, citizenPersonId, requireCitizen } from '../middleware/auth.js';
import { getPersonStatus } from '../services/personService.js';

export const familyRouter = Router();

async function logLookup(userId: string, phone: string, personId: string | null, allowed: boolean, reason: string) {
  await pool.query(
    `INSERT INTO family_lookups (requester_user_id, requester_phone, person_id, allowed, reason) VALUES ($1, $2, $3, $4, $5)`,
    [userId, phone, personId, allowed, reason],
  );
}

/** Data-minimised view: plain-language status and shelter name, never coordinates. */
function familyView(s: Awaited<ReturnType<typeof getPersonStatus>>, relation: string | null) {
  return {
    personId: s.personId,
    fullName: s.fullName,
    relation,
    state: s.state,
    statusText: s.statusText,
    shelterName: s.shelterName,
    inActiveIncident: Boolean(s.incidentId),
    updatedAt: s.updatedAt,
  };
}

// GET /api/family/linked — everyone this (OTP-verified) phone is linked to
familyRouter.get('/family/linked', requireCitizen, async (req, res) => {
  const { userId, phone } = citizenOf(req);
  const { rows } = await pool.query<{ person_id: string; relation: string | null }>(
    `SELECT person_id, relation FROM family_links WHERE relative_phone = $1 AND verified_at IS NOT NULL ORDER BY created_at`,
    [phone],
  );
  const people = [];
  for (const r of rows) {
    const status = await getPersonStatus(r.person_id);
    await logLookup(userId, phone, r.person_id, true, 'linked list');
    people.push(familyView(status, r.relation));
  }
  res.json({ success: true, people });
});

// GET /api/family/:personId/status — verified relatives only; every attempt is logged
familyRouter.get('/family/:personId/status', requireCitizen, async (req, res) => {
  const { userId, phone } = citizenOf(req);
  const parsed = UuidSchema.safeParse(req.params.personId);
  if (!parsed.success) {
    await logLookup(userId, phone, null, false, 'invalid person id');
    throw notFound('Person not found');
  }
  const personId = parsed.data;
  const { rows } = await pool.query<{ relation: string | null; verified_at: Date | null }>(
    'SELECT relation, verified_at FROM family_links WHERE person_id = $1 AND relative_phone = $2',
    [personId, phone],
  );
  const link = rows[0];
  if (!link || !link.verified_at) {
    await logLookup(userId, phone, personId, false, link ? 'family link not verified' : 'no family link for this phone');
    throw forbidden('This phone number is not an authorised relative of that person');
  }
  const status = await getPersonStatus(personId);
  await logLookup(userId, phone, personId, true, 'status lookup');
  res.json({ success: true, person: familyView(status, link.relation) });
});

// Links granted for my household (who can see our status)
familyRouter.get('/family/links', requireCitizen, async (req, res) => {
  const { userId } = citizenOf(req);
  const me = await citizenPersonId(userId);
  if (!me) {
    res.json({ success: true, links: [] });
    return;
  }
  const { rows } = await pool.query(
    `SELECT f.id, f.person_id AS "personId", p.full_name AS "personName", f.relative_phone AS "relativePhone",
            f.relation, f.verified_at AS "verifiedAt", f.created_at AS "createdAt"
       FROM family_links f JOIN persons p ON p.id = f.person_id
      WHERE p.household_id = (SELECT household_id FROM persons WHERE id = $1)
        AND f.relative_phone <> (SELECT phone_number FROM users WHERE id = $2)
      ORDER BY p.full_name, f.created_at`,
    [me, userId],
  );
  res.json({ success: true, links: rows });
});

const LinkSchema = z.object({
  personId: zUuid().optional(),
  relativePhone: z.string().min(10).max(20),
  relation: z.string().trim().max(50).optional(),
});

// Authorise a relative's phone to see a household member's status.
familyRouter.post('/family/links', requireCitizen, async (req, res) => {
  const { userId } = citizenOf(req);
  const body = LinkSchema.parse(req.body);
  const me = await citizenPersonId(userId);
  if (!me) throw forbidden('Your account is not linked to the registry yet');
  const personId = body.personId ?? me;
  const { rows: same } = await pool.query(
    'SELECT 1 FROM persons a JOIN persons b ON a.household_id = b.household_id WHERE a.id = $1 AND b.id = $2',
    [me, personId],
  );
  if (!same.length) throw forbidden('You can only share status for members of your own household');

  const relativePhone = normalizePhone(body.relativePhone);
  const { rows } = await pool.query(
    `INSERT INTO family_links (person_id, relative_phone, relation, added_by_user_id, verified_at)
     VALUES ($1, $2::varchar, $3, $4, (SELECT CASE WHEN phone_verified THEN NOW() END FROM users WHERE phone_number = $2::varchar))
     ON CONFLICT (person_id, relative_phone) DO UPDATE SET relation = COALESCE(EXCLUDED.relation, family_links.relation)
     RETURNING id, person_id AS "personId", relative_phone AS "relativePhone", relation, verified_at AS "verifiedAt"`,
    [personId, relativePhone, body.relation ?? null, userId],
  );
  res.status(201).json({
    success: true,
    link: rows[0],
    message: rows[0].verifiedAt
      ? 'Linked. That number can now see this status.'
      : 'Linked. It becomes active once that number logs in with OTP.',
  });
});

familyRouter.delete('/family/links/:id', requireCitizen, async (req, res) => {
  const { userId } = citizenOf(req);
  const id = UuidSchema.parse(req.params.id);
  const me = await citizenPersonId(userId);
  const { rowCount } = await pool.query(
    `DELETE FROM family_links f USING persons p
      WHERE f.id = $1 AND p.id = f.person_id
        AND p.household_id = (SELECT household_id FROM persons WHERE id = $2)`,
    [id, me],
  );
  if (!rowCount) throw notFound('Link not found');
  res.json({ success: true });
});
