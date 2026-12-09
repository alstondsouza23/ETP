import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';

// Load server/.env first, then the repo-root .env. The first value found wins.
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({
  path: [path.resolve(here, '../../.env'), path.resolve(here, '../../../.env')],
  quiet: true,
});

const numberFromEnv = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const pgUser = process.env.POSTGRES_USER ?? 'abhedya';
const pgPassword = process.env.POSTGRES_PASSWORD ?? 'abhedya';
const pgHost = process.env.POSTGRES_HOST ?? 'localhost';
const pgPort = process.env.POSTGRES_PORT ?? '5432';
const pgDb = process.env.POSTGRES_DB ?? 'resqtech';

const llmApiKey =
  process.env.LLM_DISABLED === 'true'
    ? ''
    : process.env.LLM_API_KEY || process.env.GROQ_API_KEY || process.env.GROK_API_KEY || process.env.XAI_API_KEY || '';

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: numberFromEnv(process.env.SERVER_PORT ?? process.env.PORT, 4000),
  clientOrigin: process.env.CLIENT_ORIGIN ?? '*',
  logLevel: process.env.LOG_LEVEL ?? 'info',

  // Database
  databaseUrl:
    process.env.DATABASE_URL ?? `postgresql://${pgUser}:${pgPassword}@${pgHost}:${pgPort}/${pgDb}`,

  // Citizen JWT
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'resqtech_dev_access_secret_super_secure_key_12345',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'resqtech_dev_refresh_secret_super_secure_key_67890',
  jwtAccessExpiration: process.env.JWT_ACCESS_EXPIRATION || '15m',
  jwtRefreshExpiration: process.env.JWT_REFRESH_EXPIRATION || '30d',
  // Staff JWT (coordinators, rescue teams, shelter staff)
  staffJwtExpiration: process.env.STAFF_JWT_EXPIRATION || '12h',

  // Shared secret for SMS / mesh gateway devices that upload on behalf of others.
  gatewayApiKey: process.env.GATEWAY_API_KEY || 'dev-gateway-key',

  // SMS
  smsProvider: (process.env.SMS_PROVIDER as 'development' | 'twilio' | 'msg91') || 'development',
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    verifyServiceSid: process.env.TWILIO_VERIFY_SERVICE_SID || '',
    fromNumber: process.env.TWILIO_FROM_NUMBER || '',
  },
  msg91: {
    authKey: process.env.MSG91_AUTH_KEY || '',
    templateId: process.env.MSG91_TEMPLATE_ID || '',
    senderId: process.env.MSG91_SENDER_ID || 'RSQTEC',
  },

  // Background jobs
  silenceJobIntervalMs: numberFromEnv(process.env.SILENCE_JOB_INTERVAL_MS, 60_000),
  riskIntervalMinutes: numberFromEnv(process.env.RISK_INTERVAL_MINUTES, 15),
  jobsEnabled: (process.env.JOBS_ENABLED ?? 'true') !== 'false',

  // Location: a GPS ping older than this is shown as STALE.
  staleLocationMinutes: numberFromEnv(process.env.STALE_LOCATION_MINUTES, 30),

  // Risk + optimizer service (Python / FastAPI)
  riskServiceUrl: process.env.RISK_SERVICE_URL || `http://localhost:${process.env.RISK_SERVICE_PORT || 8000}`,

  // LLM triage. Works with Groq (gsk_...) or xAI Grok (xai-...) keys, or any
  // OpenAI-compatible endpoint via LLM_BASE_URL. Without a key, rule-based
  // fallbacks are used everywhere.
  llm: {
    apiKey: llmApiKey,
    baseUrl: process.env.LLM_BASE_URL || '',
    model: process.env.LLM_MODEL || '',
    timeoutMs: numberFromEnv(process.env.LLM_TIMEOUT_MS, 20_000),
  },

  // Face recognition
  faceRetentionDays: numberFromEnv(process.env.FACE_RETENTION_DAYS, 30),
  faceMatchThreshold: numberFromEnv(process.env.FACE_MATCH_THRESHOLD, 0.5),
};

export type Env = typeof env;
