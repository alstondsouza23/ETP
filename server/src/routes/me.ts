import { Router } from 'express';

import { pool } from '../db/pool.js';
import { plainStatus, type PersonState } from '../lib/domain.js';
import { citizenOf, citizenPersonId, requireCitizen } from '../middleware/auth.js';
import { alertsForPerson } from '../services/alertService.js';
import { getPersonStatus } from '../services/personService.js';

export const meRouter = Router();

/** Everything the citizen home screen needs in one call. */
meRouter.get('/me/status', requireCitizen, async (req, res) => {
  const { userId } = citizenOf(req);
  const personId = await citizenPersonId(userId);
  if (!personId) {
    res.json({ success: true, linked: false, person: null, household: [], incident: null, openSos: [], shelters: [] });
    return;
  }

  const me = await getPersonStatus(personId);

  const { rows: household } = await pool.query<{
    id: string;
    full_name: string;
    relationship: string | null;
    age: number | null;
    state: PersonState;
    vulnerabilities: string[];
    shelter_name: string | null;
  }>(
    `SELECT p.id, p.full_name, p.relationship, p.age, p.state, p.vulnerabilities, s.name AS shelter_name
       FROM persons p
       LEFT JOIN shelter_checkins c ON c.person_id = p.id AND c.checked_out_at IS NULL
       LEFT JOIN shelters s ON s.id = c.shelter_id
      WHERE p.household_id = (SELECT household_id FROM persons WHERE id = $1)
      ORDER BY (p.id = $1) DESC, p.created_at`,
    [personId],
  );

  const { rows: incidents } = await pool.query(
    `SELECT id, name, hazard_type AS "hazardType", status, activated_at AS "activatedAt" FROM incidents WHERE id = $1`,
    [me.incidentId],
  );

  const { rows: openSos } = await pool.query(
    `SELECT s.id, s.status, s.need_code AS "needCode", s.urgency, s.report_count AS "reportCount", s.created_at AS "createdAt",
            a.status AS "assignmentStatus", t.name AS "teamName"
       FROM sos_reports s
       LEFT JOIN assignments a ON a.sos_id = s.id AND a.status IN ('ASSIGNED', 'EN_ROUTE', 'ON_SITE')
       LEFT JOIN rescue_teams t ON t.id = a.team_id
      WHERE s.status IN ('OPEN', 'ASSIGNED')
        AND s.covered_person_ids && ARRAY(SELECT id FROM persons WHERE household_id = (SELECT household_id FROM persons WHERE id = $1))
      ORDER BY s.created_at DESC`,
    [personId],
  );

  // Nearest open shelters from home (or last known position).
  const { rows: shelters } = await pool.query(
    `WITH origin AS (
       SELECT COALESCE(p.last_location, h.geom) AS g FROM persons p JOIN households h ON h.id = p.household_id WHERE p.id = $1
     )
     SELECT s.id, s.name, s.address, ST_Y(s.geom) AS lat, ST_X(s.geom) AS lng, s.capacity, s.has_medic AS "hasMedic",
            s.capacity - (SELECT COUNT(*) FROM shelter_checkins c WHERE c.shelter_id = s.id AND c.checked_out_at IS NULL)::int AS available,
            CASE WHEN origin.g IS NULL THEN NULL ELSE ROUND(ST_Distance(s.geom::geography, origin.g::geography))::int END AS "distanceM"
       FROM shelters s, origin
      WHERE s.status = 'OPEN'
      ORDER BY "distanceM" ASC NULLS LAST LIMIT 3`,
    [personId],
  );

  const { rows: zones } = await pool.query(
    `SELECT z.id, z.name, z.hazard_type AS "hazardType",
            (SELECT tier FROM risk_scores r WHERE r.zone_id = z.id ORDER BY computed_at DESC, id DESC LIMIT 1) AS "riskTier"
       FROM persons p JOIN household_zones hz ON hz.household_id = p.household_id JOIN zones z ON z.id = hz.zone_id
      WHERE p.id = $1`,
    [personId],
  );

  res.json({
    success: true,
    linked: true,
    person: me,
    household: household.map((m) => ({
      id: m.id,
      fullName: m.full_name,
      relationship: m.relationship,
      age: m.age,
      state: m.state,
      statusText: plainStatus(m.state, m.shelter_name),
      vulnerabilities: m.vulnerabilities,
      isMe: m.id === personId,
    })),
    incident: incidents[0] ?? null,
    openSos,
    shelters,
    zones,
  });
});

meRouter.get('/me/alerts', requireCitizen, async (req, res) => {
  const { userId } = citizenOf(req);
  res.json({ success: true, alerts: await alertsForPerson(await citizenPersonId(userId)) });
});
