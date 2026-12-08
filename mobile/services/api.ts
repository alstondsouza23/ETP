import { Platform } from 'react-native';
import { tokenStorage } from './tokenStorage';

/**
 * Determine the default backend base URL:
 * - iOS Simulator / Web: http://localhost:4000
 * - Android Emulator: http://10.0.2.2:4000
 * - Physical device: set EXPO_PUBLIC_API_URL in .env to your LAN IP (e.g. http://192.168.1.10:4000)
 */
function getDefaultApiBaseUrl(): string {
  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL.replace(/\/+$/, '');
  }
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:4000';
  }
  return 'http://localhost:4000';
}

export const API_BASE_URL = getDefaultApiBaseUrl();

/** Requests that take longer than this are treated as a network failure (and queued where relevant). */
const REQUEST_TIMEOUT_MS = 20_000;

export interface ApiErrorResponse {
  error: string;
  message?: string;
  details?: unknown;
}

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

/** True when the request never reached the server (offline, DNS, timeout, server down). */
export function isNetworkError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0;
}

export function errorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

// ─── Session expiry notifications ─────────────────────────────────────────────
type SessionListener = () => void;
const sessionExpiredListeners = new Set<SessionListener>();

/** Called when the refresh token is rejected and the user has to log in again. */
export function onSessionExpired(listener: SessionListener): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

// ─── Token refresh (single flight) ────────────────────────────────────────────
let refreshPromise: Promise<string | null> | null = null;

async function doRefresh(): Promise<string | null> {
  const refreshToken = await tokenStorage.getRefreshToken();
  if (!refreshToken) {
    await tokenStorage.clearTokens();
    sessionExpiredListeners.forEach((listener) => listener());
    return null;
  }

  let res: Response;
  try {
    res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    // Network problem: keep the tokens so the session survives going offline.
    return null;
  }

  if (!res.ok) {
    if (res.status === 401 || res.status === 400) {
      await tokenStorage.clearTokens();
      sessionExpiredListeners.forEach((listener) => listener());
    }
    return null;
  }

  try {
    const data = (await res.json()) as { accessToken: string; refreshToken: string };
    await tokenStorage.saveTokens(data.accessToken, data.refreshToken);
    return data.accessToken;
  } catch {
    return null;
  }
}

/**
 * Exchange the refresh token for a new access token. Concurrent callers share
 * one request. Returns null when refreshing was not possible.
 */
export function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = doRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

async function fetchWithTimeout(url: string, options: RequestInit): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    return await fetch(url, controller ? { ...options, signal: controller.signal } : options);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function apiClient<T>(
  endpoint: string,
  options: RequestInit = {},
  isRetry = false
): Promise<T> {
  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint}`;
  const accessToken = await tokenStorage.getAccessToken();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (accessToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(url, {
      ...options,
      headers,
    });
  } catch (err: unknown) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    const msg = aborted ? 'request timed out' : err instanceof Error ? err.message : 'Network connection failed';
    throw new ApiError(
      `Unable to reach the ResQTech server at ${API_BASE_URL} (${msg}). Check your connection.`,
      0
    );
  }

  // Handle Token Expiry & Automatic Refresh (401)
  if (
    response.status === 401 &&
    !isRetry &&
    !endpoint.includes('/api/auth/refresh') &&
    !endpoint.includes('/api/auth/otp/')
  ) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      const { Authorization: _drop, ...rest } = headers;
      return apiClient<T>(endpoint, { ...options, headers: rest }, true);
    }
  }

  const text = await response.text();
  let data: any = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!response.ok) {
    const errorMsg = data.message || data.error || `HTTP error ${response.status}`;
    throw new ApiError(errorMsg, response.status, data.details);
  }

  return data as T;
}
