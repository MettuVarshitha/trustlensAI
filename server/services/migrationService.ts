import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from '../config.ts';
import { db } from '../database/db.ts';
import {
  downloadImageFromSupabaseStorage,
  ensureSupabaseStorageBucket,
  getSupabaseAdminClient,
  sanitizeSupabaseErrorMessage,
  uploadImageToSupabaseStorage,
} from './supabaseClient.ts';

export interface MigrationReport {
  mode: 'dry-run' | 'execute';
  scope: 'all' | 'live' | 'demo';
  schemaV2Ready: boolean;
  counts: {
    sqlite: Record<string, number>;
    supabaseBefore: Record<string, number>;
    supabaseAfter: Record<string, number>;
  };
  users: {
    createdInAuth: number;
    reusedFromAuth: number;
    profilesUpserted: number;
    passwordResetNotice: string[];
  };
  storage: {
    uploaded: number;
    skippedMissingFile: number;
    failed: Array<{ imageId: number; filename: string; error: string }>;
  };
  sequencesSynced: boolean;
  sequenceResult: unknown;
  parityMatched: boolean;
  warnings: string[];
}

function toIsoTimestamp(sqliteTs: string | null | undefined): string {
  if (!sqliteTs) return new Date().toISOString();
  const s = String(sqliteTs).trim();
  if (s.includes('T')) return s;
  // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS' in UTC
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
    return `${s.replace(' ', 'T')}Z`;
  }
  return s;
}

async function listAllSupabaseAuthUsersByEmail(): Promise<Map<string, string>> {
  const admin = getSupabaseAdminClient();
  const map = new Map<string, string>();
  let page = 1;
  const perPage = 200;
  while (page <= 50) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to list Supabase Auth users: ${sanitizeSupabaseErrorMessage(error)}`);
    }
    const users = data?.users || [];
    for (const u of users) {
      if (u.email) {
        map.set(u.email.toLowerCase(), u.id);
      }
    }
    if (users.length < perPage) break;
    page += 1;
  }
  return map;
}

async function getSupabaseTableCounts(): Promise<Record<string, number>> {
  const admin = getSupabaseAdminClient();
  const tables = [
    'profiles',
    'claims',
    'uploaded_images',
    'ai_detection_results',
    'admin_reviews',
    'refunds',
    'notifications',
    'app_settings',
  ];
  const counts: Record<string, number> = {};
  for (const t of tables) {
    const { count } = await admin.from(t).select('*', { count: 'exact', head: true });
    counts[t] = count || 0;
  }
  return counts;
}

function getSqliteScopedRows<T>(table: string, scope: 'all' | 'live' | 'demo'): T[] {
  if (table === 'app_settings') {
    return db.prepare('SELECT * FROM app_settings').all() as T[];
  }
  if (scope === 'live') {
    return db.prepare(`SELECT * FROM ${table} WHERE is_demo = 0`).all() as T[];
  }
  if (scope === 'demo') {
    return db.prepare(`SELECT * FROM ${table} WHERE is_demo = 1`).all() as T[];
  }
  return db.prepare(`SELECT * FROM ${table}`).all() as T[];
}

export async function migrateSqliteToSupabase(options: {
  dryRun: boolean;
  scope?: 'all' | 'live' | 'demo';
}): Promise<MigrationReport> {
  const scope = options.scope || 'all';
  const admin = getSupabaseAdminClient();
  const warnings: string[] = [];

  // 1. Verify v2 schema (is_demo columns)
  const { error: v2Err } = await admin.from('profiles').select('id, is_demo').limit(1);
  const schemaV2Ready = !v2Err;
  if (!schemaV2Ready) {
    warnings.push(
      'Supabase v2 migration (supabase/migration_v2_demo_and_sequences.sql) has not been executed in Supabase SQL Editor yet. Run it first so is_demo columns and sequence sync exist.'
    );
  }

  // 2. Gather SQLite source rows
  const sqliteUsers = getSqliteScopedRows<Record<string, unknown>>('users', scope);
  const sqliteClaims = getSqliteScopedRows<Record<string, unknown>>('claims', scope);
  const sqliteImages = getSqliteScopedRows<Record<string, unknown>>('uploaded_images', scope);
  const sqliteAi = getSqliteScopedRows<Record<string, unknown>>('ai_detection_results', scope);
  const sqliteReviews = getSqliteScopedRows<Record<string, unknown>>('admin_reviews', scope);
  const sqliteRefunds = getSqliteScopedRows<Record<string, unknown>>('refunds', scope);
  const sqliteNotifications = getSqliteScopedRows<Record<string, unknown>>('notifications', scope);
  const sqliteSettings =
    scope === 'demo' ? [] : getSqliteScopedRows<Record<string, unknown>>('app_settings', 'all');

  // If migrating demo reviews, we also need the admin user's UUID mapping
  const allSqliteAdmins = db
    .prepare("SELECT * FROM users WHERE role = 'admin'")
    .all() as Array<Record<string, unknown>>;

  const sqliteCounts: Record<string, number> = {
    profiles: sqliteUsers.length,
    claims: sqliteClaims.length,
    uploaded_images: sqliteImages.length,
    ai_detection_results: sqliteAi.length,
    admin_reviews: sqliteReviews.length,
    refunds: sqliteRefunds.length,
    notifications: sqliteNotifications.length,
    app_settings: sqliteSettings.length,
  };

  const supabaseBefore = await getSupabaseTableCounts();
  const existingAuthByEmail = await listAllSupabaseAuthUsersByEmail();

  const report: MigrationReport = {
    mode: options.dryRun ? 'dry-run' : 'execute',
    scope,
    schemaV2Ready,
    counts: {
      sqlite: sqliteCounts,
      supabaseBefore,
      supabaseAfter: { ...supabaseBefore },
    },
    users: {
      createdInAuth: 0,
      reusedFromAuth: 0,
      profilesUpserted: 0,
      passwordResetNotice: [],
    },
    storage: {
      uploaded: 0,
      skippedMissingFile: 0,
      failed: [],
    },
    sequencesSynced: false,
    sequenceResult: null,
    parityMatched: false,
    warnings,
  };

  if (options.dryRun) {
    for (const u of sqliteUsers) {
      const email = String(u.email).toLowerCase();
      if (existingAuthByEmail.has(email)) {
        report.users.reusedFromAuth += 1;
      } else {
        report.users.createdInAuth += 1;
        if (u.role === 'customer' && Number(u.is_demo) === 0) {
          report.users.passwordResetNotice.push(email);
        }
      }
    }
    return report;
  }

  if (!schemaV2Ready) {
    throw new Error(
      'Cannot execute migration before supabase/migration_v2_demo_and_sequences.sql is run in Supabase SQL Editor.'
    );
  }

  // Ensure private bucket exists and allows SVG placeholders if migrating demo data
  await ensureSupabaseStorageBucket(scope !== 'live');

  // 3. Migrate users -> auth.users + public.profiles
  const userIdMap = new Map<number, string>();
  const usersToEnsure = [...sqliteUsers];
  for (const adm of allSqliteAdmins) {
    if (!usersToEnsure.some((u) => Number(u.id) === Number(adm.id))) {
      usersToEnsure.push(adm);
    }
  }

  for (const u of usersToEnsure) {
    const sqliteId = Number(u.id);
    const email = String(u.email).trim().toLowerCase();
    const role = u.role === 'admin' ? 'admin' : 'customer';
    const isDemo = Number(u.is_demo) === 1;

    let supabaseUuid = existingAuthByEmail.get(email);
    if (supabaseUuid) {
      report.users.reusedFromAuth += 1;
    } else {
      let initialPassword: string;
      if (role === 'admin') {
        initialPassword = config.demoAdmin.password;
      } else if (isDemo) {
        initialPassword = config.demoCustomer.password;
      } else {
        // Real customer migrated from bcrypt SQLite hash -> set secure random temp password
        // (or explicit env override if provided) and flag for password reset
        initialPassword =
          (process.env.MIGRATION_LIVE_USER_TEMP_PASSWORD || '').trim() ||
          `TL-${crypto.randomBytes(12).toString('base64url')}!9a`;
        report.users.passwordResetNotice.push(email);
      }

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password: initialPassword,
        email_confirm: true,
        user_metadata: {
          full_name: String(u.full_name || ''),
          phone: String(u.phone || ''),
          address: String(u.address || ''),
          role,
          migrated_from_sqlite_id: sqliteId,
        },
      });
      if (createErr || !created.user) {
        throw new Error(
          `Failed creating Auth user "${email}": ${sanitizeSupabaseErrorMessage(createErr)}`
        );
      }
      supabaseUuid = created.user.id;
      existingAuthByEmail.set(email, supabaseUuid);
      report.users.createdInAuth += 1;
    }

    userIdMap.set(sqliteId, supabaseUuid);

    const { error: profErr } = await admin.from('profiles').upsert(
      {
        id: supabaseUuid,
        full_name: String(u.full_name || ''),
        email,
        role,
        phone: String(u.phone || ''),
        address: String(u.address || ''),
        is_demo: isDemo,
        created_at: toIsoTimestamp(String(u.created_at || '')),
        updated_at: toIsoTimestamp(String(u.updated_at || u.created_at || '')),
      },
      { onConflict: 'id' }
    );
    if (profErr) {
      throw new Error(
        `Failed upserting profile "${email}": ${sanitizeSupabaseErrorMessage(profErr)}`
      );
    }
    report.users.profilesUpserted += 1;
  }

  // 4. Migrate claims (preserving exact numeric IDs)
  const claimOwnerUuidMap = new Map<number, string>();
  if (sqliteClaims.length > 0) {
    const claimPayloads = sqliteClaims.map((c) => {
      const custUuid = userIdMap.get(Number(c.customer_id));
      if (!custUuid) {
        throw new Error(`Missing user UUID mapping for claim #${c.id} customer_id=${c.customer_id}`);
      }
      claimOwnerUuidMap.set(Number(c.id), custUuid);
      return {
        id: Number(c.id),
        claim_code: String(c.claim_code),
        customer_id: custUuid,
        product_name: String(c.product_name),
        product_category: String(c.product_category),
        product_description: String(c.product_description),
        purchase_date: c.purchase_date ? String(c.purchase_date) : null,
        return_reason: String(c.return_reason),
        damage_description: String(c.damage_description),
        claim_amount: Number(c.claim_amount || 0),
        status: String(c.status),
        overall_ai_assessment: String(c.overall_ai_assessment),
        overall_confidence_score:
          c.overall_confidence_score !== null && c.overall_confidence_score !== undefined
            ? Number(c.overall_confidence_score)
            : null,
        is_demo: Number(c.is_demo) === 1,
        created_at: toIsoTimestamp(String(c.created_at || '')),
        updated_at: toIsoTimestamp(String(c.updated_at || c.created_at || '')),
      };
    });

    for (let i = 0; i < claimPayloads.length; i += 50) {
      const { error } = await admin
        .from('claims')
        .upsert(claimPayloads.slice(i, i + 50), { onConflict: 'id' });
      if (error) {
        throw new Error(`Failed migrating claims batch: ${sanitizeSupabaseErrorMessage(error)}`);
      }
    }
  }

  // 5. Upload images to private Supabase Storage (<user_uuid>/<claim_id>/<filename>) & upsert uploaded_images
  const imagePayloads: Array<Record<string, unknown>> = [];
  for (const img of sqliteImages) {
    const imageId = Number(img.id);
    const claimId = Number(img.claim_id);
    const custUuid = claimOwnerUuidMap.get(claimId);
    if (!custUuid) {
      warnings.push(`Skipped orphan uploaded_image #${imageId} (claim #${claimId} not in scope).`);
      continue;
    }

    const basename = path.basename(String(img.file_path || `img-${imageId}.bin`));
    const objectPath = `${custUuid}/${claimId}/${basename}`;
    const mimeType = String(img.mime_type || 'image/jpeg');

    let fileBuf: Buffer | null = null;
    const localAbs = path.resolve(config.uploadDir, basename);
    if (fs.existsSync(localAbs)) {
      fileBuf = fs.readFileSync(localAbs);
    } else if (img.supabase_storage_path) {
      fileBuf = await downloadImageFromSupabaseStorage(String(img.supabase_storage_path));
    }

    if (fileBuf) {
      const up = await uploadImageToSupabaseStorage(objectPath, fileBuf, mimeType, {
        upsert: true,
      });
      if (up.uploaded) {
        report.storage.uploaded += 1;
      } else {
        report.storage.failed.push({
          imageId,
          filename: basename,
          error: up.error || 'Upload error',
        });
      }
    } else {
      report.storage.skippedMissingFile += 1;
      warnings.push(`Local/cloud source missing for image #${imageId} (${basename}).`);
    }

    imagePayloads.push({
      id: imageId,
      claim_id: claimId,
      customer_id: custUuid,
      view_type: String(img.view_type),
      storage_path: objectPath,
      original_filename: String(img.original_filename || basename),
      mime_type: mimeType,
      file_size: Math.max(1, Number(img.file_size || fileBuf?.length || 1)),
      is_demo: Number(img.is_demo) === 1,
      uploaded_at: toIsoTimestamp(String(img.uploaded_at || '')),
    });
  }

  for (let i = 0; i < imagePayloads.length; i += 50) {
    const { error } = await admin
      .from('uploaded_images')
      .upsert(imagePayloads.slice(i, i + 50), { onConflict: 'id' });
    if (error) {
      throw new Error(`Failed migrating uploaded_images batch: ${sanitizeSupabaseErrorMessage(error)}`);
    }
  }

  // 6. Migrate ai_detection_results
  const aiPayloads = sqliteAi.map((a) => ({
    id: Number(a.id),
    image_id: Number(a.image_id),
    claim_id: Number(a.claim_id),
    smaug_available: Number(a.smaug_available) === 1,
    smaug_prediction: a.smaug_prediction ? String(a.smaug_prediction) : null,
    smaug_confidence:
      a.smaug_confidence !== null && a.smaug_confidence !== undefined
        ? Number(a.smaug_confidence)
        : null,
    smaug_explanation: a.smaug_explanation ? String(a.smaug_explanation) : null,
    univfd_available: Number(a.univfd_available) === 1,
    univfd_prediction: a.univfd_prediction ? String(a.univfd_prediction) : null,
    univfd_confidence:
      a.univfd_confidence !== null && a.univfd_confidence !== undefined
        ? Number(a.univfd_confidence)
        : null,
    univfd_explanation: a.univfd_explanation ? String(a.univfd_explanation) : null,
    combined_assessment: String(a.combined_assessment),
    combined_confidence:
      a.combined_confidence !== null && a.combined_confidence !== undefined
        ? Number(a.combined_confidence)
        : null,
    decision_rule_notes: String(a.decision_rule_notes || ''),
    model_status_message: String(a.model_status_message || ''),
    is_demo: Number(a.is_demo) === 1,
    verified_at: toIsoTimestamp(String(a.verified_at || '')),
  }));

  for (let i = 0; i < aiPayloads.length; i += 50) {
    const { error } = await admin
      .from('ai_detection_results')
      .upsert(aiPayloads.slice(i, i + 50), { onConflict: 'id' });
    if (error) {
      throw new Error(
        `Failed migrating ai_detection_results batch: ${sanitizeSupabaseErrorMessage(error)}`
      );
    }
  }

  // 7. Migrate admin_reviews
  const reviewPayloads = sqliteReviews.map((r) => {
    const adminUuid = userIdMap.get(Number(r.admin_id));
    if (!adminUuid) {
      throw new Error(`Missing admin UUID mapping for review #${r.id} admin_id=${r.admin_id}`);
    }
    return {
      id: Number(r.id),
      claim_id: Number(r.claim_id),
      admin_id: adminUuid,
      decision: String(r.decision),
      reason: String(r.reason || ''),
      remarks: String(r.remarks || ''),
      is_demo: Number(r.is_demo) === 1,
      reviewed_at: toIsoTimestamp(String(r.reviewed_at || '')),
    };
  });

  for (let i = 0; i < reviewPayloads.length; i += 50) {
    const { error } = await admin
      .from('admin_reviews')
      .upsert(reviewPayloads.slice(i, i + 50), { onConflict: 'id' });
    if (error) {
      throw new Error(`Failed migrating admin_reviews batch: ${sanitizeSupabaseErrorMessage(error)}`);
    }
  }

  // 8. Migrate refunds
  const refundPayloads = sqliteRefunds.map((rf) => {
    const custUuid = userIdMap.get(Number(rf.customer_id));
    if (!custUuid) {
      throw new Error(`Missing customer UUID mapping for refund #${rf.id} customer_id=${rf.customer_id}`);
    }
    return {
      id: Number(rf.id),
      claim_id: Number(rf.claim_id),
      customer_id: custUuid,
      refund_amount: Number(rf.refund_amount || 0),
      refund_status: String(rf.refund_status),
      transaction_ref: String(rf.transaction_ref),
      notes: String(rf.notes || ''),
      is_demo: Number(rf.is_demo) === 1,
      initiated_at: toIsoTimestamp(String(rf.initiated_at || '')),
      updated_at: toIsoTimestamp(String(rf.updated_at || rf.initiated_at || '')),
    };
  });

  for (let i = 0; i < refundPayloads.length; i += 50) {
    const { error } = await admin
      .from('refunds')
      .upsert(refundPayloads.slice(i, i + 50), { onConflict: 'id' });
    if (error) {
      throw new Error(`Failed migrating refunds batch: ${sanitizeSupabaseErrorMessage(error)}`);
    }
  }

  // 9. Migrate notifications
  const notifPayloads = sqliteNotifications
    .map((n) => {
      const uid = userIdMap.get(Number(n.user_id));
      if (!uid) return null;
      return {
        id: Number(n.id),
        user_id: uid,
        claim_id: n.claim_id !== null && n.claim_id !== undefined ? Number(n.claim_id) : null,
        title: String(n.title),
        message: String(n.message),
        type: String(n.type || 'info'),
        is_read: Number(n.is_read) === 1,
        is_demo: Number(n.is_demo) === 1,
        created_at: toIsoTimestamp(String(n.created_at || '')),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  for (let i = 0; i < notifPayloads.length; i += 50) {
    const { error } = await admin
      .from('notifications')
      .upsert(notifPayloads.slice(i, i + 50), { onConflict: 'id' });
    if (error) {
      throw new Error(`Failed migrating notifications batch: ${sanitizeSupabaseErrorMessage(error)}`);
    }
  }

  // 10. Migrate app_settings
  if (sqliteSettings.length > 0) {
    const settingPayloads = sqliteSettings.map((s) => ({
      key: String(s.key),
      value: String(s.value),
      updated_at: toIsoTimestamp(String(s.updated_at || '')),
    }));
    const { error } = await admin
      .from('app_settings')
      .upsert(settingPayloads, { onConflict: 'key' });
    if (error) {
      throw new Error(`Failed migrating app_settings: ${sanitizeSupabaseErrorMessage(error)}`);
    }
  }

  // 11. Sync PostgreSQL identity sequences
  const { data: seqData, error: seqErr } = await admin.rpc('sync_identity_sequences');
  if (seqErr) {
    warnings.push(
      `Sequence sync RPC warning: ${sanitizeSupabaseErrorMessage(seqErr)}. Re-run supabase/migration_v2_demo_and_sequences.sql if needed.`
    );
  } else {
    report.sequencesSynced = true;
    report.sequenceResult = seqData;
  }

  // 12. Verify row counts
  report.counts.supabaseAfter = await getSupabaseTableCounts();
  report.parityMatched = Object.entries(sqliteCounts).every(
    ([table, expected]) => (report.counts.supabaseAfter[table] || 0) >= expected
  );

  return report;
}
