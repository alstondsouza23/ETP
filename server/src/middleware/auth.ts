import crypto from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { decodeAnyAccessToken, type StaffRole, type StaffTokenPayload } from '../services/tokenService.js';

export type AuthContext =
  | { kind: 'citizen'; userId: string; phone: string }
  | { kind: 'staff'; staff: StaffTokenPayload }
  | { kind: 'gateway' };

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Populate req.auth from a Bearer token or a gateway key. Never rejects. */
export function parseAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const decoded = decodeAnyAccessToken(header.slice(7).trim());
    if (decoded?.kind === 'citizen') {
      req.auth = { kind: 'citizen', userId: decoded.payload.userId, phone: decoded.payload.phoneNumber };
    } else if (decoded?.kind === 'staff') {
      req.auth = { kind: 'staff', staff: decoded.payload };
    }
  }
  const gatewayKey = req.headers['x-gateway-key'];
  if (!req.auth && typeof gatewayKey === 'string' && safeEqual(gatewayKey, env.gatewayApiKey)) {
    req.auth = { kind: 'gateway' };
  }
  next();
}

export function requireCitizen(req: Request, _res: Response, next: NextFunction): void {
  if (req.auth?.kind !== 'citizen') {
    next(unauthorized('Citizen login required'));
    return;
  }
  next();
}

/** Staff only. With no roles listed, any staff role is accepted. */
export function requireStaff(...roles: StaffRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.auth?.kind !== 'staff') {
      next(unauthorized('Staff login required'));
      return;
    }
    if (roles.length && !roles.includes(req.auth.staff.role)) {
      next(forbidden(`Requires role: ${roles.join(' or ')}`));
      return;
    }
    next();
  };
}

/** Any authenticated caller (citizen, staff or gateway). */
export function requireAny(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(unauthorized());
    return;
  }
  next();
}

export function staffOf(req: Request): StaffTokenPayload {
  if (req.auth?.kind !== 'staff') throw unauthorized('Staff login required');
  return req.auth.staff;
}

export function citizenOf(req: Request): { userId: string; phone: string } {
  if (req.auth?.kind !== 'citizen') throw unauthorized('Citizen login required');
  return { userId: req.auth.userId, phone: req.auth.phone };
}

/** Human-readable actor label stored on events. */
export function actorLabel(req: Request): string {
  const a = req.auth;
  if (!a) return 'anonymous';
  if (a.kind === 'staff') return `${a.staff.role.toLowerCase()}:${a.staff.username}`;
  if (a.kind === 'citizen') return `citizen:${a.phone}`;
  return 'gateway';
}

/** The registry person linked to the logged-in citizen, if any. */
export async function citizenPersonId(userId: string): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM persons WHERE user_id = $1', [userId]);
  return rows[0]?.id ?? null;
}
