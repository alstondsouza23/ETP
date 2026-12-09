import { webcrypto } from 'node:crypto';

import { z } from 'zod';

import { logger } from '../config/logger.js';
import { pool } from '../db/pool.js';
import { NEED_CODES, zUuid } from '../lib/domain.js';
import { transitionPerson } from './personService.js';
import { ingestSos } from './sosService.js';

/**
 * Offline mesh protocol (epidemic routing). Each message:
 *   u   message UUID (also the SOS client UUID, so mesh + direct uploads dedupe)
 *   t   type: SOS | STATUS | CHAT | ACK
 *   o   origin device id
 *   p   compact payload (< ~200 bytes)
 *   ttl remaining hops, h hop count (mutable in transit, not signed)
 *   s   ECDSA P-256 / SHA-256 signature (base64url, IEEE P1363) over
 *       `${u}|${t}|${o}|${canonicalJson(p)}` with the origin device's key
 */

export const MAX_PAYLOAD_BYTES = 256;

export const MeshMessageSchema = z.object({
  u: zUuid(),
  t: z.enum(['SOS', 'STATUS', 'CHAT', 'ACK']),
  o: z.string().min(3).max(64),
  p: z.record(z.string(), z.unknown()),
  ttl: z.number().int().min(0).max(64),
  h: z.number().int().min(0).max(64),
  s: z.string().min(16),
});
export type MeshMessage = z.infer<typeof MeshMessageSchema>;

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

export function signingInput(m: Pick<MeshMessage, 'u' | 't' | 'o' | 'p'>): string {
  return `${m.u}|${m.t}|${m.o}|${canonicalJson(m.p)}`;
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const out = new Uint8Array(new ArrayBuffer(buf.length));
  out.set(buf);
  return out;
}

export async function verifyMeshSignature(m: MeshMessage, publicKeyJwk: webcrypto.JsonWebKey): Promise<boolean> {
  try {
    const key = await webcrypto.subtle.importKey('jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'verify',
    ]);
    return await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      b64urlToBytes(m.s),
      new TextEncoder().encode(signingInput(m)),
    );
  } catch {
    return false;
  }
}

export async function registerDevice(deviceId: string, publicKeyJwk: Record<string, unknown>, personId: string | null) {
  if (publicKeyJwk.kty !== 'EC' || publicKeyJwk.crv !== 'P-256' || 'd' in publicKeyJwk) {
    throw Object.assign(new Error('publicKey must be a public EC P-256 JWK'), { status: 400 });
  }
  await pool.query(
    `INSERT INTO mesh_devices (device_id, public_key_jwk, person_id) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (device_id) DO UPDATE SET public_key_jwk = EXCLUDED.public_key_jwk,
       person_id = COALESCE(EXCLUDED.person_id, mesh_devices.person_id), registered_at = NOW()`,
    [deviceId, JSON.stringify(publicKeyJwk), personId],
  );
  return { deviceId, personId };
}

export interface MeshAck {
  u: string;
  status: 'accepted' | 'duplicate' | 'rejected';
  reason?: string;
  sosId?: string;
}

/**
 * A device that regained internet uploads what it carried. Signatures are
 * checked, duplicates (same message via two paths) are acknowledged without
 * changes, and SOS messages go through the normal SOS ingest.
 */
export async function processUpload(gatewayDeviceId: string, messages: unknown[]): Promise<MeshAck[]> {
  const acks: MeshAck[] = [];
  for (const raw of messages) {
    const parsed = MeshMessageSchema.safeParse(raw);
    if (!parsed.success) {
      const u = typeof (raw as { u?: unknown })?.u === 'string' ? (raw as { u: string }).u : 'unknown';
      acks.push({ u, status: 'rejected', reason: 'malformed message' });
      continue;
    }
    const m = parsed.data;
    try {
      acks.push(await processOne(gatewayDeviceId, m));
    } catch (err) {
      logger.warn({ err, u: m.u }, 'Mesh message failed');
      acks.push({ u: m.u, status: 'rejected', reason: err instanceof Error ? err.message : 'processing error' });
    }
  }
  return acks;
}

async function processOne(gatewayDeviceId: string, m: MeshMessage): Promise<MeshAck> {
  const { rows: seen } = await pool.query<{ sos_id: string | null }>(
    'SELECT sos_id FROM mesh_messages WHERE message_uuid = $1',
    [m.u],
  );
  if (seen[0]) return { u: m.u, status: 'duplicate', sosId: seen[0].sos_id ?? undefined };

  if (Buffer.byteLength(canonicalJson(m.p)) > MAX_PAYLOAD_BYTES) {
    return { u: m.u, status: 'rejected', reason: `payload over ${MAX_PAYLOAD_BYTES} bytes` };
  }

  const { rows: dev } = await pool.query<{ public_key_jwk: webcrypto.JsonWebKey; person_id: string | null }>(
    'SELECT public_key_jwk, person_id FROM mesh_devices WHERE device_id = $1',
    [m.o],
  );
  if (!dev[0]) return { u: m.u, status: 'rejected', reason: 'unknown origin device' };
  if (!(await verifyMeshSignature(m, dev[0].public_key_jwk))) {
    return { u: m.u, status: 'rejected', reason: 'invalid signature (possible spoofing)' };
  }

  const personId = dev[0].person_id;
  let sosId: string | null = null;
  const p = m.p as Record<string, unknown>;

  if (m.t === 'SOS') {
    const lat = typeof p.la === 'number' ? p.la : null;
    const lng = typeof p.lo === 'number' ? p.lo : null;
    const need = typeof p.n === 'string' && (NEED_CODES as readonly string[]).includes(p.n) ? (p.n as (typeof NEED_CODES)[number]) : null;
    let householdCode: string | null = null;
    if (p.f === 1 && personId) {
      const { rows } = await pool.query<{ code: string }>(
        `SELECT h.household_code AS code FROM persons p JOIN households h ON h.id = p.household_id WHERE p.id = $1`,
        [personId],
      );
      householdCode = rows[0]?.code ?? null;
    }
    const result = await ingestSos(
      {
        clientUuid: m.u,
        householdCode,
        needCode: need,
        urgency: typeof p.u === 'number' ? p.u : null,
        message: typeof p.m === 'string' ? p.m : null,
        peopleCount: typeof p.c === 'number' ? p.c : null,
        location: lat != null && lng != null ? { lat, lng } : null,
      },
      { channel: 'MESH', actor: `mesh:${gatewayDeviceId}`, reporterPersonId: personId },
    );
    sosId = result.sos.id;
  } else if (m.t === 'STATUS' && personId && p.s === 'SAFE') {
    const { rows } = await pool.query<{ ok: boolean }>(
      `SELECT can_transition(state, 'CHECKED_IN_SAFE') AS ok FROM persons WHERE id = $1`,
      [personId],
    );
    if (rows[0]?.ok) {
      await transitionPerson(pool, personId, 'CHECKED_IN_SAFE', {
        source: 'MESH',
        actor: `mesh:${gatewayDeviceId}`,
        note: 'Safe check-in relayed over mesh',
        metadata: { messageUuid: m.u, hops: m.h },
        contact: true,
      });
    }
  }

  await pool.query(
    `INSERT INTO mesh_messages (message_uuid, type, payload, ttl, hop_count, origin_device, gateway_device, signature, sos_id)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9) ON CONFLICT (message_uuid) DO NOTHING`,
    [m.u, m.t, JSON.stringify(m.p), m.ttl, m.h, m.o, gatewayDeviceId, m.s, sosId],
  );
  return { u: m.u, status: 'accepted', sosId: sosId ?? undefined };
}
