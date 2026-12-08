/**
 * Persistent offline queue for life-safety actions (SOS and "I'm Safe").
 *
 * - Items are stored in AsyncStorage (localStorage on web) so they survive app restarts.
 * - SOS items keep the device-generated clientUuid; the backend treats a re-send of the
 *   same clientUuid as a replay, so retrying can never create duplicate reports.
 * - flush() sends items oldest-first and stops at the first network failure.
 * - startAutoRetry() flushes when connectivity returns (NetInfo), every 30 s while items
 *   are waiting, and whenever the app comes back to the foreground.
 */
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';

import { ApiError } from './api';
import { citizenApi } from './citizenApi';
import { readJson, StorageKeys, writeJson } from './storage';
import { tokenStorage } from './tokenStorage';
import type { LatLng, SafeResponse, SosRequest, SosResponse } from '@/types/citizen';

interface QueueItemBase {
  /** SOS: the clientUuid. SAFE: a local id. */
  id: string;
  createdAt: string;
  attempts: number;
  lastAttemptAt?: string;
  lastError?: string;
}

export interface QueuedSos extends QueueItemBase {
  kind: 'SOS';
  payload: SosRequest;
}

export interface QueuedSafe extends QueueItemBase {
  kind: 'SAFE';
  personId: string;
  personName?: string;
  location?: LatLng | null;
}

export type QueueItem = QueuedSos | QueuedSafe;

export type QueueDelivery =
  | { ok: true; item: QueuedSos; response: SosResponse }
  | { ok: true; item: QueuedSafe; response: SafeResponse }
  | { ok: false; item: QueueItem; message: string };

type ItemsListener = (items: QueueItem[]) => void;
type DeliveryListener = (delivery: QueueDelivery) => void;

const RETRY_INTERVAL_MS = 30_000;

let items: QueueItem[] = [];
let loadPromise: Promise<void> | null = null;
let flushPromise: Promise<FlushResult> | null = null;
const itemListeners = new Set<ItemsListener>();
const deliveryListeners = new Set<DeliveryListener>();

export interface FlushResult {
  sent: number;
  failed: number;
  remaining: number;
}

function ensureLoaded(): Promise<void> {
  if (!loadPromise) {
    loadPromise = readJson<QueueItem[]>(StorageKeys.offlineQueue, []).then((stored) => {
      // Merge anything enqueued before the load finished.
      const known = new Set(items.map((i) => i.id));
      items = [...(Array.isArray(stored) ? stored : []).filter((i) => !known.has(i.id)), ...items];
    });
  }
  return loadPromise;
}

async function persist() {
  await writeJson(StorageKeys.offlineQueue, items);
  const snapshot = [...items];
  itemListeners.forEach((l) => l(snapshot));
}

function emitDelivery(d: QueueDelivery) {
  deliveryListeners.forEach((l) => l(d));
}

async function sendItem(item: QueueItem): Promise<QueueDelivery> {
  if (item.kind === 'SOS') {
    const response = await citizenApi.sendSos(item.payload);
    return { ok: true, item, response };
  }
  const response = await citizenApi.markSafe(item.personId, item.location);
  return { ok: true, item, response };
}

/** Network failure, auth problem, rate limit or server error: keep the item and retry later. */
function isRetryable(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status === 0 || err.status === 401 || err.status === 408 || err.status === 429 || err.status >= 500;
}

async function doFlush(): Promise<FlushResult> {
  await ensureLoaded();
  let sent = 0;
  let failed = 0;
  if (items.length === 0) return { sent, failed, remaining: 0 };
  if (!(await tokenStorage.getAccessToken())) return { sent, failed, remaining: items.length };

  for (const item of [...items]) {
    try {
      const delivery = await sendItem(item);
      items = items.filter((i) => i.id !== item.id);
      sent++;
      await persist();
      emitDelivery(delivery);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not send';
      if (isRetryable(err)) {
        items = items.map((i) =>
          i.id === item.id
            ? { ...i, attempts: i.attempts + 1, lastAttemptAt: new Date().toISOString(), lastError: message }
            : i
        );
        await persist();
        break; // still offline (or server unavailable): keep order, try again later
      }
      // The server rejected it for good (e.g. 409 state machine, 403): drop and tell the user.
      items = items.filter((i) => i.id !== item.id);
      failed++;
      await persist();
      emitDelivery({ ok: false, item, message });
    }
  }
  return { sent, failed, remaining: items.length };
}

export const offlineQueue = {
  async getItems(): Promise<QueueItem[]> {
    await ensureLoaded();
    return [...items];
  },

  async enqueueSos(payload: SosRequest, lastError?: string): Promise<QueuedSos> {
    await ensureLoaded();
    const existing = items.find((i) => i.id === payload.clientUuid);
    if (existing && existing.kind === 'SOS') return existing;
    const item: QueuedSos = {
      kind: 'SOS',
      id: payload.clientUuid,
      payload,
      createdAt: new Date().toISOString(),
      attempts: 1,
      lastAttemptAt: new Date().toISOString(),
      lastError,
    };
    items = [...items, item];
    await persist();
    return item;
  },

  async enqueueSafe(
    input: { personId: string; personName?: string; location?: LatLng | null },
    lastError?: string
  ): Promise<QueuedSafe> {
    await ensureLoaded();
    // Only the latest "safe" per person matters.
    items = items.filter((i) => !(i.kind === 'SAFE' && i.personId === input.personId));
    const item: QueuedSafe = {
      kind: 'SAFE',
      id: `safe-${input.personId}-${Date.now()}`,
      personId: input.personId,
      personName: input.personName,
      location: input.location ?? null,
      createdAt: new Date().toISOString(),
      attempts: 1,
      lastAttemptAt: new Date().toISOString(),
      lastError,
    };
    items = [...items, item];
    await persist();
    return item;
  },

  async remove(id: string): Promise<void> {
    await ensureLoaded();
    items = items.filter((i) => i.id !== id);
    await persist();
  },

  async clear(): Promise<void> {
    await ensureLoaded();
    items = [];
    await persist();
  },

  /** Send everything waiting. Concurrent calls share one run. */
  flush(): Promise<FlushResult> {
    if (!flushPromise) {
      flushPromise = doFlush().finally(() => {
        flushPromise = null;
      });
    }
    return flushPromise;
  },

  subscribe(listener: ItemsListener): () => void {
    itemListeners.add(listener);
    void ensureLoaded().then(() => listener([...items]));
    return () => {
      itemListeners.delete(listener);
    };
  },

  onDelivery(listener: DeliveryListener): () => void {
    deliveryListeners.add(listener);
    return () => {
      deliveryListeners.delete(listener);
    };
  },

  /** Flush on reconnect, on an interval and on returning to the foreground. Returns a stop function. */
  startAutoRetry(): () => void {
    const flushIfPending = () => {
      if (items.length > 0) void offlineQueue.flush();
    };

    let wasConnected: boolean | null = null;
    const unsubscribeNet = NetInfo.addEventListener((state) => {
      const connected = state.isConnected !== false;
      if (connected && wasConnected === false) void offlineQueue.flush();
      wasConnected = connected;
    });

    const interval = setInterval(flushIfPending, RETRY_INTERVAL_MS);

    const appStateSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') flushIfPending();
    });

    void ensureLoaded().then(flushIfPending);

    return () => {
      unsubscribeNet();
      clearInterval(interval);
      appStateSub.remove();
    };
  },
};
