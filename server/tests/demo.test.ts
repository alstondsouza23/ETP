/**
 * End-to-end reproduction of the PDF's 24-person flood demo (section 12) and
 * verification table (section 11.2), plus realtime delivery over Socket.IO.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import type { Socket } from 'socket.io-client';

import { DB_DIR } from '../src/db/migrate.js';
import { pool } from '../src/db/pool.js';
import {
  citizenLogin,
  connectSocket,
  makeApi,
  makeMeshDevice,
  sleep,
  staffLogin,
  startTestServer,
  type TestServer,
  waitForEvent,
} from './helpers.js';

const INCIDENT = '40000000-0000-0000-0000-000000000001';
const ZONE_KORAMANGALA = '10000000-0000-0000-0000-000000000001';
const SHELTER_A = '20000000-0000-0000-0000-000000000001';
const SHELTER_B = '20000000-0000-0000-0000-000000000002';
const TEAMS = {
  alpha: '30000000-0000-0000-0000-000000000001',
  bravo: '30000000-0000-0000-0000-000000000002',
  charlie: '30000000-0000-0000-0000-000000000003',
  delta: '30000000-0000-0000-0000-000000000004',
};

describe('Abhedya 24-person flood demo', () => {
  let srv: TestServer;
  let api: ReturnType<typeof makeApi>;
  let admin = '';
  let rescue = '';
  let shelter = '';
  const sockets: Socket[] = [];
  const people: Record<string, string> = {}; // full name -> person id
  const citizens: Record<string, string> = {}; // name -> access token
  const sos: Record<string, string> = {};
  const assignments: Record<string, string> = {};
  let adminSocket: Socket;
  const adminEvents: Array<{ person_id: string; to_state: string }> = [];

  const headcount = async () => (await api('GET', `/api/incidents/${INCIDENT}/headcount`, { token: admin })).body.headcount;
  const stateOf = async (name: string) =>
    (await pool.query<{ state: string }>('SELECT state FROM persons WHERE id = $1', [people[name]])).rows[0]!.state;

  before(async () => {
    srv = await startTestServer();
    api = makeApi(srv.baseUrl);
  });

  after(async () => {
    for (const s of sockets) s.close();
    await srv.close();
  });

  // -------------------------------------------------------------------------
  it('staff authentication and role enforcement replace the dev headers', async () => {
    admin = await staffLogin(api, 'admin', 'admin123');
    rescue = await staffLogin(api, 'rescue', 'rescue123');
    shelter = await staffLogin(api, 'shelter', 'shelter123');

    assert.equal((await api('POST', '/api/staff/login', { body: { username: 'admin', password: 'nope' } })).status, 401);
    assert.equal((await api('GET', `/api/incidents/${INCIDENT}/headcount`)).status, 401);
    assert.equal((await api('POST', '/api/admin/import/demo', { token: rescue })).status, 403);
    assert.equal((await api('GET', '/api/rescue/queue', { token: shelter })).status, 403);
    // Old dev headers no longer grant anything
    assert.equal((await api('GET', `/api/incidents/${INCIDENT}/headcount`, { headers: { 'x-role': 'ADMIN' } })).status, 401);

    adminSocket = await connectSocket(srv.baseUrl, admin);
    sockets.push(adminSocket);
    adminSocket.on('person_event', (e) => adminEvents.push(e));
  });

  it('rejects socket connections without a valid token', async () => {
    await assert.rejects(connectSocket(srv.baseUrl, 'not-a-token'));
  });

  // -------------------------------------------------------------------------
  it('1. imports the panchayat CSV: 24 people in 8 households across two zones', async () => {
    const csv = await fs.readFile(path.join(DB_DIR, 'seeds', 'demo_panchayat.csv'), 'utf-8');
    const r = await api('POST', '/api/admin/import/households', { token: admin, text: csv });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const s = r.body.summary;
    assert.deepEqual(s.households, { created: 8, updated: 0 });
    assert.deepEqual(s.persons, { created: 24, updated: 0 });
    assert.equal(s.errors.length, 0);
    const zones = Object.fromEntries(s.zoneAssignments.map((z: any) => [z.zoneName, z.households]));
    assert.equal(zones['Koramangala Valley Flood Zone'], 5);
    assert.equal(zones['Ejipura Low-lying Flood Zone'], 3);

    // Re-import is an update, not a duplicate
    const again = await api('POST', '/api/admin/import/households', { token: admin, text: csv });
    assert.deepEqual(again.body.summary.persons, { created: 0, updated: 24 });

    // Only the last 4 digits of the ID are stored
    const { rows } = await pool.query<{ id: string; full_name: string; id_last4: string | null }>(
      'SELECT id, full_name, id_last4 FROM persons',
    );
    assert.equal(rows.length, 24);
    for (const r2 of rows) people[r2.full_name] = r2.id;
    assert.equal(rows.find((x) => x.full_name === 'Arjun Sharma')!.id_last4, '1234');
    const dump = JSON.stringify((await pool.query('SELECT * FROM persons')).rows);
    assert.ok(!dump.includes('451277881234'), 'full ID number must never be stored');
  });

  it('citizen claims their registry profile via OTP', async () => {
    const arjun = await citizenLogin(api, '9876543210');
    assert.equal(arjun.claimedFromRegistry, true);
    assert.equal(arjun.user.isProfileComplete, true);
    assert.equal(arjun.user.isHouseholdComplete, true);
    assert.equal(arjun.user.personId, people['Arjun Sharma']);
    assert.equal(arjun.user.household.members.length, 3);
    assert.equal(arjun.user.household.householdCode, 'HH-KRM-001');
    citizens.arjun = arjun.accessToken;

    const stats = (await api('GET', '/api/registry/stats', { token: admin })).body.stats;
    assert.equal(stats.onboarded, 1);
    assert.equal(stats.notOnboarded, 23);
  });

  // -------------------------------------------------------------------------
  it('2. risk climbs to Orange (advisory sent) then Red (needs admin approval)', async () => {
    const arjunSocket = await connectSocket(srv.baseUrl, citizens.arjun!);
    sockets.push(arjunSocket);

    const advisory = waitForEvent(arjunSocket, 'alert', (a: any) => a.kind === 'ADVISORY');
    const orange = await api('POST', '/api/risk/run', {
      token: admin,
      body: { zoneIds: [ZONE_KORAMANGALA], overrides: { [ZONE_KORAMANGALA]: { rain_72h_mm: 150, rain_24h_mm: 60, river_level_m: 2.2 } } },
    });
    assert.equal(orange.status, 200, JSON.stringify(orange.body));
    assert.equal(orange.body.results[0].tier, 'ORANGE');
    assert.equal(orange.body.alerts[0].kind, 'ADVISORY');
    assert.equal(orange.body.alerts[0].status, 'SENT');
    assert.match(orange.body.alerts[0].reason, /72h rainfall 150 mm/);
    await advisory;

    let gotEvacuation = false;
    arjunSocket.on('alert', (a: any) => {
      if (a.kind === 'EVACUATION') gotEvacuation = true;
    });
    const red = await api('POST', '/api/risk/run', {
      token: admin,
      body: { zoneIds: [ZONE_KORAMANGALA], overrides: { [ZONE_KORAMANGALA]: { rain_72h_mm: 210, rain_24h_mm: 95, river_level_m: 2.6 } } },
    });
    assert.equal(red.body.results[0].tier, 'RED');
    const evac = red.body.alerts[0];
    assert.equal(evac.kind, 'EVACUATION');
    assert.equal(evac.status, 'PENDING_APPROVAL');
    assert.match(evac.reason, /72h rainfall 210 mm, river 0\.4 m below danger mark/);
    await sleep(300);
    assert.equal(gotEvacuation, false, 'red alert must not reach citizens before approval');

    // Same tier again does not create another alert
    const again = await api('POST', '/api/risk/run', {
      token: admin,
      body: { zoneIds: [ZONE_KORAMANGALA], overrides: { [ZONE_KORAMANGALA]: { rain_72h_mm: 220, river_level_m: 2.7 } } },
    });
    assert.equal(again.body.alerts.length, 0);

    const received = waitForEvent(arjunSocket, 'alert', (a: any) => a.kind === 'EVACUATION');
    const approved = await api('POST', `/api/alerts/${evac.id}/approve`, { token: admin });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.alert.status, 'SENT');
    assert.equal(approved.body.alert.recipientsCount, 12); // phones on record in the zone
    await received;
    assert.equal((await api('POST', `/api/alerts/${evac.id}/approve`, { token: admin })).status, 409);

    const mine = await api('GET', '/api/me/alerts', { token: citizens.arjun });
    assert.ok(mine.body.alerts.some((a: any) => a.kind === 'EVACUATION'));
  });

  // -------------------------------------------------------------------------
  it('activate incident: 24 people moved to AT_RISK, unaccounted = 24', async () => {
    const arjunSocket = sockets[sockets.length - 1]!;
    const myStatus = waitForEvent(arjunSocket, 'my_status', (s: any) => s.state === 'AT_RISK');
    const r = await api('POST', `/api/incidents/${INCIDENT}/activate`, { token: admin });
    assert.equal(r.status, 200);
    assert.equal(r.body.movedToAtRisk, 24);
    assert.equal(r.body.headcount.unaccounted, 24);
    assert.equal(r.body.headcount.total, 24);
    await myStatus;
    await sleep(200);
    assert.ok(adminEvents.filter((e) => e.to_state === 'AT_RISK').length >= 24, 'admins receive person_event for every change');
  });

  it('3 people tap "I\'m Safe": unaccounted = 21', async () => {
    const suresh = await citizenLogin(api, '+919845000021');
    citizens.suresh = suresh.accessToken;
    for (const name of ['Suresh Nair', 'Deepa Nair', 'Arun Nair']) {
      const r = await api('POST', `/api/persons/${people[name]}/safe`, {
        token: suresh.accessToken,
        body: name === 'Suresh Nair' ? { location: { lat: 12.931, lng: 77.629 } } : {},
      });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.status.state, 'CHECKED_IN_SAFE');
    }
    // A citizen cannot mark someone outside their household
    assert.equal((await api('POST', `/api/persons/${people['Ramesh Gowda']}/safe`, { token: suresh.accessToken })).status, 403);
    const hc = await headcount();
    assert.equal(hc.unaccounted, 21);
    assert.equal(hc.checked_in_safe, 3);
  });

  // -------------------------------------------------------------------------
  it('SOS arrives; a neighbour reporting the same emergency is merged into it', async () => {
    const ramesh = await citizenLogin(api, '9845000001');
    citizens.ramesh = ramesh.accessToken;
    const household = ['Ramesh Gowda', 'Lakshmi Gowda', 'Kiran Gowda'].map((n) => people[n]);
    const clientUuid = randomUUID();
    sos.rameshClientUuid = clientUuid;
    const first = await api('POST', '/api/sos', {
      token: ramesh.accessToken,
      body: {
        clientUuid,
        personIds: household,
        needCode: 'TRAPPED',
        urgency: 3,
        message: 'Water entering the house, my wife and I are elderly',
        location: { lat: 12.93721, lng: 77.62049 },
      },
    });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.merged, false);
    assert.equal(first.body.sos.locationConfidence, 'LIVE');
    assert.equal(first.body.sos.incidentId, INCIDENT);
    assert.equal(first.body.transitioned.length, 3);
    sos.gowda = first.body.sos.id;

    // Neighbour (Arjun) reports the same emergency ~20 m away, for nobody in his household
    const neighbour = await api('POST', '/api/sos', {
      token: citizens.arjun,
      body: {
        clientUuid: randomUUID(),
        personIds: [],
        urgency: 5,
        message: 'Elderly couple next door trapped, water rising fast',
        location: { lat: 12.93735, lng: 77.62055 },
      },
    });
    assert.equal(neighbour.status, 201);
    assert.equal(neighbour.body.merged, true);
    assert.equal(neighbour.body.sos.id, sos.gowda, 'merged into the original report');
    assert.equal(neighbour.body.sos.reportCount, 2);
    assert.equal(neighbour.body.sos.urgency, 5, 'urgency raised to the maximum');
    const { rows } = await pool.query(`SELECT status, merged_into FROM sos_reports WHERE id = $1`, [neighbour.body.mergedReportId]);
    assert.deepEqual(rows[0], { status: 'MERGED', merged_into: sos.gowda }, 'merged row kept for audit');
    assert.equal(await stateOf('Arjun Sharma'), 'AT_RISK', 'reporter for others is not put into SOS');
  });

  it('same SOS re-sent (offline retry) returns a replay with no new record', async () => {
    const before = (await pool.query('SELECT COUNT(*)::int AS n FROM sos_reports')).rows[0].n;
    const r = await api('POST', '/api/sos', {
      token: citizens.ramesh,
      body: { clientUuid: sos.rameshClientUuid, personIds: [people['Ramesh Gowda']], urgency: 1 },
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.replay, true);
    assert.equal(r.body.sos.id, sos.gowda);
    const afterCount = (await pool.query('SELECT COUNT(*)::int AS n FROM sos_reports')).rows[0].n;
    assert.equal(afterCount, before);
  });

  it('SOS via mesh with no GPS is stored with ADDRESS confidence; replays and spoofing are handled', async () => {
    const fatimaPhone = await makeMeshDevice('phone-fatima');
    const gateway = await makeMeshDevice('phone-gateway');
    for (const [d, personId] of [
      [fatimaPhone, people['Fatima Begum']],
      [gateway, people['Joseph D\'Souza']],
    ] as const) {
      const reg = await api('POST', '/api/mesh/devices', {
        token: admin,
        body: { deviceId: d.deviceId, publicKey: d.publicKey, personId },
      });
      assert.equal(reg.status, 201, JSON.stringify(reg.body));
    }

    const msg = await fatimaPhone.sign('SOS', { n: 'TRAPPED', u: 4, f: 1, c: 3, m: 'water at chest level, baby with us' });
    assert.ok(Buffer.byteLength(JSON.stringify(msg.p)) < 200);
    const relayed = { ...msg, ttl: msg.ttl - 2, h: 2 }; // carried over two hops
    const up = await api('POST', '/api/mesh/upload', {
      headers: { 'x-gateway-key': 'test-gateway-key' },
      body: { gatewayDeviceId: gateway.deviceId, messages: [relayed] },
    });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.equal(up.body.acks[0].status, 'accepted');
    const s = (await api('GET', `/api/sos/${up.body.acks[0].sosId}`, { token: admin })).body;
    assert.equal(s.sos.channel, 'MESH');
    assert.equal(s.sos.locationConfidence, 'ADDRESS');
    assert.equal(s.sos.coveredPersonIds.length, 3);
    sos.khan = s.sos.id;

    // The same message arriving by a second mesh path is a duplicate
    const dup = await api('POST', '/api/mesh/upload', {
      headers: { 'x-gateway-key': 'test-gateway-key' },
      body: { gatewayDeviceId: 'another-gateway', messages: [{ ...msg, h: 5 }] },
    });
    assert.equal(dup.body.acks[0].status, 'duplicate');

    // Tampered payload fails signature verification
    const forged = await fatimaPhone.sign('SOS', { n: 'MEDICAL', u: 2 });
    const tampered = { ...forged, p: { ...forged.p, u: 5 } };
    const bad = await api('POST', '/api/mesh/upload', {
      headers: { 'x-gateway-key': 'test-gateway-key' },
      body: { gatewayDeviceId: gateway.deviceId, messages: [tampered] },
    });
    assert.equal(bad.body.acks[0].status, 'rejected');
    assert.match(bad.body.acks[0].reason, /signature/);
  });

  it('SOS via SMS gateway covers the sender\'s household', async () => {
    const r = await api('POST', '/api/gateway/sms', {
      headers: { 'x-gateway-key': 'test-gateway-key' },
      body: { from: '+919845000041', body: 'SOS fam=1 loc=12.94552,77.63102 msg=house flooded, father needs insulin' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.sos.channel, 'SMS');
    assert.equal(r.body.sos.coveredPersonIds.length, 3);
    assert.match(r.body.reply, /SOS received/);
    sos.reddy = r.body.sos.id;
    // The gateway re-delivering the same SMS is a replay
    const again = await api('POST', '/api/gateway/sms', {
      headers: { 'x-gateway-key': 'test-gateway-key' },
      body: { from: '+919845000041', body: 'SOS fam=1 loc=12.94552,77.63102 msg=house flooded, father needs insulin' },
    });
    assert.equal(again.body.replay, true);
    // Without the key, the gateway endpoint is closed
    assert.equal((await api('POST', '/api/gateway/sms', { body: { from: '+919845000041', body: 'SOS' } })).status, 401);
  });

  it('rescue queue is ordered by urgency and suggests the nearest available team', async () => {
    const q = await api('GET', '/api/rescue/queue', { token: rescue });
    assert.equal(q.status, 200);
    assert.equal(q.body.queue.length, 3);
    const urgencies = q.body.queue.map((s: any) => s.urgency);
    assert.deepEqual([...urgencies].sort((a, b) => b - a), urgencies);
    assert.equal(q.body.queue[0].id, sos.gowda);
    assert.ok(q.body.queue.every((s: any) => s.suggestedTeamId));
  });

  // -------------------------------------------------------------------------
  it('3 teams assigned: 9 people in RESCUE_ASSIGNED; busy teams and assigned SOS are rejected', async () => {
    for (const [key, team] of [
      ['gowda', TEAMS.alpha],
      ['khan', TEAMS.bravo],
      ['reddy', TEAMS.charlie],
    ] as const) {
      const r = await api('POST', '/api/rescue/assign', { token: admin, body: { sosId: sos[key], teamId: team } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assignments[key] = r.body.assignmentId;
    }
    assert.equal((await headcount()).rescue_assigned, 9);
    // Team Alpha is BUSY
    const extra = await api('POST', '/api/sos', {
      token: admin,
      body: { clientUuid: randomUUID(), personIds: [people['Anita Das']], message: 'test', location: { lat: 12.948, lng: 77.635 } },
    });
    const busy = await api('POST', '/api/rescue/assign', { token: admin, body: { sosId: extra.body.sos.id, teamId: TEAMS.alpha } });
    assert.equal(busy.status, 409);
    const twice = await api('POST', '/api/rescue/assign', { token: admin, body: { sosId: sos.gowda, teamId: TEAMS.delta } });
    assert.equal(twice.status, 409);
    // Withdraw the extra report (false alarm) so the demo numbers hold
    const cancel = await api('PATCH', `/api/sos/${extra.body.sos.id}`, { token: admin, body: { action: 'CANCEL' } });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    assert.equal(await stateOf('Anita Das'), 'AT_RISK');
  });

  it('a failed rescue returns people to SOS and the report to the queue', async () => {
    // Rescue staff belong to Team Alpha and may only update their own assignments
    assert.equal(
      (await api('PATCH', `/api/rescue/assignments/${assignments.reddy}`, { token: rescue, body: { status: 'EN_ROUTE' } })).status,
      403,
    );
    const failed = await api('PATCH', `/api/rescue/assignments/${assignments.reddy}`, {
      token: admin,
      body: { status: 'FAILED', note: 'Road blocked by debris' },
    });
    assert.equal(failed.status, 200, JSON.stringify(failed.body));
    assert.equal(failed.body.people.length, 3);
    assert.equal(await stateOf('Manjunath Reddy'), 'SOS');
    const q = await api('GET', '/api/rescue/queue', { token: admin });
    assert.ok(q.body.queue.some((s: any) => s.id === sos.reddy));
    const re = await api('POST', '/api/rescue/assign', { token: admin, body: { sosId: sos.reddy, teamId: TEAMS.delta } });
    assert.equal(re.status, 201);
    assignments.reddy = re.body.assignmentId;
    assert.equal((await headcount()).rescue_assigned, 9);
  });

  it('teams evacuate: 9 people RESCUED (still unaccounted) and teams freed', async () => {
    const enRoute = await api('PATCH', `/api/rescue/assignments/${assignments.gowda}`, { token: rescue, body: { status: 'EN_ROUTE' } });
    assert.equal(enRoute.status, 200);
    assert.equal(
      (await api('PATCH', `/api/rescue/assignments/${assignments.gowda}`, { token: rescue, body: { status: 'ASSIGNED' } })).status,
      400,
    );
    for (const key of ['gowda', 'khan', 'reddy']) {
      const r = await api('PATCH', `/api/rescue/assignments/${assignments[key]}`, { token: admin, body: { status: 'EVACUATED' } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    const hc = await headcount();
    assert.equal(hc.rescued, 9);
    assert.equal(hc.unaccounted, 21, 'RESCUED still counts as unaccounted');
    const teams = (await api('GET', '/api/rescue/teams', { token: admin })).body.teams;
    assert.ok(teams.every((t: any) => t.status === 'AVAILABLE'));
  });

  // -------------------------------------------------------------------------
  it('shelter check-in: 9 IN_SHELTER, Shelter B occupancy 9 of 20, unaccounted = 12', async () => {
    const nine = [
      'Ramesh Gowda', 'Lakshmi Gowda', 'Kiran Gowda',
      'Fatima Begum', 'Imran Khan', 'Zoya Khan',
      'Manjunath Reddy', 'Savitha Reddy', 'Harish Reddy',
    ];
    // Shelter staff may only use their own shelter
    assert.equal(
      (await api('POST', `/api/shelters/${SHELTER_A}/checkin`, { token: shelter, body: { personId: people['Kiran Gowda'], method: 'MANUAL' } })).status,
      403,
    );
    for (const [i, name] of nine.entries()) {
      const method = i % 3 === 0 ? 'QR' : i % 3 === 1 ? 'MANUAL' : 'FACE';
      const r = await api('POST', `/api/shelters/${SHELTER_B}/checkin`, {
        token: shelter,
        body: { personId: people[name], method, ...(method === 'FACE' ? { matchDistance: 0.31 } : {}) },
      });
      assert.equal(r.status, 201, `${name}: ${JSON.stringify(r.body)}`);
    }
    // Idempotent
    const again = await api('POST', `/api/shelters/${SHELTER_B}/checkin`, { token: shelter, body: { personId: people['Kiran Gowda'], method: 'QR' } });
    assert.equal(again.body.alreadyCheckedIn, true);

    const shelters = (await api('GET', '/api/shelters', { token: shelter })).body.shelters;
    const b = shelters.find((s: any) => s.id === SHELTER_B);
    assert.equal(b.occupancy, 9);
    assert.equal(b.capacity, 20);
    const hc = await headcount();
    assert.equal(hc.in_shelter, 9);
    assert.equal(hc.unaccounted, 12);
    // SOS reports whose people are all safe are resolved
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM sos_reports WHERE status IN ('OPEN','ASSIGNED')`);
    assert.equal(rows[0].n, 0);
  });

  it('shelter capacity is enforced', async () => {
    await pool.query('UPDATE shelters SET capacity = 9 WHERE id = $1', [SHELTER_B]);
    const full = await api('POST', `/api/shelters/${SHELTER_B}/checkin`, { token: admin, body: { personId: people['Rita D\'Souza'], method: 'MANUAL' } });
    assert.equal(full.status, 409);
    assert.match(full.body.message, /full/);
    await pool.query('UPDATE shelters SET capacity = 20 WHERE id = $1', [SHELTER_B]);
  });

  it('face enrolment needs consent; matching suggests the right person for human confirmation', async () => {
    const base = Array.from({ length: 128 }, (_, i) => Math.sin(i * 1.7) * 0.1);
    const other = Array.from({ length: 128 }, (_, i) => Math.cos(i * 0.9) * 0.1);
    assert.equal((await api('POST', '/api/face/enrol', { token: shelter, body: { personId: people['Kiran Gowda'], embedding: base, consent: false } })).status, 400);
    assert.equal((await api('POST', '/api/face/enrol', { token: shelter, body: { personId: people['Kiran Gowda'], embedding: base, consent: true } })).status, 201);
    assert.equal((await api('POST', '/api/face/enrol', { token: shelter, body: { personId: people['Imran Khan'], embedding: other, consent: true } })).status, 201);
    const probe = base.map((v, i) => v + (i % 2 ? 0.004 : -0.004));
    const m = await api('POST', '/api/face/match', { token: shelter, body: { embedding: probe } });
    assert.equal(m.body.candidates[0].personId, people['Kiran Gowda']);
    assert.equal(m.body.candidates[0].isMatch, true);
    assert.equal(m.body.candidates[1].isMatch, false);
    const { rows } = await pool.query(`SELECT delete_after > NOW() + INTERVAL '29 days' AS ok FROM face_embeddings LIMIT 1`);
    assert.equal(rows[0].ok, true, 'every embedding carries a deletion date');
  });

  // -------------------------------------------------------------------------
  it('family lookup: authorised relative sees "Safe at a shelter"; unrelated phone is refused', async () => {
    const link = await api('POST', '/api/family/links', {
      token: citizens.ramesh,
      body: { relativePhone: '9900000001', relation: 'Daughter (Sunita)' },
    });
    assert.equal(link.status, 201, JSON.stringify(link.body));
    assert.equal(link.body.link.verifiedAt, null, 'unverified until the relative logs in with OTP');

    const sunita = await citizenLogin(api, '9900000001'); // OTP verifies the link
    citizens.sunita = sunita.accessToken;
    assert.equal(sunita.claimedFromRegistry, false);
    const r = await api('GET', `/api/family/${people['Ramesh Gowda']}/status`, { token: sunita.accessToken });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.person.statusText, "Safe at a shelter (Shelter B - St. John's Community Hall)");
    const raw = JSON.stringify(r.body);
    assert.ok(!/"(lat|lng|location|coordinates|geometry)"/.test(raw), 'family lookups never return coordinates');
    assert.ok(!raw.includes('77.62'), 'no longitude values leak');

    const linked = await api('GET', '/api/family/linked', { token: sunita.accessToken });
    assert.equal(linked.body.people.length, 1);

    const stranger = await citizenLogin(api, '9900000099');
    const refused = await api('GET', `/api/family/${people['Ramesh Gowda']}/status`, { token: stranger.accessToken });
    assert.equal(refused.status, 403);

    const audit = await api('GET', '/api/audit/family-lookups', { token: admin });
    assert.ok(audit.body.lookups.some((l: any) => l.allowed === false && l.requesterPhone === '+919900000099'));
    assert.ok(audit.body.lookups.some((l: any) => l.allowed === true && l.requesterPhone === '+919900000001'));
  });

  it('illegal transition and log deletion are both rejected by the database', async () => {
    const illegal = await api('POST', `/api/persons/${people['Kiran Gowda']}/state`, { token: admin, body: { to: 'RESCUE_ASSIGNED' } });
    assert.equal(illegal.status, 409);
    assert.match(illegal.body.message, /illegal state transition IN_SHELTER -> RESCUE_ASSIGNED/);
    // Same state is a silent no-op
    const noop = await api('POST', `/api/persons/${people['Kiran Gowda']}/state`, { token: admin, body: { to: 'IN_SHELTER' } });
    assert.equal(noop.status, 200);
    assert.equal(noop.body.changed, false);

    await assert.rejects(pool.query('DELETE FROM person_events'), /append-only/);
    await assert.rejects(pool.query('UPDATE person_events SET note = $1', ['x']), /append-only/);
    await assert.rejects(pool.query(`UPDATE persons SET state = 'RESCUED' WHERE id = $1`, [people['Rita D\'Souza']]), /transition_person/);
  });

  // -------------------------------------------------------------------------
  it('silent people escalate from AT_RISK to UNKNOWN and rank higher', async () => {
    await pool.query(`UPDATE incidents SET activated_at = NOW() - INTERVAL '20 minutes' WHERE id = $1`, [INCIDENT]);
    await pool.query(`UPDATE persons SET last_contact_at = NULL WHERE id <> ALL($1::uuid[])`, [[people['Arjun Sharma'], people['Suresh Nair']]]);
    const r = await api('POST', `/api/incidents/${INCIDENT}/mark-silent`, { token: admin });
    // Everyone still AT_RISK except Arjun (made contact when reporting)
    assert.equal(r.body.escalatedToUnknown, 11);
    assert.equal(await stateOf('Arjun Sharma'), 'AT_RISK');
    assert.equal(await stateOf('Gopal Shetty'), 'UNKNOWN');

    const list = (await api('GET', `/api/incidents/${INCIDENT}/unaccounted`, { token: admin })).body;
    assert.equal(list.count, 12);
    const priorities = list.people.map((p: any) => p.priority);
    assert.deepEqual([...priorities].sort((a: number, b: number) => b - a), priorities);
    assert.equal(list.people[0].fullName, 'Gopal Shetty'); // UNKNOWN 40 + 3 flags x 10
    assert.equal(list.people[0].priority, 70);
    assert.equal(list.people.at(-1).fullName, 'Arjun Sharma');

    // A location ping re-establishes contact: UNKNOWN -> AT_RISK (no new SOS)
    const priya = await citizenLogin(api, '9876500000');
    const ping = await api('POST', `/api/persons/${people['Priya Sharma']}/location`, {
      token: priya.accessToken,
      body: { lat: 12.9353, lng: 77.6246 },
    });
    assert.equal(ping.body.state, 'AT_RISK');
  });

  it('map GeoJSON carries state and location confidence for every person', async () => {
    const map = (await api('GET', `/api/incidents/${INCIDENT}/map`, { token: admin })).body;
    assert.equal(map.type, 'FeatureCollection');
    assert.equal(map.features.length, 24);
    const byName = Object.fromEntries(map.features.map((f: any) => [f.properties.fullName, f.properties]));
    assert.equal(byName['Kiran Gowda'].state, 'IN_SHELTER');
    assert.equal(byName['Kiran Gowda'].confidence, 'LIVE');
    assert.equal(byName['Gopal Shetty'].confidence, 'ADDRESS');
    assert.equal(byName['Priya Sharma'].confidence, 'LIVE');
  });

  it('final demo numbers and the situation summary', async () => {
    const hc = await headcount();
    assert.equal(hc.total, 24);
    assert.equal(hc.unaccounted, 12);
    assert.equal(hc.in_shelter, 9);
    assert.equal(hc.checked_in_safe, 3);
    const summary = await api('GET', `/api/incidents/${INCIDENT}/summary`, { token: admin });
    assert.equal(summary.status, 200);
    assert.equal(summary.body.source, 'RULES');
    assert.match(summary.body.summary, /12 of 24 people are still unaccounted/);
  });

  it('verified relatives receive live status changes over Socket.IO', async () => {
    const sunitaSocket = await connectSocket(srv.baseUrl, citizens.sunita!);
    sockets.push(sunitaSocket);
    const update = waitForEvent(sunitaSocket, 'family_status', (p: any) => p.personId === people['Ramesh Gowda']);
    const r = await api('POST', `/api/persons/${people['Ramesh Gowda']}/confirm-safe`, { token: shelter });
    assert.equal(r.status, 200);
    const payload = await update;
    assert.equal(payload.state, 'CONFIRMED_SAFE');
    assert.equal(payload.statusText, 'Confirmed safe by officials');
  });

  it('closing the incident resets everyone to REGISTERED', async () => {
    const r = await api('POST', `/api/incidents/${INCIDENT}/close`, { token: admin });
    assert.equal(r.status, 200);
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM persons WHERE state <> 'REGISTERED'`);
    assert.equal(rows[0].n, 0);
    const occ = await pool.query(`SELECT COUNT(*)::int AS n FROM shelter_checkins WHERE checked_out_at IS NULL`);
    assert.equal(occ.rows[0].n, 0);
    // The full trail is kept
    const events = await pool.query('SELECT COUNT(*)::int AS n FROM person_events');
    assert.ok(events.rows[0].n > 100);
  });
});
