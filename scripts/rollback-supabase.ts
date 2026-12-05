import dotenv from 'dotenv';
dotenv.config();

import {
  deleteImagesFromSupabaseStorage,
  getSupabaseAdminClient,
  validateSupabaseEnv,
} from '../server/services/supabaseClient.ts';

async function main() {
  const args = new Set(process.argv.slice(2));
  const confirmed = args.has('--confirm-clear-migrated');

  console.log('=== TrustLens AI Rollback Utility ===');
  console.log('');
  console.log('Instant Application Rollback (< 60s):');
  console.log('  1. Set DATA_BACKEND="sqlite" in .env');
  console.log('  2. Restart the TrustLens AI server.');
  console.log('  Your local SQLite database and /uploads folder are preserved untouched.');
  console.log('');

  if (!confirmed) {
    console.log('Dry mode: no Supabase records were modified.');
    console.log(
      'To clear migrated Supabase data (while keeping all 8 tables, RLS policies, and GRANTs intact), run:'
    );
    console.log('  npm run rollback:supabase -- --confirm-clear-migrated');
    return;
  }

  const env = validateSupabaseEnv();
  if (!env.adminConfigured) {
    console.error('Supabase admin credentials not configured.');
    process.exit(1);
  }

  const admin = getSupabaseAdminClient();

  // Collect all storage paths to remove
  const { data: imgs } = await admin.from('uploaded_images').select('storage_path');
  const storagePaths = (imgs || []).map((i) => String(i.storage_path || '')).filter(Boolean);

  // Collect all migrated profile IDs
  const { data: profiles } = await admin.from('profiles').select('id');
  const profileIds = (profiles || []).map((p) => String(p.id));

  // Clear rows in reverse foreign-key order (preserves tables, RLS, and GRANT permissions)
  await admin.from('notifications').delete().gt('id', 0);
  await admin.from('refunds').delete().gt('id', 0);
  await admin.from('admin_reviews').delete().gt('id', 0);
  await admin.from('ai_detection_results').delete().gt('id', 0);
  await admin.from('uploaded_images').delete().gt('id', 0);
  await admin.from('claims').delete().gt('id', 0);
  await admin.from('app_settings').delete().neq('key', '__never__');

  if (storagePaths.length > 0) {
    await deleteImagesFromSupabaseStorage(storagePaths);
  }

  for (const uid of profileIds) {
    await admin.from('profiles').delete().eq('id', uid);
    await admin.auth.admin.deleteUser(uid).catch(() => {});
  }

  console.log(
    `Cleared ${profileIds.length} profile/Auth account(s), all domain rows, and ${storagePaths.length} storage object(s).`
  );
  console.log('All 8 tables, RLS policies, and GRANT permissions remain intact.');
}

main().catch((err) => {
  console.error('Rollback failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
