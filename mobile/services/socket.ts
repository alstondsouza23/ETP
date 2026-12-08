/**
 * Socket.IO connection for live citizen updates.
 *
 * Events from the server (rooms are derived from the JWT on the server side):
 *   my_status      my registry status changed (same shape as /api/me/status `person`)
 *   alert          an alert was sent to my zone or to everyone
 *   family_status  a relative who shared their status with my phone changed state
 *
 * The handshake carries the access token. When the token is refreshed (tokenStorage
 * notifies us) we reconnect with the new one; when the server rejects the handshake
 * as unauthorized we refresh the token once and retry.
 */
import { io, type Socket } from 'socket.io-client';

import { API_BASE_URL, refreshAccessToken } from './api';
import { tokenStorage } from './tokenStorage';
import type { CitizenAlert, LinkedPerson, PersonStatus } from '@/types/citizen';

export interface SocketEvents {
  my_status: PersonStatus;
  alert: CitizenAlert;
  family_status: LinkedPerson;
}

type EventName = keyof SocketEvents;
type Handler<E extends EventName> = (payload: SocketEvents[E]) => void;
type ConnectionListener = (connected: boolean) => void;

const EVENTS: EventName[] = ['my_status', 'alert', 'family_status'];

let socket: Socket | null = null;
let currentToken: string | null = null;
let wanted = false;
let authRetries = 0;
let unsubscribeTokens: (() => void) | null = null;
const handlers: { [E in EventName]: Set<Handler<E>> } = {
  my_status: new Set(),
  alert: new Set(),
  family_status: new Set(),
};
const connectionListeners = new Set<ConnectionListener>();

function setConnected(connected: boolean) {
  connectionListeners.forEach((l) => l(connected));
}

function createSocket(token: string): Socket {
  const s = io(API_BASE_URL, {
    auth: { token },
    // WebSocket only: works in React Native and avoids CORS preflights on web.
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 15000,
    timeout: 15000,
  });

  s.on('connect', () => {
    authRetries = 0;
    setConnected(true);
  });

  s.on('disconnect', () => setConnected(false));

  s.on('connect_error', async (err: Error) => {
    setConnected(false);
    // Middleware rejections are not retried automatically by socket.io.
    if (err.message === 'unauthorized' && wanted && authRetries < 2) {
      authRetries++;
      const fresh = await refreshAccessToken();
      if (fresh && wanted) {
        currentToken = fresh;
        s.auth = { token: fresh };
        s.connect();
      }
    }
  });

  for (const name of EVENTS) {
    s.on(name, (payload: unknown) => {
      (handlers[name] as Set<(p: unknown) => void>).forEach((h) => h(payload));
    });
  }
  return s;
}

async function open() {
  const token = await tokenStorage.getAccessToken();
  if (!wanted || !token) return;
  currentToken = token;
  if (socket) {
    socket.auth = { token };
    if (!socket.connected) socket.connect();
    return;
  }
  socket = createSocket(token);
}

export const realtime = {
  /** Start (or resume) the live connection. Safe to call repeatedly. */
  connect(): void {
    wanted = true;
    if (!unsubscribeTokens) {
      unsubscribeTokens = tokenStorage.onChange((token) => {
        if (!wanted) return;
        if (!token) {
          realtime.disconnect();
          return;
        }
        if (token !== currentToken && socket) {
          // Fresh token after a refresh: reconnect so the server re-authenticates us.
          currentToken = token;
          socket.auth = { token };
          socket.disconnect();
          socket.connect();
        }
      });
    }
    void open();
  },

  disconnect(): void {
    wanted = false;
    unsubscribeTokens?.();
    unsubscribeTokens = null;
    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
      socket = null;
    }
    currentToken = null;
    setConnected(false);
  },

  /** Reconnect now (e.g. app returned to the foreground). */
  reconnect(): void {
    if (wanted && socket && !socket.connected) socket.connect();
  },

  isConnected(): boolean {
    return Boolean(socket?.connected);
  },

  on<E extends EventName>(event: E, handler: Handler<E>): () => void {
    handlers[event].add(handler);
    return () => {
      handlers[event].delete(handler);
    };
  },

  onConnectionChange(listener: ConnectionListener): () => void {
    connectionListeners.add(listener);
    return () => {
      connectionListeners.delete(listener);
    };
  },
};
