/**
 * Mesh message format shared with the server (server/src/services/meshService.ts):
 *   { u: uuid, t: 'SOS'|'STATUS'|'CHAT', o: originDeviceId, p: compactPayload, ttl, h, s }
 * s = ECDSA P-256/SHA-256 signature (base64url, raw r||s) over `${u}|${t}|${o}|${canonicalJson(p)}`.
 * ttl and h change in transit and are not signed.
 */
export type MeshType = 'SOS' | 'STATUS' | 'CHAT'

export interface MeshMessage {
  u: string
  t: MeshType
  o: string
  p: Record<string, unknown>
  ttl: number
  h: number
  s: string
}

export const PRIORITY: Record<MeshType, number> = { SOS: 0, STATUS: 1, CHAT: 2 }

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`
}

export function payloadBytes(p: Record<string, unknown>): number {
  return new TextEncoder().encode(canonicalJson(p)).length
}

export async function generateKeys(): Promise<{ keys: CryptoKeyPair; publicJwk: JsonWebKey }> {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const publicJwk = await crypto.subtle.exportKey('jwk', keys.publicKey)
  return { keys, publicJwk }
}

function toB64Url(buf: ArrayBuffer): string {
  let s = ''
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function signMessage(privateKey: CryptoKey, deviceId: string, t: MeshType, p: Record<string, unknown>, ttl = 8): Promise<MeshMessage> {
  const u = crypto.randomUUID()
  const data = new TextEncoder().encode(`${u}|${t}|${deviceId}|${canonicalJson(p)}`)
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, data)
  return { u, t, o: deviceId, p, ttl, h: 0, s: toB64Url(sig) }
}
