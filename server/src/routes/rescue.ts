import { Router } from 'express';
import { z } from 'zod';

import { pool } from '../db/pool.js';
import { UuidSchema, zUuid } from '../lib/domain.js';
import { notFound } from '../lib/errors.js';
import { actorLabel, requireStaff, staffOf } from '../middleware/auth.js';
import { assignTeam, updateAssignment } from '../services/rescueService.js';

export const rescueRouter = Router();

// GET /api/rescue/queue — open SOS by urgency, with the nearest available team as a suggestion.
rescueRouter.get('/rescue/queue', requireStaff('ADMIN', 'RESCUE'), async (req, res) => {
  const incidentId = typeof req.query.incidentId === 'string' && req.query.incidentId ? UuidSchema.parse(req.query.incidentId) : null;
  const { rows } = await pool.query(
    `SELECT s.id, s.client_uuid AS "clientUuid", s.incident_id AS "incidentId", s.need_code AS "needCode", s.urgency,
            s.message, s.people_count AS "peopleCount", s.report_count AS "reportCount", s.channel, s.status,
            s.location_confidence AS "locationConfidence", ST_Y(s.location) AS lat, ST_X(s.location) AS lng,
            s.reporter_phone AS "reporterPhone", s.ai_need_code AS "aiNeedCode", s.ai_urgency AS "aiUrgency",
            s.ai_summary AS "aiSummary", s.ai_source AS "aiSource", s.possible_duplicate_of AS "possibleDuplicateOf",
            s.duplicate_reason AS "duplicateReason", s.created_at AS "createdAt", s.updated_at AS "updatedAt",
            COALESCE(pp.people, '[]') AS people, COALESCE(pp.priority, 0) AS priority,
            nt.id AS "suggestedTeamId", nt.name AS "suggestedTeamName", nt.distance_m AS "suggestedTeamDistanceM"
       FROM sos_reports s
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('id', p.id, 'fullName', p.full_name, 'age', p.age, 'state', p.state,
                                           'vulnerabilities', p.vulnerabilities, 'phone', p.phone)) AS people,
                MAX(missing_priority(p.state, p.vulnerabilities)) AS priority
           FROM persons p WHERE p.id = ANY (s.covered_person_ids)
       ) pp ON TRUE
       LEFT JOIN LATERAL (
         SELECT t.id, t.name, ROUND(ST_Distance(t.base_location::geography, s.location::geography))::int AS distance_m
           FROM rescue_teams t
          WHERE t.status = 'AVAILABLE' AND t.base_location IS NOT NULL AND s.location IS NOT NULL
          ORDER BY t.base_location <-> s.location LIMIT 1
       ) nt ON TRUE
      WHERE s.status = 'OPEN' AND ($1::uuid IS NULL OR s.incident_id = $1)
      ORDER BY s.urgency DESC, COALESCE(pp.priority, 0) DESC, s.created_at ASC`,
    [incidentId],
  );
  res.json({ success: true, queue: rows });
});

// GET /api/rescue/teams — team list and status
rescueRouter.get('/rescue/teams', requireStaff('ADMIN', 'RESCUE'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT t.id, t.name, t.team_type AS "teamType", t.members_count AS "membersCount", t.phone, t.capabilities, t.status,
            ST_Y(t.base_location) AS lat, ST_X(t.base_location) AS lng,
            a.id AS "assignmentId", a.status AS "assignmentStatus", a.sos_id AS "sosId", a.created_at AS "assignedAt"
       FROM rescue_teams t
       LEFT JOIN assignments a ON a.team_id = t.id AND a.status IN ('ASSIGNED', 'EN_ROUTE', 'ON_SITE')
      ORDER BY t.name`,
  );
  res.json({ success: true, teams: rows });
});

rescueRouter.patch('/rescue/teams/:id', requireStaff('ADMIN', 'RESCUE'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const { status } = z.object({ status: z.enum(['AVAILABLE', 'OFFLINE']) }).parse(req.body);
  const staff = staffOf(req);
  if (staff.role === 'RESCUE' && staff.teamId !== id) throw notFound('Team not found');
  const { rowCount } = await pool.query(
    `UPDATE rescue_teams SET status = $2 WHERE id = $1 AND status <> 'BUSY'`,
    [id, status],
  );
  if (!rowCount) throw notFound('Team not found or currently on an assignment');
  res.json({ success: true });
});

// POST /api/rescue/assign — assign a team to an SOS
rescueRouter.post('/rescue/assign', requireStaff('ADMIN'), async (req, res) => {
  const body = z
    .object({ sosId: zUuid(), teamId: zUuid(), note: z.string().max(500).optional() })
    .parse(req.body);
  const result = await assignTeam(body.sosId, body.teamId, actorLabel(req), body.note);
  res.status(201).json({ success: true, ...result });
});

rescueRouter.get('/rescue/assignments', requireStaff('ADMIN', 'RESCUE'), async (req, res) => {
  const activeOnly = req.query.active !== 'false';
  const staff = staffOf(req);
  const teamFilter = staff.role === 'RESCUE' ? staff.teamId : null;
  const { rows } = await pool.query(
    `SELECT a.id, a.status, a.note, a.assigned_by AS "assignedBy", a.created_at AS "createdAt", a.updated_at AS "updatedAt",
            a.completed_at AS "completedAt", t.id AS "teamId", t.name AS "teamName",
            ST_Y(t.base_location) AS "teamLat", ST_X(t.base_location) AS "teamLng",
            s.id AS "sosId", s.need_code AS "needCode", s.urgency, s.message, s.ai_summary AS "aiSummary",
            ST_Y(s.location) AS lat, ST_X(s.location) AS lng, s.location_confidence AS "locationConfidence",
            (SELECT json_agg(json_build_object('id', p.id, 'fullName', p.full_name, 'age', p.age, 'state', p.state,
                                               'vulnerabilities', p.vulnerabilities, 'phone', p.phone))
               FROM persons p WHERE p.id = ANY (s.covered_person_ids)) AS people
       FROM assignments a
       JOIN rescue_teams t ON t.id = a.team_id
       JOIN sos_reports s ON s.id = a.sos_id
      WHERE (NOT $1 OR a.status IN ('ASSIGNED', 'EN_ROUTE', 'ON_SITE'))
        AND ($2::uuid IS NULL OR a.team_id = $2)
      ORDER BY a.created_at DESC LIMIT 200`,
    [activeOnly, teamFilter],
  );
  res.json({ success: true, assignments: rows });
});

// PATCH /api/rescue/assignments/:id — EN_ROUTE, ON_SITE, EVACUATED or FAILED
rescueRouter.patch('/rescue/assignments/:id', requireStaff('ADMIN', 'RESCUE'), async (req, res) => {
  const id = UuidSchema.parse(req.params.id);
  const body = z
    .object({ status: z.enum(['EN_ROUTE', 'ON_SITE', 'EVACUATED', 'FAILED']), note: z.string().max(500).optional() })
    .parse(req.body);
  const staff = staffOf(req);
  const result = await updateAssignment(id, body.status, actorLabel(req), {
    note: body.note,
    restrictToTeamId: staff.role === 'RESCUE' ? staff.teamId : null,
  });
  res.json({ success: true, ...result });
});
