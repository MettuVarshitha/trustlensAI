import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { config } from '../config.ts';
import {
  parseOpenAIAnalysisFromRow,
  runBatchImageDetection,
  serializeOpenAIAnalysis,
  summarizeClaimAssessment,
  summarizeQualitativeConfidence,
  type ImageDetectionPayload,
} from './aiDetectionService.ts';
import {
  deleteImagesFromSupabaseStorage,
  downloadImageFromSupabaseStorage,
  getSupabaseAdminClient,
  getSupabaseRlsOrServerClient,
  sanitizeSupabaseErrorMessage,
  signInWithSupabasePassword,
  signInWithSupabasePasswordDetailed,
  signUpWithSupabasePassword,
  uploadImageToSupabaseStorage,
} from './supabaseClient.ts';

// ---------------------------------------------------------------------------
// Normalization helpers (keep exact JSON parity with existing frontend)
// ---------------------------------------------------------------------------

function boolToInt(val: unknown): number {
  return val === true || val === 1 || val === '1' ? 1 : 0;
}

function num(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function numOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function ymOf(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '';
  return String(isoOrDate).slice(0, 7);
}

function currentAndPrevMonth(): { current: string; prev: string } {
  const now = new Date();
  const currY = now.getUTCFullYear();
  const currM = now.getUTCMonth();
  const current = `${currY}-${String(currM + 1).padStart(2, '0')}`;
  const prevDate = new Date(Date.UTC(currY, currM - 1, 1));
  const prev = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
  return { current, prev };
}

function computeHistoricalDelta(currentCount: number, prevCount: number): number | null {
  if (prevCount <= 0) return null;
  return Number((((currentCount - prevCount) / prevCount) * 100).toFixed(1));
}

function formatProfileRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    full_name: String(row.full_name || ''),
    email: String(row.email || ''),
    role: (row.role === 'admin' ? 'admin' : 'customer') as 'customer' | 'admin',
    phone: String(row.phone || ''),
    address: String(row.address || ''),
    is_demo: boolToInt(row.is_demo),
    created_at: String(row.created_at || ''),
  };
}

function formatClaimRow(row: Record<string, unknown>) {
  return {
    id: num(row.id),
    claim_code: String(row.claim_code || ''),
    customer_id: String(row.customer_id || ''),
    product_name: String(row.product_name || ''),
    product_category: String(row.product_category || ''),
    product_description: String(row.product_description || ''),
    purchase_date: row.purchase_date ? String(row.purchase_date) : null,
    return_reason: String(row.return_reason || ''),
    damage_description: String(row.damage_description || ''),
    claim_amount: num(row.claim_amount),
    status: String(row.status || 'Submitted'),
    overall_ai_assessment: String(row.overall_ai_assessment || 'Detection Unavailable'),
    overall_confidence_score: numOrNull(row.overall_confidence_score),
    is_demo: boolToInt(row.is_demo),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function formatImageWithDetection(
  img: Record<string, unknown>,
  det?: Record<string, unknown> | null
) {
  return {
    id: num(img.id),
    claim_id: num(img.claim_id),
    view_type: String(img.view_type || 'front'),
    file_path: String(img.storage_path || ''),
    storage_path: String(img.storage_path || ''),
    original_filename: String(img.original_filename || ''),
    mime_type: String(img.mime_type || 'image/jpeg'),
    file_size: num(img.file_size),
    is_demo: boolToInt(img.is_demo),
    uploaded_at: String(img.uploaded_at || ''),
    openai_analysis: parseOpenAIAnalysisFromRow(det),
    combined_assessment: det?.combined_assessment ? String(det.combined_assessment) : null,
    combined_confidence: det ? numOrNull(det.combined_confidence) : null,
    decision_rule_notes: det?.decision_rule_notes ? String(det.decision_rule_notes) : null,
    model_status_message: det?.model_status_message ? String(det.model_status_message) : null,
    verified_at: det?.verified_at ? String(det.verified_at) : null,
  };
}

function formatRefundRow(row: Record<string, unknown>) {
  return {
    id: num(row.id),
    claim_id: num(row.claim_id),
    customer_id: String(row.customer_id || ''),
    refund_amount: num(row.refund_amount),
    refund_status: String(row.refund_status || 'Pending'),
    transaction_ref: String(row.transaction_ref || ''),
    notes: String(row.notes || ''),
    is_demo: boolToInt(row.is_demo),
    initiated_at: String(row.initiated_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function formatNotificationRow(row: Record<string, unknown>, claimCode?: string | null) {
  return {
    id: num(row.id),
    user_id: String(row.user_id || ''),
    claim_id: row.claim_id !== null && row.claim_id !== undefined ? num(row.claim_id) : null,
    claim_code: claimCode ?? null,
    title: String(row.title || ''),
    message: String(row.message || ''),
    type: String(row.type || 'info'),
    is_read: boolToInt(row.is_read),
    is_demo: boolToInt(row.is_demo),
    created_at: String(row.created_at || ''),
  };
}

const ACCEPTED_STATUSES = new Set(['Accepted', 'Refund Processing', 'Refund Completed']);
const PENDING_STATUSES = new Set([
  'Submitted',
  'AI Verification Pending',
  'AI Verification Completed',
  'Manual Review Required',
  'Additional Evidence Requested',
]);

// ---------------------------------------------------------------------------
// Settings & Demo Mode Helpers
// ---------------------------------------------------------------------------

const DEFAULT_SETTINGS: Record<string, string> = {
  platform_name: 'TrustLens AI',
  support_email: 'support@trustlens.ai',
  max_upload_mb: String(config.maxFileSizeMb),
  currency_symbol: '$',
  demo_mode_enabled: '1',
  demo_data_cleared: '0',
};

export async function getSupabaseAllSettings(): Promise<Record<string, string>> {
  const admin = getSupabaseAdminClient();
  const { data } = await admin.from('app_settings').select('key, value');
  const merged: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of data || []) {
    merged[String(row.key)] = String(row.value);
  }
  return merged;
}

export async function getSupabaseSetting(key: string, fallback = ''): Promise<string> {
  const admin = getSupabaseAdminClient();
  const { data } = await admin
    .from('app_settings')
    .select('value')
    .eq('key', key)
    .maybeSingle();
  if (data && typeof data.value === 'string') return data.value;
  return DEFAULT_SETTINGS[key] ?? fallback;
}

export async function setSupabaseSetting(key: string, value: string): Promise<void> {
  const admin = getSupabaseAdminClient();
  const { error } = await admin.from('app_settings').upsert(
    {
      key,
      value,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
  if (error) {
    throw new Error(`Failed to save setting "${key}": ${sanitizeSupabaseErrorMessage(error)}`);
  }
}

export async function updateSupabaseSettings(
  updates: Record<string, string>
): Promise<Record<string, string>> {
  const admin = getSupabaseAdminClient();
  const now = new Date().toISOString();
  const rows = Object.entries(updates).map(([key, value]) => ({
    key,
    value,
    updated_at: now,
  }));
  if (rows.length > 0) {
    const { error } = await admin.from('app_settings').upsert(rows, { onConflict: 'key' });
    if (error) {
      throw new Error(`Failed to save settings: ${sanitizeSupabaseErrorMessage(error)}`);
    }
  }
  return getSupabaseAllSettings();
}

export async function isSupabaseDemoModeEnabled(): Promise<boolean> {
  return (await getSupabaseSetting('demo_mode_enabled', '1')) === '1';
}

export async function getSupabaseDemoStatus() {
  const admin = getSupabaseAdminClient();
  const [
    demoModeEnabled,
    demoCust,
    demoClaims,
    demoImgs,
    demoRef,
    realCust,
    realClaims,
    realImgs,
    realRef,
  ] = await Promise.all([
    isSupabaseDemoModeEnabled(),
    admin
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'customer')
      .eq('is_demo', true),
    admin.from('claims').select('id', { count: 'exact', head: true }).eq('is_demo', true),
    admin.from('uploaded_images').select('id', { count: 'exact', head: true }).eq('is_demo', true),
    admin.from('refunds').select('id', { count: 'exact', head: true }).eq('is_demo', true),
    admin
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'customer')
      .eq('is_demo', false),
    admin.from('claims').select('id', { count: 'exact', head: true }).eq('is_demo', false),
    admin
      .from('uploaded_images')
      .select('id', { count: 'exact', head: true })
      .eq('is_demo', false),
    admin.from('refunds').select('id', { count: 'exact', head: true }).eq('is_demo', false),
  ]);

  const demoCustomers = demoCust.count || 0;
  const demoClaimsCount = demoClaims.count || 0;

  return {
    demoModeEnabled,
    hasDemoData: demoClaimsCount > 0 || demoCustomers > 0,
    demoCounts: {
      customers: demoCustomers,
      claims: demoClaimsCount,
      images: demoImgs.count || 0,
      refunds: demoRef.count || 0,
    },
    realCounts: {
      customers: realCust.count || 0,
      claims: realClaims.count || 0,
      images: realImgs.count || 0,
      refunds: realRef.count || 0,
    },
  };
}

export async function clearSupabaseDemoData(): Promise<void> {
  const admin = getSupabaseAdminClient();

  // Gather demo storage paths before deleting rows
  const { data: demoImages } = await admin
    .from('uploaded_images')
    .select('storage_path')
    .eq('is_demo', true);
  const storagePaths = (demoImages || [])
    .map((r) => String(r.storage_path || ''))
    .filter(Boolean);

  // Gather demo customer UUIDs
  const { data: demoProfiles } = await admin
    .from('profiles')
    .select('id')
    .eq('role', 'customer')
    .eq('is_demo', true);
  const demoUserIds = (demoProfiles || []).map((r) => String(r.id));

  // Delete in reverse FK order (never touches is_demo = false live rows)
  await admin.from('notifications').delete().eq('is_demo', true);
  await admin.from('refunds').delete().eq('is_demo', true);
  await admin.from('admin_reviews').delete().eq('is_demo', true);
  await admin.from('ai_detection_results').delete().eq('is_demo', true);
  await admin.from('uploaded_images').delete().eq('is_demo', true);
  await admin.from('claims').delete().eq('is_demo', true);

  if (storagePaths.length > 0) {
    await deleteImagesFromSupabaseStorage(storagePaths);
  }

  for (const uid of demoUserIds) {
    await admin.auth.admin.deleteUser(uid);
  }

  await setSupabaseSetting('demo_mode_enabled', '0');
  await setSupabaseSetting('demo_data_cleared', '1');
}

// ---------------------------------------------------------------------------
// Auth & Profile Operations
// ---------------------------------------------------------------------------

export async function registerCustomerInSupabase(input: {
  full_name: string;
  email: string;
  password: string;
  phone: string;
  address: string;
  emailRedirectTo?: string;
}) {
  const admin = getSupabaseAdminClient();
  const normalizedEmail = input.email.trim().toLowerCase();

  // Check duplicate email in public.profiles (case-insensitive)
  const { data: existing } = await admin
    .from('profiles')
    .select('id')
    .ilike('email', normalizedEmail)
    .maybeSingle();
  if (existing) {
    const err = new Error('An account with this email already exists.') as Error & { status?: number };
    err.status = 409;
    throw err;
  }

  let userId = '';
  let session: { accessToken: string; refreshToken: string } | null = null;
  let requiresEmailConfirmation = false;

  if (!config.supabase.autoConfirmEmail) {
    // Use Supabase Auth signUp() so Supabase sends its verification email and respects
    // project-level email confirmation settings.
    const signUpRes = await signUpWithSupabasePassword({
      email: normalizedEmail,
      password: input.password,
      metadata: {
        full_name: input.full_name.trim(),
        phone: input.phone.trim(),
        address: input.address.trim(),
        role: 'customer',
      },
      emailRedirectTo: input.emailRedirectTo,
    });

    if (signUpRes.error) {
      const msg = signUpRes.error.message;
      const isDup =
        signUpRes.isDuplicateUser || /already.*registered|already.*exists/i.test(msg);
      const rawStatus = signUpRes.error.status || 400;
      const err = new Error(
        isDup ? 'An account with this email already exists.' : msg
      ) as Error & { status?: number };
      err.status = isDup ? 409 : rawStatus === 403 ? 400 : rawStatus;
      throw err;
    }

    if (signUpRes.isDuplicateUser || !signUpRes.userId) {
      const err = new Error('An account with this email already exists.') as Error & {
        status?: number;
      };
      err.status = 409;
      throw err;
    }

    userId = signUpRes.userId;
    if (signUpRes.session) {
      session = {
        accessToken: signUpRes.session.accessToken,
        refreshToken: signUpRes.session.refreshToken,
      };
    } else {
      requiresEmailConfirmation = true;
    }
  } else {
    // Auto-confirm mode: create confirmed user in Supabase Auth (auth.users)
    const { data: createdAuth, error: createErr } = await admin.auth.admin.createUser({
      email: normalizedEmail,
      password: input.password,
      email_confirm: true,
      user_metadata: {
        full_name: input.full_name.trim(),
        phone: input.phone.trim(),
        address: input.address.trim(),
        role: 'customer',
      },
    });

    if (createErr || !createdAuth.user) {
      const msg = sanitizeSupabaseErrorMessage(createErr || 'Could not create user account.');
      const isDup = /already.*registered|already.*exists/i.test(msg);
      const err = new Error(
        isDup ? 'An account with this email already exists.' : msg
      ) as Error & { status?: number };
      err.status = isDup ? 409 : 400;
      throw err;
    }

    userId = createdAuth.user.id;
  }

  // Insert matching public.profiles row once (role strictly locked to 'customer')
  let profileRow: Record<string, unknown> | null = null;
  const { data: existingProfileById } = await admin
    .from('profiles')
    .select('id, full_name, email, role, phone, address, is_demo, created_at')
    .eq('id', userId)
    .maybeSingle();

  if (existingProfileById) {
    profileRow = existingProfileById as Record<string, unknown>;
  } else {
    const { data: insertedProfile, error: profileErr } = await admin
      .from('profiles')
      .insert({
        id: userId,
        full_name: input.full_name.trim(),
        email: normalizedEmail,
        role: 'customer',
        phone: input.phone.trim(),
        address: input.address.trim(),
        is_demo: false,
      })
      .select('id, full_name, email, role, phone, address, is_demo, created_at')
      .single();

    if (profileErr || !insertedProfile) {
      // Roll back newly created auth.users record so no orphaned auth account remains
      await admin.auth.admin.deleteUser(userId).catch(() => {});
      const errMsg = sanitizeSupabaseErrorMessage(profileErr);
      const isDup =
        profileErr?.code === '23505' || /duplicate key|already exists/i.test(errMsg);
      const err = new Error(
        isDup
          ? 'An account with this email already exists.'
          : `Failed to initialize customer profile: ${errMsg}`
      ) as Error & { status?: number };
      err.status = isDup ? 409 : 500;
      throw err;
    }
    profileRow = insertedProfile as Record<string, unknown>;
  }

  // Welcome notification (idempotent check so it is only created once per user)
  const { count: existingNotifCount } = await admin
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (!existingNotifCount) {
    await admin.from('notifications').insert({
      user_id: userId,
      claim_id: null,
      title: 'Welcome to TrustLens AI',
      message:
        'Your customer return verification account is ready. Submit a return claim whenever you need authenticity verification.',
      type: 'info',
      is_read: false,
      is_demo: false,
    });
  }

  // If auto-confirm path was used, obtain a real user-scoped Supabase JWT session now
  if (!requiresEmailConfirmation && !session) {
    const signInRes = await signInWithSupabasePasswordDetailed(normalizedEmail, input.password);
    if (signInRes.session) {
      session = {
        accessToken: signInRes.session.accessToken,
        refreshToken: signInRes.session.refreshToken,
      };
    } else if (
      signInRes.error?.code === 'email_not_confirmed' ||
      /email not confirmed/i.test(signInRes.error?.message || '')
    ) {
      requiresEmailConfirmation = true;
    } else {
      const err = new Error(
        signInRes.error?.message ||
          'Account created, but automatic sign-in could not complete. Please sign in with your credentials.'
      ) as Error & { status?: number };
      err.status = signInRes.error?.status || 500;
      throw err;
    }
  }

  if (requiresEmailConfirmation || !session) {
    return {
      user: formatProfileRow(profileRow),
      token: null,
      refreshToken: null,
      requiresEmailConfirmation: true,
      message:
        'Account created! Please check your email inbox and confirm your email address before signing in.',
    };
  }

  return {
    user: formatProfileRow(profileRow),
    token: session.accessToken,
    refreshToken: session.refreshToken,
    requiresEmailConfirmation: false,
    message: null,
  };
}

export async function loginInSupabase(input: {
  email: string;
  password: string;
  requiredRole: 'customer' | 'admin';
}) {
  const signInRes = await signInWithSupabasePasswordDetailed(input.email, input.password);
  if (!signInRes.session) {
    const rawMsg = signInRes.error?.message || '';
    const errCode = signInRes.error?.code || '';
    const isUnconfirmed =
      errCode === 'email_not_confirmed' || /email not confirmed/i.test(rawMsg);
    const isInvalidCreds =
      errCode === 'invalid_credentials' || /invalid login credentials/i.test(rawMsg);

    let safeMessage: string;
    let status = signInRes.error?.status || 401;

    if (isUnconfirmed) {
      safeMessage =
        'Email not confirmed. Please check your email inbox and click the confirmation link before signing in.';
      status = 400;
    } else if (isInvalidCreds) {
      safeMessage =
        input.requiredRole === 'admin'
          ? 'Invalid administrator credentials.'
          : 'Invalid email or password.';
      status = 401;
    } else if (rawMsg) {
      safeMessage = rawMsg;
      if (status < 400 || status >= 600 || status === 403) status = 401;
    } else {
      safeMessage =
        input.requiredRole === 'admin'
          ? 'Invalid administrator credentials.'
          : 'Invalid email or password.';
      status = 401;
    }

    const err = new Error(safeMessage) as Error & { status?: number };
    err.status = status;
    throw err;
  }

  const session = signInRes.session;
  const admin = getSupabaseAdminClient();
  const { data: profileRow, error } = await admin
    .from('profiles')
    .select('id, full_name, email, role, phone, address, is_demo, created_at')
    .eq('id', session.userId)
    .maybeSingle();

  if (error || !profileRow) {
    const err = new Error('User profile not found in PostgreSQL. Please contact support.') as Error & {
      status?: number;
    };
    err.status = 401;
    throw err;
  }

  const user = formatProfileRow(profileRow);
  if (user.role !== input.requiredRole) {
    const err = new Error(
      input.requiredRole === 'admin'
        ? 'Customer accounts are not authorized to access the Admin Dashboard.'
        : 'Administrator accounts must sign in through the Admin Portal tab.'
    ) as Error & { status?: number };
    err.status = 401;
    throw err;
  }

  return {
    user,
    token: session.accessToken,
    refreshToken: session.refreshToken,
  };
}

export async function getSupabaseMe(userId: string, accessToken?: string) {
  const client = getSupabaseRlsOrServerClient(accessToken);
  const { data: profile } = await client
    .from('profiles')
    .select('id, full_name, email, role, phone, address, is_demo, created_at')
    .eq('id', userId)
    .maybeSingle();

  if (!profile) {
    return { authenticated: false, user: null, unreadNotifications: 0 };
  }

  const { count } = await client
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_read', false);

  return {
    authenticated: true,
    user: formatProfileRow(profile),
    unreadNotifications: count || 0,
  };
}

export async function updateProfileInSupabase(
  userId: string,
  updates: { full_name: string; phone: string; address: string },
  accessToken?: string
) {
  // User-scoped RLS client enforces profiles_update_own (cannot self-escalate role)
  const client = getSupabaseRlsOrServerClient(accessToken);
  const { data: updated, error } = await client
    .from('profiles')
    .update({
      full_name: updates.full_name.trim(),
      phone: updates.phone.trim(),
      address: updates.address.trim(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId)
    .select('id, full_name, email, role, phone, address, is_demo, created_at')
    .single();

  if (error || !updated) {
    throw new Error(`Failed to update profile: ${sanitizeSupabaseErrorMessage(error)}`);
  }

  // Keep Supabase Auth user_metadata in sync
  const admin = getSupabaseAdminClient();
  await admin.auth.admin
    .updateUserById(userId, {
      user_metadata: {
        full_name: updates.full_name.trim(),
        phone: updates.phone.trim(),
        address: updates.address.trim(),
      },
    })
    .catch(() => {});

  return formatProfileRow(updated);
}

export async function updatePasswordInSupabase(
  userId: string,
  email: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const verified = await signInWithSupabasePassword(email, currentPassword);
  if (!verified || verified.userId !== userId) {
    const err = new Error('Current password is incorrect.') as Error & { status?: number };
    err.status = 401;
    throw err;
  }

  const admin = getSupabaseAdminClient();
  const { error } = await admin.auth.admin.updateUserById(userId, {
    password: newPassword,
  });
  if (error) {
    throw new Error(`Failed to update password: ${sanitizeSupabaseErrorMessage(error)}`);
  }
}

export async function requestPasswordResetInSupabase(
  email: string,
  redirectTo?: string
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const client = getSupabaseRlsOrServerClient();
  const { error } = await client.auth.resetPasswordForEmail(normalized, {
    redirectTo: redirectTo || process.env.APP_URL || 'http://localhost:3000',
  });
  if (error) {
    throw new Error(`Password reset request failed: ${sanitizeSupabaseErrorMessage(error)}`);
  }
}

// ---------------------------------------------------------------------------
// Customer Operations (RLS-Enforced via User JWT when SUPABASE_ANON_KEY is set)
// ---------------------------------------------------------------------------

async function generateSupabaseClaimCode(isDemo: boolean): Promise<string> {
  const admin = getSupabaseAdminClient();
  const year = new Date().getFullYear();
  const prefix = isDemo ? 'TL-DEMO-' : `TL-${year}-`;

  const { count } = await admin
    .from('claims')
    .select('id', { count: 'exact', head: true })
    .eq('is_demo', isDemo);

  let nextNum = (count || 0) + 1;
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = `${prefix}${String(nextNum).padStart(4, '0')}`;
    const { data: exists } = await admin
      .from('claims')
      .select('id')
      .eq('claim_code', candidate)
      .maybeSingle();
    if (!exists) return candidate;
    nextNum += 1;
  }
  return `${prefix}${Date.now().toString().slice(-6)}`;
}

async function createSupabaseNotification(
  userId: string,
  claimId: number | null,
  title: string,
  message: string,
  type = 'info',
  isDemo = false
): Promise<void> {
  const admin = getSupabaseAdminClient();
  await admin.from('notifications').insert({
    user_id: userId,
    claim_id: claimId,
    title,
    message,
    type,
    is_read: false,
    is_demo: isDemo,
  });
}

export async function getCustomerDashboardSupabase(
  customerId: string,
  isDemo: boolean,
  accessToken?: string
) {
  const client = getSupabaseRlsOrServerClient(accessToken);

  const [{ data: claimsData }, { data: refundsData }] = await Promise.all([
    client
      .from('claims')
      .select('*')
      .eq('customer_id', customerId)
      .eq('is_demo', isDemo)
      .order('created_at', { ascending: false }),
    client
      .from('refunds')
      .select('refund_amount, refund_status')
      .eq('customer_id', customerId)
      .eq('is_demo', isDemo),
  ]);

  const claims = claimsData || [];
  const totalClaims = claims.length;
  let acceptedClaims = 0;
  let rejectedClaims = 0;
  let pendingClaims = 0;
  const statusMap = new Map<string, number>();

  for (const c of claims) {
    const st = String(c.status);
    statusMap.set(st, (statusMap.get(st) || 0) + 1);
    if (ACCEPTED_STATUSES.has(st)) acceptedClaims += 1;
    else if (st === 'Rejected') rejectedClaims += 1;
    else if (PENDING_STATUSES.has(st)) pendingClaims += 1;
  }

  const totalRefundAmount = (refundsData || [])
    .filter((r) => r.refund_status !== 'Failed')
    .reduce((sum, r) => sum + num(r.refund_amount), 0);

  const recentSlice = claims.slice(0, 8);
  const recentIds = recentSlice.map((c) => num(c.id));
  const imgCountMap = new Map<number, number>();
  const remarksMap = new Map<number, string>();
  const aiRowsByClaim = new Map<number, Array<Record<string, unknown>>>();

  if (recentIds.length > 0) {
    const [{ data: imgs }, { data: revs }, { data: dets }] = await Promise.all([
      client.from('uploaded_images').select('claim_id').in('claim_id', recentIds),
      client
        .from('admin_reviews')
        .select('claim_id, remarks, reviewed_at')
        .in('claim_id', recentIds)
        .order('reviewed_at', { ascending: false }),
      client
        .from('ai_detection_results')
        .select('claim_id, smaug_explanation, combined_assessment')
        .in('claim_id', recentIds),
    ]);

    for (const img of imgs || []) {
      const cid = num(img.claim_id);
      imgCountMap.set(cid, (imgCountMap.get(cid) || 0) + 1);
    }
    for (const rev of revs || []) {
      const cid = num(rev.claim_id);
      if (!remarksMap.has(cid)) {
        remarksMap.set(cid, String(rev.remarks || ''));
      }
    }
    for (const det of dets || []) {
      const cid = num(det.claim_id);
      const list = aiRowsByClaim.get(cid) || [];
      list.push(det as Record<string, unknown>);
      aiRowsByClaim.set(cid, list);
    }
  }

  const recentClaims = recentSlice.map((c) => {
    const f = formatClaimRow(c);
    const qual = summarizeQualitativeConfidence(aiRowsByClaim.get(f.id) || []);
    return {
      ...f,
      overall_confidence_level: qual.confidence_level,
      ai_status: qual.ai_status,
      image_count: imgCountMap.get(f.id) || 0,
      latest_remarks: remarksMap.get(f.id) || null,
    };
  });

  return {
    stats: {
      totalClaims,
      acceptedClaims,
      rejectedClaims,
      pendingClaims,
      totalRefundAmount,
    },
    statusBreakdown: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
    recentClaims,
  };
}

export async function getCustomerClaimsSupabase(
  customerId: string,
  isDemo: boolean,
  filters: { search: string; status: string },
  accessToken?: string
) {
  const client = getSupabaseRlsOrServerClient(accessToken);

  let query = client
    .from('claims')
    .select('*')
    .eq('customer_id', customerId)
    .eq('is_demo', isDemo)
    .order('created_at', { ascending: false });

  if (filters.status && filters.status !== 'all') {
    query = query.eq('status', filters.status);
  }

  const { data: claimsData, error } = await query;
  if (error) {
    throw new Error(`Failed to fetch claims: ${sanitizeSupabaseErrorMessage(error)}`);
  }

  let claims = claimsData || [];
  if (filters.search) {
    const q = filters.search.toLowerCase();
    claims = claims.filter(
      (c) =>
        String(c.claim_code || '').toLowerCase().includes(q) ||
        String(c.product_name || '').toLowerCase().includes(q) ||
        String(c.product_category || '').toLowerCase().includes(q)
    );
  }

  const ids = claims.map((c) => num(c.id));
  const imgCountMap = new Map<number, number>();
  const remarksMap = new Map<number, string>();
  const aiRowsByClaim = new Map<number, Array<Record<string, unknown>>>();

  if (ids.length > 0) {
    const [{ data: imgs }, { data: revs }, { data: dets }] = await Promise.all([
      client.from('uploaded_images').select('claim_id').in('claim_id', ids),
      client
        .from('admin_reviews')
        .select('claim_id, remarks, reason, reviewed_at')
        .in('claim_id', ids)
        .order('reviewed_at', { ascending: false }),
      client
        .from('ai_detection_results')
        .select('claim_id, smaug_explanation, combined_assessment')
        .in('claim_id', ids),
    ]);

    for (const img of imgs || []) {
      const cid = num(img.claim_id);
      imgCountMap.set(cid, (imgCountMap.get(cid) || 0) + 1);
    }
    for (const rev of revs || []) {
      const cid = num(rev.claim_id);
      if (!remarksMap.has(cid)) {
        const text = String(rev.remarks || '').trim() || String(rev.reason || '').trim();
        if (text) remarksMap.set(cid, text);
      }
    }
    for (const det of dets || []) {
      const cid = num(det.claim_id);
      const list = aiRowsByClaim.get(cid) || [];
      list.push(det as Record<string, unknown>);
      aiRowsByClaim.set(cid, list);
    }
  }

  return claims.map((c) => {
    const f = formatClaimRow(c);
    const qual = summarizeQualitativeConfidence(aiRowsByClaim.get(f.id) || []);
    return {
      ...f,
      overall_confidence_level: qual.confidence_level,
      ai_status: qual.ai_status,
      image_count: imgCountMap.get(f.id) || 0,
      admin_remarks: remarksMap.get(f.id) || null,
    };
  });
}

export async function getCustomerClaimDetailSupabase(
  claimId: number,
  customerId: string,
  accessToken?: string
) {
  const client = getSupabaseRlsOrServerClient(accessToken);
  const admin = getSupabaseAdminClient();

  const { data: claimRow } = await client
    .from('claims')
    .select('*')
    .eq('id', claimId)
    .eq('customer_id', customerId)
    .maybeSingle();

  if (!claimRow) return null;

  const [{ data: imagesData }, { data: detData }, { data: revData }, { data: refundRow }] =
    await Promise.all([
      client
        .from('uploaded_images')
        .select('*')
        .eq('claim_id', claimId)
        .order('id', { ascending: true }),
      client.from('ai_detection_results').select('*').eq('claim_id', claimId),
      client
        .from('admin_reviews')
        .select('*')
        .eq('claim_id', claimId)
        .order('reviewed_at', { ascending: false }),
      client.from('refunds').select('*').eq('claim_id', claimId).maybeSingle(),
    ]);

  const detByImageId = new Map<number, Record<string, unknown>>();
  for (const d of detData || []) {
    detByImageId.set(num(d.image_id), d);
  }

  const adminIds = Array.from(new Set((revData || []).map((r) => String(r.admin_id))));
  const adminNameMap = new Map<string, string>();
  if (adminIds.length > 0) {
    const { data: adminProfiles } = await admin
      .from('profiles')
      .select('id, full_name')
      .in('id', adminIds);
    for (const p of adminProfiles || []) {
      adminNameMap.set(String(p.id), String(p.full_name || 'Administrator'));
    }
  }

  if (
    String(claimRow.status || '') === 'AI Verification Pending' &&
    claimRow.is_demo !== true
  ) {
    const updatedMs = Date.parse(String(claimRow.updated_at || claimRow.created_at || ''));
    if (!Number.isNaN(updatedMs) && Date.now() - updatedMs > STUCK_PENDING_RECOVERY_AGE_MS) {
      void recoverPendingClaimByIdSupabase(claimId);
    }
  }

  return {
    claim: formatClaimRow(claimRow),
    images: (imagesData || []).map((img) =>
      formatImageWithDetection(img, detByImageId.get(num(img.id)) || null)
    ),
    reviews: (revData || []).map((r) => ({
      id: num(r.id),
      claim_id: num(r.claim_id),
      admin_id: String(r.admin_id),
      admin_name: adminNameMap.get(String(r.admin_id)) || 'Administrator',
      decision: String(r.decision),
      reason: String(r.reason || ''),
      remarks: String(r.remarks || ''),
      reviewed_at: String(r.reviewed_at || ''),
    })),
    refund: refundRow ? formatRefundRow(refundRow) : null,
  };
}

const AI_UPLOAD_SYNC_BUDGET_MS = 12_000;
const STUCK_PENDING_RECOVERY_AGE_MS = 90_000;
const activeRecoveryClaimIds = new Set<number>();

export async function recoverPendingClaimByIdSupabase(claimId: number): Promise<boolean> {
  if (activeRecoveryClaimIds.has(claimId)) return false;
  activeRecoveryClaimIds.add(claimId);

  const admin = getSupabaseAdminClient();
  const tempFiles: string[] = [];

  try {
    const { data: claim } = await admin
      .from('claims')
      .select('id, claim_code, customer_id, status, is_demo')
      .eq('id', claimId)
      .maybeSingle();

    if (!claim || claim.is_demo || String(claim.status) !== 'AI Verification Pending') {
      return false;
    }

    const [{ data: images }, { data: existingDets }] = await Promise.all([
      admin
        .from('uploaded_images')
        .select('id, storage_path, original_filename, mime_type')
        .eq('claim_id', claimId)
        .order('id', { ascending: true }),
      admin
        .from('ai_detection_results')
        .select('image_id, combined_assessment')
        .eq('claim_id', claimId),
    ]);

    if (!images || images.length === 0) {
      await admin
        .from('claims')
        .update({
          status: 'Manual Review Required',
          overall_ai_assessment: 'Detection Unavailable',
          updated_at: new Date().toISOString(),
        })
        .eq('id', claimId);
      return true;
    }

    const existingImageIds = new Set((existingDets || []).map((d) => num(d.image_id)));
    const missingImages = images.filter((img) => !existingImageIds.has(num(img.id)));

    if (missingImages.length > 0) {
      const preparedItems: Array<{ imageId: number; imagePath: string; mimeTypeHint: string }> = [];
      for (const img of missingImages) {
        const storagePath = String(img.storage_path || '');
        const buf = await downloadImageFromSupabaseStorage(storagePath);
        const ext = path.extname(String(img.original_filename || '') || storagePath) || '.jpg';
        const tempPath = path.join(os.tmpdir(), `trustlens-recover-${img.id}-${Date.now()}${ext}`);
        if (buf) {
          fs.writeFileSync(tempPath, buf);
          tempFiles.push(tempPath);
        }
        preparedItems.push({
          imageId: num(img.id),
          imagePath: tempPath,
          mimeTypeHint: String(img.mime_type || ''),
        });
      }

      const outputs = await runBatchImageDetection(
        preparedItems.map((item) => ({
          imagePath: item.imagePath,
          mimeTypeHint: item.mimeTypeHint,
        }))
      );

      const rowsToInsert = preparedItems.map((item, i) => {
        const aiResult = outputs[i];
        return {
          image_id: item.imageId,
          claim_id: claimId,
          smaug_available: aiResult.openai.available,
          smaug_prediction: aiResult.openai.assessment_label,
          smaug_confidence: null,
          smaug_explanation: serializeOpenAIAnalysis(aiResult.openai),
          univfd_available: false,
          univfd_prediction: null,
          univfd_confidence: null,
          univfd_explanation: null,
          combined_assessment: aiResult.combined.combined_assessment,
          combined_confidence: aiResult.combined.combined_confidence,
          decision_rule_notes: aiResult.combined.decision_rule_notes,
          model_status_message: aiResult.combined.model_status_message,
          is_demo: false,
        };
      });

      const { error: insErr } = await admin.from('ai_detection_results').insert(rowsToInsert);
      if (insErr) {
        console.error(
          `[TrustLens AI] Recovery insert failed for claim #${claimId}: ${sanitizeSupabaseErrorMessage(insErr)}`
        );
        return false;
      }
    }

    const { data: allDetRows } = await admin
      .from('ai_detection_results')
      .select('combined_assessment')
      .eq('claim_id', claimId);

    const assessments = (allDetRows || []).map((r) =>
      String(r.combined_assessment || 'Detection Unavailable')
    );
    let finalAssessment = 'Detection Unavailable';
    if (assessments.includes('Likely AI-Generated')) {
      finalAssessment = 'Likely AI-Generated';
    } else if (assessments.includes('Uncertain – Manual Review Required')) {
      finalAssessment = 'Uncertain – Manual Review Required';
    } else if (assessments.length > 0 && assessments.every((a) => a === 'Likely Genuine')) {
      finalAssessment = 'Likely Genuine';
    } else if (assessments.some((a) => a === 'Likely Genuine')) {
      finalAssessment = 'Uncertain – Manual Review Required';
    }

    const finalStatus =
      finalAssessment === 'Likely Genuine'
        ? 'AI Verification Completed'
        : 'Manual Review Required';

    await admin
      .from('claims')
      .update({
        status: finalStatus,
        overall_ai_assessment: finalAssessment,
        overall_confidence_score: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', claimId);

    await createSupabaseNotification(
      String(claim.customer_id),
      claimId,
      `AI Verification Update for ${String(claim.claim_code)}`,
      `Automated inspection finished with status: ${finalAssessment}. Claim is now ${finalStatus}.`,
      finalAssessment === 'Likely AI-Generated' ? 'warning' : 'info',
      false
    );

    console.info(
      `[TrustLens AI] Recovered pending claim #${claimId} (${String(claim.claim_code)}) -> ${finalStatus} (${finalAssessment}).`
    );
    return true;
  } catch (err) {
    console.error(
      `[TrustLens AI] Failed to recover pending claim #${claimId}:`,
      err instanceof Error ? err.message : err
    );
    return false;
  } finally {
    activeRecoveryClaimIds.delete(claimId);
    for (const f of tempFiles) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
    }
  }
}

export async function recoverStuckPendingClaimsSupabase(): Promise<void> {
  try {
    const admin = getSupabaseAdminClient();
    const { data: stuckClaims } = await admin
      .from('claims')
      .select('id')
      .eq('status', 'AI Verification Pending')
      .eq('is_demo', false)
      .order('id', { ascending: true })
      .limit(10);

    if (stuckClaims && stuckClaims.length > 0) {
      console.info(
        `[TrustLens AI] Resuming ${stuckClaims.length} pending AI verification claim(s) after server startup.`
      );
      for (const c of stuckClaims) {
        await recoverPendingClaimByIdSupabase(num(c.id));
      }
    }

    // Also auto-heal recent non-demo claims that had transient 503/unavailable Vision errors
    const { data: transientFailedDets } = await admin
      .from('ai_detection_results')
      .select('claim_id')
      .eq('is_demo', false)
      .eq('smaug_available', false)
      .in('model_status_message', ['Gemini Vision API Error', 'AI Vision Unavailable'])
      .order('id', { ascending: false })
      .limit(12);

    if (transientFailedDets && transientFailedDets.length > 0) {
      const claimIds = Array.from(
        new Set(transientFailedDets.map((r) => num(r.claim_id)).filter((id) => id > 0))
      ).slice(0, 3);
      for (const claimId of claimIds) {
        console.info(
          `[TrustLens AI] Retrying transient Vision API failure on claim #${claimId}...`
        );
        await reverifyAdminClaimSupabase(claimId, { onlyFailed: true });
      }
    }
  } catch (err) {
    console.warn(
      '[TrustLens AI] Startup pending claim recovery check warning:',
      err instanceof Error ? err.message : err
    );
  }
}

function cleanupTempFilesSafe(files: Express.Multer.File[]): void {
  for (const f of files) {
    if (f?.path && fs.existsSync(f.path)) {
      try {
        fs.unlinkSync(f.path);
      } catch {
        // ignore
      }
    }
  }
}

export async function createCustomerClaimSupabase(params: {
  customerId: string;
  isDemo: boolean;
  accessToken?: string;
  product_name: string;
  product_category: string;
  product_description: string;
  purchase_date: string | null;
  return_reason: string;
  damage_description: string;
  claim_amount: number;
  files: Express.Multer.File[];
  validatedMimeTypes: string[];
  viewTypes: string[];
}) {
  const userClient = getSupabaseRlsOrServerClient(params.accessToken);
  const admin = getSupabaseAdminClient();

  const claimCode = await generateSupabaseClaimCode(params.isDemo);
  const { data: insertedClaim, error: claimErr } = await userClient
    .from('claims')
    .insert({
      claim_code: claimCode,
      customer_id: params.customerId,
      product_name: params.product_name,
      product_category: params.product_category,
      product_description: params.product_description,
      purchase_date: params.purchase_date,
      return_reason: params.return_reason,
      damage_description: params.damage_description,
      claim_amount: params.claim_amount,
      status: 'Submitted',
      overall_ai_assessment: 'Detection Unavailable',
      is_demo: params.isDemo,
    })
    .select('*')
    .single();

  if (claimErr || !insertedClaim) {
    cleanupTempFilesSafe(params.files);
    throw new Error(`Failed to create claim: ${sanitizeSupabaseErrorMessage(claimErr)}`);
  }

  const claimId = num(insertedClaim.id);
  const uploadedStoragePaths: string[] = [];
  let aiJobHandedOff = false;

  try {
    await Promise.all([
      createSupabaseNotification(
        params.customerId,
        claimId,
        `Claim ${claimCode} Submitted`,
        `Your return claim for "${params.product_name}" has been received and queued for AI verification.`,
        'info',
        params.isDemo
      ),
      admin
        .from('claims')
        .update({ status: 'AI Verification Pending', updated_at: new Date().toISOString() })
        .eq('id', claimId),
    ]);

    const allowedViews = new Set(['front', 'back', 'side', 'damaged']);

    // Upload all images to Supabase Storage in parallel for fast, proxy-safe uploads
    const uploadResults = await Promise.all(
      params.files.map(async (file, i) => {
        const rawView = String(params.viewTypes[i] || 'front').toLowerCase();
        const viewType = allowedViews.has(rawView) ? rawView : 'front';
        const storedFilename = path.basename(file.path);
        const objectPath = `${params.customerId}/${claimId}/${storedFilename}`;
        const fileBuffer = fs.readFileSync(file.path);
        const uploadRes = await uploadImageToSupabaseStorage(
          objectPath,
          fileBuffer,
          params.validatedMimeTypes[i],
          { userAccessToken: params.accessToken }
        );
        if (!uploadRes.uploaded || !uploadRes.path) {
          throw new Error(
            `Cloud storage upload failed for "${file.originalname}": ${uploadRes.error || 'Unknown error'}`
          );
        }
        return {
          file,
          viewType,
          storagePath: uploadRes.path,
          mimeType: params.validatedMimeTypes[i],
        };
      })
    );

    for (const r of uploadResults) {
      uploadedStoragePaths.push(r.storagePath);
    }

    const uploadedImagesSummary: Array<{
      id: number;
      view_type: string;
      original_filename: string;
      mime_type: string;
      file_size: number;
    }> = [];
    const pendingDetectionItems: Array<{
      imageId: number;
      imagePath: string;
      mimeTypeHint: string;
    }> = [];

    for (const r of uploadResults) {
      const { data: imgRow, error: imgErr } = await userClient
        .from('uploaded_images')
        .insert({
          claim_id: claimId,
          customer_id: params.customerId,
          view_type: r.viewType,
          storage_path: r.storagePath,
          original_filename: r.file.originalname,
          mime_type: r.mimeType,
          file_size: r.file.size,
          is_demo: params.isDemo,
        })
        .select('id, view_type, original_filename, mime_type, file_size')
        .single();

      if (imgErr || !imgRow) {
        throw new Error(`Failed to record uploaded image: ${sanitizeSupabaseErrorMessage(imgErr)}`);
      }

      const imageId = num(imgRow.id);
      uploadedImagesSummary.push({
        id: imageId,
        view_type: String(imgRow.view_type),
        original_filename: String(imgRow.original_filename),
        mime_type: String(imgRow.mime_type),
        file_size: num(imgRow.file_size),
      });

      pendingDetectionItems.push({
        imageId,
        imagePath: r.file.path,
        mimeTypeHint: r.mimeType,
      });
    }

    // Run AI Vision analysis with a bounded synchronous wait so the HTTP upload response NEVER
    // stalls past reverse-proxy timeouts; if AI takes longer than 12s, it finishes cleanly in
    // the background and updates Supabase automatically.
    const aiJobPromise: Promise<Record<string, unknown> | null> = (async () => {
      try {
        const detectionOutputs: ImageDetectionPayload[] = await runBatchImageDetection(
          pendingDetectionItems.map((item) => ({
            imagePath: item.imagePath,
            mimeTypeHint: item.mimeTypeHint,
          }))
        );

        const rowsToInsert = pendingDetectionItems.map((item, i) => {
          const aiResult = detectionOutputs[i];
          return {
            image_id: item.imageId,
            claim_id: claimId,
            smaug_available: aiResult.openai.available,
            smaug_prediction: aiResult.openai.assessment_label,
            smaug_confidence: null,
            smaug_explanation: serializeOpenAIAnalysis(aiResult.openai),
            univfd_available: false,
            univfd_prediction: null,
            univfd_confidence: null,
            univfd_explanation: null,
            combined_assessment: aiResult.combined.combined_assessment,
            combined_confidence: aiResult.combined.combined_confidence,
            decision_rule_notes: aiResult.combined.decision_rule_notes,
            model_status_message: aiResult.combined.model_status_message,
            is_demo: params.isDemo,
          };
        });

        const { error: aiErr } = await admin.from('ai_detection_results').insert(rowsToInsert);
        if (aiErr) {
          console.error(
            `[TrustLens AI] Failed to save AI detection results for claim #${claimId}: ${sanitizeSupabaseErrorMessage(aiErr)}`
          );
          return null;
        }

        const summary = summarizeClaimAssessment(detectionOutputs);
        const [{ count: totalImageCount }, { data: allDetRows }] = await Promise.all([
          admin
            .from('uploaded_images')
            .select('id', { count: 'exact', head: true })
            .eq('claim_id', claimId),
          admin
            .from('ai_detection_results')
            .select('combined_assessment')
            .eq('claim_id', claimId),
        ]);

        const allImagesAnalyzed =
          (allDetRows?.length || 0) >= Math.max(1, totalImageCount || detectionOutputs.length);

        let finalAssessment = summary.overallAssessment;
        if (allDetRows && allDetRows.length > detectionOutputs.length) {
          const assessments = allDetRows.map((r) => String(r.combined_assessment || 'Detection Unavailable'));
          if (assessments.includes('Likely AI-Generated')) {
            finalAssessment = 'Likely AI-Generated';
          } else if (assessments.includes('Uncertain – Manual Review Required')) {
            finalAssessment = 'Uncertain – Manual Review Required';
          } else if (assessments.every((a) => a === 'Detection Unavailable')) {
            finalAssessment = 'Detection Unavailable';
          } else if (assessments.includes('Detection Unavailable')) {
            finalAssessment = 'Uncertain – Manual Review Required';
          } else {
            finalAssessment = 'Likely Genuine';
          }
        }
        const finalStatus = allImagesAnalyzed
          ? finalAssessment === 'Likely Genuine'
            ? 'AI Verification Completed'
            : 'Manual Review Required'
          : 'AI Verification Pending';

        const { data: finalClaim, error: updErr } = await admin
          .from('claims')
          .update({
            status: finalStatus,
            overall_ai_assessment: finalAssessment,
            overall_confidence_score: summary.overallConfidence,
            updated_at: new Date().toISOString(),
          })
          .eq('id', claimId)
          .select('*')
          .single();

        if (updErr) {
          console.error(
            `[TrustLens AI] Failed to finalize claim #${claimId}: ${sanitizeSupabaseErrorMessage(updErr)}`
          );
          return null;
        }

        if (allImagesAnalyzed) {
          await createSupabaseNotification(
            params.customerId,
            claimId,
            `AI Verification Update for ${claimCode}`,
            `Automated inspection finished with status: ${finalAssessment}. Claim is now ${finalStatus}.`,
            finalAssessment === 'Likely AI-Generated' ? 'warning' : 'info',
            params.isDemo
          );
        }

        return (finalClaim as Record<string, unknown>) || null;
      } catch (bgErr) {
        console.error(
          `[TrustLens AI] Background AI analysis error for claim #${claimId}:`,
          bgErr instanceof Error ? bgErr.message : bgErr
        );
        await admin
          .from('claims')
          .update({
            status: 'Manual Review Required',
            overall_ai_assessment: 'Detection Unavailable',
            updated_at: new Date().toISOString(),
          })
          .eq('id', claimId);
        return null;
      } finally {
        cleanupTempFilesSafe(params.files);
      }
    })();

    aiJobHandedOff = true;

    let budgetTimer: ReturnType<typeof setTimeout> | undefined;
    const completedClaim = await Promise.race([
      aiJobPromise,
      new Promise<null>((resolve) => {
        budgetTimer = setTimeout(() => resolve(null), AI_UPLOAD_SYNC_BUDGET_MS);
      }),
    ]);
    if (budgetTimer) clearTimeout(budgetTimer);

    const responseClaim = completedClaim
      ? formatClaimRow(completedClaim)
      : formatClaimRow({
          ...insertedClaim,
          status: 'AI Verification Pending',
        });

    return {
      claim: responseClaim,
      uploadedImages: uploadedImagesSummary,
      aiPending: !completedClaim,
    };
  } catch (err) {
    // Roll back partial cloud files & claim rows on upload/DB failure
    if (uploadedStoragePaths.length > 0) {
      await deleteImagesFromSupabaseStorage(uploadedStoragePaths);
    }
    await admin.from('claims').delete().eq('id', claimId);
    if (!aiJobHandedOff) {
      cleanupTempFilesSafe(params.files);
    }
    throw err;
  }
}

export async function addCustomerClaimEvidenceSupabase(params: {
  claimId: number;
  customerId: string;
  isDemo: boolean;
  accessToken?: string;
  initialBatch: boolean;
  files: Express.Multer.File[];
  validatedMimeTypes: string[];
  viewTypes: string[];
}) {
  const userClient = getSupabaseRlsOrServerClient(params.accessToken);
  const admin = getSupabaseAdminClient();

  const { data: claim } = await userClient
    .from('claims')
    .select('id, claim_code, status')
    .eq('id', params.claimId)
    .eq('customer_id', params.customerId)
    .maybeSingle();

  if (!claim) {
    cleanupTempFilesSafe(params.files);
    return null;
  }

  const uploadedStoragePaths: string[] = [];
  const insertedImageIds: number[] = [];
  let aiJobHandedOff = false;

  try {
    const allowedViews = new Set(['front', 'back', 'side', 'damaged']);

    // Upload additional evidence files to Supabase Storage in parallel
    const uploadResults = await Promise.all(
      params.files.map(async (f, i) => {
        const rawView = String(params.viewTypes[i] || 'damaged').toLowerCase();
        const viewType = allowedViews.has(rawView) ? rawView : 'damaged';
        const storedFilename = path.basename(f.path);
        const objectPath = `${params.customerId}/${params.claimId}/${storedFilename}`;

        const uploadRes = await uploadImageToSupabaseStorage(
          objectPath,
          fs.readFileSync(f.path),
          params.validatedMimeTypes[i],
          { userAccessToken: params.accessToken }
        );
        if (!uploadRes.uploaded || !uploadRes.path) {
          throw new Error(
            `Cloud storage upload failed for "${f.originalname}": ${uploadRes.error || 'Unknown error'}`
          );
        }
        return {
          file: f,
          viewType,
          storagePath: uploadRes.path,
          mimeType: params.validatedMimeTypes[i],
        };
      })
    );

    for (const r of uploadResults) {
      uploadedStoragePaths.push(r.storagePath);
    }

    const pendingDetectionItems: Array<{
      imageId: number;
      imagePath: string;
      mimeTypeHint: string;
    }> = [];

    for (const r of uploadResults) {
      const { data: imgRow, error: imgErr } = await userClient
        .from('uploaded_images')
        .insert({
          claim_id: params.claimId,
          customer_id: params.customerId,
          view_type: r.viewType,
          storage_path: r.storagePath,
          original_filename: r.file.originalname,
          mime_type: r.mimeType,
          file_size: r.file.size,
          is_demo: params.isDemo,
        })
        .select('id')
        .single();

      if (imgErr || !imgRow) {
        throw new Error(`Failed to record evidence image: ${sanitizeSupabaseErrorMessage(imgErr)}`);
      }
      const imageId = num(imgRow.id);
      insertedImageIds.push(imageId);
      pendingDetectionItems.push({
        imageId,
        imagePath: r.file.path,
        mimeTypeHint: r.mimeType,
      });
    }

    const aiJobPromise: Promise<boolean> = (async () => {
      try {
        const newDetections: ImageDetectionPayload[] = await runBatchImageDetection(
          pendingDetectionItems.map((item) => ({
            imagePath: item.imagePath,
            mimeTypeHint: item.mimeTypeHint,
          }))
        );

        const rowsToInsert = pendingDetectionItems.map((item, i) => {
          const aiResult = newDetections[i];
          return {
            image_id: item.imageId,
            claim_id: params.claimId,
            smaug_available: aiResult.openai.available,
            smaug_prediction: aiResult.openai.assessment_label,
            smaug_confidence: null,
            smaug_explanation: serializeOpenAIAnalysis(aiResult.openai),
            univfd_available: false,
            univfd_prediction: null,
            univfd_confidence: null,
            univfd_explanation: null,
            combined_assessment: aiResult.combined.combined_assessment,
            combined_confidence: aiResult.combined.combined_confidence,
            decision_rule_notes: aiResult.combined.decision_rule_notes,
            model_status_message: aiResult.combined.model_status_message,
            is_demo: params.isDemo,
          };
        });

        const { error: aiErr } = await admin.from('ai_detection_results').insert(rowsToInsert);
        if (aiErr) {
          console.error(
            `[TrustLens AI] Failed to save evidence AI results for claim #${params.claimId}: ${sanitizeSupabaseErrorMessage(aiErr)}`
          );
          return false;
        }

        // Aggregate across ALL saved detections for this claim so multi-batch uploads remain consistent
        let summary = summarizeClaimAssessment(newDetections);
        const [{ count: totalImageCount }, { data: allDetRows }] = await Promise.all([
          admin
            .from('uploaded_images')
            .select('id', { count: 'exact', head: true })
            .eq('claim_id', params.claimId),
          admin
            .from('ai_detection_results')
            .select('combined_assessment, combined_confidence')
            .eq('claim_id', params.claimId),
        ]);

        const allImagesAnalyzed =
          (allDetRows?.length || 0) >= Math.max(1, totalImageCount || newDetections.length);

        if (allDetRows && allDetRows.length > newDetections.length) {
          const assessments = allDetRows.map((r) => String(r.combined_assessment || 'Detection Unavailable'));
          let overallAssessment = 'Likely Genuine';
          if (assessments.includes('Likely AI-Generated')) {
            overallAssessment = 'Likely AI-Generated';
          } else if (assessments.includes('Uncertain – Manual Review Required')) {
            overallAssessment = 'Uncertain – Manual Review Required';
          } else if (assessments.every((a) => a === 'Detection Unavailable')) {
            overallAssessment = 'Detection Unavailable';
          } else if (assessments.includes('Detection Unavailable')) {
            overallAssessment = 'Uncertain – Manual Review Required';
          }
          const nextClaimStatus =
            overallAssessment === 'Likely Genuine'
              ? 'AI Verification Completed'
              : 'Manual Review Required';
          summary = {
            ...summary,
            overallAssessment: overallAssessment as typeof summary.overallAssessment,
            nextClaimStatus,
          };
        }

        const nextStatus = allImagesAnalyzed
          ? params.initialBatch
            ? summary.nextClaimStatus
            : 'Manual Review Required'
          : 'AI Verification Pending';

        await admin
          .from('claims')
          .update({
            status: nextStatus,
            overall_ai_assessment: summary.overallAssessment,
            overall_confidence_score: summary.overallConfidence,
            updated_at: new Date().toISOString(),
          })
          .eq('id', params.claimId);

        if (!params.initialBatch) {
          await createSupabaseNotification(
            params.customerId,
            params.claimId,
            `Additional Evidence Submitted (${claim.claim_code})`,
            `Uploaded ${params.files.length} additional image(s). Claim returned to manual admin review queue.`,
            'info',
            params.isDemo
          );
        }
        return true;
      } catch (bgErr) {
        console.error(
          `[TrustLens AI] Background evidence AI analysis error for claim #${params.claimId}:`,
          bgErr instanceof Error ? bgErr.message : bgErr
        );
        return false;
      } finally {
        cleanupTempFilesSafe(params.files);
      }
    })();

    aiJobHandedOff = true;

    let budgetTimer: ReturnType<typeof setTimeout> | undefined;
    const completedWithinBudget = await Promise.race([
      aiJobPromise,
      new Promise<boolean>((resolve) => {
        budgetTimer = setTimeout(() => resolve(false), AI_UPLOAD_SYNC_BUDGET_MS);
      }),
    ]);
    if (budgetTimer) clearTimeout(budgetTimer);

    const { data: uploadedImages } = await userClient
      .from('uploaded_images')
      .select('id, view_type, original_filename, mime_type, file_size')
      .eq('claim_id', params.claimId)
      .order('id', { ascending: true });

    return {
      uploadedCount: params.files.length,
      uploadedImages: (uploadedImages || []).map((img) => ({
        id: num(img.id),
        view_type: String(img.view_type),
        original_filename: String(img.original_filename),
        mime_type: String(img.mime_type),
        file_size: num(img.file_size),
      })),
      aiPending: !completedWithinBudget,
    };
  } catch (err) {
    if (uploadedStoragePaths.length > 0) {
      await deleteImagesFromSupabaseStorage(uploadedStoragePaths);
    }
    if (insertedImageIds.length > 0) {
      await admin.from('uploaded_images').delete().in('id', insertedImageIds);
    }
    if (!aiJobHandedOff) {
      cleanupTempFilesSafe(params.files);
    }
    throw err;
  }
}

export async function abortCustomerClaimSupabase(
  claimId: number,
  customerId: string,
  accessToken?: string
): Promise<{ status: number; error?: string; ok?: boolean }> {
  const userClient = getSupabaseRlsOrServerClient(accessToken);
  const admin = getSupabaseAdminClient();

  const { data: claim } = await userClient
    .from('claims')
    .select('id, customer_id, status')
    .eq('id', claimId)
    .eq('customer_id', customerId)
    .in('status', [
      'Submitted',
      'AI Verification Pending',
      'AI Verification Completed',
      'Manual Review Required',
    ])
    .maybeSingle();

  if (!claim) {
    return { status: 404, error: 'Claim not found or cannot be rolled back.' };
  }

  const { count: reviewCount } = await admin
    .from('admin_reviews')
    .select('id', { count: 'exact', head: true })
    .eq('claim_id', claimId);
  if ((reviewCount || 0) > 0) {
    return { status: 409, error: 'Reviewed claims cannot be aborted.' };
  }

  const { data: images } = await userClient
    .from('uploaded_images')
    .select('storage_path')
    .eq('claim_id', claimId);

  const cloudPaths = (images || []).map((i) => String(i.storage_path || '')).filter(Boolean);
  if (cloudPaths.length > 0) {
    await deleteImagesFromSupabaseStorage(cloudPaths);
  }

  const { error: delErr } = await userClient
    .from('claims')
    .delete()
    .eq('id', claimId)
    .eq('customer_id', customerId);

  if (delErr) {
    // Fallback via admin client only after ownership & 0-review checks above passed
    await admin.from('claims').delete().eq('id', claimId).eq('customer_id', customerId);
  }

  return { status: 200, ok: true };
}

export async function getCustomerRefundsSupabase(
  customerId: string,
  isDemo: boolean,
  accessToken?: string
) {
  const client = getSupabaseRlsOrServerClient(accessToken);
  const { data: refundsData } = await client
    .from('refunds')
    .select('*')
    .eq('customer_id', customerId)
    .eq('is_demo', isDemo)
    .order('initiated_at', { ascending: false });

  const refunds = refundsData || [];
  const claimIds = Array.from(new Set(refunds.map((r) => num(r.claim_id))));
  const claimMap = new Map<number, { claim_code: string; product_name: string; status: string }>();

  if (claimIds.length > 0) {
    const { data: claimsData } = await client
      .from('claims')
      .select('id, claim_code, product_name, status')
      .in('id', claimIds);
    for (const c of claimsData || []) {
      claimMap.set(num(c.id), {
        claim_code: String(c.claim_code),
        product_name: String(c.product_name),
        status: String(c.status),
      });
    }
  }

  return refunds.map((r) => {
    const f = formatRefundRow(r);
    const c = claimMap.get(f.claim_id);
    return {
      ...f,
      claim_code: c?.claim_code || '',
      product_name: c?.product_name || '',
      claim_status: c?.status || 'Accepted',
    };
  });
}

export async function getCustomerNotificationsSupabase(
  customerId: string,
  isDemo: boolean,
  accessToken?: string
) {
  const client = getSupabaseRlsOrServerClient(accessToken);
  const { data: notifsData } = await client
    .from('notifications')
    .select('*')
    .eq('user_id', customerId)
    .eq('is_demo', isDemo)
    .order('created_at', { ascending: false })
    .limit(100);

  const notifs = notifsData || [];
  const claimIds = Array.from(
    new Set(
      notifs
        .map((n) => (n.claim_id !== null && n.claim_id !== undefined ? num(n.claim_id) : 0))
        .filter((id) => id > 0)
    )
  );
  const claimCodeMap = new Map<number, string>();
  if (claimIds.length > 0) {
    const { data: claimsData } = await client
      .from('claims')
      .select('id, claim_code')
      .in('id', claimIds);
    for (const c of claimsData || []) {
      claimCodeMap.set(num(c.id), String(c.claim_code));
    }
  }

  return notifs.map((n) =>
    formatNotificationRow(
      n,
      n.claim_id !== null && n.claim_id !== undefined ? claimCodeMap.get(num(n.claim_id)) || null : null
    )
  );
}

export async function markAllNotificationsReadSupabase(
  customerId: string,
  accessToken?: string
): Promise<void> {
  const client = getSupabaseRlsOrServerClient(accessToken);
  await client.from('notifications').update({ is_read: true }).eq('user_id', customerId);
}

export async function markNotificationReadSupabase(
  notificationId: number,
  customerId: string,
  accessToken?: string
): Promise<void> {
  const client = getSupabaseRlsOrServerClient(accessToken);
  await client
    .from('notifications')
    .update({ is_read: true })
    .eq('id', notificationId)
    .eq('user_id', customerId);
}

// ---------------------------------------------------------------------------
// Private Evidence Image Streaming (Owner or Admin)
// ---------------------------------------------------------------------------

export async function getImageFileRecordSupabase(
  imageId: number,
  requester: { id: string; role: 'admin' | 'customer' },
  accessToken?: string
) {
  const client =
    requester.role === 'admin'
      ? getSupabaseAdminClient()
      : getSupabaseRlsOrServerClient(accessToken);

  const { data: img } = await client
    .from('uploaded_images')
    .select('id, claim_id, customer_id, storage_path, mime_type, original_filename')
    .eq('id', imageId)
    .maybeSingle();

  if (!img) return null;

  return {
    id: num(img.id),
    claim_id: num(img.claim_id),
    customer_id: String(img.customer_id),
    storage_path: String(img.storage_path || ''),
    mime_type: String(img.mime_type || 'image/jpeg'),
    original_filename: String(img.original_filename || ''),
  };
}

// ---------------------------------------------------------------------------
// Admin Operations (Server-verified admin role)
// ---------------------------------------------------------------------------

export async function getAdminDashboardSupabase(params: {
  search: string;
  statusFilter: string;
  aiFilter: string;
  sortField: string;
  sortOrder: 'asc' | 'desc';
}) {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const [
    { data: membersData },
    { data: imagesData },
    { data: claimsData },
    { data: aiData },
    { data: refundsData },
  ] = await Promise.all([
    admin
      .from('profiles')
      .select('id, full_name, email, created_at')
      .eq('role', 'customer')
      .eq('is_demo', isDemo),
    admin.from('uploaded_images').select('id, claim_id, uploaded_at').eq('is_demo', isDemo),
    admin.from('claims').select('*').eq('is_demo', isDemo),
    admin
      .from('ai_detection_results')
      .select('claim_id, combined_assessment, smaug_explanation')
      .eq('is_demo', isDemo),
    admin.from('refunds').select('refund_status, refund_amount').eq('is_demo', isDemo),
  ]);

  const members = membersData || [];
  const images = imagesData || [];
  const claims = claimsData || [];
  const aiRows = aiData || [];
  const refunds = refundsData || [];

  const memberMap = new Map<string, { full_name: string; email: string }>();
  for (const m of members) {
    memberMap.set(String(m.id), { full_name: String(m.full_name), email: String(m.email) });
  }

  const imageCountByClaim = new Map<number, number>();
  const uploadTrendMap = new Map<string, number>();
  const { current: currMonth, prev: prevMonth } = currentAndPrevMonth();

  let currImages = 0;
  let prevImages = 0;
  for (const img of images) {
    const cid = num(img.claim_id);
    imageCountByClaim.set(cid, (imageCountByClaim.get(cid) || 0) + 1);
    const m = ymOf(String(img.uploaded_at || ''));
    if (m) uploadTrendMap.set(m, (uploadTrendMap.get(m) || 0) + 1);
    if (m === currMonth) currImages += 1;
    else if (m === prevMonth) prevImages += 1;
  }

  let currMembers = 0;
  let prevMembers = 0;
  for (const m of members) {
    const ym = ymOf(String(m.created_at || ''));
    if (ym === currMonth) currMembers += 1;
    else if (ym === prevMonth) prevMembers += 1;
  }

  let accepted = 0;
  let rejected = 0;
  let pending = 0;
  let currAccepted = 0;
  let prevAccepted = 0;
  let currRejected = 0;
  let prevRejected = 0;

  for (const c of claims) {
    const st = String(c.status);
    const ym = ymOf(String(c.created_at || ''));
    if (ACCEPTED_STATUSES.has(st)) {
      accepted += 1;
      if (ym === currMonth) currAccepted += 1;
      else if (ym === prevMonth) prevAccepted += 1;
    } else if (st === 'Rejected') {
      rejected += 1;
      if (ym === currMonth) currRejected += 1;
      else if (ym === prevMonth) prevRejected += 1;
    } else if (PENDING_STATUSES.has(st)) {
      pending += 1;
    }
  }

  const totalRefundAmount = refunds
    .filter((r) => r.refund_status !== 'Failed')
    .reduce((sum, r) => sum + num(r.refund_amount), 0);

  const aiBreakdownMap = new Map<string, number>();
  const aiRowsByClaim = new Map<number, Array<Record<string, unknown>>>();
  for (const a of aiRows) {
    const label = String(a.combined_assessment || 'Detection Unavailable');
    aiBreakdownMap.set(label, (aiBreakdownMap.get(label) || 0) + 1);
    const cid = num(a.claim_id);
    const list = aiRowsByClaim.get(cid) || [];
    list.push(a as Record<string, unknown>);
    aiRowsByClaim.set(cid, list);
  }

  const refundAnalyticsMap = new Map<string, { count: number; amount: number }>();
  for (const r of refunds) {
    const st = String(r.refund_status);
    const cur = refundAnalyticsMap.get(st) || { count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += num(r.refund_amount);
    refundAnalyticsMap.set(st, cur);
  }

  // Filter & sort recent submissions
  let filtered = claims.map((c) => {
    const f = formatClaimRow(c);
    const cust = memberMap.get(f.customer_id);
    const qual = summarizeQualitativeConfidence(aiRowsByClaim.get(f.id) || []);
    return {
      ...f,
      overall_confidence_level: qual.confidence_level,
      ai_status: qual.ai_status,
      customer_name: cust?.full_name || 'Customer',
      customer_email: cust?.email || '',
      image_count: imageCountByClaim.get(f.id) || 0,
    };
  });

  if (params.search) {
    const q = params.search.toLowerCase();
    filtered = filtered.filter(
      (c) =>
        c.claim_code.toLowerCase().includes(q) ||
        c.customer_name.toLowerCase().includes(q) ||
        c.product_name.toLowerCase().includes(q)
    );
  }
  if (params.statusFilter !== 'all') {
    filtered = filtered.filter((c) => c.status === params.statusFilter);
  }
  if (params.aiFilter !== 'all') {
    filtered = filtered.filter((c) => c.overall_ai_assessment === params.aiFilter);
  }

  const dir = params.sortOrder === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    if (params.sortField === 'claim_amount') return (a.claim_amount - b.claim_amount) * dir;
    if (params.sortField === 'confidence') {
      return ((a.overall_confidence_score ?? -1) - (b.overall_confidence_score ?? -1)) * dir;
    }
    if (params.sortField === 'product_name') {
      return a.product_name.localeCompare(b.product_name) * dir;
    }
    return a.created_at.localeCompare(b.created_at) * dir;
  });

  const monthlyUploadTrends = Array.from(uploadTrendMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([month, count]) => ({ month, count }));

  return {
    demoMode: isDemo,
    stats: {
      totalMembers: members.length,
      totalImages: images.length,
      acceptedClaims: accepted,
      rejectedClaims: rejected,
      pendingClaims: pending,
      totalRefundAmount,
      deltas: {
        members: computeHistoricalDelta(currMembers, prevMembers),
        images: computeHistoricalDelta(currImages, prevImages),
        accepted: computeHistoricalDelta(currAccepted, prevAccepted),
        rejected: computeHistoricalDelta(currRejected, prevRejected),
      },
    },
    charts: {
      monthlyUploadTrends,
      claimStatusSummary: { accepted, rejected, pending },
      aiPredictionBreakdown: Array.from(aiBreakdownMap.entries()).map(([label, count]) => ({
        label,
        count,
      })),
      refundAnalytics: Array.from(refundAnalyticsMap.entries()).map(([status, v]) => ({
        status,
        count: v.count,
        amount: v.amount,
      })),
    },
    recentSubmissions: filtered.slice(0, 25),
  };
}

export async function getAdminMembersSupabase(params: { search: string; filter: string }) {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const [{ data: profilesData }, { data: claimsData }] = await Promise.all([
    admin
      .from('profiles')
      .select('id, full_name, email, phone, address, is_demo, created_at')
      .eq('role', 'customer')
      .eq('is_demo', isDemo)
      .order('created_at', { ascending: false }),
    admin.from('claims').select('customer_id, status').eq('is_demo', isDemo),
  ]);

  const statsMap = new Map<string, { total: number; accepted: number; rejected: number }>();
  for (const c of claimsData || []) {
    const cid = String(c.customer_id);
    const cur = statsMap.get(cid) || { total: 0, accepted: 0, rejected: 0 };
    cur.total += 1;
    if (ACCEPTED_STATUSES.has(String(c.status))) cur.accepted += 1;
    else if (c.status === 'Rejected') cur.rejected += 1;
    statsMap.set(cid, cur);
  }

  let members = (profilesData || []).map((p) => {
    const s = statsMap.get(String(p.id)) || { total: 0, accepted: 0, rejected: 0 };
    return {
      id: String(p.id),
      full_name: String(p.full_name || ''),
      email: String(p.email || ''),
      phone: String(p.phone || ''),
      address: String(p.address || ''),
      is_demo: boolToInt(p.is_demo),
      created_at: String(p.created_at || ''),
      total_claims: s.total,
      accepted_claims: s.accepted,
      rejected_claims: s.rejected,
    };
  });

  if (params.search) {
    const q = params.search.toLowerCase();
    members = members.filter(
      (m) =>
        m.full_name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q)
    );
  }
  if (params.filter === 'with_claims') {
    members = members.filter((m) => m.total_claims > 0);
  } else if (params.filter === 'no_claims') {
    members = members.filter((m) => m.total_claims === 0);
  }

  return members;
}

export async function getAdminMemberDetailSupabase(memberId: string) {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const { data: memberRow } = await admin
    .from('profiles')
    .select('id, full_name, email, phone, address, is_demo, created_at')
    .eq('id', memberId)
    .eq('role', 'customer')
    .eq('is_demo', isDemo)
    .maybeSingle();

  if (!memberRow) return null;

  const { data: claimsData } = await admin
    .from('claims')
    .select('*')
    .eq('customer_id', memberId)
    .eq('is_demo', isDemo)
    .order('created_at', { ascending: false });

  return {
    member: {
      id: String(memberRow.id),
      full_name: String(memberRow.full_name || ''),
      email: String(memberRow.email || ''),
      phone: String(memberRow.phone || ''),
      address: String(memberRow.address || ''),
      is_demo: boolToInt(memberRow.is_demo),
      created_at: String(memberRow.created_at || ''),
    },
    claims: (claimsData || []).map(formatClaimRow),
  };
}

export async function getAdminImagesSupabase(params: {
  search: string;
  viewFilter: string;
  assessmentFilter: string;
}) {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const [{ data: imgs }, { data: claims }, { data: profiles }, { data: dets }] = await Promise.all([
    admin
      .from('uploaded_images')
      .select('*')
      .eq('is_demo', isDemo)
      .order('uploaded_at', { ascending: false }),
    admin.from('claims').select('id, claim_code, product_name, status, customer_id').eq('is_demo', isDemo),
    admin.from('profiles').select('id, full_name').eq('is_demo', isDemo),
    admin
      .from('ai_detection_results')
      .select('image_id, combined_assessment, combined_confidence, smaug_prediction')
      .eq('is_demo', isDemo),
  ]);

  const claimMap = new Map<number, Record<string, unknown>>();
  for (const c of claims || []) claimMap.set(num(c.id), c);

  const profileMap = new Map<string, string>();
  for (const p of profiles || []) profileMap.set(String(p.id), String(p.full_name || ''));

  const detMap = new Map<number, Record<string, unknown>>();
  for (const d of dets || []) detMap.set(num(d.image_id), d);

  let rows = (imgs || []).map((img) => {
    const cid = num(img.claim_id);
    const c = claimMap.get(cid);
    const d = detMap.get(num(img.id));
    const custId = String(c?.customer_id || img.customer_id || '');
    return {
      id: num(img.id),
      claim_id: cid,
      view_type: String(img.view_type),
      original_filename: String(img.original_filename),
      mime_type: String(img.mime_type),
      file_size: num(img.file_size),
      is_demo: boolToInt(img.is_demo),
      uploaded_at: String(img.uploaded_at || ''),
      claim_code: String(c?.claim_code || ''),
      product_name: String(c?.product_name || ''),
      claim_status: String(c?.status || ''),
      customer_id: custId,
      customer_name: profileMap.get(custId) || 'Customer',
      combined_assessment: d?.combined_assessment ? String(d.combined_assessment) : null,
      combined_confidence: d ? numOrNull(d.combined_confidence) : null,
      openai_assessment: d?.smaug_prediction ? String(d.smaug_prediction) : null,
    };
  });

  if (params.viewFilter !== 'all') {
    rows = rows.filter((r) => r.view_type === params.viewFilter);
  }
  if (params.assessmentFilter !== 'all') {
    rows = rows.filter((r) => r.combined_assessment === params.assessmentFilter);
  }
  if (params.search) {
    const q = params.search.toLowerCase();
    rows = rows.filter(
      (r) =>
        r.claim_code.toLowerCase().includes(q) ||
        r.customer_name.toLowerCase().includes(q) ||
        r.original_filename.toLowerCase().includes(q) ||
        r.product_name.toLowerCase().includes(q)
    );
  }

  return rows;
}

export async function getAdminVerificationsSupabase(params: {
  search: string;
  assessment: string;
}) {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const [{ data: dets }, { data: imgs }, { data: claims }, { data: profiles }] = await Promise.all([
    admin
      .from('ai_detection_results')
      .select('*')
      .eq('is_demo', isDemo)
      .order('verified_at', { ascending: false }),
    admin.from('uploaded_images').select('id, view_type, original_filename, uploaded_at').eq('is_demo', isDemo),
    admin.from('claims').select('id, claim_code, product_name, status, customer_id').eq('is_demo', isDemo),
    admin.from('profiles').select('id, full_name').eq('is_demo', isDemo),
  ]);

  const imgMap = new Map<number, Record<string, unknown>>();
  for (const img of imgs || []) imgMap.set(num(img.id), img);

  const claimMap = new Map<number, Record<string, unknown>>();
  for (const c of claims || []) claimMap.set(num(c.id), c);

  const profileMap = new Map<string, string>();
  for (const p of profiles || []) profileMap.set(String(p.id), String(p.full_name || ''));

  let rows = (dets || []).map((d) => {
    const img = imgMap.get(num(d.image_id));
    const c = claimMap.get(num(d.claim_id));
    return {
      id: num(d.id),
      image_id: num(d.image_id),
      claim_id: num(d.claim_id),
      openai_analysis: parseOpenAIAnalysisFromRow(d),
      combined_assessment: String(d.combined_assessment || 'Detection Unavailable'),
      combined_confidence: numOrNull(d.combined_confidence),
      decision_rule_notes: String(d.decision_rule_notes || ''),
      model_status_message: String(d.model_status_message || ''),
      is_demo: boolToInt(d.is_demo),
      verified_at: String(d.verified_at || ''),
      view_type: String(img?.view_type || 'front'),
      original_filename: String(img?.original_filename || ''),
      uploaded_at: String(img?.uploaded_at || ''),
      claim_code: String(c?.claim_code || ''),
      product_name: String(c?.product_name || ''),
      claim_status: String(c?.status || ''),
      customer_name: profileMap.get(String(c?.customer_id || '')) || 'Customer',
    };
  });

  if (params.assessment !== 'all') {
    rows = rows.filter((r) => r.combined_assessment === params.assessment);
  }
  if (params.search) {
    const q = params.search.toLowerCase();
    rows = rows.filter(
      (r) =>
        r.claim_code.toLowerCase().includes(q) ||
        r.product_name.toLowerCase().includes(q) ||
        r.customer_name.toLowerCase().includes(q)
    );
  }

  return rows;
}

export async function reverifyAdminClaimSupabase(
  claimId: number,
  options?: { onlyFailed?: boolean }
) {
  const admin = getSupabaseAdminClient();
  const { data: claim } = await admin
    .from('claims')
    .select('id, claim_code, customer_id, status, is_demo')
    .eq('id', claimId)
    .maybeSingle();

  if (!claim) {
    return { status: 404, error: 'Claim not found.' };
  }
  if (claim.is_demo) {
    return {
      status: 400,
      error:
        'Demo claim AI verification reports are simulated samples and cannot be re-verified with live OpenAI Vision.',
    };
  }

  const { data: images } = await admin
    .from('uploaded_images')
    .select('id, storage_path, original_filename, mime_type')
    .eq('claim_id', claimId)
    .order('id', { ascending: true });

  if (!images || images.length === 0) {
    return { status: 400, error: 'No uploaded images associated with this claim.' };
  }

  const { data: existingDetRows } = await admin
    .from('ai_detection_results')
    .select('image_id, smaug_available, smaug_explanation, combined_assessment, combined_confidence, decision_rule_notes, model_status_message')
    .eq('claim_id', claimId);

  const existingDetByImageId = new Map<number, Record<string, unknown>>();
  for (const r of existingDetRows || []) {
    existingDetByImageId.set(num(r.image_id), r as Record<string, unknown>);
  }

  const imagesToProcess = options?.onlyFailed
    ? images.filter((img) => {
        const existing = existingDetByImageId.get(num(img.id));
        return !existing || !existing.smaug_available;
      })
    : images;

  const tempFiles: string[] = [];

  try {
    const preparedItems: Array<{ imageId: number; imagePath: string; mimeTypeHint: string }> = [];
    for (const img of imagesToProcess) {
      const storagePath = String(img.storage_path || '');
      const buf = await downloadImageFromSupabaseStorage(storagePath);
      const ext = path.extname(String(img.original_filename || '') || storagePath) || '.jpg';
      const tempPath = path.join(os.tmpdir(), `trustlens-reverify-${img.id}-${Date.now()}${ext}`);
      if (buf) {
        fs.writeFileSync(tempPath, buf);
        tempFiles.push(tempPath);
      }
      preparedItems.push({
        imageId: num(img.id),
        imagePath: tempPath,
        mimeTypeHint: String(img.mime_type || ''),
      });
    }

    const outputs = await runBatchImageDetection(
      preparedItems.map((item) => ({
        imagePath: item.imagePath,
        mimeTypeHint: item.mimeTypeHint,
      }))
    );

    for (let i = 0; i < preparedItems.length; i++) {
      const result = outputs[i];
      const imageId = preparedItems[i].imageId;
      const existing = existingDetByImageId.get(imageId);

      // Never overwrite a previously valid analysis with an unavailable error from a transient 503
      if (existing && Boolean(existing.smaug_available) && !result.openai.available) {
        continue;
      }

      const detectionPayload = {
        smaug_available: result.openai.available,
        smaug_prediction: result.openai.assessment_label,
        smaug_confidence: null,
        smaug_explanation: serializeOpenAIAnalysis(result.openai),
        univfd_available: false,
        univfd_prediction: null,
        univfd_confidence: null,
        univfd_explanation: null,
        combined_assessment: result.combined.combined_assessment,
        combined_confidence: result.combined.combined_confidence,
        decision_rule_notes: result.combined.decision_rule_notes,
        model_status_message: result.combined.model_status_message,
        verified_at: new Date().toISOString(),
      };

      if (existing) {
        await admin
          .from('ai_detection_results')
          .update(detectionPayload)
          .eq('image_id', imageId);
      } else {
        await admin.from('ai_detection_results').insert({
          image_id: imageId,
          claim_id: claimId,
          is_demo: false,
          ...detectionPayload,
        });
      }
    }

    // Recompute summary across all images of the claim (including preserved/already-succeeded ones)
    const { data: finalDetRows } = await admin
      .from('ai_detection_results')
      .select('image_id, smaug_explanation, combined_assessment, combined_confidence, decision_rule_notes, model_status_message')
      .eq('claim_id', claimId);

    const allPayloads: ImageDetectionPayload[] = (finalDetRows || []).map((row) => {
      const parsed = parseOpenAIAnalysisFromRow(row as Record<string, unknown>);
      return {
        image_path: '',
        openai: parsed!,
        combined: {
          combined_assessment: String(
            row.combined_assessment || 'Detection Unavailable'
          ) as ImageDetectionPayload['combined']['combined_assessment'],
          combined_confidence: null,
          decision_rule_notes: String(row.decision_rule_notes || ''),
          model_status_message: String(row.model_status_message || ''),
        },
      };
    });

    const summary = summarizeClaimAssessment(allPayloads.length > 0 ? allPayloads : outputs);
    const currentStatus = String(claim.status || '');
    const canUpdateStatus =
      currentStatus === 'Submitted' ||
      currentStatus === 'AI Verification Pending' ||
      currentStatus === 'Manual Review Required' ||
      currentStatus === 'AI Verification Completed';

    const updatePayload: Record<string, unknown> = {
      overall_ai_assessment: summary.overallAssessment,
      overall_confidence_score: summary.overallConfidence,
      updated_at: new Date().toISOString(),
    };
    if (canUpdateStatus) {
      updatePayload.status = summary.nextClaimStatus;
    }

    await admin.from('claims').update(updatePayload).eq('id', claimId);

    const usedProvider = outputs.find((o) => o.openai.available)?.openai.provider;
    const providerLabel =
      usedProvider === 'gemini'
        ? 'Gemini Vision'
        : usedProvider === 'openai'
        ? 'OpenAI Vision'
        : 'AI Vision';

    return {
      status: 200,
      summary,
      message: `Re-verification completed using ${providerLabel}.`,
    };
  } finally {
    for (const f of tempFiles) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
    }
  }
}

export async function getAdminClaimsSupabase(params: {
  bucket: string;
  search: string;
  aiFilter: string;
}) {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const [
    { data: claimsData },
    { data: profilesData },
    { data: imagesData },
    { data: reviewsData },
    { data: refundsData },
    { data: detectionsData },
  ] = await Promise.all([
    admin.from('claims').select('*').eq('is_demo', isDemo).order('created_at', { ascending: false }),
    admin.from('profiles').select('id, full_name, email').eq('is_demo', isDemo),
    admin.from('uploaded_images').select('claim_id').eq('is_demo', isDemo),
    admin
      .from('admin_reviews')
      .select('claim_id, reason, remarks, reviewed_at')
      .eq('is_demo', isDemo)
      .order('reviewed_at', { ascending: false }),
    admin.from('refunds').select('claim_id, refund_status').eq('is_demo', isDemo),
    admin
      .from('ai_detection_results')
      .select('claim_id, smaug_explanation, combined_assessment')
      .eq('is_demo', isDemo),
  ]);

  const profileMap = new Map<string, { full_name: string; email: string }>();
  for (const p of profilesData || []) {
    profileMap.set(String(p.id), { full_name: String(p.full_name || ''), email: String(p.email || '') });
  }

  const imgCountMap = new Map<number, number>();
  for (const i of imagesData || []) {
    const cid = num(i.claim_id);
    imgCountMap.set(cid, (imgCountMap.get(cid) || 0) + 1);
  }

  const detectionsByClaim = new Map<number, Array<Record<string, unknown>>>();
  for (const d of detectionsData || []) {
    const cid = num(d.claim_id);
    const list = detectionsByClaim.get(cid) || [];
    list.push(d as Record<string, unknown>);
    detectionsByClaim.set(cid, list);
  }

  const latestReviewMap = new Map<
    number,
    { reason: string; remarks: string; reviewed_at: string }
  >();
  for (const r of reviewsData || []) {
    const cid = num(r.claim_id);
    if (!latestReviewMap.has(cid)) {
      latestReviewMap.set(cid, {
        reason: String(r.reason || ''),
        remarks: String(r.remarks || ''),
        reviewed_at: String(r.reviewed_at || ''),
      });
    }
  }

  const refundStatusMap = new Map<number, string>();
  for (const rf of refundsData || []) {
    refundStatusMap.set(num(rf.claim_id), String(rf.refund_status));
  }

  let claims = (claimsData || []).map((c) => {
    const f = formatClaimRow(c);
    const cust = profileMap.get(f.customer_id);
    const rev = latestReviewMap.get(f.id);
    const qual = summarizeQualitativeConfidence(detectionsByClaim.get(f.id) || []);
    return {
      ...f,
      customer_name: cust?.full_name || 'Customer',
      customer_email: cust?.email || '',
      image_count: imgCountMap.get(f.id) || 0,
      overall_confidence_level: qual.confidence_level,
      ai_status: qual.ai_status,
      latest_reason: rev?.reason || null,
      latest_remarks: rev?.remarks || null,
      reviewed_at: rev?.reviewed_at || null,
      refund_status: refundStatusMap.get(f.id) || null,
    };
  });

  if (params.bucket === 'accepted') {
    claims = claims.filter((c) => ACCEPTED_STATUSES.has(c.status));
  } else if (params.bucket === 'rejected') {
    claims = claims.filter((c) => c.status === 'Rejected');
  } else if (params.bucket === 'pending') {
    claims = claims.filter((c) => PENDING_STATUSES.has(c.status));
  }

  if (params.aiFilter !== 'all') {
    claims = claims.filter((c) => c.overall_ai_assessment === params.aiFilter);
  }

  if (params.search) {
    const q = params.search.toLowerCase();
    claims = claims.filter(
      (c) =>
        c.claim_code.toLowerCase().includes(q) ||
        c.product_name.toLowerCase().includes(q) ||
        c.customer_name.toLowerCase().includes(q)
    );
  }

  return claims;
}

export async function getAdminClaimDetailSupabase(claimId: number) {
  const admin = getSupabaseAdminClient();
  const { data: claimRow } = await admin.from('claims').select('*').eq('id', claimId).maybeSingle();
  if (!claimRow) return null;

  const [
    { data: customer },
    { data: imagesData },
    { data: detData },
    { data: revData },
    { data: refundRow },
  ] = await Promise.all([
    admin
      .from('profiles')
      .select('full_name, email, phone, address')
      .eq('id', String(claimRow.customer_id))
      .maybeSingle(),
    admin.from('uploaded_images').select('*').eq('claim_id', claimId).order('id', { ascending: true }),
    admin.from('ai_detection_results').select('*').eq('claim_id', claimId),
    admin
      .from('admin_reviews')
      .select('*')
      .eq('claim_id', claimId)
      .order('reviewed_at', { ascending: false }),
    admin.from('refunds').select('*').eq('claim_id', claimId).maybeSingle(),
  ]);

  const detByImageId = new Map<number, Record<string, unknown>>();
  for (const d of detData || []) detByImageId.set(num(d.image_id), d);

  const adminIds = Array.from(new Set((revData || []).map((r) => String(r.admin_id))));
  const adminNameMap = new Map<string, string>();
  if (adminIds.length > 0) {
    const { data: admins } = await admin.from('profiles').select('id, full_name').in('id', adminIds);
    for (const a of admins || []) adminNameMap.set(String(a.id), String(a.full_name || 'Administrator'));
  }

  return {
    claim: {
      ...formatClaimRow(claimRow),
      customer_name: String(customer?.full_name || 'Customer'),
      customer_email: String(customer?.email || ''),
      customer_phone: String(customer?.phone || ''),
      customer_address: String(customer?.address || ''),
    },
    images: (imagesData || []).map((img) =>
      formatImageWithDetection(img, detByImageId.get(num(img.id)) || null)
    ),
    reviews: (revData || []).map((r) => ({
      id: num(r.id),
      claim_id: num(r.claim_id),
      admin_id: String(r.admin_id),
      admin_name: adminNameMap.get(String(r.admin_id)) || 'Administrator',
      decision: String(r.decision),
      reason: String(r.reason || ''),
      remarks: String(r.remarks || ''),
      reviewed_at: String(r.reviewed_at || ''),
    })),
    refund: refundRow ? formatRefundRow(refundRow) : null,
  };
}

export async function submitAdminClaimReviewSupabase(params: {
  claimId: number;
  adminId: string;
  decision: string;
  reason: string;
  remarks: string;
}) {
  const admin = getSupabaseAdminClient();
  const { data: claim } = await admin
    .from('claims')
    .select('id, claim_code, customer_id, claim_amount, product_name, is_demo')
    .eq('id', params.claimId)
    .maybeSingle();

  if (!claim) return null;

  const isDemo = Boolean(claim.is_demo);

  const { error: revErr } = await admin.from('admin_reviews').insert({
    claim_id: params.claimId,
    admin_id: params.adminId,
    decision: params.decision,
    reason: params.reason.trim(),
    remarks: params.remarks.trim(),
    is_demo: isDemo,
  });
  if (revErr) {
    throw new Error(`Failed to record review: ${sanitizeSupabaseErrorMessage(revErr)}`);
  }

  await admin
    .from('claims')
    .update({ status: params.decision, updated_at: new Date().toISOString() })
    .eq('id', params.claimId);

  if (params.decision === 'Accepted') {
    const { data: existingRefund } = await admin
      .from('refunds')
      .select('id')
      .eq('claim_id', params.claimId)
      .maybeSingle();

    if (!existingRefund) {
      const refCode = `${isDemo ? 'DEMO-' : ''}SIM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      await admin.from('refunds').insert({
        claim_id: params.claimId,
        customer_id: String(claim.customer_id),
        refund_amount: num(claim.claim_amount),
        refund_status: 'Pending',
        transaction_ref: refCode,
        notes: 'Simulated refund queued upon claim approval',
        is_demo: isDemo,
      });
    }

    await createSupabaseNotification(
      String(claim.customer_id),
      params.claimId,
      `Claim ${claim.claim_code} Accepted`,
      `Your return claim for "${claim.product_name}" was approved by an administrator. Simulated refund is queued.`,
      'success',
      isDemo
    );
  } else if (params.decision === 'Rejected') {
    await createSupabaseNotification(
      String(claim.customer_id),
      params.claimId,
      `Claim ${claim.claim_code} Rejected`,
      `Your return claim for "${claim.product_name}" was rejected. Reason: ${params.reason.trim()}`,
      'error',
      isDemo
    );
  } else {
    await createSupabaseNotification(
      String(claim.customer_id),
      params.claimId,
      `Additional Evidence Requested (${claim.claim_code})`,
      `Administrator requested additional evidence for "${claim.product_name}": ${params.remarks.trim()}`,
      'warning',
      isDemo
    );
  }

  return { ok: true, status: params.decision };
}

export async function getAdminRefundsSupabase(params: { statusFilter: string; search: string }) {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const [{ data: refundsData }, { data: claimsData }, { data: profilesData }] = await Promise.all([
    admin
      .from('refunds')
      .select('*')
      .eq('is_demo', isDemo)
      .order('initiated_at', { ascending: false }),
    admin.from('claims').select('id, claim_code, product_name, status').eq('is_demo', isDemo),
    admin.from('profiles').select('id, full_name, email').eq('is_demo', isDemo),
  ]);

  const claimMap = new Map<number, { claim_code: string; product_name: string; status: string }>();
  for (const c of claimsData || []) {
    claimMap.set(num(c.id), {
      claim_code: String(c.claim_code),
      product_name: String(c.product_name),
      status: String(c.status),
    });
  }

  const profileMap = new Map<string, { full_name: string; email: string }>();
  for (const p of profilesData || []) {
    profileMap.set(String(p.id), { full_name: String(p.full_name || ''), email: String(p.email || '') });
  }

  let rows = (refundsData || []).map((r) => {
    const f = formatRefundRow(r);
    const c = claimMap.get(f.claim_id);
    const p = profileMap.get(f.customer_id);
    return {
      ...f,
      claim_code: c?.claim_code || '',
      product_name: c?.product_name || '',
      claim_status: c?.status || 'Accepted',
      customer_name: p?.full_name || 'Customer',
      customer_email: p?.email || '',
    };
  });

  if (params.statusFilter !== 'all') {
    rows = rows.filter((r) => r.refund_status === params.statusFilter);
  }
  if (params.search) {
    const q = params.search.toLowerCase();
    rows = rows.filter(
      (r) =>
        r.claim_code.toLowerCase().includes(q) ||
        r.customer_name.toLowerCase().includes(q) ||
        r.transaction_ref.toLowerCase().includes(q)
    );
  }

  return rows;
}

export async function updateAdminRefundSupabase(params: {
  refundId: number;
  refund_status: string;
  notes: string;
}) {
  const admin = getSupabaseAdminClient();
  const { data: refund } = await admin
    .from('refunds')
    .select('*')
    .eq('id', params.refundId)
    .maybeSingle();

  if (!refund) return null;

  const { data: claim } = await admin
    .from('claims')
    .select('claim_code')
    .eq('id', num(refund.claim_id))
    .maybeSingle();

  await admin
    .from('refunds')
    .update({
      refund_status: params.refund_status,
      notes: params.notes.trim(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.refundId);

  let nextClaimStatus = 'Accepted';
  if (params.refund_status === 'Processing') nextClaimStatus = 'Refund Processing';
  else if (params.refund_status === 'Completed') nextClaimStatus = 'Refund Completed';

  await admin
    .from('claims')
    .update({ status: nextClaimStatus, updated_at: new Date().toISOString() })
    .eq('id', num(refund.claim_id));

  await createSupabaseNotification(
    String(refund.customer_id),
    num(refund.claim_id),
    `Refund Status Updated (${claim?.claim_code || refund.claim_id})`,
    `Simulated refund status changed to ${params.refund_status}.${params.notes.trim() ? ` Note: ${params.notes.trim()}` : ''}`,
    params.refund_status === 'Completed'
      ? 'success'
      : params.refund_status === 'Failed'
      ? 'error'
      : 'info',
    Boolean(refund.is_demo)
  );

  return { ok: true, refund_status: params.refund_status, claim_status: nextClaimStatus };
}

export async function getAdminAnalyticsSupabase() {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const [{ data: claims }, { data: imgs }, { data: refunds }, { data: dets }] = await Promise.all([
    admin.from('claims').select('created_at, status, product_category, claim_amount').eq('is_demo', isDemo),
    admin.from('uploaded_images').select('uploaded_at').eq('is_demo', isDemo),
    admin.from('refunds').select('initiated_at, refund_status, refund_amount').eq('is_demo', isDemo),
    admin
      .from('ai_detection_results')
      .select('combined_assessment, smaug_available, univfd_available')
      .eq('is_demo', isDemo),
  ]);

  const mClaims = new Map<string, { total: number; accepted: number; rejected: number }>();
  const catDist = new Map<string, { count: number; total_amount: number }>();
  for (const c of claims || []) {
    const m = ymOf(String(c.created_at || ''));
    if (m) {
      const cur = mClaims.get(m) || { total: 0, accepted: 0, rejected: 0 };
      cur.total += 1;
      if (ACCEPTED_STATUSES.has(String(c.status))) cur.accepted += 1;
      else if (c.status === 'Rejected') cur.rejected += 1;
      mClaims.set(m, cur);
    }
    const cat = String(c.product_category || 'Other');
    const cCur = catDist.get(cat) || { count: 0, total_amount: 0 };
    cCur.count += 1;
    cCur.total_amount += num(c.claim_amount);
    catDist.set(cat, cCur);
  }

  const mUploads = new Map<string, number>();
  for (const i of imgs || []) {
    const m = ymOf(String(i.uploaded_at || ''));
    if (m) mUploads.set(m, (mUploads.get(m) || 0) + 1);
  }

  const mRefunds = new Map<string, { count: number; amount: number }>();
  const refByStatus = new Map<string, { count: number; amount: number }>();
  for (const r of refunds || []) {
    const st = String(r.refund_status);
    const sCur = refByStatus.get(st) || { count: 0, amount: 0 };
    sCur.count += 1;
    sCur.amount += num(r.refund_amount);
    refByStatus.set(st, sCur);

    if (st !== 'Failed') {
      const m = ymOf(String(r.initiated_at || ''));
      if (m) {
        const cur = mRefunds.get(m) || { count: 0, amount: 0 };
        cur.count += 1;
        cur.amount += num(r.refund_amount);
        mRefunds.set(m, cur);
      }
    }
  }

  const detBreak = new Map<string, number>();
  let openaiRuns = 0;
  let manualReviewFlagged = 0;
  for (const d of dets || []) {
    const lbl = String(d.combined_assessment || 'Detection Unavailable');
    detBreak.set(lbl, (detBreak.get(lbl) || 0) + 1);
    if (d.smaug_available) openaiRuns += 1;
    if (lbl !== 'Likely Genuine') manualReviewFlagged += 1;
  }

  return {
    demoMode: isDemo,
    monthlyClaims: Array.from(mClaims.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({ month, ...v })),
    monthlyUploads: Array.from(mUploads.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, count]) => ({ month, count })),
    monthlyRefunds: Array.from(mRefunds.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({ month, ...v })),
    categoryDistribution: Array.from(catDist.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .map(([category, v]) => ({ category, ...v })),
    detectionBreakdown: Array.from(detBreak.entries()).map(([label, count]) => ({ label, count })),
    modelAvailability: {
      openai_runs: openaiRuns,
      manual_review_flagged: manualReviewFlagged,
      total_images_analyzed: (dets || []).length,
    },
    refundByStatus: Array.from(refByStatus.entries()).map(([status, v]) => ({ status, ...v })),
  };
}

export async function getAdminReportRowsSupabase(params: {
  startDate: string;
  endDate: string;
  status: string;
}) {
  const admin = getSupabaseAdminClient();
  const isDemo = await isSupabaseDemoModeEnabled();

  const [
    { data: claimsData },
    { data: profilesData },
    { data: detsData },
    { data: revsData },
    { data: refundsData },
  ] = await Promise.all([
    admin.from('claims').select('*').eq('is_demo', isDemo).order('created_at', { ascending: false }),
    admin.from('profiles').select('id, full_name, email').eq('is_demo', isDemo),
    admin.from('ai_detection_results').select('claim_id, smaug_prediction, model_status_message').eq('is_demo', isDemo),
    admin
      .from('admin_reviews')
      .select('claim_id, decision, reason, reviewed_at')
      .eq('is_demo', isDemo)
      .order('reviewed_at', { ascending: false }),
    admin.from('refunds').select('claim_id, refund_status').eq('is_demo', isDemo),
  ]);

  const profileMap = new Map<string, { full_name: string; email: string }>();
  for (const p of profilesData || []) {
    profileMap.set(String(p.id), { full_name: String(p.full_name || ''), email: String(p.email || '') });
  }

  const openaiMap = new Map<number, string[]>();
  for (const d of detsData || []) {
    const cid = num(d.claim_id);
    const list = openaiMap.get(cid) || [];
    list.push(String(d.smaug_prediction || 'Unavailable'));
    openaiMap.set(cid, list);
  }

  const revMap = new Map<number, { decision: string; reason: string }>();
  for (const r of revsData || []) {
    const cid = num(r.claim_id);
    if (!revMap.has(cid)) {
      revMap.set(cid, { decision: String(r.decision || ''), reason: String(r.reason || '') });
    }
  }

  const refMap = new Map<number, string>();
  for (const rf of refundsData || []) {
    refMap.set(num(rf.claim_id), String(rf.refund_status));
  }

  const rows = (claimsData || [])
    .filter((c) => {
      const dStr = String(c.created_at || '').slice(0, 10);
      if (params.startDate && dStr < params.startDate) return false;
      if (params.endDate && dStr > params.endDate) return false;
      if (params.status && params.status !== 'all' && String(c.status) !== params.status) return false;
      return true;
    })
    .map((c) => {
      const cid = num(c.id);
      const cust = profileMap.get(String(c.customer_id));
      const rev = revMap.get(cid);
      return {
        claim_code: String(c.claim_code),
        customer_name: cust?.full_name || 'Customer',
        customer_email: cust?.email || '',
        product_name: String(c.product_name),
        product_category: String(c.product_category),
        claim_amount: num(c.claim_amount),
        claim_status: String(c.status),
        overall_ai_assessment: String(c.overall_ai_assessment),
        overall_confidence_score: numOrNull(c.overall_confidence_score),
        is_demo: boolToInt(c.is_demo),
        created_at: String(c.created_at || ''),
        openai_outputs: (openaiMap.get(cid) || []).join(' | ') || 'Unavailable',
        admin_decision: rev?.decision || null,
        rejection_reason: rev?.reason || null,
        refund_status: refMap.get(cid) || null,
      };
    });

  return { rows, demoMode: isDemo };
}
