import { type Db, pool, withTransaction } from '../db/pool.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { autoResolveSos, transitionPerson } from './personService.js';

export type CheckinMethod = 'FACE' | 'QR' | 'MANUAL';

export async function listShelters(db: Db = pool) {
  const { rows } = await db.query<{
    id: string;
    name: string;
    address: string | null;
    lat: number;
    lng: number;
    capacity: number;
    occupancy: number;
    has_medic: boolean;
    has_cold_storage: boolean;
    road_access: boolean;
    facilities: string[];
    contact_phone: string | null;
    status: string;
  }>(
    `SELECT s.id, s.name, s.address, ST_Y(s.geom) AS lat, ST_X(s.geom) AS lng, s.capacity,
            (SELECT COUNT(*) FROM shelter_checkins c WHERE c.shelter_id = s.id AND c.checked_out_at IS NULL)::int AS occupancy,
            s.has_medic, s.has_cold_storage, s.road_access, s.facilities, s.contact_phone, s.status
       FROM shelters s ORDER BY s.name`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    address: r.address,
    location: { lat: r.lat, lng: r.lng },
    capacity: r.capacity,
    occupancy: r.occupancy,
    available: Math.max(0, r.capacity - r.occupancy),
    hasMedic: r.has_medic,
    hasColdStorage: r.has_cold_storage,
    roadAccess: r.road_access,
    facilities: r.facilities,
    contactPhone: r.contact_phone,
    status: r.occupancy >= r.capacity && r.status === 'OPEN' ? 'FULL' : r.status,
  }));
}

/**
 * Register a person at a shelter. Capacity is enforced under a row lock; one
 * active check-in per person (a check-in elsewhere is closed as a transfer).
 */
export async function checkIn(
  shelterId: string,
  personId: string,
  method: CheckinMethod,
  actor: string,
  opts: { note?: string | null; matchDistance?: number | null; restrictToShelterId?: string | null } = {},
) {
  if (opts.restrictToShelterId && opts.restrictToShelterId !== shelterId) {
    throw forbidden('You can only check people in at your own shelter');
  }
  return withTransaction(async (client) => {
    const { rows: sRows } = await client.query<{ id: string; name: string; capacity: number; status: string; lng: number; lat: number }>(
      'SELECT id, name, capacity, status, ST_X(geom) AS lng, ST_Y(geom) AS lat FROM shelters WHERE id = $1 FOR UPDATE',
      [shelterId],
    );
    const shelter = sRows[0];
    if (!shelter) throw notFound('Shelter not found');
    if (shelter.status !== 'OPEN') throw conflict(`${shelter.name} is ${shelter.status}`);

    const { rows: pRows } = await client.query<{ id: string; full_name: string }>(
      'SELECT id, full_name FROM persons WHERE id = $1 FOR UPDATE',
      [personId],
    );
    if (!pRows[0]) throw notFound('Person not found');

    const { rows: active } = await client.query<{ id: string; shelter_id: string }>(
      'SELECT id, shelter_id FROM shelter_checkins WHERE person_id = $1 AND checked_out_at IS NULL',
      [personId],
    );
    if (active[0]?.shelter_id === shelterId) {
      return { checkinId: active[0].id, shelterId, personId, alreadyCheckedIn: true, transferredFrom: null as string | null };
    }

    const { rows: occ } = await client.query<{ n: number }>(
      'SELECT COUNT(*)::int AS n FROM shelter_checkins WHERE shelter_id = $1 AND checked_out_at IS NULL',
      [shelterId],
    );
    if ((occ[0]?.n ?? 0) >= shelter.capacity) {
      throw conflict(`${shelter.name} is full (${shelter.capacity}/${shelter.capacity})`);
    }

    let transferredFrom: string | null = null;
    if (active[0]) {
      transferredFrom = active[0].shelter_id;
      await client.query(
        `UPDATE shelter_checkins SET checked_out_at = NOW(), note = COALESCE(note || ' | ', '') || 'Transferred'
          WHERE id = $1`,
        [active[0].id],
      );
    }

    const { rows: cRows } = await client.query<{ id: string }>(
      `INSERT INTO shelter_checkins (shelter_id, person_id, incident_id, method, confirmed_by, match_distance, note)
       VALUES ($1, $2, person_active_incident($2), $3, $4, $5, $6) RETURNING id`,
      [shelterId, personId, method, actor, opts.matchDistance ?? null, opts.note ?? null],
    );

    // The shelter's position is certain, so it is recorded as a LIVE location.
    await transitionPerson(client, personId, 'IN_SHELTER', {
      source: 'SHELTER',
      actor,
      location: { lat: shelter.lat, lng: shelter.lng },
      confidence: 'LIVE',
      note: `Checked in at ${shelter.name} (${method})`,
      metadata: { shelterId, checkinId: cRows[0]!.id, method },
      contact: true,
    });
    await autoResolveSos(client, [personId]);

    return { checkinId: cRows[0]!.id, shelterId, personId, alreadyCheckedIn: false, transferredFrom };
  });
}

export async function checkOut(
  shelterId: string,
  personId: string,
  actor: string,
  opts: { confirmSafe?: boolean; note?: string | null; restrictToShelterId?: string | null } = {},
) {
  if (opts.restrictToShelterId && opts.restrictToShelterId !== shelterId) {
    throw forbidden('You can only manage your own shelter');
  }
  return withTransaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE shelter_checkins SET checked_out_at = NOW(), note = COALESCE(note || ' | ', '') || COALESCE($3, 'Checked out')
        WHERE shelter_id = $1 AND person_id = $2 AND checked_out_at IS NULL`,
      [shelterId, personId, opts.note ?? null],
    );
    if (!rowCount) throw notFound('No active check-in for this person at this shelter');
    if (opts.confirmSafe !== false) {
      await transitionPerson(client, personId, 'CONFIRMED_SAFE', {
        source: 'SHELTER',
        actor,
        note: opts.note ?? 'Left shelter, confirmed safe',
        metadata: { shelterId },
      });
    }
    return { shelterId, personId, checkedOut: true };
  });
}

export async function shelterCheckins(shelterId: string) {
  const { rows } = await pool.query(
    `SELECT c.id, c.person_id AS "personId", p.full_name AS "fullName", p.age, p.gender, p.vulnerabilities,
            p.state, h.household_code AS "householdCode", c.method, c.confirmed_by AS "confirmedBy",
            c.match_distance AS "matchDistance", c.checked_in_at AS "checkedInAt"
       FROM shelter_checkins c
       JOIN persons p ON p.id = c.person_id
       JOIN households h ON h.id = p.household_id
      WHERE c.shelter_id = $1 AND c.checked_out_at IS NULL
      ORDER BY c.checked_in_at DESC`,
    [shelterId],
  );
  return rows;
}
