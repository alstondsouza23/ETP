/**
 * ResQTech — Real Backend Authentication & Registration Service
 *
 * Connects to the Express & PostgreSQL backend.
 * Manages JWT tokens via Expo SecureStore and handles real OTP verification.
 */

import {
  User,
  UserProfile,
  HouseholdRegistrationInput,
  OnboardingStatus,
  OTPRequestResult,
  OTPVerificationResult,
} from '@/types/auth';
import { apiClient, ApiError } from './api';
import { tokenStorage } from './tokenStorage';

function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.startsWith('91') && digits.length === 12) {
    return `+${digits}`;
  }
  return `+91${digits.slice(-10)}`;
}

function isValidUser(u: unknown): u is User {
  return Boolean(
    u &&
      typeof u === 'object' &&
      typeof (u as User).id === 'string' &&
      typeof (u as User).phoneNumber === 'string'
  );
}

export const authService = {
  /**
   * Request an OTP for a given mobile number from the backend.
   */
  async requestOTP(phoneNumber: string): Promise<OTPRequestResult> {
    const cleanPhone = normalizePhone(phoneNumber);

    try {
      const data = await apiClient<{
        success: boolean;
        message: string;
        expiresInSeconds: number;
        devMockOTP?: string;
        inRegistry?: boolean;
        hasUnclaimedRegistry?: boolean;
        hasExistingAccount?: boolean;
      }>('/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phoneNumber: cleanPhone }),
      });

      if (!data || !data.success) {
        return {
          success: false,
          message: data?.message || 'Unable to request verification code',
          expiresInSeconds: 0,
        };
      }

      return {
        success: true,
        message: data.message,
        expiresInSeconds: data.expiresInSeconds,
        devMockOTP: data.devMockOTP,
        inRegistry: Boolean(data.inRegistry),
        hasUnclaimedRegistry: Boolean(data.hasUnclaimedRegistry),
        hasExistingAccount: Boolean(data.hasExistingAccount),
      };
    } catch (err: unknown) {
      const message = err instanceof ApiError ? err.message : 'Unable to request verification code';
      const statusCode = err instanceof ApiError ? err.status : undefined;
      return {
        success: false,
        message,
        statusCode,
        expiresInSeconds: 0,
      };
    }
  },

  /**
   * Verify the 6-digit OTP code against the backend and persist JWT tokens in SecureStore.
   */
  async verifyOTP(phoneNumber: string, code: string): Promise<OTPVerificationResult> {
    const cleanPhone = normalizePhone(phoneNumber);
    const cleanCode = code.trim();

    try {
      const data = await apiClient<{
        success: boolean;
        message: string;
        accessToken: string;
        refreshToken: string;
        claimedFromRegistry?: boolean;
        newlyClaimed?: boolean;
        onboardingStatus?: OnboardingStatus;
        user: User;
      }>('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phoneNumber: cleanPhone,
          code: cleanCode,
        }),
      });

      if (!data?.success || !data.accessToken || !data.refreshToken || !isValidUser(data.user)) {
        return {
          success: false,
          message: 'Server returned an incomplete authentication response. Please try again.',
        };
      }

      // Persist access and refresh tokens in SecureStore
      await tokenStorage.saveTokens(data.accessToken, data.refreshToken);

      return {
        success: true,
        message: data.message,
        user: data.user,
        claimedFromRegistry: Boolean(data.claimedFromRegistry),
        newlyClaimed: Boolean(data.newlyClaimed),
        onboardingStatus: data.onboardingStatus,
      };
    } catch (err: unknown) {
      const message = err instanceof ApiError ? err.message : 'Failed to verify code';
      const statusCode = err instanceof ApiError ? err.status : undefined;
      return {
        success: false,
        message,
        statusCode,
      };
    }
  },

  /**
   * Retrieve the current authenticated citizen profile from backend
   */
  async getMe(): Promise<User | null> {
    const token = await tokenStorage.getAccessToken();
    if (!token) return null;

    try {
      const data = await apiClient<{ success: boolean; user: User }>('/api/auth/me');
      return isValidUser(data?.user) ? data.user : null;
    } catch {
      return null;
    }
  },

  /**
   * Save or update personal profile during onboarding or profile editing.
   */
  async updateProfile(_userId: string, profile: UserProfile): Promise<User> {
    const contact = profile.emergencyContact;
    const hasContact = Boolean(contact && contact.name.trim() && contact.phone.trim());
    const data = await apiClient<{ success: boolean; user: User }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify({
        fullName: profile.fullName,
        age: profile.age,
        dateOfBirth: profile.dateOfBirth,
        gender: profile.gender,
        preferredLanguage: profile.preferredLanguage,
        // Optional: registry users may not have one.
        emergencyContact:
          hasContact && contact
            ? { name: contact.name, phone: contact.phone, relation: contact.relation }
            : undefined,
      }),
    });

    return data.user;
  },

  /**
   * Register household details into Person Registry backend database.
   */
  async registerHousehold(_userId: string, household: HouseholdRegistrationInput): Promise<User> {
    const data = await apiClient<{ success: boolean; user: User }>('/api/auth/household', {
      method: 'POST',
      body: JSON.stringify({
        addressLine1: household.addressLine1,
        city: household.city,
        district: household.district,
        state: household.state,
        pinCode: household.pinCode,
        location: household.location ? { lat: household.location.lat, lng: household.location.lng } : undefined,
        members: household.members.map((m) => ({
          fullName: m.fullName,
          relationship: m.relationship,
          age: m.age,
          hasSpecialNeeds: Boolean(m.vulnerabilities && m.vulnerabilities.length > 0),
          vulnerabilities: m.vulnerabilities ?? [],
          phone: m.phone || undefined,
        })),
      }),
    });

    return data.user;
  },

  /**
   * Sign out current user, revoke tokens on backend, and clear SecureStore.
   */
  async signOut(): Promise<void> {
    const refreshToken = await tokenStorage.getRefreshToken();
    try {
      if (refreshToken) {
        await apiClient('/api/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken }),
        });
      }
    } catch {
      // Proceed to clear local tokens even if network fails
    } finally {
      await tokenStorage.clearTokens();
    }
  },
};
