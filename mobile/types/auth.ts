/**
 * ResQTech — Authentication & User Registration Types
 * Mirrors formatUserResponse() in server/src/controllers/authController.ts.
 */

import type { HazardType, LatLng, PersonState, Vulnerability } from './citizen';

export type Gender = 'female' | 'male' | 'other' | 'prefer_not_to_say';

export interface EmergencyContact {
  name: string;
  phone: string;
  relation?: string;
}

export interface UserProfile {
  fullName: string;
  age?: number;
  dateOfBirth?: string;
  gender?: Gender;
  preferredLanguage: string;
  /** Optional since the panchayat registry may not have one. */
  emergencyContact?: EmergencyContact;
}

export interface HouseholdMember {
  id: string;
  fullName: string;
  relationship: string;
  age?: number;
  hasSpecialNeeds?: boolean;
  vulnerabilities?: string[];
  phone?: string;
  /** Registry state (present for members returned by the server). */
  state?: PersonState;
  /** True for the registry record linked to this account. */
  isMe?: boolean;
}

export type HouseholdSource = 'PANCHAYAT' | 'SELF_REPORTED';

export interface HouseholdZone {
  id: string;
  name: string;
  hazardType: HazardType | string;
}

export interface HouseholdRegistration {
  id?: string;
  householdCode?: string;
  addressLine1: string;
  city: string;
  district: string;
  state: string;
  pinCode: string;
  ward?: string;
  source?: HouseholdSource;
  location?: LatLng | null;
  zones?: HouseholdZone[];
  totalMembers: number;
  members: HouseholdMember[];
  /** Person Registry verification state */
  isVerifiedByRescuers: boolean;
  registeredAt: string;
}

/** Body for POST /api/auth/household */
export interface HouseholdMemberInput {
  fullName: string;
  relationship: string;
  age?: number;
  vulnerabilities?: Vulnerability[] | string[];
  phone?: string;
}

export interface HouseholdRegistrationInput {
  addressLine1: string;
  city: string;
  district: string;
  state: string;
  pinCode: string;
  location?: LatLng | null;
  members: HouseholdMemberInput[];
}

export interface User {
  id: string;
  phoneNumber: string;
  isExistingUser: boolean;
  isProfileComplete: boolean;
  isHouseholdComplete: boolean;
  /** Registry person record linked to this account (null until registered). */
  personId: string | null;
  registryState: PersonState | null;
  registryStatusText: string | null;
  profile?: UserProfile;
  household?: HouseholdRegistration;
}

export type AuthMode = 'login' | 'signup';
export type OnboardingStatus = 'COMPLETE' | 'CLAIMED_REGISTRY' | 'NEEDS_PROFILE' | 'NEEDS_HOUSEHOLD';

export interface OTPRequestResult {
  success: boolean;
  message: string;
  /** In development, this gives testers the mock OTP code */
  devMockOTP?: string;
  /** The number already exists in the panchayat registry. */
  inRegistry?: boolean;
  /** An unclaimed Person Registry entry exists for this phone number. */
  hasUnclaimedRegistry?: boolean;
  /** A verified user account with profile/household already exists. */
  hasExistingAccount?: boolean;
  /** HTTP status code on failure (e.g. 429 rate-limited, 0 network failure) */
  statusCode?: number;
  expiresInSeconds: number;
}

export interface OTPVerificationResult {
  success: boolean;
  message?: string;
  user?: User;
  /** The account is linked to a panchayat registry record. */
  claimedFromRegistry?: boolean;
  /** True only when an unclaimed registry record was newly linked during this OTP verification. */
  newlyClaimed?: boolean;
  /** Server-determined onboarding state for this user. */
  onboardingStatus?: OnboardingStatus;
  /** HTTP status code on failure */
  statusCode?: number;
}
