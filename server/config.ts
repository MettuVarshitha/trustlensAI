import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

function resolveDataBackend(): 'sqlite' | 'supabase' {
  const explicit = (process.env.DATA_BACKEND || '').trim().toLowerCase();
  if (explicit === 'supabase') return 'supabase';
  if (explicit === 'sqlite') return 'sqlite';

  const url = (process.env.SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const looksConfigured =
    /^https?:\/\//i.test(url) &&
    !/your-project-ref|your[-_]|example/i.test(url) &&
    serviceKey.length > 20 &&
    !/^your[-_]|^replace[-_]|^changeme/i.test(serviceKey);

  return looksConfigured ? 'supabase' : 'sqlite';
}

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'trustlens-dev-secret-change-before-production',
  jwtExpiresIn: '7d',
  cookieName: 'trustlens_token',
  refreshCookieName: 'trustlens_refresh_token',
  dataBackend: resolveDataBackend(),
  dbPath: path.resolve(process.cwd(), 'database', 'trustlens.db'),
  uploadDir: path.resolve(process.cwd(), process.env.UPLOAD_DIR || 'uploads'),
  maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB || 10),
  demoAdmin: {
    email: process.env.ADMIN_DEMO_EMAIL || 'admin@trustlens.ai',
    password: process.env.ADMIN_DEMO_PASSWORD || 'Admin@TrustLens2026',
    name: process.env.ADMIN_DEMO_NAME || 'Elena Vance',
  },
  demoCustomer: {
    email: process.env.CUSTOMER_DEMO_EMAIL || 'aarav.sharma@trustlens-demo.in',
    password: process.env.CUSTOMER_DEMO_PASSWORD || 'Customer@TrustLens2026',
    name: process.env.CUSTOMER_DEMO_NAME || 'Aarav Sharma',
  },
  supabase: {
    url: (process.env.SUPABASE_URL || '').trim(),
    anonKey: (process.env.SUPABASE_ANON_KEY || '').trim(),
    serviceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
    storageBucket: (process.env.SUPABASE_STORAGE_BUCKET || 'claim-evidence').trim() || 'claim-evidence',
    strictEnv: (process.env.SUPABASE_STRICT_ENV || 'false').trim().toLowerCase() === 'true',
    autoConfirmEmail: (process.env.SUPABASE_AUTO_CONFIRM_EMAIL || 'true').trim().toLowerCase() !== 'false',
  },
  openai: {
    apiKey: (process.env.OPENAI_API_KEY || '').trim(),
    model: (process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini').trim() || 'gpt-4o-mini',
  },
  gemini: {
    apiKey: (process.env.GEMINI_API_KEY || '').trim(),
    model:
      (process.env.GEMINI_VISION_MODEL || 'gemini-3.1-flash-lite').trim() ||
      'gemini-3.1-flash-lite',
  },
  truthscan: {
    apiKey: (process.env.TRUTHSCAN_API_KEY || '').trim(),
    baseUrl:
      (process.env.TRUTHSCAN_BASE_URL || 'https://detect-image.truthscan.com')
        .trim()
        .replace(/\/+$/, '') || 'https://detect-image.truthscan.com',
    requestTimeoutMs: Math.max(
      4000,
      Number(process.env.TRUTHSCAN_REQUEST_TIMEOUT_MS || 12_000) || 12_000
    ),
    generateAnalysisDetails:
      (process.env.TRUTHSCAN_ANALYSIS_DETAILS || 'true').trim().toLowerCase() !== 'false',
  },
};
