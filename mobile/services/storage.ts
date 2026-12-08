/**
 * Small JSON helpers over AsyncStorage (localStorage on web).
 * Every call is wrapped so storage failures (private mode, SSR) never crash a screen.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const StorageKeys = {
  offlineQueue: 'abhedya.offlineQueue.v1',
  locationSharing: 'abhedya.locationSharing.v1',
  cachedUser: 'abhedya.cachedUser.v1',
  acknowledgedEvacuations: 'abhedya.ackEvacuations.v1',
  alertsSeenAt: 'abhedya.alertsSeenAt.v1',
  checklist: 'abhedya.preparednessChecklist.v1',
} as const;

export async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`Failed to persist ${key}`, err);
  }
}

export async function removeKey(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
  } catch {
    // ignore
  }
}
