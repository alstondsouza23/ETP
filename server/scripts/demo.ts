/**
 * Live demo runner (PDF section 12): drives the running API through the
 * 24-person flood scenario with pauses, so the admin dashboard and the citizen
 * app update in real time while you present.
 *
 *   npm run demo                 # 3 s between steps
 *   npm run demo -- --fast       # no pauses
 *   npm run demo -- --step       # press Enter between steps
 *   API_URL=http://192.168.1.10:4000 npm run demo
 *
 * Each run closes any active incident and starts a fresh one, so it can be
 * repeated without resetting the database.
 */
import { randomUUID, webcrypto } from 'node:crypto';
import readline from 'node:readline/promises';

import { canonicalJson } from '../src/services/meshService.js';

const API = process.env.API_URL ?? 'http://localhost:4000';
const GATEWAY_KEY = process.env.GATEWAY_API_KEY ?? 'dev-gateway-key';
const FAST = process.argv.includes('--fast');
const STEP = process.argv.includes('--step');
const PAUSE_MS = FAST ? 0 : 3000;

const ZONE_A = '10000000-0000-0000-0000-000000000001';
const ZONE_B = '10000000-0000-0000-0000-000000000002';
const SHELTER_B = '20000000-0000-0000-0000-000000000002';
const TEAMS = ['30000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003'];

const c = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
};

const rl = STEP ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;

async function pause() {
  if (rl) await rl.question(c.dim('  [Enter] next step '));
  else if (PAUSE_MS) await new Promise((r) => setTimeout(r, PAUSE_MS));
}

let stepNo = 0;
function step(title: string) {
  stepNo += 1;
  console.log(`\n${c.bold(c.cyan(`Step ${stepNo}.`))} ${c.bold(title)}`);
}
const ok = (msg: string) => console.log(`  ${c.green('✓')} ${msg}`);

async function call<T = any>(method: string, path: string, opts: { token?: string; body?: unknown; text?: string; headers?: Record<string, string> } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.text !== undefined) {
    body = opts.text;
    headers['Content-Type'] = 'text/csv';
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${API}${path}`, { method, headers, body });
  const data = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw Object.assign(new Error(`${method} ${path} -> ${res.status}: ${data.message ?? ''}`), { status: res.status, data });
  return data;
}

async function staff(username: string, password: string) {
  return (await call<{ token: string }>('POST', '/api/staff/login', { body: { username, password } })).token;
}

async function citizen(phone: string): Promise<{ token: string; personId: string | null }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const otp = await call<{ devMockOTP?: string }>('POST', '/api/auth/otp/request', { body: { phoneNumber: phone } });
      if (!otp.devMockOTP) throw new Error('Server is not using the development SMS provider; demo logins need SMS_PROVIDER=development');
      const v = await call<{ accessToken: string; user: { personId: string | null } }>('POST', '/api/auth/otp/verify', {
        body: { phoneNumber: phone, code: otp.devMockOTP },
      });
      return { token: v.accessToken, personId: v.user.personId };
    } catch (err) {
      if ((err as { status?: number }).status === 429) {
        console.log(c.dim(`  (OTP rate limit for ${phone}; waiting 30 s)`));
        await new Promise((r) => setTimeout(r, 31_000));
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Could not log in ${phone}`);
}

async function headcount(token: string, incidentId: string) {
  const h = (await call<{ headcount: Record<string, number> }>('GET', `/api/incidents/${incidentId}/headcount`, { token })).headcount;
  return `unaccounted ${c.bold(String(h.unaccounted))} / ${h.total}  (at risk ${h.at_risk}, unknown ${h.unknown}, SOS ${h.sos}, assigned ${h.rescue_assigned}, rescued ${h.rescued}, safe ${h.checked_in_safe}, shelter ${h.in_shelter})`;
}

async function meshDevice(deviceId: string) {
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = await webcrypto.subtle.exportKey('jwk', keys.publicKey);
  return {
    deviceId,
    publicKey,
    async sos(p: Record<string, unknown>) {
      const u = randomUUID();
      const sig = await webcrypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        keys.privateKey,
        new TextEncoder().encode(`${u}|SOS|${deviceId}|${canonicalJson(p)}`),
      );
      const s = Buffer.from(new Uint8Array(sig)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return { u, t: 'SOS', o: deviceId, p, ttl: 6, h: 2, s };
    },
  };
}

async function main() {
  console.log(c.bold(`Abhedya live demo against ${API}`));
  await call('GET', '/health').catch(() => {
    throw new Error(`API not reachable at ${API}. Start it with "npm run dev" in server/.`);
  });

  const admin = await staff('admin', 'admin123');
  const shelterStaff = await staff('shelter', 'shelter123');

  // Fresh incident for this run
  const { incidents } = await call<{ incidents: Array<{ id: string; status: string }> }>('GET', '/api/incidents', { token: admin });
  for (const inc of incidents.filter((i) => i.status === 'ACTIVE')) {
    await call('POST', `/api/incidents/${inc.id}/close`, { token: admin });
  }

  step('Import the panchayat CSV (24 people, 8 households, 2 zones)');
  const imp = await call<{ summary: any }>('POST', '/api/admin/import/demo', { token: admin });
  ok(`${imp.summary.rows} rows: ${imp.summary.zoneAssignments.map((z: any) => `${z.zoneName} ${z.households} households`).join(', ')}`);
  const created = await call<{ incident: { id: string } }>('POST', '/api/incidents', {
    token: admin,
    body: { name: `Koramangala Urban Flood (${new Date().toLocaleTimeString('en-IN')})`, hazardType: 'FLOOD', zoneIds: [ZONE_A, ZONE_B], silenceMinutes: 15 },
  });
  const INCIDENT = created.incident.id;
  ok(`Incident drafted (${INCIDENT.slice(0, 8)})`);
  await pause();

  step('Risk climbs to Orange, then Red; the coordinator approves the evacuation alert');
  const orange = await call<any>('POST', '/api/risk/run', {
    token: admin,
    body: { zoneIds: [ZONE_A], overrides: { [ZONE_A]: { rain_72h_mm: 150, rain_24h_mm: 60, river_level_m: 2.2, river_trend_m_per_hr: 0.05 } } },
  });
  ok(`${orange.results[0].tier} (${orange.engine}): ${orange.results[0].reason}`);
  await pause();
  const red = await call<any>('POST', '/api/risk/run', {
    token: admin,
    body: { zoneIds: [ZONE_A], overrides: { [ZONE_A]: { rain_72h_mm: 210, rain_24h_mm: 95, river_level_m: 2.6, river_trend_m_per_hr: 0.12 } } },
  });
  ok(`${red.results[0].tier}: ${red.results[0].reason}`);
  const pending = (await call<{ alerts: any[] }>('GET', '/api/alerts?status=PENDING_APPROVAL', { token: admin })).alerts;
  for (const a of pending) {
    const approved = await call<any>('POST', `/api/alerts/${a.id}/approve`, { token: admin });
    ok(`Approved "${approved.alert.title}" → ${approved.alert.recipientsCount} phones`);
  }
  await pause();

  step('Activate the incident: everyone in the affected zones becomes AT_RISK');
  const act = await call<any>('POST', `/api/incidents/${INCIDENT}/activate`, { token: admin });
  ok(`${act.movedToAtRisk} people moved to AT_RISK`);
  ok(await headcount(admin, INCIDENT));
  await pause();

  step('Three people tap "I\'m Safe"');
  const suresh = await citizen('+919845000021');
  const me = await call<any>('GET', '/api/me/status', { token: suresh.token });
  for (const m of me.household) {
    await call('POST', `/api/persons/${m.id}/safe`, { token: suresh.token, body: {} });
    ok(`${m.fullName} → Reported themselves safe`);
  }
  ok(await headcount(admin, INCIDENT));
  await pause();

  step('SOS arrives; a neighbour reports the same emergency (merged); an offline retry replays');
  const ramesh = await citizen('+919845000001');
  const rh = await call<any>('GET', '/api/me/status', { token: ramesh.token });
  const rameshUuid = randomUUID();
  const s1 = await call<any>('POST', '/api/sos', {
    token: ramesh.token,
    body: {
      clientUuid: rameshUuid,
      personIds: rh.household.map((m: any) => m.id),
      needCode: 'TRAPPED',
      message: 'Water entering the house fast, my wife and I are elderly and diabetic',
      location: { lat: 12.93721, lng: 77.62049 },
    },
  });
  ok(`Gowda family SOS ${s1.sos.id.slice(0, 8)} (urgency ${s1.sos.urgency}, ${s1.sos.locationConfidence})`);
  const arjun = await citizen('+919876543210');
  const s2 = await call<any>('POST', '/api/sos', {
    token: arjun.token,
    body: { clientUuid: randomUUID(), personIds: [], urgency: 5, message: 'Elderly couple next door trapped, water rising', location: { lat: 12.93735, lng: 77.62055 } },
  });
  ok(`Neighbour report merged=${s2.merged} → report count ${s2.sos.reportCount}, urgency ${s2.sos.urgency}`);
  const s3 = await call<any>('POST', '/api/sos', { token: ramesh.token, body: { clientUuid: rameshUuid, personIds: [rh.household[0].id] } });
  ok(`Offline retry → replay=${s3.replay}, no new record`);
  await pause();

  step('Two phones are offline: an SOS hops through the mesh; a gateway reconnects');
  const fatimaPhone = await meshDevice('demo-fatima-phone');
  const gatewayPhone = await meshDevice('demo-gateway-phone');
  const fatima = await call<any>('GET', '/api/persons?q=Fatima', { token: admin });
  const joseph = await call<any>('GET', '/api/persons?q=Joseph', { token: admin });
  await call('POST', '/api/mesh/devices', { token: admin, body: { deviceId: fatimaPhone.deviceId, publicKey: fatimaPhone.publicKey, personId: fatima.people[0].id } });
  await call('POST', '/api/mesh/devices', { token: admin, body: { deviceId: gatewayPhone.deviceId, publicKey: gatewayPhone.publicKey, personId: joseph.people[0].id } });
  const meshMsg = await fatimaPhone.sos({ n: 'TRAPPED', u: 4, f: 1, c: 3, m: 'water at chest level, baby with us' });
  const up = await call<any>('POST', '/api/mesh/upload', {
    headers: { 'x-gateway-key': GATEWAY_KEY },
    body: { gatewayDeviceId: gatewayPhone.deviceId, messages: [meshMsg] },
  });
  ok(`Mesh SOS ${up.acks[0].status} (signed, ${meshMsg.h} hops, no GPS → ADDRESS confidence)`);
  const sms = await call<any>('POST', '/api/gateway/sms', {
    headers: { 'x-gateway-key': GATEWAY_KEY },
    body: { from: '+919845000041', body: 'SOS fam=1 loc=12.94552,77.63102 msg=house flooded, father needs insulin' },
  });
  ok(`SMS SOS from the Reddy family → ${sms.sos.id.slice(0, 8)}`);
  ok(await headcount(admin, INCIDENT));
  await pause();

  step('Coordinator assigns three teams; the map updates live');
  const queue = (await call<{ queue: any[] }>('GET', '/api/rescue/queue', { token: admin })).queue;
  const assignments: string[] = [];
  for (const [i, s] of queue.slice(0, 3).entries()) {
    const a = await call<any>('POST', '/api/rescue/assign', { token: admin, body: { sosId: s.id, teamId: TEAMS[i] } });
    assignments.push(a.assignmentId);
    ok(`${a.teamName} → ${s.needCode} (urgency ${s.urgency}, ${s.people.length} people)`);
  }
  ok(await headcount(admin, INCIDENT));
  await pause();

  step('Teams report progress and evacuate');
  for (const id of assignments) await call('PATCH', `/api/rescue/assignments/${id}`, { token: admin, body: { status: 'EN_ROUTE' } });
  ok('All teams EN_ROUTE');
  await pause();
  for (const id of assignments) await call('PATCH', `/api/rescue/assignments/${id}`, { token: admin, body: { status: 'EVACUATED' } });
  ok(await headcount(admin, INCIDENT));
  await pause();

  step('Shelter B checks people in (face / QR / manual, confirmed by staff)');
  const rescued = (await call<any>('GET', `/api/incidents/${INCIDENT}/unaccounted`, { token: admin })).people.filter((p: any) => p.state === 'RESCUED');
  for (const [i, p] of rescued.entries()) {
    const method = ['FACE', 'QR', 'MANUAL'][i % 3];
    await call('POST', `/api/shelters/${SHELTER_B}/checkin`, { token: shelterStaff, body: { personId: p.id, method } });
  }
  const shelters = (await call<any>('GET', '/api/shelters', { token: admin })).shelters;
  const b = shelters.find((s: any) => s.id === SHELTER_B);
  ok(`${rescued.length} checked in. ${b.name}: ${b.occupancy} of ${b.capacity}`);
  ok(await headcount(admin, INCIDENT));
  await pause();

  step('A family member verifies by OTP and sees "Safe at a shelter"');
  await call('POST', '/api/family/links', { token: ramesh.token, body: { relativePhone: '+919900000001', relation: 'Daughter' } });
  const sunita = await citizen('+919900000001');
  const st = await call<any>('GET', `/api/family/${rh.household[0].id}/status`, { token: sunita.token });
  ok(`Sunita sees: "${st.person.statusText}"`);
  const stranger = await citizen('+919900000099');
  await call('GET', `/api/family/${rh.household[0].id}/status`, { token: stranger.token }).then(
    () => console.log(c.red('  ✗ stranger was allowed!')),
    (err) => ok(`Unrelated phone refused (${(err as { status: number }).status}), attempt logged`),
  );
  await pause();

  step('Resource plan and situation summary');
  try {
    const plan = await call<any>('POST', `/api/incidents/${INCIDENT}/plan`, { token: admin });
    ok(`Solver: ${plan.plan.plan.solver}`);
    console.log(plan.plan.explanation.split('\n').map((l: string) => `    ${l}`).join('\n'));
  } catch (err) {
    console.log(c.dim(`  (resource plan skipped: ${(err as Error).message})`));
  }
  const summary = await call<any>('GET', `/api/incidents/${INCIDENT}/summary`, { token: admin });
  console.log(c.dim(`  Situation summary (${summary.source}):`));
  console.log(summary.summary.split('\n').map((l: string) => `    ${l}`).join('\n'));

  console.log(`\n${c.bold('Final:')} ${await headcount(admin, INCIDENT)}`);
  console.log(c.dim('The incident stays ACTIVE so you can keep exploring the dashboard. The next run starts a new one.'));
  rl?.close();
}

main().catch((err) => {
  console.error(c.red(`\nDemo failed: ${err instanceof Error ? err.message : String(err)}`));
  rl?.close();
  process.exit(1);
});
