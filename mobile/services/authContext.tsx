import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import {
  User,
  UserProfile,
  HouseholdRegistrationInput,
  OTPRequestResult,
  OTPVerificationResult,
} from '@/types/auth';
import { onSessionExpired } from '@/services/api';
import { authService } from '@/services/authService';
import { offlineQueue } from '@/services/offlineQueue';
import { readJson, removeKey, StorageKeys, writeJson } from '@/services/storage';
import { tokenStorage } from '@/services/tokenStorage';

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isRestoringSession: boolean;
  requestOTP: (phoneNumber: string) => Promise<OTPRequestResult>;
  verifyOTP: (phoneNumber: string, code: string) => Promise<OTPVerificationResult>;
  updateProfile: (profile: UserProfile) => Promise<User>;
  registerHousehold: (household: HouseholdRegistrationInput) => Promise<User>;
  signOut: () => Promise<void>;
  setUserDirectly: (user: User | null) => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(true);

  // Restore authenticated session from SecureStore on app launch
  useEffect(() => {
    let isMounted = true;

    async function restoreSession() {
      try {
        const token = await tokenStorage.getAccessToken();
        if (token) {
          const profile = await authService.getMe();
          if (isMounted && profile) {
            setUser(profile);
          } else if (isMounted && (await tokenStorage.getAccessToken())) {
            // Server unreachable but the session is still valid: start offline with the
            // last known account so SOS (queued / SMS) keeps working without a network.
            const cached = await readJson<User | null>(StorageKeys.cachedUser, null);
            if (isMounted && cached) setUserState(cached);
          }
        }
      } catch (err) {
        console.warn('Failed to restore user session', err);
      } finally {
        if (isMounted) {
          setIsRestoringSession(false);
        }
      }
    }

    restoreSession();

    return () => {
      isMounted = false;
    };
  }, []);

  // Refresh token rejected by the server: the user must log in again.
  useEffect(() => onSessionExpired(() => setUser(null)), []);

  /** Keep a copy of the account on the device for offline launches. */
  function setUser(next: User | null) {
    setUserState(next);
    if (next) {
      void writeJson(StorageKeys.cachedUser, next);
    } else {
      void removeKey(StorageKeys.cachedUser);
    }
  }

  const refreshUser = async (): Promise<void> => {
    try {
      const fresh = await authService.getMe();
      if (fresh) {
        setUser(fresh);
      }
    } catch (err) {
      console.warn('Failed to refresh user', err);
    }
  };

  const requestOTP = async (phoneNumber: string): Promise<OTPRequestResult> => {
    setIsLoading(true);
    try {
      return await authService.requestOTP(phoneNumber);
    } finally {
      setIsLoading(false);
    }
  };

  const verifyOTP = async (
    phoneNumber: string,
    code: string
  ): Promise<OTPVerificationResult> => {
    setIsLoading(true);
    try {
      const result = await authService.verifyOTP(phoneNumber, code);
      if (result.success && result.user) {
        setUser(result.user);
      }
      return result;
    } finally {
      setIsLoading(false);
    }
  };

  const updateProfile = async (profile: UserProfile): Promise<User> => {
    if (!user) throw new Error('No active citizen session found. Please log in.');
    setIsLoading(true);
    try {
      const updated = await authService.updateProfile(user.id, profile);
      setUser(updated);
      return updated;
    } finally {
      setIsLoading(false);
    }
  };

  const registerHousehold = async (household: HouseholdRegistrationInput): Promise<User> => {
    if (!user) throw new Error('No active citizen session found. Please log in.');
    setIsLoading(true);
    try {
      const updated = await authService.registerHousehold(user.id, household);
      setUser(updated);
      return updated;
    } finally {
      setIsLoading(false);
    }
  };

  const signOut = async (): Promise<void> => {
    setIsLoading(true);
    try {
      await authService.signOut();
      // Unsent SOS / safe reports belong to this account; never send them as someone else.
      await offlineQueue.clear();
      await Promise.all([
        removeKey(StorageKeys.acknowledgedEvacuations),
        removeKey(StorageKeys.alertsSeenAt),
      ]);
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  };

  const setUserDirectly = (newUser: User | null) => {
    setUser(newUser);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user && user.isProfileComplete && user.isHouseholdComplete),
        isLoading,
        isRestoringSession,
        requestOTP,
        verifyOTP,
        updateProfile,
        registerHousehold,
        signOut,
        setUserDirectly,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
