import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config.ts';

export interface SupabaseEnvValidation {
  configured: boolean;
  adminConfigured: boolean;
  anonConfigured: boolean;
  missing: string[];
  invalid: string[];
  warnings: string[];
  storageBucket: string;
}

export interface SupabaseConnectivityReport {
  status: 'ok' | 'unconfigured' | 'degraded' | 'error';
  configured: boolean;
  adminConfigured: boolean;
  anonConfigured: boolean;
  checkedAt: string;
  storageBucket: string;
  missingEnvVars: string[];
  invalidEnvVars: string[];
  warnings: string[];
  services: {
    auth: { ok: boolean; status: string };
    database: { ok: boolean; status: string };
    storage: { ok: boolean; status: string; bucketReady: boolean };
  };
  message: string;
}

const PLACEHOLDER_PATTERNS = [
  /^your[-_]/i,
  /your-project-ref/i,
  /^replace[-_]/i,
  /^changeme/i,
  /^example/i,
];

function isPlaceholderValue(value: string): boolean {
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value));
}

function isValidSupabaseUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (!parsed.hostname || isPlaceholderValue(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates backend Supabase environment variables without ever
 * returning or logging any secret values.
 *
 * - adminConfigured requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (enables trusted backend access).
 * - anonConfigured additionally validates SUPABASE_ANON_KEY (needed for RLS-scoped user clients).
 */
export function validateSupabaseEnv(): SupabaseEnvValidation {
  const { url, anonKey, serviceRoleKey, storageBucket } = config.supabase;
  const missing: string[] = [];
  const invalid: string[] = [];
  const warnings: string[] = [];

  let urlValid = false;
  if (!url) {
    missing.push('SUPABASE_URL');
  } else if (!isValidSupabaseUrl(url)) {
    invalid.push('SUPABASE_URL (must be a valid Supabase project URL, e.g. https://<project-ref>.supabase.co)');
  } else {
    urlValid = true;
  }

  let serviceKeyValid = false;
  if (!serviceRoleKey) {
    missing.push('SUPABASE_SERVICE_ROLE_KEY');
  } else if (isPlaceholderValue(serviceRoleKey)) {
    invalid.push('SUPABASE_SERVICE_ROLE_KEY (still contains a placeholder value)');
  } else {
    serviceKeyValid = true;
  }

  let anonKeyValid = false;
  if (!anonKey) {
    warnings.push('SUPABASE_ANON_KEY is not set yet (optional for backend admin ops; required for RLS user-scoped clients and frontend auth).');
  } else if (isPlaceholderValue(anonKey)) {
    warnings.push('SUPABASE_ANON_KEY still contains a placeholder value.');
  } else if (serviceRoleKey && anonKey === serviceRoleKey) {
    invalid.push('SUPABASE_SERVICE_ROLE_KEY (must not match SUPABASE_ANON_KEY)');
  } else {
    anonKeyValid = true;
  }

  const adminConfigured = urlValid && serviceKeyValid && invalid.length === 0;
  const anonConfigured = urlValid && anonKeyValid && invalid.length === 0;

  return {
    configured: adminConfigured,
    adminConfigured,
    anonConfigured,
    missing,
    invalid,
    warnings,
    storageBucket,
  };
}

let cachedAdminClient: SupabaseClient | null = null;
let cachedAnonClient: SupabaseClient | null = null;

/**
 * Trusted backend-only client using SUPABASE_SERVICE_ROLE_KEY.
 * Use strictly for privileged server operations (admin review, bucket management, auth verification).
 * NEVER expose this client or its key to the browser.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  const validation = validateSupabaseEnv();
  if (!validation.adminConfigured) {
    throw new Error(
      `Supabase backend admin client is not configured. Missing: [${validation.missing.join(', ')}] Invalid: [${validation.invalid.join(', ')}]`
    );
  }

  if (!cachedAdminClient) {
    cachedAdminClient = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedAdminClient;
}

/**
 * Backend client using SUPABASE_ANON_KEY (respects Row Level Security).
 */
export function getSupabaseAnonClient(): SupabaseClient {
  const validation = validateSupabaseEnv();
  if (!validation.anonConfigured) {
    throw new Error(
      'SUPABASE_ANON_KEY is required to create an RLS-enforced anon client.'
    );
  }

  if (!cachedAnonClient) {
    cachedAnonClient = createClient(config.supabase.url, config.supabase.anonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedAnonClient;
}

/**
 * Creates a per-request Supabase client scoped to a user's JWT access token.
 * All PostgreSQL and Storage calls made through this client strictly enforce RLS.
 */
export function createSupabaseUserClient(accessToken: string): SupabaseClient {
  const validation = validateSupabaseEnv();
  if (!validation.anonConfigured) {
    throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be configured for user-scoped RLS clients.');
  }

  return createClient(config.supabase.url, config.supabase.anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

/**
 * Creates a fresh, non-persisting Supabase Auth client for password sign-in or token refresh.
 * Never mutates the shared admin or anon singleton clients.
 */
function createEphemeralAuthClient(): SupabaseClient {
  const validation = validateSupabaseEnv();
  const key = validation.anonConfigured
    ? config.supabase.anonKey
    : validation.adminConfigured
    ? config.supabase.serviceRoleKey
    : '';
  if (!config.supabase.url || !key) {
    throw new Error('Supabase Auth client is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.');
  }
  return createClient(config.supabase.url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

export interface SupabaseAuthSession {
  userId: string;
  email: string;
  accessToken: string;
  refreshToken: string;
}

export interface SupabaseAuthErrorDetail {
  message: string;
  code: string | null;
  status: number;
}

/**
 * Registers a user via Supabase Auth signUp() so Supabase's configured email confirmation
 * flow is respected (sending a confirmation email and returning session=null when enabled,
 * or returning an active session when email confirmation is disabled).
 */
export async function signUpWithSupabasePassword(input: {
  email: string;
  password: string;
  metadata: Record<string, unknown>;
  emailRedirectTo?: string;
}): Promise<{
  userId: string | null;
  email: string;
  emailConfirmed: boolean;
  isDuplicateUser: boolean;
  session: SupabaseAuthSession | null;
  error: SupabaseAuthErrorDetail | null;
}> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const client = createEphemeralAuthClient();
  const { data, error } = await client.auth.signUp({
    email: normalizedEmail,
    password: input.password,
    options: {
      data: input.metadata,
      ...(input.emailRedirectTo ? { emailRedirectTo: input.emailRedirectTo } : {}),
    },
  });

  if (error) {
    return {
      userId: null,
      email: normalizedEmail,
      emailConfirmed: false,
      isDuplicateUser: /already.*registered|already.*exists/i.test(error.message || ''),
      session: null,
      error: {
        message: sanitizeErrorMessage(error),
        code: typeof error.code === 'string' ? error.code : null,
        status: typeof error.status === 'number' && error.status >= 400 ? error.status : 400,
      },
    };
  }

  const user = data.user;
  // When email confirmation is enabled and the email already exists, Supabase returns a
  // synthetic user object with an empty identities array instead of an error.
  const identities = Array.isArray(user?.identities) ? user.identities : null;
  const isDuplicateUser = Boolean(user && identities !== null && identities.length === 0);

  const session: SupabaseAuthSession | null =
    data.session && user
      ? {
          userId: user.id,
          email: user.email || normalizedEmail,
          accessToken: data.session.access_token,
          refreshToken: data.session.refresh_token,
        }
      : null;

  return {
    userId: user?.id || null,
    email: user?.email || normalizedEmail,
    emailConfirmed: Boolean(user?.email_confirmed_at),
    isDuplicateUser,
    session,
    error: null,
  };
}

/**
 * Signs in a user via Supabase Auth email+password and returns either the session or
 * the sanitized Supabase Auth error details (such as email_not_confirmed or invalid_credentials).
 */
export async function signInWithSupabasePasswordDetailed(
  email: string,
  password: string
): Promise<{
  session: SupabaseAuthSession | null;
  error: SupabaseAuthErrorDetail | null;
}> {
  const normalizedEmail = email.trim().toLowerCase();
  const client = createEphemeralAuthClient();
  const { data, error } = await client.auth.signInWithPassword({
    email: normalizedEmail,
    password,
  });
  if (error) {
    return {
      session: null,
      error: {
        message: sanitizeErrorMessage(error),
        code: typeof error.code === 'string' ? error.code : null,
        status: typeof error.status === 'number' && error.status >= 400 ? error.status : 401,
      },
    };
  }
  if (!data.session || !data.user) {
    return {
      session: null,
      error: {
        message: 'Sign-in did not return an active session. Please confirm your email and try again.',
        code: 'no_session',
        status: 401,
      },
    };
  }
  return {
    session: {
      userId: data.user.id,
      email: data.user.email || normalizedEmail,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
    },
    error: null,
  };
}

/**
 * Signs in a user via Supabase Auth email+password and returns their Supabase JWT session.
 */
export async function signInWithSupabasePassword(
  email: string,
  password: string
): Promise<SupabaseAuthSession | null> {
  const result = await signInWithSupabasePasswordDetailed(email, password);
  return result.session;
}

/**
 * Refreshes an expired Supabase Auth access token using a valid refresh token.
 */
export async function refreshSupabaseSession(
  refreshToken: string
): Promise<{
  userId: string;
  accessToken: string;
  refreshToken: string;
} | null> {
  if (!refreshToken) return null;
  try {
    const client = createEphemeralAuthClient();
    const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data.session || !data.user) {
      return null;
    }
    return {
      userId: data.user.id,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
    };
  } catch {
    return null;
  }
}

/**
 * Returns an RLS-enforced user client when an accessToken and SUPABASE_ANON_KEY are present,
 * otherwise falls back to the server admin client (only for trusted server routes that already
 * verified ownership/auth via middleware).
 */
export function getSupabaseRlsOrServerClient(accessToken?: string): SupabaseClient {
  const validation = validateSupabaseEnv();
  if (accessToken && validation.anonConfigured) {
    return createSupabaseUserClient(accessToken);
  }
  return getSupabaseAdminClient();
}

/**
 * Verifies a Supabase user JWT on the server via Supabase Auth.
 */
export async function verifySupabaseAccessToken(accessToken: string) {
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin.auth.getUser(accessToken);
  if (error || !data.user) {
    return null;
  }
  return data.user;
}

/**
 * Ensures the private Supabase Storage bucket exists for claim evidence images.
 */
export async function ensureSupabaseStorageBucket(
  allowDemoSvg = false
): Promise<{ ready: boolean; created: boolean; message: string }> {
  const validation = validateSupabaseEnv();
  if (!validation.adminConfigured) {
    return { ready: false, created: false, message: 'Supabase admin client not configured.' };
  }

  const admin = getSupabaseAdminClient();
  const bucketName = validation.storageBucket;
  const desiredMimeTypes = allowDemoSvg
    ? ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']
    : ['image/jpeg', 'image/png', 'image/webp'];

  const { data: buckets, error: listErr } = await admin.storage.listBuckets();
  if (listErr) {
    return { ready: false, created: false, message: sanitizeErrorMessage(listErr) };
  }

  const existing = (buckets || []).find((b) => b.name === bucketName || b.id === bucketName);
  if (existing) {
    if (allowDemoSvg) {
      const currentMimes = Array.isArray(existing.allowed_mime_types)
        ? existing.allowed_mime_types
        : [];
      if (!currentMimes.includes('image/svg+xml')) {
        await admin.storage.updateBucket(bucketName, {
          public: false,
          fileSizeLimit: 10 * 1024 * 1024,
          allowedMimeTypes: desiredMimeTypes,
        });
      }
    }
    return { ready: true, created: false, message: `Bucket "${bucketName}" already exists.` };
  }

  const { error: createErr } = await admin.storage.createBucket(bucketName, {
    public: false,
    fileSizeLimit: 10 * 1024 * 1024,
    allowedMimeTypes: desiredMimeTypes,
  });
  if (createErr) {
    return { ready: false, created: false, message: sanitizeErrorMessage(createErr) };
  }

  return { ready: true, created: true, message: `Private bucket "${bucketName}" created.` };
}

/**
 * Uploads an image buffer to the private Supabase Storage bucket.
 * When userAccessToken + SUPABASE_ANON_KEY are provided, uploads via the user-scoped RLS client.
 */
export async function uploadImageToSupabaseStorage(
  storagePath: string,
  fileBuffer: Buffer,
  contentType: string,
  options?: { upsert?: boolean; userAccessToken?: string }
): Promise<{ uploaded: boolean; path: string | null; error?: string }> {
  const validation = validateSupabaseEnv();
  if (!validation.adminConfigured) {
    return { uploaded: false, path: null, error: 'Supabase not configured.' };
  }

  try {
    const client =
      options?.userAccessToken && validation.anonConfigured
        ? createSupabaseUserClient(options.userAccessToken)
        : getSupabaseAdminClient();
    const { error } = await client.storage
      .from(validation.storageBucket)
      .upload(storagePath, fileBuffer, {
        contentType,
        upsert: Boolean(options?.upsert),
      });

    if (error) {
      return { uploaded: false, path: null, error: sanitizeErrorMessage(error) };
    }
    return { uploaded: true, path: storagePath };
  } catch (err) {
    return { uploaded: false, path: null, error: sanitizeErrorMessage(err) };
  }
}

/**
 * Downloads an image buffer from the private Supabase Storage bucket.
 * When userAccessToken + SUPABASE_ANON_KEY are provided, enforces Storage RLS directly.
 */
export async function downloadImageFromSupabaseStorage(
  storagePath: string,
  options?: { userAccessToken?: string }
): Promise<Buffer | null> {
  const validation = validateSupabaseEnv();
  if (!validation.adminConfigured) {
    return null;
  }
  try {
    const client =
      options?.userAccessToken && validation.anonConfigured
        ? createSupabaseUserClient(options.userAccessToken)
        : getSupabaseAdminClient();
    const { data, error } = await client.storage
      .from(validation.storageBucket)
      .download(storagePath);
    if (error || !data) {
      return null;
    }
    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } catch {
    return null;
  }
}

/**
 * Removes stored image objects from the private Supabase Storage bucket (used on rollback/clear).
 */
export async function deleteImagesFromSupabaseStorage(storagePaths: string[]): Promise<void> {
  const filtered = storagePaths.filter(Boolean);
  if (filtered.length === 0) return;
  const validation = validateSupabaseEnv();
  if (!validation.adminConfigured) return;
  try {
    const admin = getSupabaseAdminClient();
    // Batch removals in chunks of 100
    for (let i = 0; i < filtered.length; i += 100) {
      await admin.storage.from(validation.storageBucket).remove(filtered.slice(i, i + 100));
    }
  } catch {
    // Best-effort cleanup
  }
}

export function sanitizeSupabaseErrorMessage(err: unknown): string {
  return sanitizeErrorMessage(err);
}

function sanitizeErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message?: unknown }).message || 'Unknown error')
      : String(err || 'Unknown error');
  // Never echo keys or bearer tokens back into logs or API responses
  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/sb_(publishable|secret)_[A-Za-z0-9_-]+/g, '[REDACTED_KEY]');
}

/**
 * Live connectivity check against Supabase Auth, PostgreSQL (PostgREST), and Storage.
 * Safe for health-check endpoints: never exposes secrets or credentials.
 */
export async function checkSupabaseConnectivity(): Promise<
  SupabaseConnectivityReport & { dataBackend: 'sqlite' | 'supabase'; schemaV2Ready: boolean }
> {
  const checkedAt = new Date().toISOString();
  const envCheck = validateSupabaseEnv();

  if (!envCheck.adminConfigured) {
    const problems: string[] = [];
    if (envCheck.missing.length > 0) {
      problems.push(`Missing environment variable(s): ${envCheck.missing.join(', ')}`);
    }
    if (envCheck.invalid.length > 0) {
      problems.push(`Invalid environment variable(s): ${envCheck.invalid.join('; ')}`);
    }

    return {
      status: 'unconfigured',
      configured: false,
      adminConfigured: false,
      anonConfigured: envCheck.anonConfigured,
      dataBackend: config.dataBackend,
      schemaV2Ready: false,
      checkedAt,
      storageBucket: envCheck.storageBucket,
      missingEnvVars: envCheck.missing,
      invalidEnvVars: envCheck.invalid,
      warnings: envCheck.warnings,
      services: {
        auth: { ok: false, status: 'unconfigured' },
        database: { ok: false, status: 'unconfigured' },
        storage: { ok: false, status: 'unconfigured', bucketReady: false },
      },
      message: `${problems.join('. ')}. Configure these in .env or your environment secrets.`,
    };
  }

  const admin = getSupabaseAdminClient();

  let authOk = false;
  let authStatus = 'unreachable';
  let dbOk = false;
  let dbStatus = 'unreachable';
  let schemaV2Ready = false;
  let storageOk = false;
  let storageStatus = 'unreachable';
  let bucketReady = false;

  // 1. Check Supabase Auth via Admin API
  try {
    const { error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (error) {
      authStatus = `auth_error: ${sanitizeErrorMessage(error)}`;
    } else {
      authOk = true;
      authStatus = 'connected';
    }
  } catch (err) {
    authStatus = `auth_error: ${sanitizeErrorMessage(err)}`;
  }

  // 2. Check PostgreSQL / PostgREST reachability & v2 schema readiness via official SDK
  // (Supports both legacy JWT keys and new sb_publishable_* / sb_secret_* keys)
  try {
    const { error: tableErr } = await admin.from('claims').select('id').limit(1);
    if (!tableErr) {
      dbOk = true;
      const { error: v2Err } = await admin.from('profiles').select('id, is_demo').limit(1);
      schemaV2Ready = !v2Err;
      dbStatus = schemaV2Ready
        ? 'connected (schema v2 ready)'
        : 'connected (base schema ready — run supabase/migration_v2_demo_and_sequences.sql for Demo Mode)';
    } else if (
      tableErr.code === '42P01' ||
      tableErr.code === 'PGRST205' ||
      /relation .* does not exist|could not find the table/i.test(tableErr.message)
    ) {
      dbOk = true;
      dbStatus = 'connected (schema not applied yet — run supabase/schema_rls.sql)';
    } else {
      dbStatus = `database_error: ${sanitizeErrorMessage(tableErr)}`;
    }
  } catch (err) {
    dbStatus = `database_error: ${sanitizeErrorMessage(err)}`;
  }

  // 3. Check Supabase Storage + configured bucket
  try {
    const { data: buckets, error } = await admin.storage.listBuckets();
    if (error) {
      storageStatus = `storage_error: ${sanitizeErrorMessage(error)}`;
    } else {
      storageOk = true;
      bucketReady = (buckets || []).some((b) => b.name === envCheck.storageBucket || b.id === envCheck.storageBucket);
      storageStatus = bucketReady
        ? `connected (bucket "${envCheck.storageBucket}" ready)`
        : `connected (bucket "${envCheck.storageBucket}" not created yet)`;
    }
  } catch (err) {
    storageStatus = `storage_error: ${sanitizeErrorMessage(err)}`;
  }

  const allOk = authOk && dbOk && storageOk;
  const anyOk = authOk || dbOk || storageOk;

  return {
    status: allOk ? 'ok' : anyOk ? 'degraded' : 'error',
    configured: true,
    adminConfigured: true,
    anonConfigured: envCheck.anonConfigured,
    dataBackend: config.dataBackend,
    schemaV2Ready,
    checkedAt,
    storageBucket: envCheck.storageBucket,
    missingEnvVars: [],
    invalidEnvVars: [],
    warnings: envCheck.warnings,
    services: {
      auth: { ok: authOk, status: authStatus },
      database: { ok: dbOk, status: dbStatus },
      storage: { ok: storageOk, status: storageStatus, bucketReady },
    },
    message: allOk
      ? 'Supabase Auth, PostgreSQL, and Storage connectivity verified.'
      : 'Supabase credentials are configured, but one or more Supabase services failed verification. Check service details.',
  };
}
