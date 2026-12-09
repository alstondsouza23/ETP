import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';

import { pool } from '../db/pool.js';
import { unauthorized } from '../lib/errors.js';
import { requireStaff, staffOf } from '../middleware/auth.js';
import { generateStaffToken, type StaffRole } from '../services/tokenService.js';

export const staffRouter = Router();

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const LoginSchema = z.object({
  username: z.string().trim().min(1).max(50),
  password: z.string().min(1).max(200),
});

staffRouter.post('/login', async (req, res) => {
  const { username, password } = LoginSchema.parse(req.body);
  const { rows } = await pool.query<{
    id: string;
    username: string;
    password_hash: string;
    full_name: string;
    role: StaffRole;
    team_id: string | null;
    shelter_id: string | null;
    active: boolean;
  }>(
    `SELECT id, username, password_hash, full_name, role, team_id, shelter_id, active
       FROM staff_users WHERE lower(username) = lower($1)`,
    [username],
  );
  const staff = rows[0];
  // Compare against a dummy hash for unknown users so timing does not leak usernames.
  const ok = await bcrypt.compare(password, staff?.password_hash ?? DUMMY_HASH);
  if (!staff || !ok || !staff.active) throw unauthorized('Invalid username or password');

  const payload = {
    staffId: staff.id,
    username: staff.username,
    role: staff.role,
    name: staff.full_name,
    teamId: staff.team_id,
    shelterId: staff.shelter_id,
  };
  res.json({ success: true, token: generateStaffToken(payload), staff: payload });
});

staffRouter.get('/me', requireStaff(), (req, res) => {
  const s = staffOf(req);
  res.json({
    success: true,
    staff: { staffId: s.staffId, username: s.username, role: s.role, name: s.name, teamId: s.teamId, shelterId: s.shelterId },
  });
});
