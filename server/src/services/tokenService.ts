import crypto from 'node:crypto';

import jwt from 'jsonwebtoken';

import { env } from '../config/env.js';

export type StaffRole = 'ADMIN' | 'RESCUE' | 'SHELTER';

export interface TokenPayload {
  userId: string;
  phoneNumber: string;
  type: 'access' | 'refresh';
}

export interface StaffTokenPayload {
  type: 'staff';
  staffId: string;
  username: string;
  role: StaffRole;
  name: string;
  teamId: string | null;
  shelterId: string | null;
}

export function generateNumericOtp(length = 6): string {
  const min = 10 ** (length - 1);
  const max = 10 ** length - 1;
  return crypto.randomInt(min, max + 1).toString();
}

export function hashString(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateAccessToken(userId: string, phoneNumber: string): string {
  const payload: TokenPayload = { userId, phoneNumber, type: 'access' };
  return jwt.sign(payload, env.jwtAccessSecret, {
    expiresIn: env.jwtAccessExpiration as jwt.SignOptions['expiresIn'],
  });
}

export function generateRefreshToken(userId: string, phoneNumber: string): { token: string; hash: string } {
  const nonce = crypto.randomBytes(32).toString('hex');
  const token = jwt.sign({ userId, phoneNumber, type: 'refresh', nonce }, env.jwtRefreshSecret, {
    expiresIn: env.jwtRefreshExpiration as jwt.SignOptions['expiresIn'],
  });
  return { token, hash: hashString(token) };
}

export function verifyAccessToken(token: string): TokenPayload {
  const decoded = jwt.verify(token, env.jwtAccessSecret) as TokenPayload;
  if (decoded.type !== 'access') throw new Error('Invalid token type');
  return decoded;
}

export function verifyRefreshToken(token: string): TokenPayload {
  const decoded = jwt.verify(token, env.jwtRefreshSecret) as TokenPayload;
  if (decoded.type !== 'refresh') throw new Error('Invalid token type');
  return decoded;
}

export function generateStaffToken(payload: Omit<StaffTokenPayload, 'type'>): string {
  return jwt.sign({ ...payload, type: 'staff' }, env.jwtAccessSecret, {
    expiresIn: env.staffJwtExpiration as jwt.SignOptions['expiresIn'],
  });
}

export function verifyStaffToken(token: string): StaffTokenPayload {
  const decoded = jwt.verify(token, env.jwtAccessSecret) as StaffTokenPayload;
  if (decoded.type !== 'staff') throw new Error('Invalid token type');
  return decoded;
}

/** Decode either kind of access token. Returns null when invalid. */
export function decodeAnyAccessToken(
  token: string,
): { kind: 'citizen'; payload: TokenPayload } | { kind: 'staff'; payload: StaffTokenPayload } | null {
  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret) as { type?: string };
    if (decoded.type === 'access') return { kind: 'citizen', payload: decoded as TokenPayload };
    if (decoded.type === 'staff') return { kind: 'staff', payload: decoded as StaffTokenPayload };
    return null;
  } catch {
    return null;
  }
}
