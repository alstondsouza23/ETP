import { randomUUID, webcrypto } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { io as ioClient, type Socket } from 'socket.io-client';

import { createApp } from '../src/app.js';
import { startDbListener, stopDbListener } from '../src/db/listener.js';
import { recreateDatabase, runMigrations } from '../src/db/migrate.js';
import { pool } from '../src/db/pool.js';
import { canonicalJson } from '../src/services/meshService.js';
import { setIo } from '../src/services/realtime.js';
import { attachSocketServer } from '../src/sockets/index.js';

export interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

/** Fresh test database + app + Socket.IO + DB listener on a random port. */
export async function startTestServer(): Promise<TestServer> {
  await recreateDatabase();
  await runMigrations();
  const app = createApp();
  const server: Server = createServer(app);
  const io = attachSocketServer(server);
  await startDbListener();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await stopDbListener();
      io.close();
      setIo(null);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    },
  };
}

export interface ApiResult<T = any> {
  status: number;
  body: T;
}

export function makeApi(baseUrl: string) {
  return async function api<T = any>(
    method: string,
    path: string,
    opts: { token?: string; body?: unknown; headers?: Record<string, string>; text?: string } = {},
  ): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    let body: string | undefined;
    if (opts.text !== undefined) {
      body = opts.text;
      headers['Content-Type'] ??= 'text/csv';
    } else if (opts.body !== undefined) {
      body = JSON.stringify(opts.body);
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${path}`, { method, headers, body });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

export async function staffLogin(api: ReturnType<typeof makeApi>, username: string, password: string): Promise<string> {
  const r = await api('POST', '/api/staff/login', { body: { username, password } });
  if (r.status !== 200) throw new Error(`staff login failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.token as string;
}

export async function citizenLogin(api: ReturnType<typeof makeApi>, phone: string) {
  const req = await api('POST', '/api/auth/otp/request', { body: { phoneNumber: phone } });
  if (req.status !== 200) throw new Error(`otp request failed: ${req.status} ${JSON.stringify(req.body)}`);
  const ver = await api('POST', '/api/auth/otp/verify', { body: { phoneNumber: phone, code: req.body.devMockOTP } });
  if (ver.status !== 200) throw new Error(`otp verify failed: ${ver.status} ${JSON.stringify(ver.body)}`);
  return ver.body as { accessToken: string; refreshToken: string; claimedFromRegistry: boolean; user: any };
}

export function connectSocket(baseUrl: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.once('ready', () => resolve(s));
    s.once('connect_error', reject);
  });
}

/** Resolve with the first event matching the predicate, or reject on timeout. */
export function waitForEvent<T = any>(socket: Socket, event: string, predicate: (p: T) => boolean = () => true, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timed out waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload: T) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Mesh device simulation (same algorithm as the admin simulator)
// ---------------------------------------------------------------------------
export async function makeMeshDevice(deviceId: string) {
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = await webcrypto.subtle.exportKey('jwk', keys.publicKey);
  return {
    deviceId,
    publicKey,
    async sign(t: 'SOS' | 'STATUS' | 'CHAT', p: Record<string, unknown>, ttl = 8) {
      const u = randomUUID();
      const data = new TextEncoder().encode(`${u}|${t}|${deviceId}|${canonicalJson(p)}`);
      const sig = new Uint8Array(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, data));
      const s = Buffer.from(sig).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return { u, t, o: deviceId, p, ttl, h: 0, s };
    },
  };
}
