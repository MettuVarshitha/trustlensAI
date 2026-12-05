import crypto from 'crypto';
import dotenv from 'dotenv';
dotenv.config();

import {
  createSupabaseUserClient,
  deleteImagesFromSupabaseStorage,
  getSupabaseAdminClient,
  getSupabaseAnonClient,
  signInWithSupabasePassword,
  validateSupabaseEnv,
} from '../server/services/supabaseClient.ts';
import { config } from '../server/config.ts';

interface TestResult {
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestResult[] = [];

function record(name: string, passed: boolean, detail: string) {
  results.push({ name, passed, detail });
  console.log(`${passed ? '[PASS]' : '[FAIL]'} ${name} — ${detail}`);
}

async function main() {
  const env = validateSupabaseEnv();
  if (!env.adminConfigured || !env.anonConfigured) {
    console.error(
      'RLS security tests require SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.'
    );
    console.error(`Missing: [${env.missing.join(', ')}] Warnings: [${env.warnings.join('; ')}]`);
    process.exit(1);
  }

  const admin = getSupabaseAdminClient();
  const anon = getSupabaseAnonClient();
  const runId = crypto.randomBytes(4).toString('hex');
  const password = `RlsTest!${runId}Aa9`;

  const emailA = `rls-cust-a-${runId}@trustlens-test.local`;
  const emailB = `rls-cust-b-${runId}@trustlens-test.local`;
  const emailAdmin = `rls-admin-${runId}@trustlens-test.local`;

  const createdUserIds: string[] = [];
  const createdStoragePaths: string[] = [];
  let claimBId: number | null = null;
  let claimAId: number | null = null;

  try {
    console.log(`\n=== TrustLens AI Row Level Security (RLS) Verification Suite (run=${runId}) ===\n`);

    // 1. Provision isolated temporary test users
    const createPersona = async (email: string, fullName: string, role: 'customer' | 'admin') => {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, role },
      });
      if (error || !data.user) {
        throw new Error(`Failed creating test persona ${email}: ${error?.message}`);
      }
      createdUserIds.push(data.user.id);
      const { error: pErr } = await admin.from('profiles').insert({
        id: data.user.id,
        full_name: fullName,
        email,
        role,
        phone: '+1 555 0100',
        address: 'RLS Verification Harness',
      });
      if (pErr) throw new Error(`Failed inserting profile for ${email}: ${pErr.message}`);
      const session = await signInWithSupabasePassword(email, password);
      if (!session) throw new Error(`Failed signing in test persona ${email}`);
      return { id: data.user.id, token: session.accessToken, client: createSupabaseUserClient(session.accessToken) };
    };

    const custA = await createPersona(emailA, 'RLS Customer A', 'customer');
    const custB = await createPersona(emailB, 'RLS Customer B', 'customer');
    const adminPersona = await createPersona(emailAdmin, 'RLS Admin', 'admin');

    // Seed fixtures owned by Customer B
    const { data: claimB, error: claimBErr } = await custB.client
      .from('claims')
      .insert({
        claim_code: `RLS-B-${runId.toUpperCase()}`,
        customer_id: custB.id,
        product_name: 'RLS Test Headphones B',
        product_category: 'Electronics',
        product_description: 'Private fixture owned by Customer B',
        return_reason: 'Defective / Not Functioning',
        damage_description: 'Audio channel dead',
        claim_amount: 199.99,
        status: 'Submitted',
        overall_ai_assessment: 'Detection Unavailable',
      })
      .select('id')
      .single();
    if (claimBErr || !claimB) throw new Error(`Failed seeding Customer B claim: ${claimBErr?.message}`);
    claimBId = Number(claimB.id);

    // Upload a tiny valid PNG for Customer B via Customer B's RLS-enforced JWT
    const tinyPng = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const pathB = `${custB.id}/${claimBId}/evidence-b.png`;
    const { error: upBErr } = await custB.client.storage
      .from(config.supabase.storageBucket)
      .upload(pathB, tinyPng, { contentType: 'image/png', upsert: true });
    record('Storage: Customer B uploads under own <uid_B> prefix', !upBErr, upBErr ? upBErr.message : 'Uploaded cleanly');
    if (!upBErr) createdStoragePaths.push(pathB);

    const { data: imgB, error: imgBErr } = await custB.client
      .from('uploaded_images')
      .insert({
        claim_id: claimBId,
        customer_id: custB.id,
        view_type: 'front',
        storage_path: pathB,
        original_filename: 'evidence-b.png',
        mime_type: 'image/png',
        file_size: tinyPng.length,
      })
      .select('id')
      .single();
    if (imgBErr || !imgB) throw new Error(`Failed seeding Customer B image: ${imgBErr?.message}`);

    await admin.from('ai_detection_results').insert({
      image_id: Number(imgB.id),
      claim_id: claimBId,
      combined_assessment: 'Detection Unavailable',
      decision_rule_notes: 'RLS test fixture',
      model_status_message: 'Test',
    });

    await adminPersona.client.from('admin_reviews').insert({
      claim_id: claimBId,
      admin_id: adminPersona.id,
      decision: 'Accepted',
      reason: '',
      remarks: 'RLS admin review test',
    });

    await adminPersona.client.from('refunds').insert({
      claim_id: claimBId,
      customer_id: custB.id,
      refund_amount: 199.99,
      refund_status: 'Pending',
      transaction_ref: `RLS-REF-${runId}`,
      notes: 'RLS test refund',
    });

    await adminPersona.client.from('notifications').insert({
      user_id: custB.id,
      claim_id: claimBId,
      title: 'RLS Private Notice',
      message: 'Private notification for Customer B',
      type: 'info',
      is_read: false,
    });

    // 2. Anonymous (no JWT) must see 0 rows across all 8 tables
    const allTables = [
      'profiles',
      'claims',
      'uploaded_images',
      'ai_detection_results',
      'admin_reviews',
      'refunds',
      'notifications',
      'app_settings',
    ];
    for (const tbl of allTables) {
      const { data, error } = await anon.from(tbl).select('*').limit(5);
      const blocked = Boolean(error) || (data || []).length === 0;
      record(
        `Anonymous SELECT blocked on ${tbl}`,
        blocked,
        error ? `denied (${error.code})` : `0 rows returned`
      );
    }

    // 3. Customer A own permissions & privilege-escalation prevention
    const { data: ownProf } = await custA.client.from('profiles').select('id, role').eq('id', custA.id);
    record('Customer A reads own profile', (ownProf || []).length === 1, `rows=${(ownProf || []).length}`);

    const { error: escErr } = await custA.client
      .from('profiles')
      .update({ role: 'admin' })
      .eq('id', custA.id);
    const { data: checkRole } = await admin.from('profiles').select('role').eq('id', custA.id).single();
    record(
      'Customer A CANNOT self-escalate profiles.role to admin',
      Boolean(escErr) && checkRole?.role === 'customer',
      `error=${escErr?.message || 'none'}, actual_role=${checkRole?.role}`
    );

    const { data: claimA, error: claimAErr } = await custA.client
      .from('claims')
      .insert({
        claim_code: `RLS-A-${runId.toUpperCase()}`,
        customer_id: custA.id,
        product_name: 'RLS Test Watch A',
        product_category: 'Accessories',
        product_description: 'Private fixture owned by Customer A',
        return_reason: 'Arrived Physically Damaged',
        damage_description: 'Scratched crystal',
        claim_amount: 89.0,
        status: 'Submitted',
        overall_ai_assessment: 'Detection Unavailable',
      })
      .select('id')
      .single();
    claimAId = claimA ? Number(claimA.id) : null;
    record('Customer A creates own claim', !claimAErr && Boolean(claimAId), claimAErr ? claimAErr.message : `claimId=${claimAId}`);

    // 4. Customer A cross-tenant isolation against Customer B
    const { data: readProfB } = await custA.client.from('profiles').select('id').eq('id', custB.id);
    record('Customer A blocked from Customer B profile', (readProfB || []).length === 0, `rows=${(readProfB || []).length}`);

    const { data: readClaimB } = await custA.client.from('claims').select('id').eq('id', claimBId);
    record('Customer A blocked from Customer B claim', (readClaimB || []).length === 0, `rows=${(readClaimB || []).length}`);

    const { data: readImgB } = await custA.client.from('uploaded_images').select('id').eq('claim_id', claimBId);
    record('Customer A blocked from Customer B uploaded_images', (readImgB || []).length === 0, `rows=${(readImgB || []).length}`);

    const { data: readAiB } = await custA.client.from('ai_detection_results').select('id').eq('claim_id', claimBId);
    record('Customer A blocked from Customer B ai_detection_results', (readAiB || []).length === 0, `rows=${(readAiB || []).length}`);

    const { data: readRevB } = await custA.client.from('admin_reviews').select('id').eq('claim_id', claimBId);
    record('Customer A blocked from Customer B admin_reviews', (readRevB || []).length === 0, `rows=${(readRevB || []).length}`);

    const { data: readRefB } = await custA.client.from('refunds').select('id').eq('claim_id', claimBId);
    record('Customer A blocked from Customer B refunds', (readRefB || []).length === 0, `rows=${(readRefB || []).length}`);

    const { data: readNotifB } = await custA.client.from('notifications').select('id').eq('user_id', custB.id);
    record('Customer A blocked from Customer B notifications', (readNotifB || []).length === 0, `rows=${(readNotifB || []).length}`);

    const { data: readSettingsA } = await custA.client.from('app_settings').select('*');
    record('Customer A blocked from app_settings', (readSettingsA || []).length === 0, `rows=${(readSettingsA || []).length}`);

    // Customer A cannot forge admin review or self-refund
    const { error: forgeRevErr } = await custA.client.from('admin_reviews').insert({
      claim_id: claimAId,
      admin_id: custA.id,
      decision: 'Accepted',
      reason: '',
      remarks: 'Forged',
    });
    record('Customer A CANNOT insert admin_reviews', Boolean(forgeRevErr), forgeRevErr?.message || 'UNEXPECTEDLY ALLOWED');

    const { error: forgeRefErr } = await custA.client.from('refunds').insert({
      claim_id: claimAId,
      customer_id: custA.id,
      refund_amount: 9999,
      refund_status: 'Completed',
      transaction_ref: 'FORGED',
    });
    record('Customer A CANNOT self-issue refunds', Boolean(forgeRefErr), forgeRefErr?.message || 'UNEXPECTEDLY ALLOWED');

    // Storage cross-tenant isolation
    const { data: dlB, error: dlBErr } = await custA.client.storage
      .from(config.supabase.storageBucket)
      .download(pathB);
    record('Storage: Customer A blocked from downloading Customer B file', Boolean(dlBErr) || !dlB, dlBErr?.message || 'blocked');

    const { error: spoofUpErr } = await custA.client.storage
      .from(config.supabase.storageBucket)
      .upload(`${custB.id}/${claimBId}/spoof.png`, tinyPng, { contentType: 'image/png' });
    record('Storage: Customer A blocked from uploading under Customer B prefix', Boolean(spoofUpErr), spoofUpErr?.message || 'UNEXPECTEDLY ALLOWED');

    // 5. Admin persona cross-tenant access via real authenticated Admin JWT
    const { data: admClaims } = await adminPersona.client.from('claims').select('id').in('id', [claimAId, claimBId]);
    record('Admin JWT reads all claims across customers', (admClaims || []).length === 2, `rows=${(admClaims || []).length}`);

    const { data: admDownload, error: admDlErr } = await adminPersona.client.storage
      .from(config.supabase.storageBucket)
      .download(pathB);
    record('Storage: Admin JWT downloads customer evidence', !admDlErr && Boolean(admDownload), admDlErr ? admDlErr.message : 'downloaded');

    const { error: admSettingErr } = await adminPersona.client.from('app_settings').select('key').limit(1);
    record('Admin JWT accesses app_settings', !admSettingErr, admSettingErr ? admSettingErr.message : 'allowed');
  } finally {
    console.log('\nCleaning up temporary RLS test fixtures...');
    if (createdStoragePaths.length > 0) {
      await deleteImagesFromSupabaseStorage(createdStoragePaths);
    }
    if (claimAId) await admin.from('claims').delete().eq('id', claimAId);
    if (claimBId) await admin.from('claims').delete().eq('id', claimBId);
    for (const uid of createdUserIds) {
      await admin.from('notifications').delete().eq('user_id', uid);
      await admin.from('profiles').delete().eq('id', uid);
      await admin.auth.admin.deleteUser(uid).catch(() => {});
    }
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n=== RLS Summary: ${results.length - failed.length}/${results.length} checks passed ===`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('RLS test suite crashed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
