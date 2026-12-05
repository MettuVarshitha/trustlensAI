import dotenv from 'dotenv';
dotenv.config();

import type { User as SupabaseAuthUser } from '@supabase/supabase-js';
import {
  getSupabaseAdminClient,
  sanitizeSupabaseErrorMessage,
  validateSupabaseEnv,
} from '../server/services/supabaseClient.ts';

const PER_PAGE = 1000;
const MAX_PAGES = 1000;

function maskEmail(email: string | undefined): string {
  if (!email) return '(no-email)';
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

async function listAllAuthUsers(): Promise<SupabaseAuthUser[]> {
  const admin = getSupabaseAdminClient();
  const allUsers: SupabaseAuthUser[] = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: PER_PAGE,
    });

    if (error) {
      throw new Error(`Failed to list Supabase Auth users (page ${page}): ${sanitizeSupabaseErrorMessage(error)}`);
    }

    const batch = data?.users ?? [];
    allUsers.push(...batch);

    if (batch.length < PER_PAGE) {
      break;
    }
  }

  return allUsers;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const showEmails = args.has('--show-emails');

  const env = validateSupabaseEnv();
  if (!env.adminConfigured) {
    console.error(
      'Supabase Admin API is not configured. Ensure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set in your server-side .env.'
    );
    if (env.missing.length > 0) {
      console.error(`Missing: ${env.missing.join(', ')}`);
    }
    if (env.invalid.length > 0) {
      console.error(`Invalid: ${env.invalid.join('; ')}`);
    }
    process.exit(1);
  }

  console.log(
    apply
      ? '\n=== TrustLens AI: One-Time Admin Email Confirmation (APPLY MODE) ===\n'
      : '\n=== TrustLens AI: Unconfirmed User Inspection (DRY-RUN MODE) ===\n'
  );

  const users = await listAllAuthUsers();
  const unconfirmed = users.filter((u) => !u.email_confirmed_at);
  const confirmed = users.length - unconfirmed.length;

  console.log(`Total Supabase Auth users : ${users.length}`);
  console.log(`Already confirmed         : ${confirmed}`);
  console.log(`Unconfirmed (null)        : ${unconfirmed.length}`);

  if (unconfirmed.length === 0) {
    console.log('\nAll existing Supabase Auth users are already confirmed. No changes needed.\n');
    return;
  }

  console.log('\nUsers with email_confirmed_at = null:');
  for (const user of unconfirmed) {
    const label = showEmails ? user.email || '(no-email)' : maskEmail(user.email);
    console.log(`  - id=${user.id} | email=${label} | created_at=${user.created_at}`);
  }

  if (!apply) {
    console.log('\nDry-run complete. No users were modified.');
    console.log('To confirm these existing users once safely, run:');
    console.log('  npm run auth:confirm-users -- --apply\n');
    return;
  }

  const admin = getSupabaseAdminClient();
  let succeeded = 0;
  const failures: Array<{ id: string; email: string; error: string }> = [];

  console.log(`\nConfirming ${unconfirmed.length} existing user(s) via Supabase Admin API...`);

  for (const user of unconfirmed) {
    const { data, error } = await admin.auth.admin.updateUserById(user.id, {
      email_confirm: true,
    });

    if (error || !data?.user?.email_confirmed_at) {
      const msg = error
        ? sanitizeSupabaseErrorMessage(error)
        : 'email_confirmed_at remained null after updateUserById';
      failures.push({
        id: user.id,
        email: showEmails ? user.email || '(no-email)' : maskEmail(user.email),
        error: msg,
      });
    } else {
      succeeded += 1;
    }
  }

  console.log(`\nConfirmed successfully    : ${succeeded}/${unconfirmed.length}`);
  if (failures.length > 0) {
    console.error(`Failed confirmations      : ${failures.length}`);
    for (const f of failures) {
      console.error(`  - id=${f.id} | email=${f.email} | error=${f.error}`);
    }
  }

  // Post-operation verification pass
  const postUsers = await listAllAuthUsers();
  const remainingUnconfirmed = postUsers.filter((u) => !u.email_confirmed_at);

  console.log('\n--- Verification Summary ---');
  console.log(`Total Auth users (unchanged) : ${postUsers.length}`);
  console.log(`Confirmed Auth users         : ${postUsers.length - remainingUnconfirmed.length}`);
  console.log(`Remaining unconfirmed        : ${remainingUnconfirmed.length}\n`);

  if (failures.length > 0 || remainingUnconfirmed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Admin confirmation script error:', sanitizeSupabaseErrorMessage(err));
  process.exit(1);
});
