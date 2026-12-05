import dotenv from 'dotenv';
dotenv.config();

import { migrateSqliteToSupabase } from '../server/services/migrationService.ts';
import { validateSupabaseEnv } from '../server/services/supabaseClient.ts';
import { runSqliteBackup } from './backup-sqlite.ts';

async function main() {
  const args = new Set(process.argv.slice(2));
  const execute = args.has('--execute');
  const skipBackup = args.has('--skip-backup');
  const scopeArg = process.argv.find((a) => a.startsWith('--scope='));
  const scopeRaw = scopeArg ? scopeArg.split('=')[1] : 'all';
  const scope: 'all' | 'live' | 'demo' =
    scopeRaw === 'live' || scopeRaw === 'demo' ? scopeRaw : 'all';

  const envCheck = validateSupabaseEnv();
  if (!envCheck.adminConfigured) {
    console.error(
      `Supabase is not configured. Missing: [${envCheck.missing.join(', ')}] Invalid: [${envCheck.invalid.join('; ')}]`
    );
    process.exit(1);
  }

  console.log(`\n=== TrustLens AI SQLite -> Supabase Migration (${execute ? 'EXECUTE' : 'DRY-RUN'}, scope=${scope}) ===`);

  if (execute && !skipBackup) {
    console.log('\n[1/2] Creating pre-migration SQLite & uploads snapshot backup...');
    const backup = await runSqliteBackup();
    console.log(`Backup saved to: ${backup.backupDir} (${backup.uploadCount} upload files)`);
  }

  console.log(`\n[${execute && !skipBackup ? '2/2' : '1/1'}] Running migration...`);
  const report = await migrateSqliteToSupabase({ dryRun: !execute, scope });

  console.log('\n--- Migration Report ---');
  console.log(`Schema v2 (is_demo) ready : ${report.schemaV2Ready ? 'YES' : 'NO'}`);
  console.log(`Users created in Auth     : ${report.users.createdInAuth}`);
  console.log(`Users reused from Auth    : ${report.users.reusedFromAuth}`);
  console.log(`Profiles upserted         : ${report.users.profilesUpserted}`);
  if (report.users.passwordResetNotice.length > 0) {
    console.log(
      `Live customer password note: ${report.users.passwordResetNotice.join(', ')} (migrated from bcrypt hash; set password via Supabase Auth reset or MIGRATION_LIVE_USER_TEMP_PASSWORD)`
    );
  }
  if (execute) {
    console.log(`Storage objects uploaded  : ${report.storage.uploaded}`);
    console.log(`Storage files missing     : ${report.storage.skippedMissingFile}`);
    console.log(`Storage upload failures   : ${report.storage.failed.length}`);
    console.log(`Sequences synchronized    : ${report.sequencesSynced ? 'YES' : 'NO'}`);
    console.log(`Row count parity matched  : ${report.parityMatched ? 'YES' : 'NO'}`);
  }

  console.log('\nTable Row Counts:');
  for (const table of Object.keys(report.counts.sqlite)) {
    const src = report.counts.sqlite[table];
    const before = report.counts.supabaseBefore[table] ?? 0;
    const after = report.counts.supabaseAfter[table] ?? 0;
    console.log(
      `  ${table.padEnd(22)} SQLite=${String(src).padStart(4)} | Supabase before=${String(before).padStart(4)}${execute ? ` | after=${String(after).padStart(4)}` : ''}`
    );
  }

  if (report.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of report.warnings) {
      console.log(`  - ${w}`);
    }
  }

  if (report.storage.failed.length > 0) {
    console.log('\nStorage Upload Failures:');
    for (const f of report.storage.failed.slice(0, 10)) {
      console.log(`  - Image #${f.imageId} (${f.filename}): ${f.error}`);
    }
  }

  if (!execute) {
    console.log('\nDry-run complete. No data was modified.');
    console.log('To execute migration, run: npm run migrate:supabase -- --execute');
  }
}

main().catch((err) => {
  console.error('\nMigration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
