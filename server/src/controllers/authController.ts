import type { Request, Response } from 'express';
import { z } from 'zod';

import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { pool } from '../db/pool.js';
import { normalizePhone, plainStatus, type PersonState } from '../lib/domain.js';
import { badRequest, HttpError, unauthorized } from '../lib/errors.js';
import { citizenOf } from '../middleware/auth.js';
import { claimRegistryProfileOnLogin } from '../services/registryService.js';
import { getSmsProvider } from '../services/sms/providers.js';
import {
  generateAccessToken,
  generateNumericOtp,
  generateRefreshToken,
  hashString,
  verifyRefreshToken,
} from '../services/tokenService.js';
import { type DbUser, userRepository } from '../services/userRepository.js';

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_MS = 30 * 1000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const RequestOtpSchema = z.object({
  phoneNumber: z.string().min(10, 'Mobile number must be at least 10 digits'),
});

const VerifyOtpSchema = z.object({
  phoneNumber: z.string().min(10, 'Mobile number must be at least 10 digits'),
  code: z.string().trim().length(6, 'Verification code must be 6 digits'),
});

const UpdateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters'),
  age: z.number().int().min(1).max(125).optional(),
  dateOfBirth: z.string().optional(),
  gender: z.enum(['female', 'male', 'other', 'prefer_not_to_say']).optional(),
  preferredLanguage: z.string().default('English'),
  emergencyContact: z
    .object({
      name: z.string().trim().min(2, 'Emergency contact name is required'),
      phone: z.string().min(10, 'Emergency contact phone is required'),
      relation: z.string().optional(),
    })
    .optional(),
});

const RegisterHouseholdSchema = z.object({
  addressLine1: z.string().trim().min(3, 'Address line is required'),
  city: z.string().trim().min(2, 'City/Town is required'),
  district: z.string().trim().min(2, 'District is required'),
  state: z.string().trim().min(2, 'State is required'),
  pinCode: z.string().regex(/^\d{6}$/, 'PIN code must be exactly 6 digits'),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullish(),
  members: z
    .array(
      z.object({
        fullName: z.string().trim().min(2, 'Member name is required'),
        relationship: z.string().trim().min(1, 'Relationship is required'),
        age: z.number().int().min(0).max(125).optional(),
        hasSpecialNeeds: z.boolean().optional().default(false),
        vulnerabilities: z.array(z.string()).optional(),
        phone: z.string().optional(),
      }),
    )
    .min(1, 'Household must have at least one member'),
});

/** Shape consumed by the mobile app (types/auth.ts). */
async function formatUserResponse(user: DbUser) {
  const [profile, household] = await Promise.all([
    userRepository.findProfileByUserId(user.id),
    userRepository.findHouseholdByUserId(user.id),
  ]);
  const me = household?.members.find((m) => m.isMe);

  return {
    id: user.id,
    phoneNumber: user.phone_number,
    isExistingUser: user.is_profile_complete && user.is_household_complete,
    isProfileComplete: user.is_profile_complete,
    isHouseholdComplete: user.is_household_complete,
    personId: me?.id ?? null,
    registryState: (me?.state as PersonState | undefined) ?? null,
    registryStatusText: me ? plainStatus(me.state as PersonState) : null,
    profile: profile
      ? {
          fullName: profile.full_name,
          age: profile.age ?? undefined,
          dateOfBirth: profile.date_of_birth ?? undefined,
          gender: (profile.gender as 'female' | 'male' | 'other' | 'prefer_not_to_say' | null) ?? undefined,
          preferredLanguage: profile.preferred_language,
          emergencyContact: {
            name: profile.emergency_contact_name ?? '',
            phone: profile.emergency_contact_phone ?? '',
            relation: profile.emergency_contact_relation ?? undefined,
          },
        }
      : undefined,
    household: household
      ? {
          id: household.id,
          householdCode: household.householdCode,
          addressLine1: household.address,
          city: household.village ?? '',
          district: household.district ?? '',
          state: household.state ?? '',
          pinCode: household.pinCode ?? '',
          ward: household.ward ?? undefined,
          source: household.source,
          location: household.location,
          zones: household.zones,
          totalMembers: household.members.length,
          members: household.members.map((m) => ({
            id: m.id,
            fullName: m.fullName,
            relationship: m.relationship ?? '',
            age: m.age ?? undefined,
            hasSpecialNeeds: m.vulnerabilities.length > 0,
            vulnerabilities: m.vulnerabilities,
            state: m.state,
            isMe: m.isMe,
          })),
          isVerifiedByRescuers: household.verified,
          registeredAt: household.createdAt.toISOString(),
        }
      : undefined,
  };
}

async function issueTokens(user: DbUser) {
  const accessToken = generateAccessToken(user.id, user.phone_number);
  const { token: refreshToken, hash } = generateRefreshToken(user.id, user.phone_number);
  await userRepository.saveRefreshToken(user.id, hash, new Date(Date.now() + REFRESH_TTL_MS));
  return { accessToken, refreshToken };
}

async function currentUser(req: Request): Promise<DbUser> {
  const { userId } = citizenOf(req);
  const user = await userRepository.findUserById(userId);
  if (!user) throw unauthorized('User account not found. Please log in again.');
  return user;
}

export const authController = {
  async requestOtp(req: Request, res: Response): Promise<void> {
    const { phoneNumber } = RequestOtpSchema.parse(req.body);
    const phone = normalizePhone(phoneNumber);

    const latest = await userRepository.findLatestOtp(phone);
    if (latest && !latest.consumed) {
      const elapsed = Date.now() - latest.created_at.getTime();
      if (elapsed < OTP_RESEND_MS) {
        const waitSec = Math.ceil((OTP_RESEND_MS - elapsed) / 1000);
        throw new HttpError(429, `Please wait ${waitSec}s before requesting a new code.`);
      }
    }

    const otp = generateNumericOtp(6);
    await userRepository.saveOtp(phone, hashString(otp), new Date(Date.now() + OTP_TTL_MS));

    const smsResult = await getSmsProvider().sendOtp(phone, otp);
    if (!smsResult.success) {
      throw new HttpError(502, smsResult.error || 'Unable to deliver SMS verification code. Please try again.');
    }

    // Check whether an account or Person Registry record already exists for this phone.
    const { rows } = await pool.query<{
      in_registry: boolean;
      unclaimed_registry: boolean;
      has_account: boolean;
    }>(
      `SELECT
         EXISTS(SELECT 1 FROM persons WHERE phone = $1) AS in_registry,
         EXISTS(SELECT 1 FROM persons WHERE phone = $1 AND user_id IS NULL) AS unclaimed_registry,
         EXISTS(
           SELECT 1 FROM users
            WHERE phone_number = $1
              AND phone_verified = TRUE
              AND (is_profile_complete = TRUE OR is_household_complete = TRUE)
         ) AS has_account`,
      [phone],
    );
    const lookup = rows[0];

    res.json({
      success: true,
      message: 'Verification code generated and dispatched.',
      expiresInSeconds: OTP_TTL_MS / 1000,
      inRegistry: Boolean(lookup?.in_registry),
      hasUnclaimedRegistry: Boolean(lookup?.unclaimed_registry),
      hasExistingAccount: Boolean(lookup?.has_account),
      devMockOTP: env.nodeEnv !== 'production' && env.smsProvider === 'development' ? otp : undefined,
    });
  },

  async verifyOtp(req: Request, res: Response): Promise<void> {
    const parsed = VerifyOtpSchema.parse(req.body);
    const phone = normalizePhone(parsed.phoneNumber);
    const latest = await userRepository.findLatestOtp(phone);

    if (!latest) throw badRequest('No pending verification request found for this number. Please request a new code.');
    if (latest.consumed) throw badRequest('This verification code has already been used. Please request a new code.');
    if (new Date() > latest.expires_at) throw badRequest('This verification code has expired. Please request a new code.');
    if (latest.attempts >= 5) {
      await userRepository.markOtpConsumed(latest.id);
      throw new HttpError(429, 'Too many incorrect attempts. This code is invalidated. Please request a new code.');
    }
    if (hashString(parsed.code) !== latest.otp_hash) {
      await userRepository.incrementOtpAttempts(latest.id);
      throw badRequest('Incorrect verification code. Please try again.');
    }

    await userRepository.markOtpConsumed(latest.id);
    let user = await userRepository.upsertUserOnPhoneVerified(phone);
    const wasAlreadyComplete = user.is_profile_complete && user.is_household_complete;
    const claimedPersonId = await claimRegistryProfileOnLogin(pool, user.id, phone);
    if (claimedPersonId) user = (await userRepository.findUserById(user.id))!;

    const newlyClaimed = Boolean(claimedPersonId) && !wasAlreadyComplete;
    const onboardingStatus: 'COMPLETE' | 'CLAIMED_REGISTRY' | 'NEEDS_PROFILE' | 'NEEDS_HOUSEHOLD' = newlyClaimed
      ? 'CLAIMED_REGISTRY'
      : user.is_profile_complete && user.is_household_complete
        ? 'COMPLETE'
        : user.is_profile_complete
          ? 'NEEDS_HOUSEHOLD'
          : 'NEEDS_PROFILE';

    const tokens = await issueTokens(user);
    logger.info({ userId: user.id, claimed: Boolean(claimedPersonId), onboardingStatus }, 'Citizen authenticated');

    res.json({
      success: true,
      message: newlyClaimed
        ? 'Welcome! Your Person Registry profile has been linked to your account.'
        : claimedPersonId
          ? 'Welcome back. Your registry profile has been linked.'
          : 'Authentication successful',
      ...tokens,
      claimedFromRegistry: Boolean(claimedPersonId),
      newlyClaimed,
      onboardingStatus,
      user: await formatUserResponse(user),
    });
  },

  async getMe(req: Request, res: Response): Promise<void> {
    const user = await currentUser(req);
    res.json({ success: true, user: await formatUserResponse(user) });
  },

  async updateProfile(req: Request, res: Response): Promise<void> {
    const user = await currentUser(req);
    const p = UpdateProfileSchema.parse(req.body);
    await userRepository.upsertProfile(user.id, {
      fullName: p.fullName,
      age: p.age,
      dateOfBirth: p.dateOfBirth,
      gender: p.gender,
      preferredLanguage: p.preferredLanguage,
      emergencyContactName: p.emergencyContact?.name,
      emergencyContactPhone: p.emergencyContact?.phone,
      emergencyContactRelation: p.emergencyContact?.relation,
    });
    const updated = (await userRepository.findUserById(user.id))!;
    res.json({ success: true, message: 'Profile updated successfully', user: await formatUserResponse(updated) });
  },

  async registerHousehold(req: Request, res: Response): Promise<void> {
    const user = await currentUser(req);
    const data = RegisterHouseholdSchema.parse(req.body);
    await userRepository.registerHousehold(user.id, user.phone_number, data);
    const updated = (await userRepository.findUserById(user.id))!;
    res.json({
      success: true,
      message: 'Household registered into Person Registry (self-reported)',
      user: await formatUserResponse(updated),
    });
  },

  async refreshToken(req: Request, res: Response): Promise<void> {
    const refreshToken = req.body?.refreshToken;
    if (!refreshToken || typeof refreshToken !== 'string') throw badRequest('Refresh token is required.');

    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch {
      throw unauthorized('Invalid or expired refresh token.');
    }
    const hash = hashString(refreshToken);
    const record = await userRepository.findValidRefreshToken(hash);
    if (!record) throw unauthorized('Refresh token revoked or expired.');
    await userRepository.revokeRefreshToken(hash);

    const user = await userRepository.findUserById(decoded.userId);
    if (!user) throw unauthorized('User not found.');
    res.json({ success: true, ...(await issueTokens(user)) });
  },

  async logout(req: Request, res: Response): Promise<void> {
    const refreshToken = req.body?.refreshToken;
    if (refreshToken && typeof refreshToken === 'string') {
      await userRepository.revokeRefreshToken(hashString(refreshToken));
    }
    if (req.auth?.kind === 'citizen') {
      await userRepository.revokeAllUserRefreshTokens(req.auth.userId);
    }
    res.json({ success: true, message: 'Session invalidated and logged out successfully.' });
  },
};
