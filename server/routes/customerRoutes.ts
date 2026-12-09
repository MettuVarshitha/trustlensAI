import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { Router } from 'express';
import multer from 'multer';
import { config } from '../config.ts';
import { db, getSetting } from '../database/db.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { buildFormatValidatedPreVerifySummary } from '../services/aiDetectionService.ts';
import {
  createInitialPendingTruthScanRecord,
  enqueueTruthScanForClaimImages,
  isTruthScanConfigured,
  parseTruthScanAnalysisFromRow,
  serializeTruthScanDbFields,
  summarizeCustomerOverallAssessment,
  summarizeCustomerTruthScanClaim,
  toCustomerTruthScanView,
} from '../services/truthscanService.ts';
import { isAllowedImageUpload, validateImageSignature } from '../services/fileValidation.ts';
import {
  deleteImagesFromSupabaseStorage,
  uploadImageToSupabaseStorage,
} from '../services/supabaseClient.ts';
import {
  abortCustomerClaimSupabase,
  addCustomerClaimEvidenceSupabase,
  createCustomerClaimSupabase,
  getCustomerClaimDetailSupabase,
  getCustomerClaimsSupabase,
  getCustomerDashboardSupabase,
  getCustomerNotificationsSupabase,
  getCustomerRefundsSupabase,
  getSupabaseSetting,
  markAllNotificationsReadSupabase,
  markNotificationReadSupabase,
} from '../services/supabaseRepository.ts';

const router = Router();
router.use(requireAuth, requireRole('customer'));

interface IdempotencyEntry {
  status: number;
  body: unknown;
  expiresAt: number;
}
const IDEMPOTENCY_TTL_MS = 2 * 60 * 1000;
const MAX_IDEMPOTENCY_ENTRIES = 200;
const completedIdempotencyCache = new Map<string, IdempotencyEntry>();
const inflightIdempotencyCache = new Map<string, Promise<IdempotencyEntry>>();

function pruneIdempotencyCache(): void {
  const now = Date.now();
  for (const [key, entry] of completedIdempotencyCache.entries()) {
    if (entry.expiresAt <= now) {
      completedIdempotencyCache.delete(key);
    }
  }
  while (completedIdempotencyCache.size > MAX_IDEMPOTENCY_ENTRIES) {
    const oldestKey = completedIdempotencyCache.keys().next().value;
    if (!oldestKey) break;
    completedIdempotencyCache.delete(oldestKey);
  }
}

function buildUploadIdempotencyKey(req: express.Request, scope: string): string | null {
  const raw = req.header('x-idempotency-key');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  return `${String(req.user!.id)}:${scope}:${trimmed}`;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(config.uploadDir, { recursive: true });
    cb(null, config.uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024,
    fieldSize: 50 * 1024 * 1024,
    files: 4,
  },
  fileFilter: (_req, file, cb) => {
    if (!isAllowedImageUpload(file.mimetype, file.originalname)) {
      cb(new Error('Unsupported file format. Allowed formats: JPG, JPEG, PNG, WEBP.'));
      return;
    }
    cb(null, true);
  },
});

function createNotification(
  userId: number,
  claimId: number | null,
  title: string,
  message: string,
  type = 'info',
  isDemo = 0
): void {
  db.prepare(
    `INSERT INTO notifications (user_id, claim_id, title, message, type, is_demo)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(userId, claimId, title, message, type, isDemo);
}

function generateClaimCode(isDemo = 0): string {
  const year = new Date().getFullYear();
  const prefix = isDemo ? 'TL-DEMO-' : `TL-${year}-`;
  const countRow = db
    .prepare('SELECT COUNT(*) as total FROM claims WHERE is_demo = ?')
    .get(isDemo) as { total: number };
  let nextNum = countRow.total + 1;
  while (
    db
      .prepare('SELECT id FROM claims WHERE claim_code = ?')
      .get(`${prefix}${String(nextNum).padStart(4, '0')}`)
  ) {
    nextNum += 1;
  }
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

router.get('/dashboard', async (req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      const data = await getCustomerDashboardSupabase(
        String(req.user!.id),
        req.user!.is_demo === 1,
        req.accessToken
      );
      res.json(data);
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load dashboard.' });
      return;
    }
  }

  const customerId = req.user!.id;
  const demoFlag = req.user!.is_demo ? 1 : 0;

  const counts = db
    .prepare(
      `SELECT
        COUNT(*) as totalClaims,
        SUM(CASE WHEN status IN ('Accepted', 'Refund Processing', 'Refund Completed') THEN 1 ELSE 0 END) as acceptedClaims,
        SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END) as rejectedClaims,
        SUM(CASE WHEN status IN ('Submitted', 'AI Verification Pending', 'AI Verification Completed', 'Manual Review Required', 'Additional Evidence Requested') THEN 1 ELSE 0 END) as pendingClaims
       FROM claims
       WHERE customer_id = ? AND is_demo = ?`
    )
    .get(customerId, demoFlag) as {
      totalClaims: number;
      acceptedClaims: number | null;
      rejectedClaims: number | null;
      pendingClaims: number | null;
    };

  const refundTotalRow = db
    .prepare(
      `SELECT COALESCE(SUM(refund_amount), 0) as totalRefundAmount
       FROM refunds
       WHERE customer_id = ? AND is_demo = ? AND refund_status != 'Failed'`
    )
    .get(customerId, demoFlag) as { totalRefundAmount: number };

  const statusBreakdown = db
    .prepare(
      `SELECT status, COUNT(*) as count
       FROM claims
       WHERE customer_id = ? AND is_demo = ?
       GROUP BY status`
    )
    .all(customerId, demoFlag) as Array<{ status: string; count: number }>;

  const recentClaimsRaw = db
    .prepare(
      `SELECT c.id, c.claim_code, c.product_name, c.product_category, c.claim_amount,
              c.status, c.overall_ai_assessment, c.overall_confidence_score, c.is_demo, c.created_at,
              (SELECT COUNT(*) FROM uploaded_images ui WHERE ui.claim_id = c.id) as image_count,
              (SELECT ar.remarks FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as latest_remarks
       FROM claims c
       WHERE c.customer_id = ? AND c.is_demo = ?
       ORDER BY c.created_at DESC
       LIMIT 8`
    )
    .all(customerId, demoFlag) as Array<Record<string, unknown>>;

  const recentClaims = recentClaimsRaw.map((c) => {
    const detRows = db
      .prepare('SELECT univfd_explanation, verified_at FROM ai_detection_results WHERE claim_id = ?')
      .all(Number(c.id)) as Array<Record<string, unknown>>;
    return {
      ...c,
      overall_ai_assessment: summarizeCustomerOverallAssessment(detRows),
      overall_confidence_score: null,
      truthscan_summary: summarizeCustomerTruthScanClaim(detRows),
      detection_engine: 'TruthScan',
    };
  });

  res.json({
    stats: {
      totalClaims: counts.totalClaims || 0,
      acceptedClaims: counts.acceptedClaims || 0,
      rejectedClaims: counts.rejectedClaims || 0,
      pendingClaims: counts.pendingClaims || 0,
      totalRefundAmount: Number(refundTotalRow.totalRefundAmount || 0),
    },
    statusBreakdown,
    recentClaims,
  });
});

router.get('/claims', async (req, res) => {
  const search = String(req.query.search || '').trim();
  const status = String(req.query.status || '').trim();

  if (config.dataBackend === 'supabase') {
    try {
      const claims = await getCustomerClaimsSupabase(
        String(req.user!.id),
        req.user!.is_demo === 1,
        { search, status },
        req.accessToken
      );
      res.json({ claims });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load claims.' });
      return;
    }
  }

  const customerId = req.user!.id;
  const demoFlag = req.user!.is_demo ? 1 : 0;

  const clauses = ['c.customer_id = ?', 'c.is_demo = ?'];
  const params: Array<string | number> = [Number(customerId), demoFlag];

  if (search) {
    clauses.push('(c.claim_code LIKE ? OR c.product_name LIKE ? OR c.product_category LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (status && status !== 'all') {
    clauses.push('c.status = ?');
    params.push(status);
  }

  const claimsRaw = db
    .prepare(
      `SELECT c.id, c.claim_code, c.product_name, c.product_category, c.claim_amount,
              c.return_reason, c.status, c.overall_ai_assessment, c.overall_confidence_score,
              c.is_demo, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM uploaded_images ui WHERE ui.claim_id = c.id) as image_count,
              (SELECT COALESCE(NULLIF(ar.remarks, ''), ar.reason) FROM admin_reviews ar WHERE ar.claim_id = c.id ORDER BY ar.reviewed_at DESC LIMIT 1) as admin_remarks
       FROM claims c
       WHERE ${clauses.join(' AND ')}
       ORDER BY c.created_at DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const claims = claimsRaw.map((c) => {
    const detRows = db
      .prepare('SELECT univfd_explanation, verified_at FROM ai_detection_results WHERE claim_id = ?')
      .all(Number(c.id)) as Array<Record<string, unknown>>;
    return {
      ...c,
      overall_ai_assessment: summarizeCustomerOverallAssessment(detRows),
      overall_confidence_score: null,
      truthscan_summary: summarizeCustomerTruthScanClaim(detRows),
      detection_engine: 'TruthScan',
    };
  });

  res.json({ claims });
});

router.get('/claims/:id', async (req, res) => {
  const claimId = Number(req.params.id);

  if (config.dataBackend === 'supabase') {
    try {
      const detail = await getCustomerClaimDetailSupabase(
        claimId,
        String(req.user!.id),
        req.accessToken
      );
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
    .prepare('SELECT * FROM claims WHERE id = ? AND customer_id = ?')
    .get(claimId, req.user!.id);

  if (!claim) {
    res.status(404).json({ error: 'Claim not found.' });
    return;
  }

  const rawImages = db
    .prepare(
      `SELECT ui.id, ui.claim_id, ui.view_type, ui.file_path, ui.original_filename,
              ui.mime_type, ui.file_size, ui.is_demo, ui.uploaded_at,
              adr.univfd_explanation, adr.verified_at
       FROM uploaded_images ui
       LEFT JOIN ai_detection_results adr ON adr.image_id = ui.id
       WHERE ui.claim_id = ?
       ORDER BY ui.id ASC`
    )
    .all(claimId) as Array<Record<string, unknown>>;

  const images = rawImages.map((row) => ({
    id: Number(row.id),
    claim_id: Number(row.claim_id),
    view_type: String(row.view_type || 'front'),
    file_path: String(row.file_path || ''),
    original_filename: String(row.original_filename || ''),
    mime_type: String(row.mime_type || 'image/jpeg'),
    file_size: Number(row.file_size || 0),
    is_demo: Number(row.is_demo || 0),
    uploaded_at: String(row.uploaded_at || ''),
    verified_at: row.verified_at ? String(row.verified_at) : null,
    truthscan_analysis: toCustomerTruthScanView(parseTruthScanAnalysisFromRow(row)),
  }));

  const sanitizedClaim = {
    ...(claim as Record<string, unknown>),
    overall_ai_assessment: summarizeCustomerOverallAssessment(rawImages),
    overall_confidence_score: null,
    truthscan_summary: summarizeCustomerTruthScanClaim(rawImages),
    detection_engine: 'TruthScan',
  };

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

  res.json({ claim: sanitizedClaim, images, reviews, refund });
});

router.post(
  '/claims/verify-images',
  upload.array('images', 4),
  async (req, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    const cleanupFiles = () => {
      for (const f of files) {
        if (fs.existsSync(f.path)) {
          try {
            fs.unlinkSync(f.path);
          } catch {
            // ignore
          }
        }
      }
    };

    try {
      if (files.length === 0) {
        res.status(400).json({ error: 'Please select at least one image to verify.' });
        return;
      }

      const maxUploadMb =
        config.dataBackend === 'supabase'
          ? Number(await getSupabaseSetting('max_upload_mb', String(config.maxFileSizeMb))) || 10
          : Number(getSetting('max_upload_mb', String(config.maxFileSizeMb))) || 10;
      const maxUploadBytes = maxUploadMb * 1024 * 1024;
      const totalRequestBytes = files.reduce((sum, f) => sum + f.size, 0);
      if (totalRequestBytes > 50 * 1024 * 1024) {
        res.status(413).json({
          error: 'Total upload size exceeds the 50 MB maximum request limit.',
        });
        return;
      }

      const validatedMimeTypes: string[] = [];
      for (const f of files) {
        if (!fs.existsSync(f.path) || fs.statSync(f.path).size === 0) {
          res.status(400).json({
            error: `File "${f.originalname}" could not be read or was empty.`,
          });
          return;
        }
        if (f.size > maxUploadBytes) {
          res.status(400).json({
            error: `File "${f.originalname}" exceeds the ${maxUploadMb} MB per-image limit.`,
          });
          return;
        }
        const sig = validateImageSignature(f.path);
        if (!sig.valid || !sig.detectedMime) {
          res.status(400).json({
            error: `File "${f.originalname}" failed image signature verification. Only valid JPG, PNG, and WEBP images are accepted.`,
          });
          return;
        }
        validatedMimeTypes.push(sig.detectedMime);
      }

      res.json(buildFormatValidatedPreVerifySummary(files.map((f) => f.originalname)));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to verify uploaded images.',
      });
    } finally {
      cleanupFiles();
    }
  }
);

router.post(
  '/claims',
  upload.array('images', 4),
  async (req, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    const cleanupFiles = () => {
      for (const f of files) {
        if (fs.existsSync(f.path)) {
          try {
            fs.unlinkSync(f.path);
          } catch {
            // ignore
          }
        }
      }
    };

    try {
      pruneIdempotencyCache();
      const idempotencyKey = buildUploadIdempotencyKey(req, 'create-claim');
      if (idempotencyKey) {
        const cached = completedIdempotencyCache.get(idempotencyKey);
        if (cached && cached.expiresAt > Date.now()) {
          cleanupFiles();
          res.status(cached.status).json(cached.body);
          return;
        }
        const inflight = inflightIdempotencyCache.get(idempotencyKey);
        if (inflight) {
          cleanupFiles();
          const settled = await inflight;
          res.status(settled.status).json(settled.body);
          return;
        }
      }

      const {
        product_name,
        product_category,
        product_description,
        purchase_date = '',
        return_reason,
        damage_description,
        claim_amount = '0',
      } = req.body ?? {};

      let viewTypes: string[] = [];
      try {
        viewTypes = JSON.parse(req.body.view_types || '[]');
      } catch {
        viewTypes = [];
      }

      if (!product_name || String(product_name).trim().length < 2) {
        cleanupFiles();
        res.status(400).json({ error: 'Product name is required.' });
        return;
      }
      if (!product_category || !product_description || !return_reason || !damage_description) {
        cleanupFiles();
        res.status(400).json({ error: 'Please complete all required product and damage fields.' });
        return;
      }

      const numericAmount = Number(claim_amount);
      if (Number.isNaN(numericAmount) || numericAmount < 0) {
        cleanupFiles();
        res.status(400).json({ error: 'Claim amount must be a valid non-negative number.' });
        return;
      }

      if (files.length === 0) {
        res.status(400).json({ error: 'Please upload at least one product evidence image.' });
        return;
      }

      const maxUploadMb =
        config.dataBackend === 'supabase'
          ? Number(await getSupabaseSetting('max_upload_mb', String(config.maxFileSizeMb))) || 10
          : Number(getSetting('max_upload_mb', String(config.maxFileSizeMb))) || 10;
      const maxUploadBytes = maxUploadMb * 1024 * 1024;
      const totalRequestBytes = files.reduce((sum, f) => sum + f.size, 0);
      if (totalRequestBytes > 50 * 1024 * 1024) {
        cleanupFiles();
        res.status(413).json({
          error: 'Total upload size exceeds the 50 MB maximum request limit.',
        });
        return;
      }

      // Validate file presence on disk, size, and magic bytes of every uploaded image
      const validatedMimeTypes: string[] = [];
      for (const f of files) {
        if (!fs.existsSync(f.path) || fs.statSync(f.path).size === 0) {
          cleanupFiles();
          res.status(400).json({
            error: `File "${f.originalname}" could not be saved or was empty. Please try uploading again.`,
          });
          return;
        }
        if (f.size > maxUploadBytes) {
          cleanupFiles();
          res.status(400).json({
            error: `File "${f.originalname}" exceeds the ${maxUploadMb} MB per-image limit.`,
          });
          return;
        }
        const sig = validateImageSignature(f.path);
        if (!sig.valid || !sig.detectedMime) {
          cleanupFiles();
          res.status(400).json({
            error: `File "${f.originalname}" failed image signature verification. Only valid JPG, PNG, and WEBP images are accepted.`,
          });
          return;
        }
        validatedMimeTypes.push(sig.detectedMime);
      }

      if (config.dataBackend === 'supabase') {
        const work = (async (): Promise<IdempotencyEntry> => {
          const result = await createCustomerClaimSupabase({
            customerId: String(req.user!.id),
            isDemo: req.user!.is_demo === 1,
            accessToken: req.accessToken,
            product_name: String(product_name).trim(),
            product_category: String(product_category).trim(),
            product_description: String(product_description).trim(),
            purchase_date: purchase_date ? String(purchase_date).trim() : null,
            return_reason: String(return_reason).trim(),
            damage_description: String(damage_description).trim(),
            claim_amount: numericAmount,
            files,
            validatedMimeTypes,
            viewTypes,
          });
          return {
            status: 201,
            body: result,
            expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
          };
        })();

        if (idempotencyKey) {
          inflightIdempotencyCache.set(idempotencyKey, work);
        }
        try {
          const settled = await work;
          if (idempotencyKey && settled.status === 201) {
            completedIdempotencyCache.set(idempotencyKey, settled);
          }
          res.status(settled.status).json(settled.body);
          return;
        } finally {
          if (idempotencyKey) {
            inflightIdempotencyCache.delete(idempotencyKey);
          }
        }
      }

      const demoFlag = req.user!.is_demo ? 1 : 0;
      const claimCode = generateClaimCode(demoFlag);
      const insertClaim = db
        .prepare(
          `INSERT INTO claims (
            claim_code, customer_id, product_name, product_category, product_description,
            purchase_date, return_reason, damage_description, claim_amount, status, overall_ai_assessment, overall_confidence_score, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          claimCode,
          req.user!.id,
          String(product_name).trim(),
          String(product_category).trim(),
          String(product_description).trim(),
          purchase_date ? String(purchase_date).trim() : null,
          String(return_reason).trim(),
          String(damage_description).trim(),
          numericAmount,
          'AI Verification Pending',
          'Detection Unavailable',
          null,
          demoFlag
        );

      const claimId = Number(insertClaim.lastInsertRowid);

      const allowedViews = new Set(['front', 'back', 'side', 'damaged']);
      const insertImage = db.prepare(
        `INSERT INTO uploaded_images (claim_id, view_type, file_path, original_filename, mime_type, file_size, is_demo, supabase_storage_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertDetection = db.prepare(
        `INSERT INTO ai_detection_results (
          image_id, claim_id,
          smaug_available, smaug_prediction, smaug_confidence, smaug_explanation,
          univfd_available, univfd_prediction, univfd_confidence, univfd_explanation,
          combined_assessment, combined_confidence, decision_rule_notes, model_status_message, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const insertedImageIds: number[] = [];
      const initialTsRecord = createInitialPendingTruthScanRecord();
      const initialTsFields = serializeTruthScanDbFields(initialTsRecord);
      const initialStatusMsg = isTruthScanConfigured()
        ? 'TruthScan Verification Pending'
        : 'TruthScan Not Configured';

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const rawView = String(viewTypes[i] || 'front').toLowerCase();
        const viewType = allowedViews.has(rawView) ? rawView : 'front';
        const storedFilename = path.basename(file.path);

        let supabasePath: string | null = null;
        if (demoFlag === 0) {
          const objectPath = `customer-${req.user!.id}/claim-${claimId}/${storedFilename}`;
          const uploadRes = await uploadImageToSupabaseStorage(
            objectPath,
            fs.readFileSync(file.path),
            validatedMimeTypes[i]
          );
          if (uploadRes.uploaded && uploadRes.path) {
            supabasePath = uploadRes.path;
          }
        }

        const imgRes = insertImage.run(
          claimId,
          viewType,
          storedFilename,
          file.originalname,
          validatedMimeTypes[i],
          file.size,
          demoFlag,
          supabasePath
        );
        const imageId = Number(imgRes.lastInsertRowid);
        insertedImageIds.push(imageId);

        insertDetection.run(
          imageId,
          claimId,
          0,
          null,
          null,
          null,
          initialTsFields.univfd_available ? 1 : 0,
          initialTsFields.univfd_prediction,
          initialTsFields.univfd_confidence,
          initialTsFields.univfd_explanation,
          'Detection Unavailable',
          null,
          '',
          initialStatusMsg,
          demoFlag
        );
      }

      createNotification(
        Number(req.user!.id),
        claimId,
        `Claim ${claimCode} Submitted`,
        `Your return claim for "${String(product_name).trim()}" was submitted successfully. Automated image analysis is in progress.`,
        'info',
        demoFlag
      );

      enqueueTruthScanForClaimImages(insertedImageIds);

      const createdClaimRaw = db.prepare('SELECT * FROM claims WHERE id = ?').get(claimId) as Record<
        string,
        unknown
      >;
      const createdClaim = {
        ...createdClaimRaw,
        overall_ai_assessment: 'Detection Unavailable',
        overall_confidence_score: null,
        truthscan_summary: toCustomerTruthScanView(initialTsRecord),
        detection_engine: 'TruthScan',
      };
      const uploadedImages = db
        .prepare('SELECT id, view_type, original_filename, mime_type, file_size FROM uploaded_images WHERE claim_id = ? ORDER BY id ASC')
        .all(claimId);
      res.status(201).json({ claim: createdClaim, uploadedImages, aiPending: true });
    } catch (err) {
      cleanupFiles();
      const errObj = err as Error & {
        status?: number;
        code?: string;
        title?: string;
        flaggedImages?: unknown;
      };
      const status = typeof errObj?.status === 'number' ? errObj.status : 500;
      const message = err instanceof Error ? err.message : 'Failed to submit claim.';
      res.status(status).json({
        error: message,
        ...(errObj?.code ? { code: errObj.code } : {}),
        ...(errObj?.title ? { title: errObj.title } : {}),
        ...(errObj?.flaggedImages ? { flaggedImages: errObj.flaggedImages } : {}),
      });
    }
  }
);

router.post(
  '/claims/:id/evidence',
  upload.array('images', 4),
  async (req, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    const cleanupFiles = () => {
      for (const f of files) {
        if (fs.existsSync(f.path)) {
          try {
            fs.unlinkSync(f.path);
          } catch {
            // ignore
          }
        }
      }
    };

    try {
      const claimId = Number(req.params.id);

      pruneIdempotencyCache();
      const idempotencyKey = buildUploadIdempotencyKey(req, `evidence-${claimId}`);
      if (idempotencyKey) {
        const cached = completedIdempotencyCache.get(idempotencyKey);
        if (cached && cached.expiresAt > Date.now()) {
          cleanupFiles();
          res.status(cached.status).json(cached.body);
          return;
        }
        const inflight = inflightIdempotencyCache.get(idempotencyKey);
        if (inflight) {
          cleanupFiles();
          const settled = await inflight;
          res.status(settled.status).json(settled.body);
          return;
        }
      }

      if (files.length === 0) {
        res.status(400).json({ error: 'Please select at least one image to upload.' });
        return;
      }

      const maxUploadMb =
        config.dataBackend === 'supabase'
          ? Number(await getSupabaseSetting('max_upload_mb', String(config.maxFileSizeMb))) || 10
          : Number(getSetting('max_upload_mb', String(config.maxFileSizeMb))) || 10;
      const maxUploadBytes = maxUploadMb * 1024 * 1024;
      const totalRequestBytes = files.reduce((sum, f) => sum + f.size, 0);
      if (totalRequestBytes > 50 * 1024 * 1024) {
        cleanupFiles();
        res.status(413).json({
          error: 'Total upload size exceeds the 50 MB maximum request limit.',
        });
        return;
      }

      const validatedMimeTypes: string[] = [];
      for (const f of files) {
        if (!fs.existsSync(f.path) || fs.statSync(f.path).size === 0) {
          cleanupFiles();
          res.status(400).json({
            error: `File "${f.originalname}" could not be saved or was empty. Please try uploading again.`,
          });
          return;
        }
        if (f.size > maxUploadBytes) {
          cleanupFiles();
          res.status(400).json({
            error: `File "${f.originalname}" exceeds the ${maxUploadMb} MB per-image limit.`,
          });
          return;
        }
        const sig = validateImageSignature(f.path);
        if (!sig.valid || !sig.detectedMime) {
          cleanupFiles();
          res.status(400).json({ error: `File "${f.originalname}" is not a valid image.` });
          return;
        }
        validatedMimeTypes.push(sig.detectedMime);
      }

      let viewTypes: string[] = [];
      try {
        viewTypes = JSON.parse(req.body.view_types || '[]');
      } catch {
        viewTypes = [];
      }

      if (config.dataBackend === 'supabase') {
        const work = (async (): Promise<IdempotencyEntry> => {
          const result = await addCustomerClaimEvidenceSupabase({
            claimId,
            customerId: String(req.user!.id),
            isDemo: req.user!.is_demo === 1,
            accessToken: req.accessToken,
            initialBatch: req.query.initial === '1',
            files,
            validatedMimeTypes,
            viewTypes,
          });
          if (!result) {
            return {
              status: 404,
              body: { error: 'Claim not found.' },
              expiresAt: Date.now() + 10_000,
            };
          }
          return {
            status: 201,
            body: {
              message: 'Evidence uploaded. Image analysis is in progress.',
              ...result,
            },
            expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
          };
        })();

        if (idempotencyKey) {
          inflightIdempotencyCache.set(idempotencyKey, work);
        }
        try {
          const settled = await work;
          if (idempotencyKey && settled.status === 201) {
            completedIdempotencyCache.set(idempotencyKey, settled);
          }
          res.status(settled.status).json(settled.body);
          return;
        } finally {
          if (idempotencyKey) {
            inflightIdempotencyCache.delete(idempotencyKey);
          }
        }
      }

      const claim = db
        .prepare('SELECT * FROM claims WHERE id = ? AND customer_id = ?')
        .get(claimId, req.user!.id) as { id: number; claim_code: string; status: string } | undefined;

      if (!claim) {
        cleanupFiles();
        res.status(404).json({ error: 'Claim not found.' });
        return;
      }

      const allowedViews = new Set(['front', 'back', 'side', 'damaged']);

      const demoFlag = req.user!.is_demo ? 1 : 0;
      const insertImage = db.prepare(
        `INSERT INTO uploaded_images (claim_id, view_type, file_path, original_filename, mime_type, file_size, is_demo, supabase_storage_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertDetection = db.prepare(
        `INSERT INTO ai_detection_results (
          image_id, claim_id,
          smaug_available, smaug_prediction, smaug_confidence, smaug_explanation,
          univfd_available, univfd_prediction, univfd_confidence, univfd_explanation,
          combined_assessment, combined_confidence, decision_rule_notes, model_status_message, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const insertedImageIds: number[] = [];
      const initialTsRecord = createInitialPendingTruthScanRecord();
      const initialTsFields = serializeTruthScanDbFields(initialTsRecord);
      const initialStatusMsg = isTruthScanConfigured()
        ? 'TruthScan Verification Pending'
        : 'TruthScan Not Configured';

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const rawView = String(viewTypes[i] || 'damaged').toLowerCase();
        const viewType = allowedViews.has(rawView) ? rawView : 'damaged';
        const storedFilename = path.basename(f.path);

        let supabasePath: string | null = null;
        if (demoFlag === 0) {
          const objectPath = `customer-${req.user!.id}/claim-${claimId}/${storedFilename}`;
          const uploadRes = await uploadImageToSupabaseStorage(
            objectPath,
            fs.readFileSync(f.path),
            validatedMimeTypes[i]
          );
          if (uploadRes.uploaded && uploadRes.path) {
            supabasePath = uploadRes.path;
          }
        }

        const imgRes = insertImage.run(
          claimId,
          viewType,
          storedFilename,
          f.originalname,
          validatedMimeTypes[i],
          f.size,
          demoFlag,
          supabasePath
        );
        const imageId = Number(imgRes.lastInsertRowid);
        insertedImageIds.push(imageId);

        insertDetection.run(
          imageId,
          claimId,
          0,
          null,
          null,
          null,
          initialTsFields.univfd_available ? 1 : 0,
          initialTsFields.univfd_prediction,
          initialTsFields.univfd_confidence,
          initialTsFields.univfd_explanation,
          'Detection Unavailable',
          null,
          '',
          initialStatusMsg,
          demoFlag
        );
      }

      db.prepare(
        `UPDATE claims
         SET status = 'AI Verification Pending', overall_ai_assessment = 'Detection Unavailable', overall_confidence_score = NULL, updated_at = datetime('now')
         WHERE id = ?`
      ).run(claimId);

      if (req.query.initial !== '1') {
        createNotification(
          Number(req.user!.id),
          claimId,
          `Additional Evidence Submitted (${claim.claim_code})`,
          `Uploaded ${files.length} additional image(s). Automated image analysis is in progress.`,
          'info',
          demoFlag
        );
      }

      enqueueTruthScanForClaimImages(insertedImageIds);

      const uploadedImages = db
        .prepare('SELECT id, view_type, original_filename, mime_type, file_size FROM uploaded_images WHERE claim_id = ? ORDER BY id ASC')
        .all(claimId);

      res.status(201).json({
        message: 'Evidence uploaded. Image analysis is in progress.',
        uploadedCount: files.length,
        uploadedImages,
        aiPending: true,
      });
    } catch (err) {
      cleanupFiles();
      const errObj = err as Error & {
        status?: number;
        code?: string;
        title?: string;
        flaggedImages?: unknown;
      };
      const status = typeof errObj?.status === 'number' ? errObj.status : 500;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Upload failed.',
        ...(errObj?.code ? { code: errObj.code } : {}),
        ...(errObj?.title ? { title: errObj.title } : {}),
        ...(errObj?.flaggedImages ? { flaggedImages: errObj.flaggedImages } : {}),
      });
    }
  }
);

// Roll back an incomplete newly created claim if a follow-up batch upload fails
router.delete('/claims/:id/abort', async (req, res) => {
  const claimId = Number(req.params.id);

  if (config.dataBackend === 'supabase') {
    const out = await abortCustomerClaimSupabase(claimId, String(req.user!.id), req.accessToken);
    if (out.status !== 200) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.json({ ok: true });
    return;
  }

  const claim = db
    .prepare(
      `SELECT id, customer_id, created_at FROM claims
       WHERE id = ? AND customer_id = ? AND status IN ('Submitted', 'AI Verification Pending', 'Manual Review Required')`
    )
    .get(claimId, req.user!.id) as { id: number; customer_id: number; created_at: string } | undefined;

  if (!claim) {
    res.status(404).json({ error: 'Claim not found or cannot be rolled back.' });
    return;
  }

  const reviewCount = db
    .prepare('SELECT COUNT(*) as count FROM admin_reviews WHERE claim_id = ?')
    .get(claimId) as { count: number };
  if (reviewCount.count > 0) {
    res.status(409).json({ error: 'Reviewed claims cannot be aborted.' });
    return;
  }

  const images = db
    .prepare('SELECT file_path, supabase_storage_path FROM uploaded_images WHERE claim_id = ?')
    .all(claimId) as Array<{ file_path: string; supabase_storage_path: string | null }>;

  const cloudPaths: string[] = [];
  for (const img of images) {
    const absPath = path.resolve(config.uploadDir, path.basename(img.file_path));
    if (fs.existsSync(absPath)) {
      try {
        fs.unlinkSync(absPath);
      } catch {
        // Ignore cleanup errors for missing files
      }
    }
    if (img.supabase_storage_path) {
      cloudPaths.push(img.supabase_storage_path);
    }
  }

  if (cloudPaths.length > 0) {
    await deleteImagesFromSupabaseStorage(cloudPaths);
  }

  db.prepare('DELETE FROM claims WHERE id = ? AND customer_id = ?').run(claimId, req.user!.id);
  res.json({ ok: true });
});

router.get('/refunds', async (req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      const refunds = await getCustomerRefundsSupabase(
        String(req.user!.id),
        req.user!.is_demo === 1,
        req.accessToken
      );
      res.json({ refunds });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load refunds.' });
      return;
    }
  }

  const demoFlag = req.user!.is_demo ? 1 : 0;
  const refunds = db
    .prepare(
      `SELECT r.*, c.claim_code, c.product_name, c.status as claim_status
       FROM refunds r
       JOIN claims c ON c.id = r.claim_id
       WHERE r.customer_id = ? AND r.is_demo = ?
       ORDER BY r.initiated_at DESC`
    )
    .all(req.user!.id, demoFlag);
  res.json({ refunds });
});

router.get('/notifications', async (req, res) => {
  if (config.dataBackend === 'supabase') {
    try {
      const notifications = await getCustomerNotificationsSupabase(
        String(req.user!.id),
        req.user!.is_demo === 1,
        req.accessToken
      );
      res.json({ notifications });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load notifications.' });
      return;
    }
  }

  const demoFlag = req.user!.is_demo ? 1 : 0;
  const notifications = db
    .prepare(
      `SELECT n.*, c.claim_code
       FROM notifications n
       LEFT JOIN claims c ON c.id = n.claim_id
       WHERE n.user_id = ? AND n.is_demo = ?
       ORDER BY n.created_at DESC
       LIMIT 100`
    )
    .all(req.user!.id, demoFlag);
  res.json({ notifications });
});

router.patch('/notifications/read-all', async (req, res) => {
  if (config.dataBackend === 'supabase') {
    await markAllNotificationsReadSupabase(String(req.user!.id), req.accessToken);
    res.json({ ok: true });
    return;
  }

  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

router.patch('/notifications/:id/read', async (req, res) => {
  if (config.dataBackend === 'supabase') {
    await markNotificationReadSupabase(Number(req.params.id), String(req.user!.id), req.accessToken);
    res.json({ ok: true });
    return;
  }

  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    Number(req.params.id),
    req.user!.id
  );
  res.json({ ok: true });
});

export default router;
