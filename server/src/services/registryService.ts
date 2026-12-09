import { parse } from 'csv-parse/sync';
import type { PoolClient } from 'pg';

import { type Db, pool, withTransaction } from '../db/pool.js';
import { badRequest } from '../lib/errors.js';
import { normalizePhone } from '../lib/domain.js';

const VULNERABILITY_ALIASES: Record<string, string> = {
  SENIOR: 'ELDERLY',
  OLD: 'ELDERLY',
  AGED: 'ELDERLY',
  DIABETIC: 'DIABETES',
  DISABLED: 'DISABILITY',
  PWD: 'DISABILITY',
  PREGNANCY: 'PREGNANT',
  BABY: 'INFANT',
  NEWBORN: 'INFANT',
  CHRONIC: 'CHRONIC_ILLNESS',
  ILLNESS: 'CHRONIC_ILLNESS',
  WHEELCHAIR: 'MOBILITY',
  BEDRIDDEN: 'MOBILITY',
  MOBILITY_IMPAIRED: 'MOBILITY',
};

export function parseVulnerabilities(raw: string | undefined): string[] {
  if (!raw) return [];
  const out = new Set<string>();
  for (const part of raw.split(/[;|,]/)) {
    const key = part.trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (!key) continue;
    out.add(VULNERABILITY_ALIASES[key] ?? key);
  }
  return [...out];
}

/** Keep only the last four digits of an ID number; never store the full value. */
export function idLast4(raw: string | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
}

type CsvRow = Record<string, string>;

export interface ImportSummary {
  rows: number;
  households: { created: number; updated: number };
  persons: { created: number; updated: number };
  withoutLocation: number;
  linkedExistingUsers: number;
  zoneAssignments: Array<{ zoneId: string; zoneName: string; households: number; persons: number }>;
  errors: Array<{ row: number; householdCode?: string; message: string }>;
}

function col(row: CsvRow, ...names: string[]): string | undefined {
  for (const n of names) {
    const v = row[n];
    if (v !== undefined && v.trim() !== '') return v.trim();
  }
  return undefined;
}

/**
 * Import the panchayat household/person list. Households are upserted by
 * household_code and people by (household, name). Zones are assigned by the
 * database trigger (point-in-polygon).
 */
export async function importHouseholdsCsv(csvText: string): Promise<ImportSummary> {
  let records: CsvRow[];
  try {
    records = parse(csvText, {
      columns: (header: string[]) => header.map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_')),
      skip_empty_lines: true,
      trim: true,
      bom: true,
      relax_column_count: true,
    }) as CsvRow[];
  } catch (err) {
    throw badRequest(`Could not parse CSV: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (records.length === 0) throw badRequest('CSV has no data rows');
  const first = records[0]!;
  for (const required of ['household_code', 'full_name']) {
    if (!(required in first)) throw badRequest(`CSV is missing required column "${required}"`);
  }

  const summary: ImportSummary = {
    rows: records.length,
    households: { created: 0, updated: 0 },
    persons: { created: 0, updated: 0 },
    withoutLocation: 0,
    linkedExistingUsers: 0,
    zoneAssignments: [],
    errors: [],
  };

  // Group rows by household, remembering the CSV line number (header = line 1).
  const groups = new Map<string, Array<{ line: number; row: CsvRow }>>();
  records.forEach((row, i) => {
    const code = col(row, 'household_code');
    if (!code) {
      summary.errors.push({ row: i + 2, message: 'household_code is empty' });
      return;
    }
    const list = groups.get(code) ?? [];
    list.push({ line: i + 2, row });
    groups.set(code, list);
  });

  await withTransaction(async (client) => {
    for (const [code, rows] of groups) {
      await client.query('SAVEPOINT hh');
      try {
        await importHousehold(client, code, rows, summary);
        await client.query('RELEASE SAVEPOINT hh');
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT hh');
        summary.errors.push({
          row: rows[0]!.line,
          householdCode: code,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    summary.linkedExistingUsers = await linkExistingUsers(client);
  });

  const { rows: zones } = await pool.query<{ zone_id: string; zone_name: string; households: number; persons: number }>(
    `SELECT z.id AS zone_id, z.name AS zone_name,
            COUNT(DISTINCT hz.household_id)::int AS households, COUNT(p.id)::int AS persons
       FROM zones z
       JOIN household_zones hz ON hz.zone_id = z.id
       JOIN households h ON h.id = hz.household_id AND h.household_code = ANY($1::text[])
       LEFT JOIN persons p ON p.household_id = h.id
      GROUP BY z.id, z.name ORDER BY z.name`,
    [[...groups.keys()]],
  );
  summary.zoneAssignments = zones.map((z) => ({
    zoneId: z.zone_id,
    zoneName: z.zone_name,
    households: z.households,
    persons: z.persons,
  }));
  return summary;
}

async function importHousehold(
  client: PoolClient,
  code: string,
  rows: Array<{ line: number; row: CsvRow }>,
  summary: ImportSummary,
): Promise<void> {
  const head = rows[0]!.row;
  const address = col(head, 'address', 'address_line_1');
  if (!address) throw new Error('address is required');
  const lat = Number.parseFloat(col(head, 'lat', 'latitude') ?? '');
  const lng = Number.parseFloat(col(head, 'lng', 'lon', 'longitude') ?? '');
  const hasLoc = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  if (!hasLoc) summary.withoutLocation += 1;

  const { rows: hh } = await client.query<{ id: string; inserted: boolean }>(
    `INSERT INTO households (household_code, address, ward, village, district, state, pin_code, geom, source, verified)
     VALUES ($1, $2, $3, $4, $5, $6, $7,
             CASE WHEN $8::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($8::float8, $9::float8), 4326) END,
             'PANCHAYAT', TRUE)
     ON CONFLICT (household_code) DO UPDATE SET
       address = EXCLUDED.address,
       ward = COALESCE(EXCLUDED.ward, households.ward),
       village = COALESCE(EXCLUDED.village, households.village),
       district = COALESCE(EXCLUDED.district, households.district),
       state = COALESCE(EXCLUDED.state, households.state),
       pin_code = COALESCE(EXCLUDED.pin_code, households.pin_code),
       geom = COALESCE(EXCLUDED.geom, households.geom),
       source = 'PANCHAYAT',
       verified = TRUE,
       updated_at = NOW()
     RETURNING id, (xmax = 0) AS inserted`,
    [
      code,
      address,
      col(head, 'ward') ?? null,
      col(head, 'village', 'city', 'town') ?? null,
      col(head, 'district') ?? null,
      col(head, 'state') ?? null,
      col(head, 'pin_code', 'pincode', 'pin') ?? null,
      hasLoc ? lng : null,
      hasLoc ? lat : null,
    ],
  );
  const household = hh[0]!;
  if (household.inserted) summary.households.created += 1;
  else summary.households.updated += 1;

  for (const { line, row } of rows) {
    const fullName = col(row, 'full_name', 'name');
    if (!fullName) {
      summary.errors.push({ row: line, householdCode: code, message: 'full_name is empty' });
      continue;
    }
    const ageRaw = col(row, 'age');
    const age = ageRaw ? Number.parseInt(ageRaw, 10) : null;
    const phoneRaw = col(row, 'phone', 'mobile', 'phone_number');
    const { rows: p } = await client.query<{ inserted: boolean }>(
      `INSERT INTO persons (household_id, full_name, age, gender, phone, id_last4, relationship, vulnerabilities)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[])
       ON CONFLICT (household_id, lower(full_name)) DO UPDATE SET
         age = COALESCE(EXCLUDED.age, persons.age),
         gender = COALESCE(EXCLUDED.gender, persons.gender),
         phone = COALESCE(EXCLUDED.phone, persons.phone),
         id_last4 = COALESCE(EXCLUDED.id_last4, persons.id_last4),
         relationship = COALESCE(EXCLUDED.relationship, persons.relationship),
         vulnerabilities = EXCLUDED.vulnerabilities,
         updated_at = NOW()
       RETURNING (xmax = 0) AS inserted`,
      [
        household.id,
        fullName,
        Number.isFinite(age) ? age : null,
        col(row, 'gender')?.toLowerCase() ?? null,
        phoneRaw ? normalizePhone(phoneRaw) : null,
        idLast4(col(row, 'id_number', 'aadhaar', 'id', 'id_last4')),
        col(row, 'relationship', 'relation') ?? null,
        parseVulnerabilities(col(row, 'vulnerabilities', 'vulnerability')),
      ],
    );
    if (p[0]?.inserted) summary.persons.created += 1;
    else summary.persons.updated += 1;
  }
}

/** Link citizens who logged in before their household was imported. */
async function linkExistingUsers(client: PoolClient): Promise<number> {
  const { rows } = await client.query<{ person_id: string; user_id: string; phone: string }>(
    `SELECT DISTINCT ON (u.id) p.id AS person_id, u.id AS user_id, u.phone_number AS phone
       FROM users u
       JOIN persons p ON p.phone = u.phone_number AND p.user_id IS NULL
      WHERE u.phone_verified AND NOT EXISTS (SELECT 1 FROM persons x WHERE x.user_id = u.id)
      ORDER BY u.id, (lower(p.relationship) = 'self') DESC NULLS LAST`,
  );
  for (const r of rows) {
    await claimPerson(client, r.user_id, r.person_id, r.phone);
  }
  return rows.length;
}

/**
 * Link a verified citizen account to a registry person (profile claim):
 * marks them onboarded, fills the profile from the registry, and gives the
 * claimant verified family access to the rest of the household.
 */
export async function claimPerson(db: Db, userId: string, personId: string, phone: string): Promise<void> {
  await db.query('UPDATE persons SET user_id = $1, onboarded = TRUE, updated_at = NOW() WHERE id = $2', [userId, personId]);
  await db.query(
    `INSERT INTO user_profiles (user_id, full_name, age, gender)
     SELECT $1, p.full_name, NULLIF(p.age, 0), p.gender FROM persons p WHERE p.id = $2
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, personId],
  );
  await db.query(
    `UPDATE households SET primary_user_id = COALESCE(primary_user_id, $1)
      WHERE id = (SELECT household_id FROM persons WHERE id = $2)`,
    [userId, personId],
  );
  await db.query(
    `UPDATE users SET is_profile_complete = TRUE, is_household_complete = TRUE, updated_at = NOW() WHERE id = $1`,
    [userId],
  );
  await db.query(
    `INSERT INTO family_links (person_id, relative_phone, relation, added_by_user_id, verified_at)
     SELECT o.id, $2, COALESCE('Household (' || o.relationship || ')', 'Household'), $3, NOW()
       FROM persons p JOIN persons o ON o.household_id = p.household_id AND o.id <> p.id
      WHERE p.id = $1
     ON CONFLICT (person_id, relative_phone) DO UPDATE SET verified_at = COALESCE(family_links.verified_at, NOW())`,
    [personId, phone, userId],
  );
}

/** On OTP login: claim a matching registry entry if one is unclaimed. */
export async function claimRegistryProfileOnLogin(db: Db, userId: string, phone: string): Promise<string | null> {
  const { rows: linked } = await db.query<{ id: string }>('SELECT id FROM persons WHERE user_id = $1', [userId]);
  if (linked[0]) return linked[0].id;
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM persons WHERE phone = $1 AND user_id IS NULL
      ORDER BY (lower(relationship) = 'self') DESC NULLS LAST, created_at LIMIT 1`,
    [phone],
  );
  if (!rows[0]) return null;
  await claimPerson(db, userId, rows[0].id, phone);
  return rows[0].id;
}
