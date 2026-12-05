import crypto from 'crypto';
import dotenv from 'dotenv';
dotenv.config();

import { config } from '../server/config.ts';
import {
  deleteImagesFromSupabaseStorage,
  getSupabaseAdminClient,
} from '../server/services/supabaseClient.ts';

const BASE = `http://127.0.0.1:${config.port}`;

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];
function assertCheck(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${name} — ${detail}`);
}

async function jsonReq<T = Record<string, unknown>>(
  pathUrl: string,
  opts?: { method?: string; token?: string; body?: unknown }
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts?.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${pathUrl}`, {
    method: opts?.method || 'GET',
    headers,
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: T = {} as T;
  try {
    data = text ? (JSON.parse(text) as T) : ({} as T);
  } catch {
    data = { raw: text } as unknown as T;
  }
  return { status: res.status, data };
}

async function main() {
  const runId = crypto.randomBytes(4).toString('hex');
  const testEmail = `e2e-customer-${runId}@trustlens-test.local`;
  const testPassword = `E2ePass!${runId}9a`;
  const admin = getSupabaseAdminClient();

  let createdUserId: string | null = null;
  let createdClaimId: number | null = null;
  let createdImageStoragePath: string | null = null;

  try {
    console.log(`\n=== TrustLens AI End-to-End Live Supabase API Test Suite (run=${runId}) ===\n`);

    // 1. Health endpoints
    const health = await jsonReq<{ status: string; dataBackend: string; supabaseConfigured: boolean }>('/api/health');
    assertCheck(
      'GET /api/health reports DATA_BACKEND=supabase',
      health.status === 200 && health.data.dataBackend === 'supabase' && health.data.supabaseConfigured,
      JSON.stringify(health.data)
    );

    const supHealth = await jsonReq<{
      status: string;
      dataBackend: string;
      schemaV2Ready: boolean;
      anonConfigured: boolean;
      services: { auth: { ok: boolean }; database: { ok: boolean }; storage: { ok: boolean; bucketReady: boolean } };
    }>('/api/health/supabase');
    assertCheck(
      'GET /api/health/supabase reports all services OK + schemaV2Ready + anonConfigured',
      supHealth.status === 200 &&
        supHealth.data.status === 'ok' &&
        supHealth.data.schemaV2Ready === true &&
        supHealth.data.anonConfigured === true &&
        supHealth.data.services.auth.ok &&
        supHealth.data.services.database.ok &&
        supHealth.data.services.storage.bucketReady,
      `status=${supHealth.data.status}, v2=${supHealth.data.schemaV2Ready}, anon=${supHealth.data.anonConfigured}`
    );

    // 2. Customer registration
    const reg = await jsonReq<{ user: { id: string; email: string; role: string }; token: string }>(
      '/api/auth/register',
      {
        method: 'POST',
        body: {
          full_name: 'E2E Test Customer',
          email: testEmail,
          password: testPassword,
          phone: '+1 555 0199',
          address: '42 Cloud Ave',
        },
      }
    );
    createdUserId = reg.data.user?.id || null;
    assertCheck(
      'POST /api/auth/register creates Supabase Auth user & PostgreSQL profile',
      reg.status === 201 && Boolean(createdUserId) && Boolean(reg.data.token) && reg.data.user.role === 'customer',
      `status=${reg.status}, userId=${createdUserId}`
    );

    // Verify directly in PostgreSQL
    const { data: pgProfile } = await admin
      .from('profiles')
      .select('id, email, role, full_name')
      .eq('id', createdUserId!)
      .maybeSingle();
    assertCheck(
      'PostgreSQL public.profiles contains newly registered customer',
      Boolean(pgProfile) && pgProfile?.email === testEmail && pgProfile?.role === 'customer',
      pgProfile ? `found id=${pgProfile.id}` : 'NOT FOUND'
    );

    // 3. Customer login + role isolation
    const login = await jsonReq<{ user: { id: string; role: string }; token: string }>(
      '/api/auth/login/customer',
      {
        method: 'POST',
        body: { email: testEmail, password: testPassword },
      }
    );
    const customerToken = login.data.token;
    assertCheck(
      'POST /api/auth/login/customer authenticates via Supabase Auth',
      login.status === 200 && Boolean(customerToken) && login.data.user.id === createdUserId,
      `status=${login.status}`
    );

    const custToAdminLogin = await jsonReq('/api/auth/login/admin', {
      method: 'POST',
      body: { email: testEmail, password: testPassword },
    });
    assertCheck(
      'Customer blocked from /api/auth/login/admin (403)',
      custToAdminLogin.status === 403,
      `status=${custToAdminLogin.status}`
    );

    const custToAdminApi = await jsonReq('/api/admin/dashboard', { token: customerToken });
    assertCheck(
      'Customer blocked from /api/admin/dashboard (403)',
      custToAdminApi.status === 403,
      `status=${custToAdminApi.status}`
    );

    // 4. Customer profile retrieval & update
    const me = await jsonReq<{ authenticated: boolean; user: { id: string; full_name: string }; unreadNotifications: number }>(
      '/api/auth/me',
      { token: customerToken }
    );
    assertCheck(
      'GET /api/auth/me returns profile + unread notifications from Supabase',
      me.status === 200 && me.data.authenticated === true && me.data.user.id === createdUserId && me.data.unreadNotifications >= 1,
      `authenticated=${me.data.authenticated}, unread=${me.data.unreadNotifications}`
    );

    const profUpd = await jsonReq<{ user: { full_name: string; phone: string } }>(
      '/api/auth/profile',
      {
        method: 'PUT',
        token: customerToken,
        body: { full_name: 'E2E Customer Updated', phone: '+1 555 0200', address: '99 Supabase Blvd' },
      }
    );
    assertCheck(
      'PUT /api/auth/profile updates profile in PostgreSQL via RLS',
      profUpd.status === 200 && profUpd.data.user.full_name === 'E2E Customer Updated',
      `name=${profUpd.data.user?.full_name}`
    );

    // 5. Claim submission + valid PNG upload to Supabase Storage + AI detection
    const tinyPng = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const form = new FormData();
    form.append('product_name', 'E2E Wireless Studio Headset');
    form.append('product_category', 'Electronics');
    form.append('product_description', 'Black over-ear wireless headset');
    form.append('purchase_date', '2026-10-15');
    form.append('return_reason', 'Arrived Physically Damaged');
    form.append('damage_description', 'Cracked earcup hinge on unboxing');
    form.append('claim_amount', '249.50');
    form.append('view_types', JSON.stringify(['front']));
    form.append('images', new Blob([tinyPng], { type: 'image/png' }), 'damaged-headset.png');

    const submitRes = await fetch(`${BASE}/api/customer/claims`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${customerToken}` },
      body: form,
    });
    const submitJson = (await submitRes.json()) as {
      claim?: { id: number; claim_code: string; status: string };
      uploadedImages?: Array<{ id: number }>;
      error?: string;
    };
    createdClaimId = submitJson.claim?.id || null;
    const uploadedImgId = submitJson.uploadedImages?.[0]?.id || null;
    assertCheck(
      'POST /api/customer/claims saves claim, uploads PNG to Supabase Storage & records AI detection',
      submitRes.status === 201 && Boolean(createdClaimId) && Boolean(uploadedImgId),
      `status=${submitRes.status}, claimId=${createdClaimId}, imageId=${uploadedImgId}${submitJson.error ? `, err=${submitJson.error}` : ''}`
    );

    // Check PostgreSQL rows & Storage path directly
    const { data: pgImg } = await admin
      .from('uploaded_images')
      .select('id, storage_path, customer_id')
      .eq('id', uploadedImgId!)
      .maybeSingle();
    createdImageStoragePath = pgImg?.storage_path || null;
    assertCheck(
      'PostgreSQL uploaded_images stores RLS-aligned <user_uuid>/<claim_id>/... path',
      Boolean(createdImageStoragePath) && createdImageStoragePath!.startsWith(`${createdUserId}/${createdClaimId}/`),
      `storage_path=${createdImageStoragePath}`
    );

    const { data: pgAi } = await admin
      .from('ai_detection_results')
      .select('id, combined_assessment')
      .eq('claim_id', createdClaimId!)
      .maybeSingle();
    assertCheck(
      'PostgreSQL ai_detection_results recorded for uploaded image',
      Boolean(pgAi),
      `assessment=${pgAi?.combined_assessment}`
    );

    // 6. Customer claim listing, dashboard, detail & image streaming
    const listClaims = await jsonReq<{ claims: Array<{ id: number }> }>('/api/customer/claims', {
      token: customerToken,
    });
    assertCheck(
      'GET /api/customer/claims lists newly submitted claim from Supabase',
      listClaims.status === 200 && listClaims.data.claims.some((c) => c.id === createdClaimId),
      `count=${listClaims.data.claims?.length}`
    );

    const claimDetail = await jsonReq<{
      claim: { id: number };
      images: Array<{ id: number }>;
    }>(`/api/customer/claims/${createdClaimId}`, { token: customerToken });
    assertCheck(
      'GET /api/customer/claims/:id returns claim + images + AI detection from Supabase',
      claimDetail.status === 200 && claimDetail.data.images.length === 1,
      `images=${claimDetail.data.images?.length}`
    );

    const imgFetch = await fetch(`${BASE}/api/images/${uploadedImgId}/file`, {
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    const imgBytes = Buffer.from(await imgFetch.arrayBuffer());
    assertCheck(
      'GET /api/images/:id/file streams PNG directly from private Supabase Storage for owner',
      imgFetch.status === 200 && imgBytes.equals(tinyPng),
      `status=${imgFetch.status}, bytes=${imgBytes.length}`
    );

    // 7. Admin login, dashboard, review & refund workflow
    const adminLogin = await jsonReq<{ user: { id: string; role: string }; token: string }>(
      '/api/auth/login/admin',
      {
        method: 'POST',
        body: { email: config.demoAdmin.email, password: config.demoAdmin.password },
      }
    );
    const adminToken = adminLogin.data.token;
    assertCheck(
      'POST /api/auth/login/admin authenticates administrator via Supabase Auth',
      adminLogin.status === 200 && adminLogin.data.user.role === 'admin' && Boolean(adminToken),
      `status=${adminLogin.status}`
    );

    const adminImgFetch = await fetch(`${BASE}/api/images/${uploadedImgId}/file`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assertCheck(
      'GET /api/images/:id/file allows authenticated Admin to inspect customer evidence',
      adminImgFetch.status === 200,
      `status=${adminImgFetch.status}`
    );

    const adminDash = await jsonReq<{ stats: { totalMembers: number }; recentSubmissions: unknown[] }>(
      '/api/admin/dashboard',
      { token: adminToken }
    );
    assertCheck(
      'GET /api/admin/dashboard loads stats & submissions from Supabase',
      adminDash.status === 200 && typeof adminDash.data.stats?.totalMembers === 'number',
      `totalMembers=${adminDash.data.stats?.totalMembers}`
    );

    // Admin accepts claim -> creates admin_reviews, updates claim status, queues refund, sends notification
    const reviewRes = await jsonReq<{ ok: boolean; status: string }>(
      `/api/admin/claims/${createdClaimId}/review`,
      {
        method: 'POST',
        token: adminToken,
        body: { decision: 'Accepted', reason: '', remarks: 'E2E verified genuine defect' },
      }
    );
    assertCheck(
      'POST /api/admin/claims/:id/review saves review, updates status, queues refund & notifies customer',
      reviewRes.status === 200 && reviewRes.data.ok === true && reviewRes.data.status === 'Accepted',
      `status=${reviewRes.status}`
    );

    // Verify refund created & update refund to Completed
    const { data: pgRefund } = await admin
      .from('refunds')
      .select('id, refund_status')
      .eq('claim_id', createdClaimId!)
      .maybeSingle();
    assertCheck(
      'PostgreSQL refunds record created upon approval',
      Boolean(pgRefund) && pgRefund?.refund_status === 'Pending',
      `refundId=${pgRefund?.id}, status=${pgRefund?.refund_status}`
    );

    const refPatch = await jsonReq<{ ok: boolean; claim_status: string }>(
      `/api/admin/refunds/${pgRefund!.id}`,
      {
        method: 'PATCH',
        token: adminToken,
        body: { refund_status: 'Completed', notes: 'E2E payout completed' },
      }
    );
    assertCheck(
      'PATCH /api/admin/refunds/:id updates refund & claim status to Refund Completed',
      refPatch.status === 200 && refPatch.data.claim_status === 'Refund Completed',
      `claim_status=${refPatch.data.claim_status}`
    );

    // Verify customer sees completed refund and notifications
    const custRefunds = await jsonReq<{ refunds: Array<{ claim_id: number; refund_status: string }> }>(
      '/api/customer/refunds',
      { token: customerToken }
    );
    assertCheck(
      'GET /api/customer/refunds returns customer refund from Supabase',
      custRefunds.status === 200 &&
        custRefunds.data.refunds.some((r) => r.claim_id === createdClaimId && r.refund_status === 'Completed'),
      `count=${custRefunds.data.refunds?.length}`
    );

    const custNotifs = await jsonReq<{ notifications: Array<{ id: number }> }>(
      '/api/customer/notifications',
      { token: customerToken }
    );
    assertCheck(
      'GET /api/customer/notifications returns claim & refund alerts from Supabase',
      custNotifs.status === 200 && custNotifs.data.notifications.length >= 3,
      `count=${custNotifs.data.notifications?.length}`
    );

    const readAll = await jsonReq<{ ok: boolean }>('/api/customer/notifications/read-all', {
      method: 'PATCH',
      token: customerToken,
    });
    assertCheck(
      'PATCH /api/customer/notifications/read-all updates is_read via RLS',
      readAll.status === 200 && readAll.data.ok === true,
      `status=${readAll.status}`
    );
  } finally {
    console.log('\nCleaning up E2E test customer, claim, and storage object...');
    if (createdImageStoragePath) {
      await deleteImagesFromSupabaseStorage([createdImageStoragePath]);
    }
    if (createdClaimId) {
      await admin.from('claims').delete().eq('id', createdClaimId);
    }
    if (createdUserId) {
      await admin.from('notifications').delete().eq('user_id', createdUserId);
      await admin.from('profiles').delete().eq('id', createdUserId);
      await admin.auth.admin.deleteUser(createdUserId).catch(() => {});
    }
    // Re-sync identity sequences so E2E test didn't leave gaps/drift
    try {
      await admin.rpc('sync_identity_sequences');
    } catch {
      // ignore cleanup sequence warning
    }
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== E2E Summary: ${checks.length - failed.length}/${checks.length} checks passed ===`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('E2E suite crashed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
