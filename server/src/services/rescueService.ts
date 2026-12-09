import { withTransaction } from '../db/pool.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { tryTransitionPerson } from './personService.js';

export type AssignmentStatus = 'ASSIGNED' | 'EN_ROUTE' | 'ON_SITE' | 'EVACUATED' | 'FAILED';

const ACTIVE: AssignmentStatus[] = ['ASSIGNED', 'EN_ROUTE', 'ON_SITE'];

const NEXT: Record<AssignmentStatus, AssignmentStatus[]> = {
  ASSIGNED: ['EN_ROUTE', 'ON_SITE', 'EVACUATED', 'FAILED'],
  EN_ROUTE: ['ON_SITE', 'EVACUATED', 'FAILED'],
  ON_SITE: ['EVACUATED', 'FAILED'],
  EVACUATED: [],
  FAILED: [],
};

/**
 * Assign a team to an open SOS. Locks the SOS and the team, rejects teams that
 * are not AVAILABLE, and moves every covered person to RESCUE_ASSIGNED.
 */
export async function assignTeam(sosId: string, teamId: string, actor: string, note?: string | null) {
  return withTransaction(async (client) => {
    const { rows: sosRows } = await client.query<{
      id: string;
      status: string;
      covered_person_ids: string[];
      incident_id: string | null;
    }>('SELECT id, status, covered_person_ids, incident_id FROM sos_reports WHERE id = $1 FOR UPDATE', [sosId]);
    const sos = sosRows[0];
    if (!sos) throw notFound('SOS report not found');
    if (sos.status !== 'OPEN') throw conflict(`SOS is ${sos.status}; only OPEN reports can be assigned`);

    const { rows: teamRows } = await client.query<{ id: string; status: string; name: string }>(
      'SELECT id, status, name FROM rescue_teams WHERE id = $1 FOR UPDATE',
      [teamId],
    );
    const team = teamRows[0];
    if (!team) throw notFound('Rescue team not found');
    if (team.status !== 'AVAILABLE') throw conflict(`${team.name} is ${team.status}, not AVAILABLE`);

    const { rows: aRows } = await client.query<{ id: string }>(
      `INSERT INTO assignments (sos_id, team_id, status, assigned_by, note)
       VALUES ($1, $2, 'ASSIGNED', $3, $4) RETURNING id`,
      [sosId, teamId, actor, note ?? null],
    );
    await client.query(`UPDATE rescue_teams SET status = 'BUSY' WHERE id = $1`, [teamId]);
    await client.query(`UPDATE sos_reports SET status = 'ASSIGNED', updated_at = NOW() WHERE id = $1`, [sosId]);

    const moved: string[] = [];
    for (const personId of sos.covered_person_ids) {
      const res = await tryTransitionPerson(client, personId, 'RESCUE_ASSIGNED', {
        source: 'ADMIN',
        actor,
        incidentId: sos.incident_id,
        note: `${team.name} assigned`,
        metadata: { sosId, teamId, assignmentId: aRows[0]!.id },
      });
      if (res?.changed) moved.push(personId);
    }

    return { assignmentId: aRows[0]!.id, sosId, teamId, teamName: team.name, movedToRescueAssigned: moved };
  });
}

/**
 * Report rescue progress. EVACUATED moves people to RESCUED and frees the team;
 * FAILED returns people to SOS and the report to the queue.
 */
export async function updateAssignment(
  assignmentId: string,
  status: AssignmentStatus,
  actor: string,
  opts: { note?: string | null; restrictToTeamId?: string | null } = {},
) {
  return withTransaction(async (client) => {
    const { rows } = await client.query<{
      id: string;
      status: AssignmentStatus;
      sos_id: string;
      team_id: string;
    }>('SELECT id, status, sos_id, team_id FROM assignments WHERE id = $1 FOR UPDATE', [assignmentId]);
    const a = rows[0];
    if (!a) throw notFound('Assignment not found');
    if (opts.restrictToTeamId && a.team_id !== opts.restrictToTeamId) {
      throw forbidden('You can only update assignments for your own team');
    }
    if (a.status === status) return { assignmentId, status, changed: false, people: [] as string[] };
    if (!NEXT[a.status].includes(status)) {
      throw conflict(`Cannot move assignment from ${a.status} to ${status}`);
    }

    const terminal = !ACTIVE.includes(status);
    await client.query(
      `UPDATE assignments SET status = $2, updated_at = NOW(),
              note = COALESCE($3, note),
              completed_at = CASE WHEN $4 THEN NOW() ELSE completed_at END
        WHERE id = $1`,
      [assignmentId, status, opts.note ?? null, terminal],
    );

    const { rows: sosRows } = await client.query<{ covered_person_ids: string[]; incident_id: string | null }>(
      'SELECT covered_person_ids, incident_id FROM sos_reports WHERE id = $1 FOR UPDATE',
      [a.sos_id],
    );
    const sos = sosRows[0]!;
    const people: string[] = [];

    if (status === 'EVACUATED' || status === 'FAILED') {
      await client.query(`UPDATE rescue_teams SET status = 'AVAILABLE' WHERE id = $1 AND status = 'BUSY'`, [a.team_id]);
      await client.query(`UPDATE sos_reports SET status = $2, updated_at = NOW() WHERE id = $1`, [
        a.sos_id,
        status === 'EVACUATED' ? 'RESOLVED' : 'OPEN',
      ]);
      const to = status === 'EVACUATED' ? 'RESCUED' : 'SOS';
      for (const personId of sos.covered_person_ids) {
        const { rows: p } = await client.query<{ state: string }>('SELECT state FROM persons WHERE id = $1', [personId]);
        // Only people still waiting on this rescue move.
        if (p[0]?.state !== 'RESCUE_ASSIGNED') continue;
        const res = await tryTransitionPerson(client, personId, to, {
          source: 'RESCUE',
          actor,
          incidentId: sos.incident_id,
          note: status === 'EVACUATED' ? 'Evacuated by rescue team' : `Rescue failed${opts.note ? `: ${opts.note}` : ''}`,
          metadata: { sosId: a.sos_id, assignmentId, teamId: a.team_id },
        });
        if (res?.changed) people.push(personId);
      }
    }

    return { assignmentId, status, changed: true, people };
  });
}
