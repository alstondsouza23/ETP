import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const ACCESS_TOKEN_KEY = 'resqtech_access_token';
const REFRESH_TOKEN_KEY = 'resqtech_refresh_token';

// Web memory/storage fallback because SecureStore is native iOS/Android
const isWeb = Platform.OS === 'web';
const webStorage = typeof window !== 'undefined' ? window.localStorage : null;

type TokenListener = (accessToken: string | null) => void;
const listeners = new Set<TokenListener>();

function notify(accessToken: string | null) {
  listeners.forEach((listener) => {
    try {
      listener(accessToken);
    } catch (err) {
      console.warn('Token listener failed', err);
    }
  });
}

export const tokenStorage = {
  async getAccessToken(): Promise<string | null> {
    try {
      if (isWeb) {
        return webStorage ? webStorage.getItem(ACCESS_TOKEN_KEY) : null;
      }
      return await SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
    } catch {
      return null;
    }
  },

  async getRefreshToken(): Promise<string | null> {
    try {
      if (isWeb) {
        return webStorage ? webStorage.getItem(REFRESH_TOKEN_KEY) : null;
      }
      return await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
    } catch {
      return null;
    }
  },

  async saveTokens(accessToken: string, refreshToken: string): Promise<void> {
    try {
      if (isWeb) {
        if (webStorage) {
          webStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
          webStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
        }
      } else {
        await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken);
        await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
      }
    } catch (err) {
      console.warn('Failed to persist tokens in SecureStore', err);
    }
    notify(accessToken);
  },

  async clearTokens(): Promise<void> {
    try {
      if (isWeb) {
        if (webStorage) {
          webStorage.removeItem(ACCESS_TOKEN_KEY);
          webStorage.removeItem(REFRESH_TOKEN_KEY);
        }
      } else {
        await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
        await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
      }
    } catch (err) {
      console.warn('Failed to clear tokens from SecureStore', err);
    }
    notify(null);
  },

  /** Subscribe to access-token changes (login, refresh, logout). Returns an unsubscribe function. */
  onChange(listener: TokenListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
