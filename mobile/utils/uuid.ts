import * as Crypto from 'expo-crypto';

/**
 * RFC 4122 v4 UUID generated on the device (used as the SOS clientUuid so retries are idempotent).
 * Browsers only expose crypto.randomUUID on secure origins (https / localhost), so on a LAN
 * http:// URL we fall back to getRandomValues, which works everywhere.
 */
export function newClientUuid(): string {
  try {
    const id = Crypto.randomUUID();
    if (typeof id === 'string' && id.length === 36) return id;
  } catch {
    // fall through
  }

  const bytes = new Uint8Array(16);
  try {
    Crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
