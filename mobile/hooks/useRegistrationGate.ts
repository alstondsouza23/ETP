import type { User } from '@/types/auth';

/**
 * Where a user must go before they can use the citizen screens, or null when they are
 * fully registered. Registry (panchayat) users have profile + household complete as soon
 * as they verify their OTP, so they go straight to the tabs.
 */
export function registrationRedirect(
  user: User | null
): '/auth/welcome' | '/auth/profile-setup' | '/auth/household-setup' | null {
  if (!user) return '/auth/welcome';
  if (!user.isProfileComplete) return '/auth/profile-setup';
  if (!user.isHouseholdComplete) return '/auth/household-setup';
  return null;
}
