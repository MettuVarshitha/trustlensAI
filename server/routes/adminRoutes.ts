import crypto from 'crypto';
import path from 'path';
import { Router } from 'express';
import { config } from '../config.ts';
import { db, getAllSettings, isDemoModeEnabled, setSetting } from '../database/db.ts';
import {
  clearDemoData,
  getDemoStatus,
  resetAndReloadDemoData,
} from '../database/demoSeeder.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import {
  checkAIHealth,
  describeDetectionEngineFromRows,
  parseOpenAIAnalysisFromRow,
  runImageDetection,
  serializeOpenAIAnalysis,
  summarizeClaimAssessment,
  type ImageDetectionPayload,
} from '../services/aiDetectionService.ts';
import {
  buildReportCsvContent,
  derivePaymentRefundDisplayStatus,
  formatConfidenceDisplay,
  generateClaimsReportPdfBuffer,
  type NormalizedReportRow,
} from '../services/reportExportService.ts';
import { migrateSqliteToSupabase } from '../services/migrationService.ts';
import {
  clearSupabaseDemoData,
  getAdminAnalyticsSupabase,
  getAdminClaimDetailSupabase,
  getAdminClaimsSupabase,
  getAdminDashboardSupabase,
  getAdminImagesSupabase,
  getAdminMemberDetailSupabase,
  getAdminMembersSupabase,
  getAdminRefundsSupabase,
  getAdminReportRowsSupabase,
  getAdminVerificationsSupabase,
  getSupabaseAllSettings,
  getSupabaseDemoStatus,
  reverifyAdminClaimSupabase,
  setSupabaseSetting,
  submitAdminClaimReviewSupabase,
  updateAdminRefundSupabase,
  updateSupabaseSettings,
} from '../services/supabaseRepository.ts';

const router = Router();
router.use(requireAuth, requireRole('admin'));

function getScopeFlag(): 0 | 1 {
  return isDemoModeEnabled() ? 1 : 0;
}

function computeHistoricalDelta(currentCount: number, prevCount: number): number | null {
  if (prevCount <= 0) return null;
  return Number((((currentCount - prevCount) / prevCount) * 100).toFixed(1));
}

function notifyCustomer(
  customerId: number,
  claimId: number | null,
  title: string,
  message: string,
  type = 'info',
  isDemo = 0
): void {
  db.prepare(
    `INSERT INTO notifications (user_id, claim_id, title, message, type, is_demo)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(customerId, claimId, title, message, type, isDemo);
}

router.get('/demo/status', async (_req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      res.json(await getSupabaseDemoStatus());
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load demo status.' });
      return;
    }
  }
  res.json(getDemoStatus());
});

router.post('/demo/mode', async (req, res) => {
  const mode = req.body?.mode;
  if (mode !== 'demo' && mode !== 'live') {
    res.status(400).json({ error: 'Mode must be "demo" or "live".' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      if (mode === 'demo') {
        const status = await getSupabaseDemoStatus();
        if (!status.hasDemoData) {
          resetAndReloadDemoData();
          await migrateSqliteToSupabase({ dryRun: false, scope: 'demo' });
        }
        await setSupabaseSetting('demo_mode_enabled', '1');
        await setSupabaseSetting('demo_data_cleared', '0');
      } else {
        await setSupabaseSetting('demo_mode_enabled', '0');
      }
      res.json({ ok: true, status: await getSupabaseDemoStatus() });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to toggle demo mode.' });
      return;
    }
  }

  if (mode === 'demo') {
    const status = getDemoStatus();
    if (!status.hasDemoData) {
      resetAndReloadDemoData();
    } else {
      setSetting('demo_mode_enabled', '1');
      setSetting('demo_data_cleared', '0');
    }
  } else {
    setSetting('demo_mode_enabled', '0');
  }
  res.json({ ok: true, status: getDemoStatus() });
});

router.post('/demo/reset', async (_req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      await clearSupabaseDemoData();
      const seeded = resetAndReloadDemoData();
      await migrateSqliteToSupabase({ dryRun: false, scope: 'demo' });
      await setSupabaseSetting('demo_mode_enabled', '1');
      await setSupabaseSetting('demo_data_cleared', '0');
      res.json({
        ok: true,
        message: `Demo dataset reset cleanly (${seeded.customers} customers, ${seeded.claims} claims, ${seeded.images} images).`,
        seeded,
        status: await getSupabaseDemoStatus(),
      });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset demo data.' });
      return;
    }
  }

  const seeded = resetAndReloadDemoData();
  res.json({
    ok: true,
    message: `Demo dataset reset cleanly (${seeded.customers} customers, ${seeded.claims} claims, ${seeded.images} images).`,
    seeded,
    status: getDemoStatus(),
  });
});

router.post('/demo/clear', async (_req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      await clearSupabaseDemoData();
      res.json({
        ok: true,
        message: 'Demo dataset cleared. Switched to Live Data mode.',
        status: await getSupabaseDemoStatus(),
      });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear demo data.' });
      return;
    }
  }

  clearDemoData();
  res.json({
    ok: true,
    message: 'Demo dataset cleared. Switched to Live Data mode.',
    status: getDemoStatus(),
  });
});

router.get('/ai-status', async (_req, res) => {
  const health = await checkAIHealth();
  res.json(health);
});

router.get('/dashboard', async (req, res) => {
  const search = String(req.query.search || '').trim();
  const statusFilter = String(req.query.status || 'all').trim();
  const aiFilter = String(req.query.ai || 'all').trim();
  const sortFieldRaw = String(req.query.sort || 'created_at');
  const sortOrderRaw = String(req.query.order || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';

  if (config.dataBackend === 'supabase') {
    try {
      const data = await getAdminDashboardSupabase({
        search,
        statusFilter,
        aiFilter,
        sortField: sortFieldRaw,
        sortOrder: sortOrderRaw,
      });
      res.json(data);
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load admin dashboard.' });
      return;
    }
  }

  const scope = getScopeFlag();

  const membersRow = db
    .prepare("SELECT COUNT(*) as total FROM users WHERE role = 'customer' AND is_demo = ?")
    .get(scope) as { total: number };
  const imagesRow = db
    .prepare('SELECT COUNT(*) as total FROM uploaded_images WHERE is_demo = ?')
    .get(scope) as { total: number };

  const claimCounts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN status IN ('Accepted', 'Refund Processing', 'Refund Completed') THEN 1 ELSE 0 END) as accepted,
        SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END) as rejected,
        SUM(CASE WHEN status IN ('Submitted', 'AI Verification Pending', 'AI Verification Completed', 'Manual Review Required', 'Additional Evidence Requested') THEN 1 ELSE 0 END) as pending
       FROM claims
       WHERE is_demo = ?`
    )
    .get(scope) as { accepted: number | null; rejected: number | null; pending: number | null };

  const refundRow = db
    .prepare(
      `SELECT COALESCE(SUM(refund_amount), 0) as total
       FROM refunds
       WHERE refund_status != 'Failed' AND is_demo = ?`
    )
    .get(scope) as { total: number };

  const monthlyStats = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM users WHERE role = 'customer' AND is_demo = ? AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')) as curr_members,
        (SELECT COUNT(*) FROM users WHERE role = 'customer' AND is_demo = ? AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now', '-1 month')) as prev_members,
        (SELECT COUNT(*) FROM uploaded_images WHERE is_demo = ? AND strftime('%Y-%m', uploaded_at) = strftime('%Y-%m', 'now')) as curr_images,
        (SELECT COUNT(*) FROM uploaded_images WHERE is_demo = ? AND strftime('%Y-%m', uploaded_at) = strftime('%Y-%m', 'now', '-1 month')) as prev_images,
        (SELECT COUNT(*) FROM claims WHERE is_demo = ? AND status IN ('Accepted', 'Refund Processing', 'Refund Completed') AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')) as curr_accepted,
        (SELECT COUNT(*) FROM claims WHERE is_demo = ? AND status IN ('Accepted', 'Refund Processing', 'Refund Completed') AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now', '-1 month')) as prev_accepted,
        (SELECT COUNT(*) FROM claims WHERE is_demo = ? AND status = 'Rejected' AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')) as curr_rejected,
        (SELECT COUNT(*) FROM claims WHERE is_demo = ? AND status = 'Rejected' AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now', '-1 month')) as prev_rejected`
    )
    .get(scope, scope, scope, scope, scope, scope, scope, scope) as Record<string, number>;

  const monthlyUploadTrends = db
    .prepare(
      `SELECT strftime('%Y-%m', uploaded_at) as month, COUNT(*) as count
       FROM uploaded_images
       WHERE is_demo = ?
       GROUP BY strftime('%Y-%m', uploaded_at)
       ORDER BY month ASC
       LIMIT 12`
    )
    .all(scope) as Array<{ month: string; count: number }>;

  const aiPredictionBreakdown = db
    .prepare(
      `SELECT combined_assessment as label, COUNT(*) as count
       FROM ai_detection_results
       WHERE is_demo = ?
       GROUP BY combined_assessment`
    )
    .all(scope) as Array<{ label: string; count: number }>;

  const refundAnalytics = db
    .prepare(
      `SELECT refund_status as status, COUNT(*) as count, COALESCE(SUM(refund_amount), 0) as amount
       FROM refunds
       WHERE is_demo = ?
       GROUP BY refund_status`
    )
    .all(scope) as Array<{ status: string; count: number; amount: number }>;

  const sortOrderSql = sortOrderRaw === 'asc' ? 'ASC' : 'DESC';

  const allowedSorts: Record<string, string> = {
    created_at: 'c.created_at',
    claim_amount: 'c.claim_amount',
    confidence: 'c.overall_confidence_score',
    product_name: 'c.product_name',
  };
  const sortCol = allowedSorts[sortFieldRaw] || 'c.created_at';

  const clauses: string[] = ['c.is_demo = ?'];
  const params: Array<string | number> = [scope];

  if (search) {
    clauses.push('(c.claim_code LIKE ? OR u.full_name LIKE ? OR c.product_name LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (statusFilter !== 'all') {
    clauses.push('c.status = ?');
    params.push(statusFilter);
  }
  if (aiFilter !== 'all') {
    clauses.push('c.overall_ai_assessment = ?');
    params.push(aiFilter);
  }

  const recentSubmissionsRaw = db
    .prepare(
      `SELECT c.id, c.claim_code, c.product_name, c.product_category, c.claim_amount,
              c.status, c.overall_ai_assessment, c.overall_confidence_score, c.is_demo, c.created_at,
              u.id as customer_id, u.full_name as customer_name, u.email as customer_email,
              (SELECT COUNT(*) FROM uploaded_images ui WHERE ui.claim_id = c.id) as image_count
       FROM claims c
       JOIN users u ON u.id = c.customer_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY ${sortCol} ${sortOrderSql}
       LIMIT 25`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const recentSubmissions = recentSubmissionsRaw.map((c) => {
    const detRows = db
      .prepare('SELECT smaug_explanation FROM ai_detection_results WHERE claim_id = ?')
      .all(Number(c.id)) as Array<Record<string, unknown>>;
    return {
      ...c,
      detection_engine: describeDetectionEngineFromRows(detRows),
    };
  });

  res.json({
    demoMode: scope === 1,
    stats: {
      totalMembers: membersRow.total || 0,
      totalImages: imagesRow.total || 0,
      acceptedClaims: claimCounts.accepted || 0,
      rejectedClaims: claimCounts.rejected || 0,
      pendingClaims: claimCounts.pending || 0,
      totalRefundAmount: Number(refundRow.total || 0),
      deltas: {
        members: computeHistoricalDelta(monthlyStats.curr_members, monthlyStats.prev_members),
        images: computeHistoricalDelta(monthlyStats.curr_images, monthlyStats.prev_images),
        accepted: computeHistoricalDelta(monthlyStats.curr_accepted, monthlyStats.prev_accepted),
        rejected: computeHistoricalDelta(monthlyStats.curr_rejected, monthlyStats.prev_rejected),
      },
    },
    charts: {
      monthlyUploadTrends,
      claimStatusSummary: {
        accepted: claimCounts.accepted || 0,
        rejected: claimCounts.rejected || 0,
        pending: claimCounts.pending || 0,
      },
      aiPredictionBreakdown,
      refundAnalytics,
    },
    recentSubmissions,
  });
});

router.get('/members', async (req, res) => {
  const search = String(req.query.search || '').trim();
  const filter = String(req.query.filter || 'all');

  if (config.dataBackend === 'supabase') {
    try {
      const members = await getAdminMembersSupabase({ search, filter });
      res.json({ members });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load members.' });
      return;
    }
  }

  const scope = getScopeFlag();
  const clauses = ["u.role = 'customer'", 'u.is_demo = ?'];
  const params: Array<string | number> = [scope];

  if (search) {
    clauses.push('(u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  const members = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.phone, u.address, u.is_demo, u.created_at,
              COUNT(c.id) as total_claims,
              SUM(CASE WHEN c.status IN ('Accepted', 'Refund Processing', 'Refund Completed') THEN 1 ELSE 0 END) as accepted_claims,
              SUM(CASE WHEN c.status = 'Rejected' THEN 1 ELSE 0 END) as rejected_claims
       FROM users u
       LEFT JOIN claims c ON c.customer_id = u.id AND c.is_demo = u.is_demo
       WHERE ${clauses.join(' AND ')}
       GROUP BY u.id
       ${filter === 'with_claims' ? 'HAVING COUNT(c.id) > 0' : filter === 'no_claims' ? 'HAVING COUNT(c.id) = 0' : ''}
       ORDER BY u.created_at DESC`
    )
    .all(...params);

  res.json({ members });
});

router.get('/members/:id', async (req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      const detail = await getAdminMemberDetailSupabase(String(req.params.id));
      if (!detail) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }
      res.json(detail);
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load member.' });
      return;
    }
  }

  const scope = getScopeFlag();
  const memberId = Number(req.params.id);
  const member = db
    .prepare(
      "SELECT id, full_name, email, phone, address, is_demo, created_at FROM users WHERE id = ? AND role = 'customer' AND is_demo = ?"
    )
    .get(memberId, scope);

  if (!member) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  const claims = db
    .prepare(
      `SELECT id, claim_code, product_name, product_category, claim_amount, status,
              overall_ai_assessment, overall_confidence_score, is_demo, created_at
       FROM claims
       WHERE customer_id = ? AND is_demo = ?
       ORDER BY created_at DESC`
    )
    .all(memberId, scope);

  res.json({ member, claims });
});

router.get('/images', async (req, res) => {
  const search = String(req.query.search || '').trim();
  const viewFilter = String(req.query.view || 'all');
  const assessmentFilter = String(req.query.assessment || 'all');

  if (config.dataBackend === 'supabase') {
    try {
      const images = await getAdminImagesSupabase({ search, viewFilter, assessmentFilter });
      res.json({ images });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load images.' });
      return;
    }
  }

  const scope = getScopeFlag();
  const clauses = ['ui.is_demo = ?'];
  const params: Array<string | number> = [scope];

  if (search) {
    clauses.push('(c.claim_code LIKE ? OR u.full_name LIKE ? OR ui.original_filename LIKE ? OR c.product_name LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (viewFilter !== 'all') {
    clauses.push('ui.view_type = ?');
    params.push(viewFilter);
  }
  if (assessmentFilter !== 'all') {
    clauses.push('adr.combined_assessment = ?');
    params.push(assessmentFilter);
  }

  const images = db
    .prepare(
      `SELECT ui.id, ui.claim_id, ui.view_type, ui.original_filename, ui.mime_type, ui.file_size, ui.is_demo, ui.uploaded_at,
              c.claim_code, c.product_name, c.status as claim_status,
              u.id as customer_id, u.full_name as customer_name,
              adr.combined_assessment, adr.combined_confidence, adr.smaug_prediction, adr.univfd_prediction
       FROM uploaded_images ui
       JOIN claims c ON c.id = ui.claim_id
       JOIN users u ON u.id = c.customer_id
       LEFT JOIN ai_detection_results adr ON adr.image_id = ui.id
       WHERE ${clauses.join(' AND ')}
       ORDER BY ui.uploaded_at DESC`
    )
    .all(...params);

  res.json({ images });
});

router.get('/verifications', async (req, res) => {
  const search = String(req.query.search || '').trim();
  const assessment = String(req.query.assessment || 'all');

  if (config.dataBackend === 'supabase') {
    try {
      const verifications = await getAdminVerificationsSupabase({ search, assessment });
      res.json({ verifications });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load verifications.' });
      return;
    }
  }

  const scope = getScopeFlag();
  const clauses = ['adr.is_demo = ?'];
  const params: Array<string | number> = [scope];

  if (search) {
    clauses.push('(c.claim_code LIKE ? OR c.product_name LIKE ? OR u.full_name LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (assessment !== 'all') {
    clauses.push('adr.combined_assessment = ?');
    params.push(assessment);
  }

  const rawVerifications = db
    .prepare(
      `SELECT adr.*, ui.view_type, ui.original_filename, ui.uploaded_at,
              c.claim_code, c.product_name, c.status as claim_status,
              u.full_name as customer_name
       FROM ai_detection_results adr
       JOIN uploaded_images ui ON ui.id = adr.image_id
       JOIN claims c ON c.id = adr.claim_id
       JOIN users u ON u.id = c.customer_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY adr.verified_at DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const verifications = rawVerifications.map((row) => ({
    ...row,
    openai_analysis: parseOpenAIAnalysisFromRow(row),
  }));

  res.json({ verifications });
});

router.post('/claims/:id/reverify', async (req, res) => {
  const claimId = Number(req.params.id);

  if (config.dataBackend === 'supabase') {
    try {
      const out = await reverifyAdminClaimSupabase(claimId);
      if (out.status !== 200) {
        res.status(out.status).json({ error: out.error });
        return;
      }
      res.json({ summary: out.summary, message: out.message });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Re-verification failed.' });
      return;
    }
  }

  const claim = db.prepare('SELECT id, claim_code, customer_id, is_demo FROM claims WHERE id = ?').get(claimId) as
    | { id: number; claim_code: string; customer_id: number; is_demo: number }
    | undefined;

  if (!claim) {
    res.status(404).json({ error: 'Claim not found.' });
    return;
  }

  if (claim.is_demo === 1) {
    res.status(400).json({
      error: 'Demo claim verification records are sample records and cannot be re-verified.',
    });
    return;
  }

  const images = db
    .prepare('SELECT id, file_path, mime_type FROM uploaded_images WHERE claim_id = ?')
    .all(claimId) as Array<{ id: number; file_path: string; mime_type?: string }>;

  if (images.length === 0) {
    res.status(400).json({ error: 'No uploaded images associated with this claim.' });
    return;
  }

  const updateStmt = db.prepare(
    `UPDATE ai_detection_results
     SET smaug_available = ?, smaug_prediction = ?, smaug_confidence = ?, smaug_explanation = ?,
         univfd_available = ?, univfd_prediction = ?, univfd_confidence = ?, univfd_explanation = ?,
         combined_assessment = ?, combined_confidence = ?, decision_rule_notes = ?,
         model_status_message = ?, verified_at = datetime('now')
     WHERE image_id = ?`
  );

  const outputs: ImageDetectionPayload[] = [];
  for (const img of images) {
    const absPath = path.resolve(config.uploadDir, path.basename(img.file_path));
    const result = await runImageDetection(absPath, img.mime_type);
    outputs.push(result);
    const isDetectra = result.openai.provider === 'detectra';

    updateStmt.run(
      result.openai.available ? 1 : 0,
      result.openai.assessment_label,
      null,
      serializeOpenAIAnalysis(result.openai),
      isDetectra && result.openai.available ? 1 : 0,
      isDetectra ? result.openai.assessment_label : null,
      isDetectra ? result.combined.combined_confidence : null,
      isDetectra ? result.openai.explanation : null,
      result.combined.combined_assessment,
      result.combined.combined_confidence,
      result.combined.decision_rule_notes,
      result.combined.model_status_message,
      img.id
    );
  }

  const summary = summarizeClaimAssessment(outputs);
  db.prepare(
    `UPDATE claims
     SET overall_ai_assessment = ?, overall_confidence_score = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(summary.overallAssessment, summary.overallConfidence, claimId);

  const usedProvider = outputs.find((o) => o.openai.available)?.openai.provider;
  const providerLabel =
    usedProvider === 'detectra'
      ? 'Detectra v3'
      : usedProvider === 'gemini'
      ? 'Gemini Vision'
      : usedProvider === 'openai'
      ? 'OpenAI Vision'
      : 'AI Detection';
  res.json({ summary, message: `Re-verification completed using ${providerLabel}.` });
});

router.get('/claims', async (req, res) => {
  const bucket = String(req.query.bucket || 'all');
  const search = String(req.query.search || '').trim();
  const aiFilter = String(req.query.ai || 'all');

  if (config.dataBackend === 'supabase') {
    try {
      const claims = await getAdminClaimsSupabase({ bucket, search, aiFilter });
      res.json({ claims });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load claims.' });
      return;
    }
  }

  const scope = getScopeFlag();
  const clauses = ['c.is_demo = ?'];
  const params: Array<string | number> = [scope];

  if (bucket === 'accepted') {
    clauses.push("c.status IN ('Accepted', 'Refund Processing', 'Refund Completed')");
  } else if (bucket === 'rejected') {
    clauses.push("c.status = 'Rejected'");
  } else if (bucket === 'pending') {
    clauses.push(
      "c.status IN ('Submitted', 'AI Verification Pending', 'AI Verification Completed', 'Manual Review Required', 'Additional Evidence Requested')"
    );
  }

  if (search) {
    clauses.push('(c.claim_code LIKE ? OR c.product_name LIKE ? OR u.full_name LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  if (aiFilter !== 'all') {
    clauses.push('c.overall_ai_assessment = ?');
    params.push(aiFilter);
  }

  const claimsRaw = db
    .prepare(
      `SELECT c.*, u.full_name as customer_name, u.email as customer_email,
              (SELECT COUNT(*) FROM uploaded_images ui WHERE ui.claim_id = c.id) as image_count,
              (SELECT ar.reason FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as latest_reason,
              (SELECT ar.remarks FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as latest_remarks,
              (SELECT ar.reviewed_at FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as reviewed_at,
              (SELECT r.refund_status FROM refunds r WHERE r.claim_id = c.id LIMIT 1) as refund_status
       FROM claims c
       JOIN users u ON u.id = c.customer_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY c.created_at DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const claims = claimsRaw.map((c) => {
    const detRows = db
      .prepare('SELECT smaug_explanation FROM ai_detection_results WHERE claim_id = ?')
      .all(Number(c.id)) as Array<Record<string, unknown>>;
    return {
      ...c,
      detection_engine: describeDetectionEngineFromRows(detRows),
    };
  });

  res.json({ claims });
});

router.get('/claims/:id', async (req, res) => {
  const claimId = Number(req.params.id);

  if (config.dataBackend === 'supabase') {
    try {
      const detail = await getAdminClaimDetailSupabase(claimId);
      if (!detail) {
        res.status(404).json({ error: 'Claim not found.' });
        return;
      }
      res.json(detail);
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load claim.' });
      return;
    }
  }

  const claim = db
    .prepare(
      `SELECT c.*, u.full_name as customer_name, u.email as customer_email, u.phone as customer_phone, u.address as customer_address
       FROM claims c
       JOIN users u ON u.id = c.customer_id
       WHERE c.id = ?`
    )
    .get(claimId);

  if (!claim) {
    res.status(404).json({ error: 'Claim not found.' });
    return;
  }

  const rawImages = db
    .prepare(
      `SELECT ui.*,
              adr.smaug_available, adr.smaug_prediction, adr.smaug_confidence, adr.smaug_explanation,
              adr.univfd_available, adr.univfd_prediction, adr.univfd_confidence, adr.univfd_explanation,
              adr.combined_assessment, adr.combined_confidence, adr.decision_rule_notes,
              adr.model_status_message, adr.verified_at
       FROM uploaded_images ui
       LEFT JOIN ai_detection_results adr ON adr.image_id = ui.id
       WHERE ui.claim_id = ?
       ORDER BY ui.id ASC`
    )
    .all(claimId) as Array<Record<string, unknown>>;

  const images = rawImages.map((row) => ({
    ...row,
    openai_analysis: parseOpenAIAnalysisFromRow(row),
  }));

  const reviews = db
    .prepare(
      `SELECT ar.*, u.full_name as admin_name
       FROM admin_reviews ar
       JOIN users u ON u.id = ar.admin_id
       WHERE ar.claim_id = ?
       ORDER BY ar.reviewed_at DESC`
    )
    .all(claimId);

  const refund = db.prepare('SELECT * FROM refunds WHERE claim_id = ?').get(claimId) || null;

  res.json({ claim, images, reviews, refund });
});

router.post('/claims/:id/review', async (req, res) => {
  const claimId = Number(req.params.id);
  const { decision, reason = '', remarks = '' } = req.body ?? {};

  const allowed = new Set(['Accepted', 'Rejected', 'Additional Evidence Requested']);
  if (!allowed.has(decision)) {
    res.status(400).json({ error: 'Invalid review decision.' });
    return;
  }

  if (decision === 'Rejected' && (!reason || String(reason).trim().length < 5)) {
    res.status(400).json({
      error: 'A detailed rejection reason (minimum 5 characters) is mandatory when rejecting a claim.',
    });
    return;
  }

  if (decision === 'Additional Evidence Requested' && (!remarks || String(remarks).trim().length < 5)) {
    res.status(400).json({
      error: 'Please specify what additional evidence is required in remarks.',
    });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      const out = await submitAdminClaimReviewSupabase({
        claimId,
        adminId: String(req.user!.id),
        decision,
        reason: String(reason),
        remarks: String(remarks),
      });
      if (!out) {
        res.status(404).json({ error: 'Claim not found.' });
        return;
      }
      res.json(out);
      return;
    } catch (err) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? ((err as { status: number }).status)
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to record review.' });
      return;
    }
  }

  const claim = db
    .prepare('SELECT id, claim_code, customer_id, claim_amount, product_name, is_demo FROM claims WHERE id = ?')
    .get(claimId) as
    | { id: number; claim_code: string; customer_id: number; claim_amount: number; product_name: string; is_demo: number }
    | undefined;

  if (!claim) {
    res.status(404).json({ error: 'Claim not found.' });
    return;
  }

  const existingRefund = db
    .prepare('SELECT id, refund_status FROM refunds WHERE claim_id = ?')
    .get(claimId) as { id: number; refund_status: string } | undefined;

  if (decision === 'Rejected' && existingRefund?.refund_status === 'Completed') {
    res.status(409).json({
      error: 'Cannot reject a claim after its refund has already been completed.',
    });
    return;
  }

  db.prepare(
    `INSERT INTO admin_reviews (claim_id, admin_id, decision, reason, remarks, is_demo)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(claimId, req.user!.id, decision, String(reason).trim(), String(remarks).trim(), claim.is_demo);

  db.prepare(`UPDATE claims SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(
    decision,
    claimId
  );

  if (decision === 'Accepted') {
    if (!existingRefund) {
      const refCode = `${claim.is_demo ? 'DEMO-' : ''}SIM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      db.prepare(
        `INSERT INTO refunds (claim_id, customer_id, refund_amount, refund_status, transaction_ref, notes, is_demo)
         VALUES (?, ?, ?, 'Pending', ?, 'Simulated refund queued upon claim approval', ?)`
      ).run(claimId, claim.customer_id, claim.claim_amount, refCode, claim.is_demo);
    }

    notifyCustomer(
      claim.customer_id,
      claimId,
      `Claim ${claim.claim_code} Accepted`,
      `Your return claim for "${claim.product_name}" was approved by an administrator. Simulated refund is queued.`,
      'success',
      claim.is_demo
    );
  } else if (decision === 'Rejected') {
    if (
      existingRefund &&
      (existingRefund.refund_status === 'Pending' || existingRefund.refund_status === 'Processing')
    ) {
      db.prepare(
        `UPDATE refunds
         SET refund_status = 'Failed', notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        `Claim rejected prior to refund payout; simulated refund cancelled/halted. Reason: ${String(reason).trim()}`,
        existingRefund.id
      );
    }

    notifyCustomer(
      claim.customer_id,
      claimId,
      `Claim ${claim.claim_code} Rejected`,
      `Your return claim for "${claim.product_name}" was rejected. Reason: ${String(reason).trim()}`,
      'error',
      claim.is_demo
    );
  } else {
    notifyCustomer(
      claim.customer_id,
      claimId,
      `Additional Evidence Requested (${claim.claim_code})`,
      `Administrator requested additional evidence for "${claim.product_name}": ${String(remarks).trim()}`,
      'warning',
      claim.is_demo
    );
  }

  res.json({ ok: true, status: decision });
});

router.get('/refunds', async (req, res) => {
  const statusFilter = String(req.query.status || 'all');
  const search = String(req.query.search || '').trim();

  if (config.dataBackend === 'supabase') {
    try {
      const refunds = await getAdminRefundsSupabase({ statusFilter, search });
      res.json({ refunds });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load refunds.' });
      return;
    }
  }

  const scope = getScopeFlag();
  const clauses = ['r.is_demo = ?'];
  const params: Array<string | number> = [scope];

  if (statusFilter !== 'all') {
    clauses.push('r.refund_status = ?');
    params.push(statusFilter);
  }
  if (search) {
    clauses.push('(c.claim_code LIKE ? OR u.full_name LIKE ? OR r.transaction_ref LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  const refunds = db
    .prepare(
      `SELECT r.*, c.claim_code, c.product_name, c.status as claim_status,
              u.full_name as customer_name, u.email as customer_email
       FROM refunds r
       JOIN claims c ON c.id = r.claim_id
       JOIN users u ON u.id = r.customer_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY r.initiated_at DESC`
    )
    .all(...params);

  res.json({ refunds });
});

router.patch('/refunds/:id', async (req, res) => {
  const refundId = Number(req.params.id);
  const { refund_status, notes = '' } = req.body ?? {};
  const allowed = new Set(['Pending', 'Processing', 'Completed', 'Failed']);

  if (!allowed.has(refund_status)) {
    res.status(400).json({ error: 'Invalid refund status.' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      const out = await updateAdminRefundSupabase({
        refundId,
        refund_status,
        notes: String(notes),
      });
      if (!out) {
        res.status(404).json({ error: 'Refund record not found.' });
        return;
      }
      res.json(out);
      return;
    } catch (err) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? ((err as { status: number }).status)
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to update refund.' });
      return;
    }
  }

  const refund = db
    .prepare(
      `SELECT r.*, c.claim_code, c.status as claim_status
       FROM refunds r
       JOIN claims c ON c.id = r.claim_id
       WHERE r.id = ?`
    )
    .get(refundId) as
    | {
        id: number;
        claim_id: number;
        customer_id: number;
        refund_amount: number;
        refund_status: string;
        claim_code: string;
        claim_status: string;
        is_demo: number;
      }
    | undefined;

  if (!refund) {
    res.status(404).json({ error: 'Refund record not found.' });
    return;
  }

  if (refund.claim_status === 'Rejected') {
    res.status(409).json({ error: 'Cannot process or update a refund for a rejected claim.' });
    return;
  }

  if (refund.refund_status === 'Completed' && refund_status !== 'Completed') {
    res.status(409).json({ error: 'Completed refunds cannot be reverted or modified.' });
    return;
  }

  db.prepare(
    `UPDATE refunds SET refund_status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(refund_status, String(notes).trim(), refundId);

  let nextClaimStatus = 'Accepted';
  if (refund_status === 'Processing') nextClaimStatus = 'Refund Processing';
  else if (refund_status === 'Completed') nextClaimStatus = 'Refund Completed';

  db.prepare(`UPDATE claims SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(
    nextClaimStatus,
    refund.claim_id
  );

  notifyCustomer(
    refund.customer_id,
    refund.claim_id,
    `Refund Status Updated (${refund.claim_code})`,
    `Simulated refund status changed to ${refund_status}.${notes ? ` Note: ${String(notes).trim()}` : ''}`,
    refund_status === 'Completed' ? 'success' : refund_status === 'Failed' ? 'error' : 'info',
    refund.is_demo
  );

  res.json({ ok: true, refund_status, claim_status: nextClaimStatus });
});

router.get('/analytics', async (_req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      res.json(await getAdminAnalyticsSupabase());
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load analytics.' });
      return;
    }
  }

  const scope = getScopeFlag();

  const monthlyClaims = db
    .prepare(
      `SELECT strftime('%Y-%m', created_at) as month,
              COUNT(*) as total,
              SUM(CASE WHEN status IN ('Accepted', 'Refund Processing', 'Refund Completed') THEN 1 ELSE 0 END) as accepted,
              SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END) as rejected
       FROM claims
       WHERE is_demo = ?
       GROUP BY strftime('%Y-%m', created_at)
       ORDER BY month ASC`
    )
    .all(scope);

  const monthlyUploads = db
    .prepare(
      `SELECT strftime('%Y-%m', uploaded_at) as month, COUNT(*) as count
       FROM uploaded_images
       WHERE is_demo = ?
       GROUP BY strftime('%Y-%m', uploaded_at)
       ORDER BY month ASC`
    )
    .all(scope);

  const monthlyRefunds = db
    .prepare(
      `SELECT strftime('%Y-%m', initiated_at) as month,
              COUNT(*) as count,
              COALESCE(SUM(refund_amount), 0) as amount
       FROM refunds
       WHERE is_demo = ? AND refund_status != 'Failed'
       GROUP BY strftime('%Y-%m', initiated_at)
       ORDER BY month ASC`
    )
    .all(scope);

  const categoryDistribution = db
    .prepare(
      `SELECT product_category as category, COUNT(*) as count, COALESCE(SUM(claim_amount), 0) as total_amount
       FROM claims
       WHERE is_demo = ?
       GROUP BY product_category
       ORDER BY count DESC`
    )
    .all(scope);

  const detectionBreakdown = db
    .prepare(
      `SELECT combined_assessment as label, COUNT(*) as count
       FROM ai_detection_results
       WHERE is_demo = ?
       GROUP BY combined_assessment`
    )
    .all(scope);

  const modelAvailability = db
    .prepare(
      `SELECT
        SUM(CASE WHEN smaug_available = 1 THEN 1 ELSE 0 END) as openai_runs,
        SUM(CASE WHEN combined_assessment != 'Likely Genuine' THEN 1 ELSE 0 END) as manual_review_flagged,
        COUNT(*) as total_images_analyzed
       FROM ai_detection_results
       WHERE is_demo = ?`
    )
    .get(scope);

  const refundByStatus = db
    .prepare(
      `SELECT refund_status as status, COUNT(*) as count, COALESCE(SUM(refund_amount), 0) as amount
       FROM refunds
       WHERE is_demo = ?
       GROUP BY refund_status`
    )
    .all(scope);

  res.json({
    demoMode: scope === 1,
    monthlyClaims,
    monthlyUploads,
    monthlyRefunds,
    categoryDistribution,
    detectionBreakdown,
    modelAvailability,
    refundByStatus,
  });
});

function buildReportRows(
  startDate: string,
  endDate: string,
  status: string,
  decision: string,
  scope: 0 | 1
): NormalizedReportRow[] {
  const clauses = ['c.is_demo = ?'];
  const params: Array<string | number> = [scope];

  if (startDate) {
    clauses.push('date(c.created_at) >= date(?)');
    params.push(startDate);
  }
  if (endDate) {
    clauses.push('date(c.created_at) <= date(?)');
    params.push(endDate);
  }
  if (status && status !== 'all') {
    clauses.push('c.status = ?');
    params.push(status);
  }

  const rawRows = db
    .prepare(
      `SELECT c.id as claim_id, c.claim_code, u.full_name as customer_name, u.email as customer_email,
              c.product_name, c.product_category, c.claim_amount, c.status as claim_status,
              c.overall_ai_assessment, c.overall_confidence_score, c.is_demo, c.created_at,
              (SELECT GROUP_CONCAT(COALESCE(adr.smaug_prediction, 'Unavailable'), ' | ')
               FROM ai_detection_results adr WHERE adr.claim_id = c.id) as openai_outputs,
              (SELECT ar.decision FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as admin_decision,
              (SELECT ar.remarks FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as admin_remarks,
              (SELECT ar.reason FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as rejection_reason,
              (SELECT ar.reviewed_at FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as reviewed_at,
              (SELECT r.refund_status FROM refunds r WHERE r.claim_id = c.id LIMIT 1) as refund_status
       FROM claims c
       JOIN users u ON u.id = c.customer_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY c.created_at DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const decFilter = decision.trim();
  const filtered = rawRows.filter((r) => {
    if (!decFilter || decFilter === 'all') return true;
    const revDecision = r.admin_decision ? String(r.admin_decision) : '';
    const claimStatus = String(r.claim_status || '');
    if (decFilter === 'reviewed') {
      return (
        Boolean(revDecision) ||
        ['Accepted', 'Rejected', 'Refund Processing', 'Refund Completed', 'Additional Evidence Requested'].includes(
          claimStatus
        )
      );
    }
    if (decFilter === 'Pending Review') {
      return !revDecision;
    }
    return revDecision === decFilter || claimStatus === decFilter;
  });

  return filtered.map((r) => {
    const claimId = Number(r.claim_id);
    const detRows = db
      .prepare('SELECT smaug_explanation FROM ai_detection_results WHERE claim_id = ?')
      .all(claimId) as Array<Record<string, unknown>>;
    const engineLabel = describeDetectionEngineFromRows(detRows);
    const isDemoRow = Number(r.is_demo) === 1;
    const score =
      typeof r.overall_confidence_score === 'number'
        ? r.overall_confidence_score
        : r.overall_confidence_score !== null && r.overall_confidence_score !== undefined
        ? Number(r.overall_confidence_score)
        : null;
    const validScore = score !== null && Number.isFinite(score) ? score : null;
    const assessment = String(r.overall_ai_assessment || 'Detection Unavailable');
    const claimStatus = String(r.claim_status || '');
    const refundStatus = r.refund_status ? String(r.refund_status) : null;

    return {
      claim_code: String(r.claim_code || ''),
      customer_name: String(r.customer_name || ''),
      customer_email: String(r.customer_email || ''),
      product_name: String(r.product_name || ''),
      product_category: String(r.product_category || ''),
      claim_amount: Number(r.claim_amount || 0),
      claim_status: claimStatus,
      overall_ai_assessment: assessment,
      overall_confidence_score: validScore,
      detection_engine: isDemoRow ? 'Simulated (Demo)' : engineLabel,
      detection_confidence_display: formatConfidenceDisplay(validScore, assessment, engineLabel),
      openai_outputs: String(r.openai_outputs || 'Unavailable'),
      admin_decision: r.admin_decision ? String(r.admin_decision) : null,
      admin_remarks: r.admin_remarks ? String(r.admin_remarks) : null,
      rejection_reason: r.rejection_reason ? String(r.rejection_reason) : null,
      reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
      refund_status: refundStatus,
      payment_refund_status: derivePaymentRefundDisplayStatus(claimStatus, refundStatus),
      is_demo: isDemoRow ? 1 : 0,
      created_at: String(r.created_at || ''),
    };
  });
}

async function resolveReportPayload(req: { query: Record<string, unknown> }) {
  const startDate = String(req.query.startDate || '').trim();
  const endDate = String(req.query.endDate || '').trim();
  const status = String(req.query.status || 'all').trim();
  const decision = String(req.query.decision || 'all').trim();

  if (config.dataBackend === 'supabase') {
    const out = await getAdminReportRowsSupabase({ startDate, endDate, status, decision });
    return {
      rows: out.rows as NormalizedReportRow[],
      isDemoMode: out.demoMode,
      filters: { startDate, endDate, status, decision },
    };
  }

  const scope = getScopeFlag();
  return {
    rows: buildReportRows(startDate, endDate, status, decision, scope),
    isDemoMode: scope === 1,
    filters: { startDate, endDate, status, decision },
  };
}

router.get('/reports/preview', async (req, res) => {
  try {
    const payload = await resolveReportPayload(req);
    res.json({ rows: payload.rows, demoMode: payload.isDemoMode });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build report preview.' });
  }
});

router.get('/reports/csv', async (req, res) => {
  try {
    const payload = await resolveReportPayload(req);
    const csvContent = buildReportCsvContent(payload.rows);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="trustlens-${payload.isDemoMode ? 'demo-' : ''}claims-report-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csvContent);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to export CSV report.' });
  }
});

router.get('/reports/pdf', async (req, res) => {
  try {
    const payload = await resolveReportPayload(req);
    const pdfBuffer = await generateClaimsReportPdfBuffer({
      rows: payload.rows,
      isDemoMode: payload.isDemoMode,
      filters: payload.filters,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="trustlens-${payload.isDemoMode ? 'demo-' : ''}claims-report-${new Date().toISOString().slice(0, 10)}.pdf"`
    );
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate PDF report.' });
  }
});

router.get('/settings', async (_req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      res.json({ settings: await getSupabaseAllSettings() });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load settings.' });
      return;
    }
  }
  res.json({ settings: getAllSettings() });
});

router.put('/settings', async (req, res) => {
  const allowedKeys = [
    'platform_name',
    'support_email',
    'max_upload_mb',
    'currency_symbol',
  ];

  const body = req.body ?? {};

  if (config.dataBackend === 'supabase') {
    try {
      const updates: Record<string, string> = {};
      for (const key of allowedKeys) {
        if (body[key] !== undefined) {
          updates[key] = String(body[key]).trim();
        }
      }
      const settings = await updateSupabaseSettings(updates);
      res.json({ settings, message: 'Settings saved successfully.' });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save settings.' });
      return;
    }
  }

  const upsert = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  );

  for (const key of allowedKeys) {
    if (body[key] !== undefined) {
      upsert.run(key, String(body[key]).trim());
    }
  }

  res.json({ settings: getAllSettings(), message: 'Settings saved successfully.' });
});

export default router;
