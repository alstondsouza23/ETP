import crypto from 'node:crypto';

import { pool, withTransaction } from '../db/pool.js';
import { normalizePhone } from '../lib/domain.js';

export interface DbUser {
  id: string;
  phone_number: string;
  phone_verified: boolean;
  is_profile_complete: boolean;
  is_household_complete: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface DbUserProfile {
  user_id: string;
  full_name: string;
  age: number | null;
  date_of_birth: string | null;
  gender: string | null;
  preferred_language: string;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  emergency_contact_relation: string | null;
}

export interface HouseholdView {
  id: string;
  householdCode: string;
  address: string;
  village: string | null;
  district: string | null;
  state: string | null;
  pinCode: string | null;
  ward: string | null;
  source: string;
  verified: boolean;
  location: { lat: number; lng: number } | null;
  createdAt: Date;
  zones: Array<{ id: string; name: string; hazardType: string }>;
  members: Array<{
    id: string;
    fullName: string;
    relationship: string | null;
    age: number | null;
    gender: string | null;
    phone: string | null;
    vulnerabilities: string[];
    state: string;
    isMe: boolean;
  }>;
}

const USER_COLUMNS =
  'id, phone_number, phone_verified, is_profile_complete, is_household_complete, created_at, updated_at';

export interface RegisterHouseholdInput {
  addressLine1: string;
  city: string;
  district: string;
  state: string;
  pinCode: string;
  location?: { lat: number; lng: number } | null;
  members: Array<{
    fullName: string;
    relationship: string;
    age?: number;
    hasSpecialNeeds?: boolean;
    vulnerabilities?: string[];
    phone?: string;
  }>;
}

export const userRepository = {
  // --------------------------------------------------------------------------
  // OTP
  // --------------------------------------------------------------------------
  async saveOtp(phoneNumber: string, otpHash: string, expiresAt: Date): Promise<string> {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO otp_verifications (phone_number, otp_hash, expires_at) VALUES ($1, $2, $3) RETURNING id`,
      [phoneNumber, otpHash, expiresAt],
    );
    return res.rows[0]!.id;
  },

  async findLatestOtp(phoneNumber: string) {
    const res = await pool.query<{
      id: string;
      otp_hash: string;
      expires_at: Date;
      consumed: boolean;
      attempts: number;
      created_at: Date;
    }>(
      `SELECT id, otp_hash, expires_at, consumed, attempts, created_at
         FROM otp_verifications WHERE phone_number = $1
        ORDER BY created_at DESC LIMIT 1`,
      [phoneNumber],
    );
    return res.rows[0] ?? null;
  },

  async incrementOtpAttempts(otpId: string): Promise<void> {
    await pool.query('UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = $1', [otpId]);
  },

  async markOtpConsumed(otpId: string): Promise<void> {
    await pool.query('UPDATE otp_verifications SET consumed = TRUE WHERE id = $1', [otpId]);
  },

  // --------------------------------------------------------------------------
  // Users and profiles
  // --------------------------------------------------------------------------
  async findUserById(userId: string): Promise<DbUser | null> {
    const res = await pool.query<DbUser>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [userId]);
    return res.rows[0] ?? null;
  },

  async upsertUserOnPhoneVerified(phoneNumber: string): Promise<DbUser> {
    const res = await pool.query<DbUser>(
      `INSERT INTO users (phone_number, phone_verified) VALUES ($1, TRUE)
       ON CONFLICT (phone_number) DO UPDATE SET phone_verified = TRUE, updated_at = NOW()
       RETURNING ${USER_COLUMNS}`,
      [phoneNumber],
    );
    // OTP proves ownership of this phone: family links naming it become verified.
    await pool.query(
      'UPDATE family_links SET verified_at = NOW() WHERE relative_phone = $1 AND verified_at IS NULL',
      [phoneNumber],
    );
    return res.rows[0]!;
  },

  async findProfileByUserId(userId: string): Promise<DbUserProfile | null> {
    const res = await pool.query<DbUserProfile>(
      `SELECT user_id, full_name, age, to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth, gender,
              preferred_language, emergency_contact_name, emergency_contact_phone, emergency_contact_relation
         FROM user_profiles WHERE user_id = $1`,
      [userId],
    );
    return res.rows[0] ?? null;
  },

  async upsertProfile(
    userId: string,
    profile: {
      fullName: string;
      age?: number;
      dateOfBirth?: string;
      gender?: string;
      preferredLanguage: string;
      emergencyContactName?: string;
      emergencyContactPhone?: string;
      emergencyContactRelation?: string;
    },
  ): Promise<void> {
    const ecPhone = profile.emergencyContactPhone ? normalizePhone(profile.emergencyContactPhone) : null;
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO user_profiles (user_id, full_name, age, date_of_birth, gender, preferred_language,
                                    emergency_contact_name, emergency_contact_phone, emergency_contact_relation)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (user_id) DO UPDATE SET
           full_name = EXCLUDED.full_name, age = EXCLUDED.age, date_of_birth = EXCLUDED.date_of_birth,
           gender = EXCLUDED.gender, preferred_language = EXCLUDED.preferred_language,
           emergency_contact_name = EXCLUDED.emergency_contact_name,
           emergency_contact_phone = EXCLUDED.emergency_contact_phone,
           emergency_contact_relation = EXCLUDED.emergency_contact_relation,
           updated_at = NOW()`,
        [
          userId,
          profile.fullName,
          profile.age ?? null,
          profile.dateOfBirth || null,
          profile.gender ?? null,
          profile.preferredLanguage,
          profile.emergencyContactName ?? null,
          ecPhone,
          profile.emergencyContactRelation ?? null,
        ],
      );
      await client.query('UPDATE users SET is_profile_complete = TRUE, updated_at = NOW() WHERE id = $1', [userId]);

      const { rows } = await client.query<{ id: string }>('SELECT id FROM persons WHERE user_id = $1', [userId]);
      const personId = rows[0]?.id;
      if (personId) {
        await client.query(
          `UPDATE persons SET full_name = $2, age = COALESCE($3, age), gender = COALESCE($4, gender), updated_at = NOW()
            WHERE id = $1`,
          [personId, profile.fullName, profile.age ?? null, profile.gender ?? null],
        );
        if (ecPhone) await addEmergencyContactLink(client, personId, ecPhone, profile.emergencyContactRelation, userId);
      }
    });
  },

  // --------------------------------------------------------------------------
  // Household (Person Registry)
  // --------------------------------------------------------------------------
  async findHouseholdByUserId(userId: string): Promise<HouseholdView | null> {
    const { rows } = await pool.query<{
      id: string;
      household_code: string;
      address: string;
      village: string | null;
      district: string | null;
      state: string | null;
      pin_code: string | null;
      ward: string | null;
      source: string;
      verified: boolean;
      lat: number | null;
      lng: number | null;
      created_at: Date;
    }>(
      `SELECT h.id, h.household_code, h.address, h.village, h.district, h.state, h.pin_code, h.ward,
              h.source, h.verified, ST_Y(h.geom) AS lat, ST_X(h.geom) AS lng, h.created_at
         FROM households h
        WHERE h.id = COALESCE((SELECT household_id FROM persons WHERE user_id = $1),
                              (SELECT id FROM households WHERE primary_user_id = $1 ORDER BY created_at LIMIT 1))`,
      [userId],
    );
    const h = rows[0];
    if (!h) return null;

    const { rows: members } = await pool.query<{
      id: string;
      full_name: string;
      relationship: string | null;
      age: number | null;
      gender: string | null;
      phone: string | null;
      vulnerabilities: string[];
      state: string;
      user_id: string | null;
    }>(
      `SELECT id, full_name, relationship, age, gender, phone, vulnerabilities, state, user_id
         FROM persons WHERE household_id = $1 ORDER BY (user_id = $2) DESC NULLS LAST, created_at`,
      [h.id, userId],
    );
    const { rows: zones } = await pool.query<{ id: string; name: string; hazard_type: string }>(
      `SELECT z.id, z.name, z.hazard_type FROM household_zones hz JOIN zones z ON z.id = hz.zone_id
        WHERE hz.household_id = $1 ORDER BY z.name`,
      [h.id],
    );

    return {
      id: h.id,
      householdCode: h.household_code,
      address: h.address,
      village: h.village,
      district: h.district,
      state: h.state,
      pinCode: h.pin_code,
      ward: h.ward,
      source: h.source,
      verified: h.verified,
      location: h.lat != null && h.lng != null ? { lat: h.lat, lng: h.lng } : null,
      createdAt: h.created_at,
      zones: zones.map((z) => ({ id: z.id, name: z.name, hazardType: z.hazard_type })),
      members: members.map((m) => ({
        id: m.id,
        fullName: m.full_name,
        relationship: m.relationship,
        age: m.age,
        gender: m.gender,
        phone: m.phone,
        vulnerabilities: m.vulnerabilities,
        state: m.state,
        isMe: m.user_id === userId,
      })),
    };
  },

  async findPersonIdByUserId(userId: string): Promise<string | null> {
    const { rows } = await pool.query<{ id: string }>('SELECT id FROM persons WHERE user_id = $1', [userId]);
    return rows[0]?.id ?? null;
  },

  /**
   * Self-registration for citizens who are not in the panchayat list. If the
   * user already belongs to a household, missing members are added (and a
   * self-reported household's address is updated).
   */
  async registerHousehold(userId: string, phone: string, data: RegisterHouseholdInput): Promise<void> {
    await withTransaction(async (client) => {
      const { rows: existing } = await client.query<{ household_id: string; source: string }>(
        `SELECT p.household_id, h.source FROM persons p JOIN households h ON h.id = p.household_id WHERE p.user_id = $1`,
        [userId],
      );
      let householdId = existing[0]?.household_id;
      const lng = data.location?.lng ?? null;
      const lat = data.location?.lat ?? null;

      if (!householdId) {
        const code = `SR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO households (household_code, address, village, district, state, pin_code, geom, source, primary_user_id, verified)
           VALUES ($1, $2, $3, $4, $5, $6,
                   CASE WHEN $7::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($7::float8, $8::float8), 4326) END,
                   'SELF_REPORTED', $9, FALSE)
           RETURNING id`,
          [code, data.addressLine1, data.city, data.district, data.state, data.pinCode, lng, lat, userId],
        );
        householdId = rows[0]!.id;
      } else if (existing[0]?.source === 'SELF_REPORTED') {
        await client.query(
          `UPDATE households SET address = $2, village = $3, district = $4, state = $5, pin_code = $6,
                  geom = COALESCE(CASE WHEN $7::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($7::float8, $8::float8), 4326) END, geom),
                  updated_at = NOW()
            WHERE id = $1`,
          [householdId, data.addressLine1, data.city, data.district, data.state, data.pinCode, lng, lat],
        );
      }

      const { rows: alreadyLinked } = await client.query('SELECT 1 FROM persons WHERE user_id = $1', [userId]);
      let selfLinked = alreadyLinked.length > 0;

      for (const m of data.members) {
        const isSelf = m.relationship.trim().toLowerCase() === 'self';
        const vulns = m.vulnerabilities?.length ? m.vulnerabilities : m.hasSpecialNeeds ? ['DISABILITY'] : [];
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO persons (household_id, full_name, age, relationship, vulnerabilities, phone)
           VALUES ($1, $2, $3, $4, $5::text[], $6)
           ON CONFLICT (household_id, lower(full_name)) DO UPDATE SET
             age = COALESCE(EXCLUDED.age, persons.age),
             relationship = EXCLUDED.relationship,
             vulnerabilities = CASE WHEN cardinality(EXCLUDED.vulnerabilities) > 0 THEN EXCLUDED.vulnerabilities ELSE persons.vulnerabilities END,
             phone = COALESCE(EXCLUDED.phone, persons.phone),
             updated_at = NOW()
           RETURNING id`,
          [householdId, m.fullName, m.age ?? null, m.relationship, vulns, isSelf ? phone : m.phone ? normalizePhone(m.phone) : null],
        );
        if (isSelf && !selfLinked) {
          await client.query('UPDATE persons SET user_id = $1, onboarded = TRUE WHERE id = $2', [userId, rows[0]!.id]);
          selfLinked = true;
        }
      }

      // Make sure the account is linked to someone in the household.
      if (!selfLinked) {
        await client.query(
          `UPDATE persons SET user_id = $1, onboarded = TRUE
            WHERE id = (SELECT id FROM persons WHERE household_id = $2 AND user_id IS NULL ORDER BY created_at LIMIT 1)`,
          [userId, householdId],
        );
      }

      // Household members can see each other's status.
      await client.query(
        `INSERT INTO family_links (person_id, relative_phone, relation, added_by_user_id, verified_at)
         SELECT p.id, $2, 'Household', $1, NOW() FROM persons p
          WHERE p.household_id = $3 AND (p.user_id IS NULL OR p.user_id <> $1)
         ON CONFLICT (person_id, relative_phone) DO NOTHING`,
        [userId, phone, householdId],
      );

      await client.query('UPDATE users SET is_household_complete = TRUE, updated_at = NOW() WHERE id = $1', [userId]);

      // Emergency contact from the profile gets (unverified) family access.
      const { rows: prof } = await client.query<{ phone: string | null; relation: string | null }>(
        'SELECT emergency_contact_phone AS phone, emergency_contact_relation AS relation FROM user_profiles WHERE user_id = $1',
        [userId],
      );
      const { rows: me } = await client.query<{ id: string }>('SELECT id FROM persons WHERE user_id = $1', [userId]);
      if (prof[0]?.phone && me[0]) {
        await addEmergencyContactLink(client, me[0].id, prof[0].phone, prof[0].relation, userId);
      }
    });
  },

  // --------------------------------------------------------------------------
  // Refresh tokens
  // --------------------------------------------------------------------------
  async saveRefreshToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await pool.query('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)', [
      userId,
      tokenHash,
      expiresAt,
    ]);
  },

  async findValidRefreshToken(tokenHash: string): Promise<{ id: string; user_id: string } | null> {
    const res = await pool.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM refresh_tokens WHERE token_hash = $1 AND revoked = FALSE AND expires_at > NOW()`,
      [tokenHash],
    );
    return res.rows[0] ?? null;
  },

  async revokeRefreshToken(tokenHash: string): Promise<void> {
    await pool.query('UPDATE refresh_tokens SET revoked = TRUE WHERE token_hash = $1', [tokenHash]);
  },

  async revokeAllUserRefreshTokens(userId: string): Promise<void> {
    await pool.query('UPDATE refresh_tokens SET revoked = TRUE WHERE user_id = $1', [userId]);
  },
};

async function addEmergencyContactLink(
  client: { query: typeof pool.query },
  personId: string,
  phone: string,
  relation: string | null | undefined,
  userId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO family_links (person_id, relative_phone, relation, added_by_user_id, verified_at)
     VALUES ($1, $2::varchar, $3, $4,
             (SELECT CASE WHEN phone_verified THEN NOW() END FROM users WHERE phone_number = $2::varchar))
     ON CONFLICT (person_id, relative_phone) DO NOTHING`,
    [personId, phone, relation ? `Emergency contact (${relation})` : 'Emergency contact', userId],
  );
}
