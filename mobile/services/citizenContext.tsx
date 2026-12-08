/**
 * CitizenProvider — live citizen state shared by every screen:
 *   - /api/me/status (my status, household, incident, open SOS, shelters, zones)
 *   - /api/me/alerts (+ live `alert` events, evacuation banner, unseen count)
 *   - live socket updates (`my_status`, `alert`, `family_status`)
 *   - the offline queue (SOS / I'm Safe) and its auto-retry
 *   - the location-sharing preference and its 5-minute foreground heartbeat
 *
 * It is only active once the user is logged in with a complete profile and household.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';

import { ApiError, errorMessage, isNetworkError } from './api';
import { useAuth } from './authContext';
import { citizenApi } from './citizenApi';
import { getCurrentLocation, requestLocationPermission } from './location';
import { offlineQueue, type QueueDelivery, type QueueItem } from './offlineQueue';
import { realtime } from './socket';
import { readJson, StorageKeys, writeJson } from './storage';
import type { CitizenAlert, MeStatus, SosRequest, SosResponse } from '@/types/citizen';

export const LOCATION_HEARTBEAT_MS = 5 * 60 * 1000;
const EVACUATION_BANNER_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type ActionOutcome =
  | { kind: 'sent'; message: string }
  | { kind: 'queued'; message: string }
  | { kind: 'error'; message: string };

export type SosOutcome =
  | { kind: 'sent'; response: SosResponse }
  | { kind: 'queued'; clientUuid: string; message: string }
  | { kind: 'error'; message: string };

export interface LocationSharingState {
  enabled: boolean;
  lastSentAt: string | null;
  lastError: string | null;
  sending: boolean;
}

export interface QueueNotice {
  ok: boolean;
  message: string;
}

interface CitizenContextValue {
  active: boolean;
  myPersonId: string | null;
  status: MeStatus | null;
  statusLoading: boolean;
  statusRefreshing: boolean;
  statusError: string | null;
  statusUpdatedAt: number | null;
  refreshStatus: () => Promise<void>;
  alerts: CitizenAlert[];
  alertsLoading: boolean;
  alertsError: string | null;
  refreshAlerts: () => Promise<void>;
  unseenAlertCount: number;
  markAlertsSeen: () => void;
  evacuationAlert: CitizenAlert | null;
  acknowledgeEvacuation: () => void;
  queue: QueueItem[];
  queueNotice: QueueNotice | null;
  clearQueueNotice: () => void;
  retryQueue: () => Promise<void>;
  isOnline: boolean;
  liveConnected: boolean;
  markSafe: (personId: string, opts?: { personName?: string; includeLocation?: boolean }) => Promise<ActionOutcome>;
  submitSos: (req: SosRequest) => Promise<SosOutcome>;
  locationSharing: LocationSharingState;
  setLocationSharing: (on: boolean) => Promise<string | null>;
  shareLocationNow: () => Promise<void>;
}

const CitizenContext = createContext<CitizenContextValue | undefined>(undefined);

function alertTime(a: CitizenAlert): number {
  const t = Date.parse(a.sentAt ?? a.createdAt ?? '');
  return Number.isFinite(t) ? t : 0;
}

function describeDelivery(d: QueueDelivery): QueueNotice {
  if (!d.ok) {
    const what = d.item.kind === 'SOS' ? 'A queued SOS' : 'A queued safe check-in';
    return { ok: false, message: `${what} could not be delivered: ${d.message}` };
  }
  if (d.item.kind === 'SOS') {
    const r = d.response as SosResponse;
    if (r.replay) return { ok: true, message: 'Your queued SOS had already been received by the control room.' };
    if (r.merged) return { ok: true, message: 'Your queued SOS was delivered and added to an existing report for your area.' };
    return { ok: true, message: 'Your queued SOS was delivered. Rescue teams have been notified.' };
  }
  const name = d.item.personName ? `${d.item.personName}: ` : '';
  return { ok: true, message: `Queued safe check-in delivered. ${name}${'message' in d.response ? d.response.message : ''}`.trim() };
}

export function CitizenProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const active = Boolean(user && user.isProfileComplete && user.isHouseholdComplete);

  const [status, setStatus] = useState<MeStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusRefreshing, setStatusRefreshing] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusUpdatedAt, setStatusUpdatedAt] = useState<number | null>(null);

  const [alerts, setAlerts] = useState<CitizenAlert[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [alertsSeenAt, setAlertsSeenAt] = useState<number | null>(null);
  const [acknowledged, setAcknowledged] = useState<string[] | null>(null);

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [queueNotice, setQueueNotice] = useState<QueueNotice | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [liveConnected, setLiveConnected] = useState(false);

  const [locationSharing, setLocationSharingState] = useState<LocationSharingState>({
    enabled: false,
    lastSentAt: null,
    lastError: null,
    sending: false,
  });

  const myPersonId = status?.person?.personId ?? user?.personId ?? null;
  const isOnlineRef = useRef(true);
  const statusInFlight = useRef<Promise<void> | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLocationSentAt = useRef<number>(0);

  // ─── Status ────────────────────────────────────────────────────────────────
  const refreshStatus = useCallback(async () => {
    if (!active) return;
    if (statusInFlight.current) return statusInFlight.current;
    const run = (async () => {
      setStatusRefreshing(true);
      try {
        const next = await citizenApi.getStatus();
        setStatus(next);
        setStatusError(null);
        setStatusUpdatedAt(Date.now());
      } catch (err) {
        setStatusError(
          isNetworkError(err) ? 'You appear to be offline. Showing the last update.' : errorMessage(err)
        );
      } finally {
        setStatusRefreshing(false);
        setStatusLoading(false);
      }
    })();
    statusInFlight.current = run;
    try {
      await run;
    } finally {
      statusInFlight.current = null;
    }
  }, [active]);

  const scheduleStatusRefresh = useCallback(
    (delay = 1200) => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null;
        void refreshStatus();
      }, delay);
    },
    [refreshStatus]
  );

  // ─── Alerts ────────────────────────────────────────────────────────────────
  const refreshAlerts = useCallback(async () => {
    if (!active) return;
    setAlertsLoading(true);
    try {
      const list = await citizenApi.getAlerts();
      setAlerts(list.sort((a, b) => alertTime(b) - alertTime(a)));
      setAlertsError(null);
    } catch (err) {
      setAlertsError(isNetworkError(err) ? 'Offline. Showing alerts received earlier.' : errorMessage(err));
    } finally {
      setAlertsLoading(false);
    }
  }, [active]);

  const markAlertsSeen = useCallback(() => {
    const now = Date.now();
    setAlertsSeenAt(now);
    void writeJson(StorageKeys.alertsSeenAt, now);
  }, []);

  const evacuationAlert = useMemo(() => {
    if (!acknowledged) return null;
    const now = Date.now();
    return (
      alerts.find(
        (a) =>
          a.kind === 'EVACUATION' &&
          !acknowledged.includes(a.id) &&
          now - alertTime(a) < EVACUATION_BANNER_MAX_AGE_MS
      ) ?? null
    );
  }, [alerts, acknowledged]);

  const acknowledgeEvacuation = useCallback(() => {
    if (!evacuationAlert) return;
    setAcknowledged((prev) => {
      const next = [...(prev ?? []), evacuationAlert.id].slice(-50);
      void writeJson(StorageKeys.acknowledgedEvacuations, next);
      return next;
    });
  }, [evacuationAlert]);

  const unseenAlertCount = useMemo(
    () => alerts.filter((a) => alertTime(a) > (alertsSeenAt ?? 0)).length,
    [alerts, alertsSeenAt]
  );

  // ─── Lifecycle: load, sockets, queue, connectivity ─────────────────────────
  useEffect(() => {
    if (!active) {
      setStatus(null);
      setAlerts([]);
      setStatusError(null);
      setAlertsError(null);
      return;
    }

    let cancelled = false;
    setStatusLoading(true);
    void refreshStatus();
    void refreshAlerts();

    void Promise.all([
      readJson<number | null>(StorageKeys.alertsSeenAt, null),
      readJson<string[]>(StorageKeys.acknowledgedEvacuations, []),
    ]).then(([seenAt, ack]) => {
      if (cancelled) return;
      setAlertsSeenAt(seenAt);
      setAcknowledged(Array.isArray(ack) ? ack : []);
    });

    // Live updates
    realtime.connect();
    const offConn = realtime.onConnectionChange((c) => {
      setLiveConnected(c);
      if (c) scheduleStatusRefresh(300); // catch up on anything missed while disconnected
    });
    const offStatus = realtime.on('my_status', (person) => {
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              person: { ...(prev.person ?? person), ...person },
              household: prev.household.map((m) =>
                m.id === person.personId ? { ...m, state: person.state, statusText: person.statusText } : m
              ),
            }
          : prev
      );
      scheduleStatusRefresh(); // open SOS / team assignment / shelters may have changed too
    });
    const offAlert = realtime.on('alert', (alert) => {
      setAlerts((prev) => [alert, ...prev.filter((a) => a.id !== alert.id)].sort((a, b) => alertTime(b) - alertTime(a)));
      scheduleStatusRefresh();
    });
    const offFamily = realtime.on('family_status', (p) => {
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              household: prev.household.map((m) =>
                m.id === p.personId ? { ...m, state: p.state, statusText: p.statusText } : m
              ),
            }
          : prev
      );
    });

    // Offline queue
    const stopRetry = offlineQueue.startAutoRetry();
    const offQueue = offlineQueue.subscribe((items) => {
      if (!cancelled) setQueue(items);
    });
    const offDelivery = offlineQueue.onDelivery((d) => {
      setQueueNotice(describeDelivery(d));
      scheduleStatusRefresh(300);
    });

    // Connectivity
    const offNet = NetInfo.addEventListener((state) => {
      const online = state.isConnected !== false;
      const cameBack = online && !isOnlineRef.current;
      isOnlineRef.current = online;
      setIsOnline(online);
      if (cameBack) {
        realtime.reconnect();
        void refreshStatus();
        void refreshAlerts();
      }
    });

    // Foreground
    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        realtime.reconnect();
        void refreshStatus();
        void refreshAlerts();
      }
    });

    return () => {
      cancelled = true;
      offConn();
      offStatus();
      offAlert();
      offFamily();
      realtime.disconnect();
      setLiveConnected(false);
      stopRetry();
      offQueue();
      offDelivery();
      offNet();
      appSub.remove();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [active, refreshStatus, refreshAlerts, scheduleStatusRefresh]);

  // ─── Actions ───────────────────────────────────────────────────────────────
  const markSafe = useCallback<CitizenContextValue['markSafe']>(
    async (personId, opts = {}) => {
      const isMe = personId === myPersonId;
      const location = (opts.includeLocation ?? isMe) ? await getCurrentLocation({ timeoutMs: 5000 }) : null;
      const queueIt = async (reason?: string): Promise<ActionOutcome> => {
        await offlineQueue.enqueueSafe({ personId, personName: opts.personName, location }, reason);
        return {
          kind: 'queued',
          message: "You're offline. The safe check-in is saved on this phone and will be sent automatically.",
        };
      };

      if (!isOnlineRef.current) return queueIt('Offline');
      try {
        const res = await citizenApi.markSafe(personId, location);
        void refreshStatus();
        return { kind: 'sent', message: res.message || 'Marked as safe.' };
      } catch (err) {
        if (isNetworkError(err) || (err instanceof ApiError && err.status >= 500)) {
          return queueIt(errorMessage(err));
        }
        return { kind: 'error', message: errorMessage(err, 'Could not record the safe check-in.') };
      }
    },
    [myPersonId, refreshStatus]
  );

  const submitSos = useCallback<CitizenContextValue['submitSos']>(
    async (req) => {
      const queueIt = async (reason?: string): Promise<SosOutcome> => {
        await offlineQueue.enqueueSos(req, reason);
        return {
          kind: 'queued',
          clientUuid: req.clientUuid,
          message: 'Queued. It will be sent automatically as soon as the phone is back online.',
        };
      };

      if (!isOnlineRef.current) return queueIt('Offline');
      try {
        const response = await citizenApi.sendSos(req);
        void refreshStatus();
        return { kind: 'sent', response };
      } catch (err) {
        if (isNetworkError(err) || (err instanceof ApiError && err.status >= 500)) {
          return queueIt(errorMessage(err));
        }
        return { kind: 'error', message: errorMessage(err, 'Could not send the SOS.') };
      }
    },
    [refreshStatus]
  );

  const retryQueue = useCallback(async () => {
    const result = await offlineQueue.flush();
    if (result.remaining > 0 && result.sent === 0 && result.failed === 0) {
      setQueueNotice({ ok: false, message: 'Still offline. Items will keep retrying automatically.' });
    }
  }, []);

  // ─── Location sharing ──────────────────────────────────────────────────────
  useEffect(() => {
    void readJson<boolean>(StorageKeys.locationSharing, false).then((enabled) =>
      setLocationSharingState((s) => ({ ...s, enabled: Boolean(enabled) }))
    );
  }, []);

  const shareLocationNow = useCallback(async () => {
    if (!active || !myPersonId) return;
    setLocationSharingState((s) => ({ ...s, sending: true }));
    const loc = await getCurrentLocation({ timeoutMs: 10000 });
    if (!loc) {
      setLocationSharingState((s) => ({
        ...s,
        sending: false,
        lastError: 'Location is unavailable. Check that location permission is allowed.',
      }));
      return;
    }
    try {
      await citizenApi.sendLocation(myPersonId, loc);
      lastLocationSentAt.current = Date.now();
      setLocationSharingState((s) => ({ ...s, sending: false, lastError: null, lastSentAt: new Date().toISOString() }));
    } catch (err) {
      setLocationSharingState((s) => ({
        ...s,
        sending: false,
        lastError: isNetworkError(err) ? 'Offline. Will try again in a few minutes.' : errorMessage(err),
      }));
    }
  }, [active, myPersonId]);

  const setLocationSharing = useCallback(async (on: boolean): Promise<string | null> => {
    if (on) {
      const permission = await requestLocationPermission();
      if (permission !== 'granted') {
        return permission === 'unavailable'
          ? 'Location is not available on this device or browser.'
          : 'Location permission was not granted. Allow location access to share your position with rescuers.';
      }
    }
    setLocationSharingState((s) => ({ ...s, enabled: on, lastError: null }));
    await writeJson(StorageKeys.locationSharing, on);
    return null;
  }, []);

  // Heartbeat: immediately, then every 5 minutes while the app is in the foreground.
  useEffect(() => {
    if (!active || !myPersonId || !locationSharing.enabled) return;
    void shareLocationNow();
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void shareLocationNow();
    }, LOCATION_HEARTBEAT_MS);
    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && Date.now() - lastLocationSentAt.current >= LOCATION_HEARTBEAT_MS) {
        void shareLocationNow();
      }
    });
    return () => {
      clearInterval(interval);
      appSub.remove();
    };
  }, [active, myPersonId, locationSharing.enabled, shareLocationNow]);

  const value = useMemo<CitizenContextValue>(
    () => ({
      active,
      myPersonId,
      status,
      statusLoading,
      statusRefreshing,
      statusError,
      statusUpdatedAt,
      refreshStatus,
      alerts,
      alertsLoading,
      alertsError,
      refreshAlerts,
      unseenAlertCount,
      markAlertsSeen,
      evacuationAlert,
      acknowledgeEvacuation,
      queue,
      queueNotice,
      clearQueueNotice: () => setQueueNotice(null),
      retryQueue,
      isOnline,
      liveConnected,
      markSafe,
      submitSos,
      locationSharing,
      setLocationSharing,
      shareLocationNow,
    }),
    [
      active,
      myPersonId,
      status,
      statusLoading,
      statusRefreshing,
      statusError,
      statusUpdatedAt,
      refreshStatus,
      alerts,
      alertsLoading,
      alertsError,
      refreshAlerts,
      unseenAlertCount,
      markAlertsSeen,
      evacuationAlert,
      acknowledgeEvacuation,
      queue,
      queueNotice,
      retryQueue,
      isOnline,
      liveConnected,
      markSafe,
      submitSos,
      locationSharing,
      setLocationSharing,
      shareLocationNow,
    ]
  );

  return <CitizenContext.Provider value={value}>{children}</CitizenContext.Provider>;
}

export function useCitizen(): CitizenContextValue {
  const ctx = useContext(CitizenContext);
  if (!ctx) throw new Error('useCitizen must be used within a CitizenProvider');
  return ctx;
}
