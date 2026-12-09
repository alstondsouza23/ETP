// Loaded with `node --import ./tests/setup.ts` before any app module, so these
// values win over .env (dotenv never overrides variables that are already set).
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://abhedya:abhedya@localhost:5432/resqtech_test';
process.env.JOBS_ENABLED = 'false';
process.env.LLM_DISABLED = process.env.TEST_WITH_LLM === 'true' ? 'false' : 'true';
process.env.SMS_PROVIDER = 'development';
process.env.LOG_LEVEL = process.env.TEST_LOG_LEVEL ?? 'error';
process.env.GATEWAY_API_KEY = 'test-gateway-key';
// Unreachable unless TEST_RISK_URL is given: exercises the Node threshold fallback.
process.env.RISK_SERVICE_URL = process.env.TEST_RISK_URL ?? 'http://127.0.0.1:9';
