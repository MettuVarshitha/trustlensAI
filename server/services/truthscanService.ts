import fs from 'fs';
import os from 'os';
import path from 'path';
import { config } from '../config.ts';
import { db } from '../database/db.ts';
import {
  parseOpenAIAnalysisFromRow,
  runImageDetectionCore,
  serializeOpenAIAnalysis,
  type CombinedAssessmentLabel,
  type OpenAIImageAnalysis,
} from './aiDetectionService.ts';
import {
  checkMemoryHeadroom,
  enqueueGlobalVerification,
  logMemoryUsage,
  SOFT_MEMORY_LIMIT_MB,
  tryReclaimMemory,
} from './memoryMonitor.ts';
import {
  downloadImageFromSupabaseStorage,
  getSupabaseAdminClient,
} from './supabaseClient.ts';

export type TruthScanJobStatus =
  | 'pending'
  | 'analyzing'
  | 'done'
  | 'failed'
  | 'unavailable'
  | 'not_configured';

export type FallbackExecutionStatus =
  | 'not_started'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed';

export interface TruthScanWarningItem {
  type: string;
  label?: string;
  confidence?: number;
  metrics?: Record<string, unknown>;
}

export interface TruthScanDeepAnalysis {
  agreement?: string;
  imageTags?: string[];
  confidence?: number;
  keyIndicators?: string[];
  detailedReasoning?: string;
  visualPatterns?: string[];
  recommendations?: string[];
}

export interface TruthScanAnalysis {
  engine: 'truthscan';
  schema_version: number;
  job_id: string | null;
  status: TruthScanJobStatus;
  final_result: string | null;
  final_label_confidence: number | null;
  stage1_ai_score: number | null;
  detection_step: number | null;
  is_valid: boolean | null;
  warnings: TruthScanWarningItem[];
  metadata: [string, string] | null;
  metadata_basic_source: string | null;
  ocr: [string, number] | null;
  synthid: [string, number] | null;
  ml_model: [string, number] | null;
  analysis_results_status: string | null;
  analysis_results: TruthScanDeepAnalysis | null;
  error_message: string | null;
  poll_attempts: number;
  upload_submitted_at: string | null;
  last_polled_at: string | null;
  checked_at: string | null;
  fallback_status: FallbackExecutionStatus;
  fallback_reason: string | null;
  fallback_updated_at: string | null;
}

export interface CustomerTruthScanAnalysis {
  status: TruthScanJobStatus;
  final_result: string | null;
  final_label_confidence: number | null;
  explanation: string;
  checked_at: string | null;
}

export interface DetectorDisagreementInfo {
  disagrees: boolean;
  message: string | null;
  truthscan_category: 'ai_generated' | 'edited' | 'real' | 'unknown';
  slot1_category: 'ai_generated' | 'edited' | 'real' | 'unknown';
}

const PLACEHOLDER_KEY_PATTERN = /^(your[-_]|replace[-_]|changeme|example)/i;
const TRUTHSCAN_MIN_BYTES = 1024; // 1 KB minimum
const TRUTHSCAN_MAX_BYTES = 10 * 1024 * 1024; // 10 MB maximum
const INITIAL_POLL_DELAYS_MS = [1500, 2500, 4000, 5000, 6000];
const DEFERRED_POLL_DELAYS_MS = [15_000, 30_000, 60_000, 90_000, 120_000, 180_000, 240_000];
const MAX_TOTAL_POLL_ATTEMPTS = 16;
const ANALYSIS_DETAILS_POLL_DELAYS_MS = [5000, 10_000, 15_000];
const ADMIN_REFRESH_COOLDOWN_MS = 10_000;

const activeImagePipelines = new Set<number>();
const activeFallbackImageIds = new Set<number>();
const activeAdminDetectraReviewImageIds = new Set<number>();
const deferredPollTimers = new Map<number, ReturnType<typeof setTimeout>>();
const adminRefreshLastCheckedMs = new Map<string, number>();

export function isTruthScanConfigured(): boolean {
  const key = config.truthscan.apiKey;
  return Boolean(key && key.length >= 10 && !PLACEHOLDER_KEY_PATTERN.test(key));
}

export function isAdminDetectraReviewActive(imageId: number): boolean {
  return activeAdminDetectraReviewImageIds.has(imageId);
}

function buildEmptyTruthScanRecord(
  status: TruthScanJobStatus,
  options?: {
    errorMessage?: string | null;
    fallbackStatus?: FallbackExecutionStatus;
    fallbackReason?: string | null;
  }
): TruthScanAnalysis {
  const now = new Date().toISOString();
  return {
    engine: 'truthscan',
    schema_version: 2,
    job_id: null,
    status,
    final_result: null,
    final_label_confidence: null,
    stage1_ai_score: null,
    detection_step: null,
    is_valid: null,
    warnings: [],
    metadata: null,
    metadata_basic_source: null,
    ocr: null,
    synthid: null,
    ml_model: null,
    analysis_results_status: null,
    analysis_results: null,
    error_message: options?.errorMessage ?? null,
    poll_attempts: 0,
    upload_submitted_at: null,
    last_polled_at: null,
    checked_at: status === 'pending' ? null : now,
    fallback_status: options?.fallbackStatus ?? 'not_started',
    fallback_reason: options?.fallbackReason ?? null,
    fallback_updated_at: options?.fallbackStatus ? now : null,
  };
}

export function createInitialPendingTruthScanRecord(): TruthScanAnalysis {
  if (!isTruthScanConfigured()) {
    return buildEmptyTruthScanRecord('not_configured', {
      errorMessage: 'TruthScan API key is not configured on the server.',
      fallbackStatus: 'not_started',
    });
  }
  return buildEmptyTruthScanRecord('pending', {
    fallbackStatus: 'not_started',
  });
}

export function serializeTruthScanDbFields(record: TruthScanAnalysis): {
  univfd_available: boolean;
  univfd_prediction: string | null;
  univfd_confidence: number | null;
  univfd_explanation: string;
} {
  const isDone = record.status === 'done' && Boolean(record.final_result);
  const validConfidence =
    isDone &&
    typeof record.final_label_confidence === 'number' &&
    Number.isFinite(record.final_label_confidence)
      ? Number(record.final_label_confidence.toFixed(2))
      : null;

  return {
    univfd_available: isDone,
    univfd_prediction: isDone ? record.final_result : null,
    univfd_confidence: validConfidence,
    univfd_explanation: JSON.stringify(record),
  };
}

function normalizeTwoStringTuple(val: unknown): [string, string] | null {
  if (!Array.isArray(val) || val.length < 2) return null;
  return [String(val[0] ?? ''), String(val[1] ?? '')];
}

function normalizeLabelScoreTuple(val: unknown): [string, number] | null {
  if (!Array.isArray(val) || val.length < 2) return null;
  const score = Number(val[1]);
  return [String(val[0] ?? ''), Number.isFinite(score) ? score : 0];
}

function normalizeWarnings(val: unknown): TruthScanWarningItem[] {
  if (!Array.isArray(val)) return [];
  const items: TruthScanWarningItem[] = [];
  for (const raw of val) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    if (!obj.type) continue;
    items.push({
      type: String(obj.type),
      ...(obj.label !== undefined ? { label: String(obj.label) } : {}),
      ...(typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
        ? { confidence: obj.confidence }
        : {}),
      ...(obj.metrics && typeof obj.metrics === 'object'
        ? { metrics: obj.metrics as Record<string, unknown> }
        : {}),
    });
  }
  return items;
}

function normalizeAnalysisResults(val: unknown): TruthScanDeepAnalysis | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const obj = val as Record<string, unknown>;
  const strArr = (x: unknown) =>
    Array.isArray(x) ? x.map((v) => String(v)).filter(Boolean) : undefined;
  return {
    ...(typeof obj.agreement === 'string' ? { agreement: obj.agreement } : {}),
    ...(strArr(obj.imageTags) ? { imageTags: strArr(obj.imageTags) } : {}),
    ...(typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
      ? { confidence: obj.confidence }
      : {}),
    ...(strArr(obj.keyIndicators) ? { keyIndicators: strArr(obj.keyIndicators) } : {}),
    ...(typeof obj.detailedReasoning === 'string' ? { detailedReasoning: obj.detailedReasoning } : {}),
    ...(strArr(obj.visualPatterns) ? { visualPatterns: strArr(obj.visualPatterns) } : {}),
    ...(strArr(obj.recommendations) ? { recommendations: strArr(obj.recommendations) } : {}),
  };
}

/**
 * Strictly parses TruthScan JSON from ai_detection_results.univfd_explanation.
 * Never interprets legacy demo strings ("[SIMULATED DEMO DATA]...") or legacy Detectra mirrors as TruthScan.
 */
export function parseTruthScanAnalysisFromRow(
  row?: Record<string, unknown> | null
): TruthScanAnalysis {
  if (!row) {
    return buildEmptyTruthScanRecord('unavailable', {
      errorMessage: 'No TruthScan record stored for this image.',
    });
  }

  const raw = typeof row.univfd_explanation === 'string' ? row.univfd_explanation.trim() : '';
  if (!raw.startsWith('{')) {
    return buildEmptyTruthScanRecord('unavailable', {
      errorMessage: 'TruthScan has not analyzed this image.',
    });
  }

  try {
    const parsed = JSON.parse(raw) as Partial<TruthScanAnalysis>;
    if (!parsed || parsed.engine !== 'truthscan') {
      return buildEmptyTruthScanRecord('unavailable', {
        errorMessage: 'TruthScan has not analyzed this image.',
      });
    }

    const validStatus: TruthScanJobStatus =
      parsed.status === 'pending' ||
      parsed.status === 'analyzing' ||
      parsed.status === 'done' ||
      parsed.status === 'failed' ||
      parsed.status === 'unavailable' ||
      parsed.status === 'not_configured'
        ? parsed.status
        : 'unavailable';

    const validFallbackStatus: FallbackExecutionStatus =
      parsed.fallback_status === 'not_started' ||
      parsed.fallback_status === 'queued' ||
      parsed.fallback_status === 'running' ||
      parsed.fallback_status === 'completed' ||
      parsed.fallback_status === 'failed'
        ? parsed.fallback_status
        : 'not_started';

    const validConfidence =
      typeof parsed.final_label_confidence === 'number' &&
      Number.isFinite(parsed.final_label_confidence)
        ? parsed.final_label_confidence
        : null;

    const validStage1 =
      typeof parsed.stage1_ai_score === 'number' && Number.isFinite(parsed.stage1_ai_score)
        ? parsed.stage1_ai_score
        : null;

    return {
      engine: 'truthscan',
      schema_version: typeof parsed.schema_version === 'number' ? parsed.schema_version : 2,
      job_id: typeof parsed.job_id === 'string' && parsed.job_id ? parsed.job_id : null,
      status: validStatus,
      final_result: typeof parsed.final_result === 'string' && parsed.final_result ? parsed.final_result : null,
      final_label_confidence: validConfidence,
      stage1_ai_score: validStage1,
      detection_step:
        typeof parsed.detection_step === 'number' && Number.isFinite(parsed.detection_step)
          ? parsed.detection_step
          : null,
      is_valid: typeof parsed.is_valid === 'boolean' ? parsed.is_valid : null,
      warnings: normalizeWarnings(parsed.warnings),
      metadata: normalizeTwoStringTuple(parsed.metadata),
      metadata_basic_source:
        typeof parsed.metadata_basic_source === 'string' &&
        parsed.metadata_basic_source !== 'null'
          ? parsed.metadata_basic_source
          : null,
      ocr: normalizeLabelScoreTuple(parsed.ocr),
      synthid: normalizeLabelScoreTuple(parsed.synthid),
      ml_model: normalizeLabelScoreTuple(parsed.ml_model),
      analysis_results_status:
        typeof parsed.analysis_results_status === 'string' ? parsed.analysis_results_status : null,
      analysis_results: normalizeAnalysisResults(parsed.analysis_results),
      error_message:
        typeof parsed.error_message === 'string' && parsed.error_message ? parsed.error_message : null,
      poll_attempts:
        typeof parsed.poll_attempts === 'number' && Number.isFinite(parsed.poll_attempts)
          ? parsed.poll_attempts
          : 0,
      upload_submitted_at:
        typeof parsed.upload_submitted_at === 'string' ? parsed.upload_submitted_at : null,
      last_polled_at: typeof parsed.last_polled_at === 'string' ? parsed.last_polled_at : null,
      checked_at: typeof parsed.checked_at === 'string' ? parsed.checked_at : null,
      fallback_status: validFallbackStatus,
      fallback_reason:
        typeof parsed.fallback_reason === 'string' ? parsed.fallback_reason : null,
      fallback_updated_at:
        typeof parsed.fallback_updated_at === 'string' ? parsed.fallback_updated_at : null,
    };
  } catch {
    return buildEmptyTruthScanRecord('unavailable', {
      errorMessage: 'TruthScan record could not be parsed.',
    });
  }
}

export function getCustomerExplanationForTruthScan(analysis: TruthScanAnalysis): string {
  if (analysis.status === 'pending' || analysis.status === 'analyzing') {
    return 'Image analysis is in progress.';
  }

  if (analysis.status !== 'done' || !analysis.final_result) {
    return 'Image analysis is temporarily unavailable. Your claim submission is not affected.';
  }

  const label = analysis.final_result.trim().toLowerCase();
  if (label === 'ai generated') {
    return 'TruthScan detected indicators associated with AI-generated imagery. This result is not conclusive proof. Your claim may require additional review.';
  }
  if (label === 'real') {
    return 'TruthScan classified this image as likely real. This automated result is not a guarantee of authenticity.';
  }
  if (label === 'digitally edited' || label === 'ai edited') {
    return 'This image contains indicators of digital editing. Further review may be required.';
  }
  return 'Automated image analysis completed. Your claim remains under standard review.';
}

export function toCustomerTruthScanView(analysis: TruthScanAnalysis): CustomerTruthScanAnalysis {
  const isDone = analysis.status === 'done' && Boolean(analysis.final_result);
  return {
    status: analysis.status,
    final_result: isDone ? analysis.final_result : null,
    final_label_confidence:
      isDone &&
      typeof analysis.final_label_confidence === 'number' &&
      Number.isFinite(analysis.final_label_confidence)
        ? analysis.final_label_confidence
        : null,
    explanation: getCustomerExplanationForTruthScan(analysis),
    checked_at: analysis.checked_at,
  };
}

export function mapTruthScanLabelToCombinedAssessment(
  analysis: TruthScanAnalysis
): CombinedAssessmentLabel {
  if (analysis.status !== 'done' || !analysis.final_result) {
    return 'Detection Unavailable';
  }
  const normalized = analysis.final_result.trim().toLowerCase();
  if (normalized === 'ai generated') return 'Likely AI-Generated';
  if (normalized === 'real') return 'Likely Genuine';
  if (normalized === 'digitally edited' || normalized === 'ai edited') {
    return 'Uncertain – Manual Review Required';
  }
  return 'Uncertain – Manual Review Required';
}

export function summarizeCustomerTruthScanClaim(
  rows: Array<Record<string, unknown>>
): {
  status: TruthScanJobStatus;
  final_result: string | null;
  final_label_confidence: number | null;
  explanation: string;
} {
  if (!rows || rows.length === 0) {
    const empty = buildEmptyTruthScanRecord('unavailable');
    return toCustomerTruthScanView(empty);
  }

  const parsed = rows.map((r) => parseTruthScanAnalysisFromRow(r));
  if (parsed.some((p) => p.status === 'pending' || p.status === 'analyzing')) {
    const pendingRec = parsed.find((p) => p.status === 'pending' || p.status === 'analyzing')!;
    return toCustomerTruthScanView(pendingRec);
  }

  const doneItems = parsed.filter((p) => p.status === 'done' && p.final_result);
  if (doneItems.length === 0) {
    return toCustomerTruthScanView(parsed[0]);
  }

  const aiItem = doneItems.find((p) => p.final_result?.toLowerCase() === 'ai generated');
  if (aiItem) return toCustomerTruthScanView(aiItem);

  const editedItem = doneItems.find((p) => {
    const lower = p.final_result?.toLowerCase() || '';
    return lower === 'digitally edited' || lower === 'ai edited';
  });
  if (editedItem) return toCustomerTruthScanView(editedItem);

  const realConfidences = doneItems
    .map((p) => p.final_label_confidence)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  return {
    status: 'done',
    final_result: doneItems[0].final_result,
    final_label_confidence:
      realConfidences.length === doneItems.length && realConfidences.length > 0
        ? Math.min(...realConfidences)
        : null,
    explanation: getCustomerExplanationForTruthScan(doneItems[0]),
  };
}

export function summarizeCustomerOverallAssessment(
  rows: Array<Record<string, unknown>>
): CombinedAssessmentLabel {
  if (!rows || rows.length === 0) return 'Detection Unavailable';
  const parsed = rows.map((r) => parseTruthScanAnalysisFromRow(r));
  if (parsed.some((p) => p.status === 'pending' || p.status === 'analyzing')) {
    return 'Detection Unavailable';
  }
  const doneItems = parsed.filter((p) => p.status === 'done' && p.final_result);
  if (doneItems.length === 0) {
    return 'Detection Unavailable';
  }
  const mapped = doneItems.map((p) => mapTruthScanLabelToCombinedAssessment(p));
  if (mapped.includes('Likely AI-Generated')) return 'Likely AI-Generated';
  if (mapped.includes('Uncertain – Manual Review Required')) {
    return 'Uncertain – Manual Review Required';
  }
  if (mapped.length === parsed.length && mapped.every((m) => m === 'Likely Genuine')) {
    return 'Likely Genuine';
  }
  return 'Uncertain – Manual Review Required';
}

function classifyTruthScanCategory(
  ts: TruthScanAnalysis
): 'ai_generated' | 'edited' | 'real' | 'unknown' {
  if (ts.status !== 'done' || !ts.final_result) return 'unknown';
  const norm = ts.final_result.trim().toLowerCase();
  if (norm === 'ai generated') return 'ai_generated';
  if (norm === 'digitally edited' || norm === 'ai edited') return 'edited';
  if (norm === 'real') return 'real';
  return 'unknown';
}

function classifySlot1Category(
  slot1: OpenAIImageAnalysis | null | undefined
): 'ai_generated' | 'edited' | 'real' | 'unknown' {
  if (!slot1 || !slot1.available || slot1.status !== 'ready') return 'unknown';
  if (slot1.assessment === 'ai_generated') return 'ai_generated';
  if (slot1.assessment === 'edited' || slot1.assessment === 'inconclusive') return 'edited';
  if (slot1.assessment === 'photographic') return 'real';
  return 'unknown';
}

export function computeDetectorDisagreement(
  slot1: OpenAIImageAnalysis | null | undefined,
  truthscan: TruthScanAnalysis | null | undefined
): DetectorDisagreementInfo {
  const tsCat = truthscan ? classifyTruthScanCategory(truthscan) : 'unknown';
  const s1Cat = classifySlot1Category(slot1);

  if (tsCat === 'unknown' || s1Cat === 'unknown') {
    return {
      disagrees: false,
      message: null,
      truthscan_category: tsCat,
      slot1_category: s1Cat,
    };
  }

  const disagrees =
    (tsCat === 'ai_generated' && s1Cat === 'real') ||
    (tsCat === 'real' && (s1Cat === 'ai_generated' || s1Cat === 'edited')) ||
    (tsCat === 'edited' && s1Cat === 'real') ||
    (tsCat === 'ai_generated' && s1Cat === 'edited');

  return {
    disagrees,
    message: disagrees ? 'Detector results differ. Manual review is recommended.' : null,
    truthscan_category: tsCat,
    slot1_category: s1Cat,
  };
}

// ---------------------------------------------------------------------------
// TruthScan Official HTTP Client Helpers
// ---------------------------------------------------------------------------

function normalizeTruthScanMime(mimeType?: string, filename?: string): {
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: string;
} {
  const lowerMime = (mimeType || '').trim().toLowerCase();
  const lowerExt = path.extname(filename || '').toLowerCase();

  if (lowerMime === 'image/png' || lowerExt === '.png') {
    return { contentType: 'image/png', ext: '.png' };
  }
  if (lowerMime === 'image/webp' || lowerExt === '.webp') {
    return { contentType: 'image/webp', ext: '.webp' };
  }
  return { contentType: 'image/jpeg', ext: '.jpg' };
}

function sanitizeTruthScanFilename(originalFilename: string, ext: string): string {
  const base = path
    .basename(originalFilename || 'image', path.extname(originalFilename || ''))
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `${base || 'evidence'}${ext}`;
}

const TRUTHSCAN_PROD_STORAGE_BASE_URL = 'https://ai-image-detector-prod.nyc3.digitaloceanspaces.com';
const TRUTHSCAN_DEV_STORAGE_BASE_URL = 'https://ai-image-detector-dev.nyc3.digitaloceanspaces.com';

function getSafeUrlParts(rawUrl: string): { host: string; path: string } {
  try {
    const parsed = new URL(rawUrl);
    return {
      host: parsed.hostname || '[unknown-host]',
      path: parsed.pathname || '/',
    };
  } catch {
    return { host: '[invalid-host]', path: '[invalid-path]' };
  }
}

function sanitizeErrorTextForLog(rawText: string, maxLen = 240): string {
  const cleaned = String(rawText || '')
    .replace(/\s+/g, ' ')
    .replace(/\?[^\s"'<>]+/g, '?[redacted]')
    .trim();
  return cleaned.slice(0, maxLen);
}

export interface TruthScanPresignPayload {
  status?: string;
  presigned_url?: string;
  file_path?: string;
  document_id?: string;
  public_url?: string;
  file_url?: string;
  object_url?: string;
  cdn_url?: string;
}

export function resolveTruthScanStorageBaseUrl(
  apiBaseUrl: string = config.truthscan.baseUrl,
  presignedUrl?: string
): string {
  const combined = `${apiBaseUrl || ''} ${presignedUrl || ''}`.toLowerCase();
  if (combined.includes('ai-image-detector-dev')) {
    return TRUTHSCAN_DEV_STORAGE_BASE_URL;
  }
  return TRUTHSCAN_PROD_STORAGE_BASE_URL;
}

/**
 * Constructs the canonical storage URL expected by POST /detect per TruthScan's official
 * Image API docs and SDK:
 * - Presigned upload URLs (including upload-only proxies like
 *   `image-presigned-upload-aws.ai-assets-cdn.com` which only accept PUT/OPTIONS)
 *   must ONLY be used for the PUT upload, never as the /detect `url` host.
 * - /detect expects `https://ai-image-detector-prod.nyc3.digitaloceanspaces.com/<FILE_PATH>`
 *   (or an explicit public/object/cdn URL if returned by /get-presigned-url).
 */
export function buildTruthScanStorageUrl(
  presignedUrl: string,
  filePath?: string | null,
  presignPayload?: TruthScanPresignPayload | null,
  apiBaseUrl: string = config.truthscan.baseUrl
): string {
  if (presignPayload) {
    for (const field of ['public_url', 'file_url', 'object_url', 'cdn_url'] as const) {
      const candidate = presignPayload[field];
      if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) {
        return candidate.trim();
      }
    }
  }

  const rawFilePath = (filePath || '').trim();
  if (/^https?:\/\//i.test(rawFilePath)) {
    return rawFilePath;
  }

  const cleanFilePath = rawFilePath.replace(/^\/+/, '');
  const storageBase = resolveTruthScanStorageBaseUrl(apiBaseUrl, presignedUrl).replace(/\/+$/, '');
  return cleanFilePath ? `${storageBase}/${cleanFilePath}` : '';
}

export function buildTruthScanPutHeaders(
  presignedUrl: string,
  contentType: string
): { headers: Record<string, string>; signedHeaderNames: string[] } {
  const headers: Record<string, string> = {
    'Content-Type': contentType,
  };
  let signedHeaderNames: string[] = [];

  try {
    const parsed = new URL(presignedUrl);
    let signedHeadersRaw = '';
    for (const [k, v] of parsed.searchParams.entries()) {
      if (k.toLowerCase() === 'x-amz-signedheaders') {
        signedHeadersRaw = v;
        break;
      }
    }
    if (signedHeadersRaw) {
      signedHeaderNames = signedHeadersRaw
        .split(';')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      if (signedHeaderNames.includes('x-amz-acl')) {
        headers['x-amz-acl'] = 'private';
      }
    }
  } catch {
    // Keep minimal Content-Type header if URL parsing fails
  }

  return { headers, signedHeaderNames };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = config.truthscan.requestTimeoutMs
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface TruthScanSubmitOutcome {
  ok: boolean;
  jobId: string | null;
  terminalStatus?: 'unavailable' | 'not_configured' | 'failed';
  errorMessage?: string;
}

async function submitFileToTruthScan(
  filePath: string,
  originalFilename: string,
  mimeTypeHint?: string
): Promise<TruthScanSubmitOutcome> {
  if (!isTruthScanConfigured()) {
    return {
      ok: false,
      jobId: null,
      terminalStatus: 'not_configured',
      errorMessage: 'TRUTHSCAN_API_KEY is not configured.',
    };
  }

  if (!filePath || !fs.existsSync(filePath)) {
    return {
      ok: false,
      jobId: null,
      terminalStatus: 'unavailable',
      errorMessage: 'Image file unavailable on server for TruthScan upload.',
    };
  }

  const stat = fs.statSync(filePath);
  if (stat.size < TRUTHSCAN_MIN_BYTES || stat.size > TRUTHSCAN_MAX_BYTES) {
    return {
      ok: false,
      jobId: null,
      terminalStatus: 'unavailable',
      errorMessage: `Image size (${(stat.size / 1024).toFixed(1)} KB) is outside TruthScan limits (1 KB – 10 MB).`,
    };
  }

  const { contentType, ext } = normalizeTruthScanMime(mimeTypeHint, originalFilename || filePath);
  const safeName = sanitizeTruthScanFilename(originalFilename, ext);
  const baseUrl = config.truthscan.baseUrl;
  const apiKey = config.truthscan.apiKey;

  try {
    // Step 1: Obtain presigned upload URL
    const presignUrl = `${baseUrl}/get-presigned-url?file_name=${encodeURIComponent(safeName)}`;
    const presignRes = await fetchWithTimeout(presignUrl, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        accept: 'application/json',
      },
    });

    if (presignRes.status === 429) {
      const retryAfter = presignRes.headers.get('X-RateLimit-Retry-After') || 'a few seconds';
      console.warn(
        `[TrustLens AI][TruthScan] /get-presigned-url rate limited (HTTP 429, retryAfter=${retryAfter}) for ${safeName}.`
      );
      return {
        ok: false,
        jobId: null,
        terminalStatus: 'unavailable',
        errorMessage: `TruthScan rate limit reached (retry after ${retryAfter}).`,
      };
    }

    if (!presignRes.ok) {
      const errText = await presignRes.text().catch(() => '');
      const safeErr = sanitizeErrorTextForLog(errText);
      console.warn(
        `[TrustLens AI][TruthScan] /get-presigned-url failed (HTTP ${presignRes.status}) for ${safeName}: ${safeErr || '(empty)'}`
      );
      return {
        ok: false,
        jobId: null,
        terminalStatus: 'unavailable',
        errorMessage: `TruthScan presigned URL failed (HTTP ${presignRes.status}): ${safeErr}`,
      };
    }

    const presignJson = (await presignRes.json().catch(() => null)) as TruthScanPresignPayload | null;
    if (!presignJson?.presigned_url) {
      console.warn(
        `[TrustLens AI][TruthScan] /get-presigned-url (HTTP ${presignRes.status}) missing presigned_url for ${safeName}.`
      );
      return {
        ok: false,
        jobId: null,
        terminalStatus: 'unavailable',
        errorMessage: 'TruthScan did not return presigned_url.',
      };
    }

    const storageUrl = buildTruthScanStorageUrl(
      presignJson.presigned_url,
      presignJson.file_path,
      presignJson,
      baseUrl
    );
    const presignParts = getSafeUrlParts(presignJson.presigned_url);
    const detectParts = getSafeUrlParts(storageUrl);
    const cleanFilePath = (presignJson.file_path || '').trim().replace(/^\/+/, '');

    if (!storageUrl || !/^https?:\/\/[^/]+\/.+/i.test(storageUrl)) {
      console.warn(
        `[TrustLens AI][TruthScan] /get-presigned-url (HTTP ${presignRes.status}) missing usable file_path/object URL | presignHost=${presignParts.host} | presignPath=${presignParts.path} | filePath=${cleanFilePath || '(missing)'}`
      );
      return {
        ok: false,
        jobId: null,
        terminalStatus: 'unavailable',
        errorMessage: 'TruthScan did not return a valid file_path for detection.',
      };
    }

    console.info(
      `[TrustLens AI][TruthScan] Presign OK (HTTP ${presignRes.status}) | presignHost=${presignParts.host} | presignPath=${presignParts.path} | filePath=${cleanFilePath || '(explicit-url)'} | detectHost=${detectParts.host} | detectPath=${detectParts.path}`
    );

    // Step 2: Direct PUT upload to object storage (presigned_url used exclusively for PUT)
    const { headers: putHeaders, signedHeaderNames } = buildTruthScanPutHeaders(
      presignJson.presigned_url,
      contentType
    );
    let fileBuffer: Buffer | null = fs.readFileSync(filePath);
    let putRes: Response;
    try {
      putRes = await fetchWithTimeout(presignJson.presigned_url, {
        method: 'PUT',
        headers: putHeaders,
        body: new Uint8Array(fileBuffer),
      });
    } finally {
      fileBuffer = null;
      tryReclaimMemory();
    }

    if (!putRes.ok) {
      const putErrText = await putRes.text().catch(() => '');
      const safePutErr = sanitizeErrorTextForLog(putErrText);
      console.warn(
        `[TrustLens AI][TruthScan] Storage PUT failed (HTTP ${putRes.status}) | host=${presignParts.host} | path=${presignParts.path} | contentType=${contentType} | signedHeaders=${signedHeaderNames.join(';') || 'none'} | body=${safePutErr || '(empty)'}`
      );
      return {
        ok: false,
        jobId: null,
        terminalStatus: 'unavailable',
        errorMessage: `TruthScan storage upload failed (HTTP ${putRes.status})${safePutErr ? `: ${safePutErr}` : '.'}`,
      };
    }
    await putRes.body?.cancel().catch(() => {});
    console.info(
      `[TrustLens AI][TruthScan] Storage PUT OK (HTTP ${putRes.status}) | host=${presignParts.host} | path=${presignParts.path}`
    );

    // Step 3: Trigger /detect job referencing the official storage host + returned file_path
    const detectRes = await fetchWithTimeout(`${baseUrl}/detect`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        key: apiKey,
        url: storageUrl,
        document_type: 'Image',
        model: 'generic',
        generate_preview: false,
        generate_heatmap: false,
        generate_analysis_details: config.truthscan.generateAnalysisDetails,
      }),
    });

    if (detectRes.status === 429) {
      const retryAfter = detectRes.headers.get('X-RateLimit-Retry-After') || 'a few seconds';
      console.warn(
        `[TrustLens AI][TruthScan] /detect rate limited (HTTP 429, retryAfter=${retryAfter}) | detectHost=${detectParts.host} | detectPath=${detectParts.path}`
      );
      return {
        ok: false,
        jobId: null,
        terminalStatus: 'unavailable',
        errorMessage: `TruthScan /detect rate limited (retry after ${retryAfter}).`,
      };
    }

    const detectText = await detectRes.text().catch(() => '');
    const safeDetectBody = sanitizeErrorTextForLog(detectText);
    let detectJson: Record<string, unknown> = {};
    try {
      detectJson = detectText ? (JSON.parse(detectText) as Record<string, unknown>) : {};
    } catch {
      detectJson = {};
    }

    if (!detectRes.ok || typeof detectJson.id !== 'string' || !detectJson.id) {
      const apiErr =
        typeof detectJson.error === 'string'
          ? sanitizeErrorTextForLog(detectJson.error)
          : safeDetectBody || `HTTP ${detectRes.status}`;
      console.warn(
        `[TrustLens AI][TruthScan] /detect rejected (HTTP ${detectRes.status}) | detectHost=${detectParts.host} | detectPath=${detectParts.path} | body=${safeDetectBody || '(empty)'}`
      );
      return {
        ok: false,
        jobId: null,
        terminalStatus: 'unavailable',
        errorMessage: `TruthScan /detect rejected (${detectRes.status}): ${apiErr}`,
      };
    }

    console.info(
      `[TrustLens AI][TruthScan] /detect accepted (HTTP ${detectRes.status}) | detectHost=${detectParts.host} | detectPath=${detectParts.path} | jobId=${detectJson.id} | status=${String(detectJson.status || 'pending')}`
    );

    return {
      ok: true,
      jobId: detectJson.id,
    };
  } catch (err) {
    const safeMsg = sanitizeErrorTextForLog(
      err instanceof Error ? `${err.name}: ${err.message}` : 'TruthScan request failed.'
    );
    console.warn(`[TrustLens AI][TruthScan] Upload/detect exception for ${safeName}: ${safeMsg}`);
    return {
      ok: false,
      jobId: null,
      terminalStatus: 'unavailable',
      errorMessage: err instanceof Error ? err.message : 'TruthScan request failed.',
    };
  }
}

interface TruthScanQueryOutcome {
  kind: 'done' | 'pending' | 'analyzing' | 'failed' | 'transient_error';
  retryAfterMs?: number;
  recordPatch?: Partial<TruthScanAnalysis>;
  errorMessage?: string;
}

async function queryTruthScanJobOnce(
  jobId: string,
  previous: TruthScanAnalysis
): Promise<TruthScanQueryOutcome> {
  try {
    const res = await fetchWithTimeout(`${config.truthscan.baseUrl}/query`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: jobId }),
    });

    if (res.status === 429) {
      const retryHdr = Number(res.headers.get('X-RateLimit-Retry-After') || 5);
      return {
        kind: 'transient_error',
        retryAfterMs: Number.isFinite(retryHdr) && retryHdr > 0 ? retryHdr * 1000 : 5000,
        errorMessage: 'TruthScan /query rate limited.',
      };
    }

    if (res.status === 404) {
      return {
        kind: 'failed',
        errorMessage: 'TruthScan job ID not found (404).',
      };
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const safeErr = sanitizeErrorTextForLog(errText);
      console.warn(
        `[TrustLens AI][TruthScan] /query HTTP ${res.status} for job ${jobId}: ${safeErr || '(empty)'}`
      );
      return {
        kind: 'transient_error',
        errorMessage: `TruthScan /query returned HTTP ${res.status}${safeErr ? `: ${safeErr}` : '.'}`,
      };
    }

    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return {
        kind: 'failed',
        errorMessage: 'TruthScan /query returned empty/not_found payload.',
      };
    }

    const statusStr = String(body.status || '').toLowerCase();
    const details =
      body.result_details && typeof body.result_details === 'object'
        ? (body.result_details as Record<string, unknown>)
        : null;

    if (statusStr === 'not_found') {
      return {
        kind: 'failed',
        errorMessage: 'TruthScan reported job not found.',
      };
    }

    if (statusStr === 'failed') {
      return {
        kind: 'failed',
        errorMessage:
          (details && typeof details.error_message === 'string' && details.error_message) ||
          'TruthScan detection job failed.',
      };
    }

    if (statusStr === 'pending' || statusStr === 'analyzing') {
      return {
        kind: statusStr === 'analyzing' ? 'analyzing' : 'pending',
        recordPatch: {
          status: statusStr === 'analyzing' ? 'analyzing' : 'pending',
          last_polled_at: new Date().toISOString(),
        },
      };
    }

    if (statusStr === 'done') {
      if (details && details.is_valid === false && typeof details.error_message === 'string') {
        return {
          kind: 'failed',
          errorMessage: details.error_message,
        };
      }

      const finalResult =
        details && typeof details.final_result === 'string' && details.final_result.trim()
          ? details.final_result.trim()
          : null;

      if (!finalResult) {
        return {
          kind: 'failed',
          errorMessage: 'TruthScan completed without a final_result label.',
        };
      }

      const finalConf =
        details &&
        typeof details.final_label_confidence === 'number' &&
        Number.isFinite(details.final_label_confidence)
          ? details.final_label_confidence
          : null;

      const stage1Score =
        typeof body.result === 'number' && Number.isFinite(body.result) ? body.result : null;

      const now = new Date().toISOString();
      return {
        kind: 'done',
        recordPatch: {
          status: 'done',
          final_result: finalResult,
          final_label_confidence: finalConf,
          stage1_ai_score: stage1Score,
          detection_step:
            details && typeof details.detection_step === 'number'
              ? details.detection_step
              : previous.detection_step,
          is_valid:
            details && typeof details.is_valid === 'boolean' ? details.is_valid : true,
          warnings: details ? normalizeWarnings(details.warnings) : previous.warnings,
          metadata: details ? normalizeTwoStringTuple(details.metadata) : previous.metadata,
          metadata_basic_source:
            details && typeof details.metadata_basic_source === 'string' && details.metadata_basic_source !== 'null'
              ? details.metadata_basic_source
              : previous.metadata_basic_source,
          ocr: details ? normalizeLabelScoreTuple(details.ocr) : previous.ocr,
          synthid: details ? normalizeLabelScoreTuple(details.synthid) : previous.synthid,
          ml_model: details ? normalizeLabelScoreTuple(details.ml_model) : previous.ml_model,
          analysis_results_status:
            details && typeof details.analysis_results_status === 'string'
              ? details.analysis_results_status
              : previous.analysis_results_status,
          analysis_results: details
            ? normalizeAnalysisResults(details.analysis_results) || previous.analysis_results
            : previous.analysis_results,
          error_message: null,
          last_polled_at: now,
          checked_at: previous.checked_at || now,
        },
      };
    }

    return {
      kind: 'transient_error',
      errorMessage: `Unexpected TruthScan status "${statusStr}".`,
    };
  } catch (err) {
    const safeMsg = sanitizeErrorTextForLog(
      err instanceof Error ? `${err.name}: ${err.message}` : 'TruthScan /query request failed.'
    );
    console.warn(`[TrustLens AI][TruthScan] /query exception for job ${jobId}: ${safeMsg}`);
    return {
      kind: 'transient_error',
      errorMessage: err instanceof Error ? err.message : 'TruthScan /query request failed.',
    };
  }
}

// ---------------------------------------------------------------------------
// Backend Persistence Helpers (SQLite + Supabase)
// ---------------------------------------------------------------------------

interface ImageExecutionContext {
  imageId: number;
  claimId: number;
  isDemo: boolean;
  originalFilename: string;
  mimeType: string;
  localFilePath: string;
  supabaseStoragePath: string | null;
  detectionRow: Record<string, unknown> | null;
}

async function loadImageExecutionContext(imageId: number): Promise<ImageExecutionContext | null> {
  if (config.dataBackend === 'supabase') {
    const admin = getSupabaseAdminClient();
    const { data: img } = await admin
      .from('uploaded_images')
      .select('id, claim_id, storage_path, original_filename, mime_type, is_demo')
      .eq('id', imageId)
      .maybeSingle();
    if (!img) return null;

    const { data: det } = await admin
      .from('ai_detection_results')
      .select('*')
      .eq('image_id', imageId)
      .maybeSingle();

    return {
      imageId: Number(img.id),
      claimId: Number(img.claim_id),
      isDemo: Boolean(img.is_demo),
      originalFilename: String(img.original_filename || 'image.jpg'),
      mimeType: String(img.mime_type || 'image/jpeg'),
      localFilePath: '',
      supabaseStoragePath: img.storage_path ? String(img.storage_path) : null,
      detectionRow: (det as Record<string, unknown> | null) || null,
    };
  }

  const img = db
    .prepare(
      'SELECT id, claim_id, file_path, original_filename, mime_type, is_demo, supabase_storage_path FROM uploaded_images WHERE id = ?'
    )
    .get(imageId) as Record<string, unknown> | undefined;
  if (!img) return null;

  const det = db
    .prepare('SELECT * FROM ai_detection_results WHERE image_id = ?')
    .get(imageId) as Record<string, unknown> | undefined;

  return {
    imageId: Number(img.id),
    claimId: Number(img.claim_id),
    isDemo: Number(img.is_demo) === 1,
    originalFilename: String(img.original_filename || 'image.jpg'),
    mimeType: String(img.mime_type || 'image/jpeg'),
    localFilePath: path.resolve(config.uploadDir, path.basename(String(img.file_path || ''))),
    supabaseStoragePath: img.supabase_storage_path ? String(img.supabase_storage_path) : null,
    detectionRow: det || null,
  };
}

async function acquireTempFileForContext(
  ctx: ImageExecutionContext
): Promise<{ filePath: string; cleanupTemp: () => void } | null> {
  if (ctx.localFilePath && fs.existsSync(ctx.localFilePath)) {
    return {
      filePath: ctx.localFilePath,
      cleanupTemp: () => {},
    };
  }

  if (ctx.supabaseStoragePath) {
    const ext = path.extname(ctx.originalFilename || ctx.supabaseStoragePath) || '.jpg';
    const tempPath = path.join(os.tmpdir(), `trustlens-ts-${ctx.imageId}-${Date.now()}${ext}`);
    let buf: Buffer | null = await downloadImageFromSupabaseStorage(ctx.supabaseStoragePath);
    if (!buf) {
      return null;
    }
    try {
      fs.writeFileSync(tempPath, buf);
    } finally {
      buf = null;
      tryReclaimMemory();
    }
    return {
      filePath: tempPath,
      cleanupTemp: () => {
        if (fs.existsSync(tempPath)) {
          try {
            fs.unlinkSync(tempPath);
          } catch {
            // ignore
          }
        }
      },
    };
  }

  return null;
}

async function saveTruthScanState(
  imageId: number,
  claimId: number,
  record: TruthScanAnalysis
): Promise<void> {
  const fields = serializeTruthScanDbFields(record);

  if (config.dataBackend === 'supabase') {
    const admin = getSupabaseAdminClient();
    const { data: existing } = await admin
      .from('ai_detection_results')
      .select('id')
      .eq('image_id', imageId)
      .maybeSingle();

    if (existing) {
      const { error } = await admin
        .from('ai_detection_results')
        .update({
          univfd_available: fields.univfd_available,
          univfd_prediction: fields.univfd_prediction,
          univfd_confidence: fields.univfd_confidence,
          univfd_explanation: fields.univfd_explanation,
          verified_at: new Date().toISOString(),
        })
        .eq('image_id', imageId);
      if (error) {
        console.error(
          `[TrustLens AI][TruthScan] Failed updating ai_detection_results for image ${imageId}:`,
          error.message
        );
      }
    } else {
      const { error } = await admin.from('ai_detection_results').insert({
        image_id: imageId,
        claim_id: claimId,
        smaug_available: false,
        smaug_prediction: null,
        smaug_confidence: null,
        smaug_explanation: null,
        univfd_available: fields.univfd_available,
        univfd_prediction: fields.univfd_prediction,
        univfd_confidence: fields.univfd_confidence,
        univfd_explanation: fields.univfd_explanation,
        combined_assessment: 'Detection Unavailable',
        combined_confidence: null,
        decision_rule_notes: '',
        model_status_message: 'TruthScan Verification Pending',
        is_demo: false,
      });
      if (error) {
        console.error(
          `[TrustLens AI][TruthScan] Failed inserting ai_detection_results for image ${imageId}:`,
          error.message
        );
      }
    }
    return;
  }

  const existing = db
    .prepare('SELECT id FROM ai_detection_results WHERE image_id = ?')
    .get(imageId);

  if (existing) {
    db.prepare(
      `UPDATE ai_detection_results
       SET univfd_available = ?, univfd_prediction = ?, univfd_confidence = ?, univfd_explanation = ?,
           verified_at = datetime('now')
       WHERE image_id = ?`
    ).run(
      fields.univfd_available ? 1 : 0,
      fields.univfd_prediction,
      fields.univfd_confidence,
      fields.univfd_explanation,
      imageId
    );
  } else {
    db.prepare(
      `INSERT INTO ai_detection_results (
        image_id, claim_id,
        smaug_available, smaug_prediction, smaug_confidence, smaug_explanation,
        univfd_available, univfd_prediction, univfd_confidence, univfd_explanation,
        combined_assessment, combined_confidence, decision_rule_notes, model_status_message, is_demo
      ) VALUES (?, ?, 0, NULL, NULL, NULL, ?, ?, ?, ?, 'Detection Unavailable', NULL, '', 'TruthScan Verification Pending', 0)`
    ).run(
      imageId,
      claimId,
      fields.univfd_available ? 1 : 0,
      fields.univfd_prediction,
      fields.univfd_confidence,
      fields.univfd_explanation
    );
  }
}

function decorateSlot1Analysis(
  analysis: OpenAIImageAnalysis,
  triggerMode: 'truthscan_fallback' | 'admin_manual',
  fallbackOrigin?: string | null
): OpenAIImageAnalysis {
  const reviewedAt = new Date().toISOString();
  if (analysis.provider === 'detectra') {
    const engineName =
      triggerMode === 'admin_manual' ? 'Detectra v3 (Manual Review)' : 'Detectra v3 — Fallback';
    return {
      ...analysis,
      engine_name: engineName,
      trigger_mode: triggerMode,
      reviewed_at: reviewedAt,
      fallback_from:
        triggerMode === 'truthscan_fallback'
          ? fallbackOrigin || 'TruthScan Unavailable'
          : null,
    };
  }

  const hasDualVision =
    analysis.provider === 'openai' && Boolean(analysis.provider_results?.gemini?.available);
  const baseVisionName = hasDualVision
    ? 'OpenAI + Gemini Vision'
    : analysis.provider === 'gemini'
    ? 'Gemini Vision'
    : 'OpenAI Vision';

  return {
    ...analysis,
    engine_name:
      triggerMode === 'truthscan_fallback'
        ? `${baseVisionName} — Fallback`
        : `${baseVisionName} (Fallback after Detectra v3)`,
    trigger_mode: triggerMode,
    reviewed_at: reviewedAt,
    fallback_from:
      triggerMode === 'truthscan_fallback'
        ? `${fallbackOrigin || 'TruthScan Unavailable'} -> ${analysis.fallback_from || 'Detectra v3 unavailable'}`
        : analysis.fallback_from || 'Detectra v3 unavailable',
  };
}

async function saveSlot1DetectionResult(
  imageId: number,
  claimId: number,
  slot1: OpenAIImageAnalysis,
  combined: {
    combined_assessment: CombinedAssessmentLabel;
    combined_confidence: number | null;
    decision_rule_notes: string;
    model_status_message: string;
  }
): Promise<void> {
  const serialized = serializeOpenAIAnalysis(slot1);
  if (config.dataBackend === 'supabase') {
    const admin = getSupabaseAdminClient();
    const { data: existing } = await admin
      .from('ai_detection_results')
      .select('id')
      .eq('image_id', imageId)
      .maybeSingle();

    if (existing) {
      await admin
        .from('ai_detection_results')
        .update({
          smaug_available: slot1.available,
          smaug_prediction: slot1.assessment_label,
          smaug_confidence: null,
          smaug_explanation: serialized,
          combined_assessment: combined.combined_assessment,
          combined_confidence: combined.combined_confidence,
          decision_rule_notes: combined.decision_rule_notes,
          model_status_message: combined.model_status_message,
          verified_at: new Date().toISOString(),
        })
        .eq('image_id', imageId);
    } else {
      await admin.from('ai_detection_results').insert({
        image_id: imageId,
        claim_id: claimId,
        smaug_available: slot1.available,
        smaug_prediction: slot1.assessment_label,
        smaug_confidence: null,
        smaug_explanation: serialized,
        univfd_available: false,
        univfd_prediction: null,
        univfd_confidence: null,
        univfd_explanation: null,
        combined_assessment: combined.combined_assessment,
        combined_confidence: combined.combined_confidence,
        decision_rule_notes: combined.decision_rule_notes,
        model_status_message: combined.model_status_message,
        is_demo: false,
      });
    }
    return;
  }

  const existing = db
    .prepare('SELECT id FROM ai_detection_results WHERE image_id = ?')
    .get(imageId);

  if (existing) {
    db.prepare(
      `UPDATE ai_detection_results
       SET smaug_available = ?, smaug_prediction = ?, smaug_confidence = NULL, smaug_explanation = ?,
           combined_assessment = ?, combined_confidence = ?, decision_rule_notes = ?,
           model_status_message = ?, verified_at = datetime('now')
       WHERE image_id = ?`
    ).run(
      slot1.available ? 1 : 0,
      slot1.assessment_label,
      serialized,
      combined.combined_assessment,
      combined.combined_confidence,
      combined.decision_rule_notes,
      combined.model_status_message,
      imageId
    );
  } else {
    db.prepare(
      `INSERT INTO ai_detection_results (
        image_id, claim_id,
        smaug_available, smaug_prediction, smaug_confidence, smaug_explanation,
        univfd_available, univfd_prediction, univfd_confidence, univfd_explanation,
        combined_assessment, combined_confidence, decision_rule_notes, model_status_message, is_demo
      ) VALUES (?, ?, ?, ?, NULL, ?, 0, NULL, NULL, NULL, ?, ?, ?, ?, 0)`
    ).run(
      imageId,
      claimId,
      slot1.available ? 1 : 0,
      slot1.assessment_label,
      serialized,
      combined.combined_assessment,
      combined.combined_confidence,
      combined.decision_rule_notes,
      combined.model_status_message
    );
  }
}

/**
 * Recomputes claims.overall_ai_assessment, claims.overall_confidence_score, and claims.status
 * without EVER automatically approving or rejecting a claim.
 */
async function syncClaimStatusFromDetections(claimId: number): Promise<void> {
  let claimStatus = '';
  let isDemo = false;
  let rows: Array<Record<string, unknown>> = [];

  if (config.dataBackend === 'supabase') {
    const admin = getSupabaseAdminClient();
    const [{ data: c }, { data: dets }] = await Promise.all([
      admin.from('claims').select('status, is_demo').eq('id', claimId).maybeSingle(),
      admin.from('ai_detection_results').select('*').eq('claim_id', claimId),
    ]);
    if (!c) return;
    claimStatus = String(c.status || '');
    isDemo = Boolean(c.is_demo);
    rows = (dets || []) as Array<Record<string, unknown>>;
  } else {
    const c = db
      .prepare('SELECT status, is_demo FROM claims WHERE id = ?')
      .get(claimId) as { status: string; is_demo: number } | undefined;
    if (!c) return;
    claimStatus = String(c.status || '');
    isDemo = Number(c.is_demo) === 1;
    rows = db
      .prepare('SELECT * FROM ai_detection_results WHERE claim_id = ?')
      .all(claimId) as Array<Record<string, unknown>>;
  }

  if (isDemo || rows.length === 0) return;

  const perImageAssessments: CombinedAssessmentLabel[] = [];
  const perImageConfidences: Array<number | null> = [];
  let anyPending = false;

  for (const r of rows) {
    const ts = parseTruthScanAnalysisFromRow(r);
    if (ts.status === 'pending' || ts.status === 'analyzing') {
      anyPending = true;
      continue;
    }

    if (ts.status === 'done' && ts.final_result) {
      perImageAssessments.push(mapTruthScanLabelToCombinedAssessment(ts));
      perImageConfidences.push(
        typeof ts.final_label_confidence === 'number' && Number.isFinite(ts.final_label_confidence)
          ? Number((ts.final_label_confidence / 100).toFixed(4))
          : null
      );
      continue;
    }

    // TruthScan failed/unavailable/not_configured -> inspect Slot 1 or wait on pending fallback
    const slot1 = parseOpenAIAnalysisFromRow(r);
    if (slot1 && slot1.available) {
      const s1Assessment: CombinedAssessmentLabel =
        slot1.assessment === 'ai_generated'
          ? 'Likely AI-Generated'
          : slot1.assessment === 'photographic'
          ? 'Likely Genuine'
          : 'Uncertain – Manual Review Required';
      perImageAssessments.push(s1Assessment);
      perImageConfidences.push(
        typeof slot1.detectra_score === 'number' && Number.isFinite(slot1.detectra_score)
          ? Number(
              (s1Assessment === 'Likely Genuine'
                ? 1 - slot1.detectra_score
                : slot1.detectra_score
              ).toFixed(4)
            )
          : null
      );
      continue;
    }

    if (
      ts.fallback_status === 'not_started' ||
      ts.fallback_status === 'queued' ||
      ts.fallback_status === 'running'
    ) {
      anyPending = true;
      continue;
    }

    perImageAssessments.push('Detection Unavailable');
    perImageConfidences.push(null);
  }

  if (anyPending) {
    return;
  }

  let overallAssessment: CombinedAssessmentLabel = 'Detection Unavailable';
  let overallConfidence: number | null = null;
  let nextStatus: 'AI Verification Completed' | 'Manual Review Required' = 'Manual Review Required';

  const validNums = perImageConfidences.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );

  if (perImageAssessments.includes('Likely AI-Generated')) {
    overallAssessment = 'Likely AI-Generated';
    const aiScores = perImageConfidences.filter(
      (v, idx): v is number =>
        perImageAssessments[idx] === 'Likely AI-Generated' &&
        typeof v === 'number' &&
        Number.isFinite(v)
    );
    overallConfidence = aiScores.length > 0 ? Math.max(...aiScores) : null;
    nextStatus = 'Manual Review Required';
  } else if (perImageAssessments.includes('Uncertain – Manual Review Required')) {
    overallAssessment = 'Uncertain – Manual Review Required';
    overallConfidence = validNums.length > 0 ? Math.min(...validNums) : null;
    nextStatus = 'Manual Review Required';
  } else if (perImageAssessments.every((a) => a === 'Detection Unavailable')) {
    overallAssessment = 'Detection Unavailable';
    overallConfidence = null;
    nextStatus = 'Manual Review Required';
  } else if (perImageAssessments.includes('Detection Unavailable')) {
    overallAssessment = 'Uncertain – Manual Review Required';
    overallConfidence = null;
    nextStatus = 'Manual Review Required';
  } else {
    overallAssessment = 'Likely Genuine';
    overallConfidence =
      validNums.length === perImageAssessments.length && validNums.length > 0
        ? Math.min(...validNums)
        : null;
    nextStatus = 'AI Verification Completed';
  }

  const canAdvanceClaimStatus =
    claimStatus === 'Submitted' ||
    claimStatus === 'AI Verification Pending' ||
    claimStatus === 'AI Verification Completed' ||
    claimStatus === 'Manual Review Required';

  if (config.dataBackend === 'supabase') {
    const admin = getSupabaseAdminClient();
    const updateData: Record<string, unknown> = {
      overall_ai_assessment: overallAssessment,
      overall_confidence_score: overallConfidence,
      updated_at: new Date().toISOString(),
    };
    if (canAdvanceClaimStatus) {
      updateData.status = nextStatus;
    }
    await admin.from('claims').update(updateData).eq('id', claimId);
    return;
  }

  if (canAdvanceClaimStatus) {
    db.prepare(
      `UPDATE claims
       SET status = ?, overall_ai_assessment = ?, overall_confidence_score = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextStatus, overallAssessment, overallConfidence, claimId);
  } else {
    db.prepare(
      `UPDATE claims
       SET overall_ai_assessment = ?, overall_confidence_score = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(overallAssessment, overallConfidence, claimId);
  }
}

// ---------------------------------------------------------------------------
// Controlled Background Worker & Fallback State Machine (Single Queue)
// ---------------------------------------------------------------------------

function scheduleDeferredTruthScanPoll(imageId: number, attemptIndex: number): void {
  const existingTimer = deferredPollTimers.get(imageId);
  if (existingTimer) {
    clearTimeout(existingTimer);
    deferredPollTimers.delete(imageId);
  }

  if (attemptIndex >= MAX_TOTAL_POLL_ATTEMPTS) {
    return;
  }

  const delayIdx = Math.min(attemptIndex, DEFERRED_POLL_DELAYS_MS.length - 1);
  const delayMs = DEFERRED_POLL_DELAYS_MS[delayIdx];

  const timer = setTimeout(() => {
    deferredPollTimers.delete(imageId);
    void enqueueTruthScanImageProcessing(imageId);
  }, delayMs);
  deferredPollTimers.set(imageId, timer);
}

function scheduleAnalysisDetailsFollowUp(imageId: number, stepIndex: number): void {
  if (stepIndex >= ANALYSIS_DETAILS_POLL_DELAYS_MS.length) return;
  const timer = setTimeout(() => {
    void enqueueGlobalVerification(`truthscan-details:img-${imageId}`, async () => {
      const ctx = await loadImageExecutionContext(imageId);
      if (!ctx || ctx.isDemo) return;
      const rec = parseTruthScanAnalysisFromRow(ctx.detectionRow);
      if (rec.status !== 'done' || !rec.job_id) return;
      if (
        rec.analysis_results_status !== 'pending' &&
        rec.analysis_results_status !== 'analyzing'
      ) {
        return;
      }
      const res = await queryTruthScanJobOnce(rec.job_id, rec);
      if (res.kind === 'done' && res.recordPatch) {
        const updated: TruthScanAnalysis = {
          ...rec,
          ...res.recordPatch,
          poll_attempts: rec.poll_attempts + 1,
        };
        await saveTruthScanState(ctx.imageId, ctx.claimId, updated);
        if (
          updated.analysis_results_status === 'pending' ||
          updated.analysis_results_status === 'analyzing'
        ) {
          scheduleAnalysisDetailsFollowUp(imageId, stepIndex + 1);
        }
      }
    });
  }, ANALYSIS_DETAILS_POLL_DELAYS_MS[stepIndex]);
  timer.unref?.();
}

async function runDetectraFallbackTaskForImage(
  imageId: number,
  reason: string
): Promise<void> {
  if (activeFallbackImageIds.has(imageId)) return;
  activeFallbackImageIds.add(imageId);

  try {
    const ctx = await loadImageExecutionContext(imageId);
    if (!ctx || ctx.isDemo) return;

    let currentTs = parseTruthScanAnalysisFromRow(ctx.detectionRow);
    // Double-check strictly before running Detectra
    if (currentTs.status === 'done' || currentTs.status === 'pending' || currentTs.status === 'analyzing') {
      return;
    }
    if (currentTs.fallback_status === 'completed' || currentTs.fallback_status === 'failed') {
      return;
    }

    const existingSlot1 = parseOpenAIAnalysisFromRow(ctx.detectionRow);
    if (Boolean(ctx.detectionRow?.smaug_available) && existingSlot1?.available) {
      await saveTruthScanState(ctx.imageId, ctx.claimId, {
        ...currentTs,
        fallback_status: 'completed',
        fallback_reason: currentTs.fallback_reason || reason,
        fallback_updated_at: new Date().toISOString(),
      });
      await syncClaimStatusFromDetections(ctx.claimId);
      return;
    }

    // Persist running state immediately so crashes/restarts know state accurately
    currentTs = {
      ...currentTs,
      fallback_status: 'running',
      fallback_reason: reason,
      fallback_updated_at: new Date().toISOString(),
    };
    await saveTruthScanState(ctx.imageId, ctx.claimId, currentTs);

    const fileHandle = await acquireTempFileForContext(ctx);
    if (!fileHandle) {
      await saveTruthScanState(ctx.imageId, ctx.claimId, {
        ...currentTs,
        fallback_status: 'failed',
        fallback_reason: 'Image file unavailable for Detectra v3 fallback.',
        fallback_updated_at: new Date().toISOString(),
      });
      await syncClaimStatusFromDetections(ctx.claimId);
      return;
    }

    try {
      const payload = await runImageDetectionCore(fileHandle.filePath, ctx.mimeType);
      const decoratedSlot1 = decorateSlot1Analysis(
        payload.openai,
        'truthscan_fallback',
        reason
      );

      await saveSlot1DetectionResult(ctx.imageId, ctx.claimId, decoratedSlot1, payload.combined);

      const finalFallbackStatus: FallbackExecutionStatus = decoratedSlot1.available
        ? 'completed'
        : 'failed';
      await saveTruthScanState(ctx.imageId, ctx.claimId, {
        ...currentTs,
        fallback_status: finalFallbackStatus,
        fallback_reason: reason,
        fallback_updated_at: new Date().toISOString(),
      });

      await syncClaimStatusFromDetections(ctx.claimId);
      logMemoryUsage(`truthscan-fallback:done:img-${ctx.imageId}`);
    } catch (err) {
      await saveTruthScanState(ctx.imageId, ctx.claimId, {
        ...currentTs,
        fallback_status: 'failed',
        fallback_reason:
          err instanceof Error ? err.message : 'Detectra v3 fallback execution failed.',
        fallback_updated_at: new Date().toISOString(),
      });
      await syncClaimStatusFromDetections(ctx.claimId);
    } finally {
      fileHandle.cleanupTemp();
      tryReclaimMemory();
    }
  } finally {
    activeFallbackImageIds.delete(imageId);
  }
}

async function scheduleFallbackOnce(
  ctx: ImageExecutionContext,
  tsRecord: TruthScanAnalysis,
  reason: string
): Promise<void> {
  if (tsRecord.fallback_status === 'completed' || tsRecord.fallback_status === 'failed') {
    return;
  }
  if (activeFallbackImageIds.has(ctx.imageId)) {
    return;
  }

  // Persist 'queued' state immediately before queueing
  const queuedRecord: TruthScanAnalysis = {
    ...tsRecord,
    fallback_status: 'queued',
    fallback_reason: reason,
    fallback_updated_at: new Date().toISOString(),
  };
  await saveTruthScanState(ctx.imageId, ctx.claimId, queuedRecord);

  // Enqueue sequentially onto the single global queue AFTER TruthScan task finishes
  void enqueueGlobalVerification(`detectra-fallback:img-${ctx.imageId}`, () =>
    runDetectraFallbackTaskForImage(ctx.imageId, reason)
  );
}

/**
 * Enqueues a single image onto the existing global queue (concurrency = 1):
 * 1. Runs TruthScan first (resuming existing job_id if already submitted).
 * 2. Waits via controlled stepped + deferred polling while pending/analyzing.
 * 3. Triggers Detectra v3 fallback ONLY on definitive TruthScan failure/unavailable/not_configured.
 */
export function enqueueTruthScanImageProcessing(imageId: number): Promise<void> {
  if (activeImagePipelines.has(imageId)) {
    return Promise.resolve();
  }
  activeImagePipelines.add(imageId);

  return enqueueGlobalVerification(`truthscan:img-${imageId}`, async () => {
    try {
      const ctx = await loadImageExecutionContext(imageId);
      if (!ctx || ctx.isDemo) return;

      let ts = parseTruthScanAnalysisFromRow(ctx.detectionRow);

      // Already completed TruthScan -> never re-submit or run Detectra automatically
      if (ts.status === 'done' && ts.final_result) {
        if (
          ts.analysis_results_status === 'pending' ||
          ts.analysis_results_status === 'analyzing'
        ) {
          scheduleAnalysisDetailsFollowUp(ctx.imageId, 0);
        }
        await syncClaimStatusFromDetections(ctx.claimId);
        return;
      }

      // Already permanently failed/unavailable -> do not re-submit TruthScan; ensure fallback runs if not yet completed/failed
      if (
        ts.status === 'failed' ||
        ts.status === 'unavailable' ||
        ts.status === 'not_configured'
      ) {
        if (
          ts.fallback_status === 'not_started' ||
          (ts.fallback_status === 'queued' && !activeFallbackImageIds.has(ctx.imageId)) ||
          (ts.fallback_status === 'running' && !activeFallbackImageIds.has(ctx.imageId))
        ) {
          await scheduleFallbackOnce(
            ctx,
            ts,
            ts.error_message || `TruthScan ${ts.status}`
          );
        } else {
          await syncClaimStatusFromDetections(ctx.claimId);
        }
        return;
      }

      // Step A: Submit image to TruthScan if no job_id exists yet
      if (!ts.job_id) {
        if (!isTruthScanConfigured()) {
          ts = {
            ...ts,
            status: 'not_configured',
            error_message: 'TRUTHSCAN_API_KEY is not configured.',
            checked_at: new Date().toISOString(),
          };
          await saveTruthScanState(ctx.imageId, ctx.claimId, ts);
          await scheduleFallbackOnce(ctx, ts, 'TruthScan API key not configured');
          return;
        }

        const fileHandle = await acquireTempFileForContext(ctx);
        if (!fileHandle) {
          ts = {
            ...ts,
            status: 'unavailable',
            error_message: 'Uploaded image could not be accessed for TruthScan verification.',
            checked_at: new Date().toISOString(),
          };
          await saveTruthScanState(ctx.imageId, ctx.claimId, ts);
          await scheduleFallbackOnce(ctx, ts, ts.error_message!);
          return;
        }

        let submitOutcome: TruthScanSubmitOutcome;
        try {
          submitOutcome = await submitFileToTruthScan(
            fileHandle.filePath,
            ctx.originalFilename,
            ctx.mimeType
          );
        } finally {
          fileHandle.cleanupTemp();
          tryReclaimMemory();
        }

        if (!submitOutcome.ok || !submitOutcome.jobId) {
          ts = {
            ...ts,
            status: submitOutcome.terminalStatus || 'unavailable',
            error_message: submitOutcome.errorMessage || 'TruthScan upload/submit failed.',
            checked_at: new Date().toISOString(),
          };
          await saveTruthScanState(ctx.imageId, ctx.claimId, ts);
          await scheduleFallbackOnce(ctx, ts, ts.error_message!);
          return;
        }

        // Persist job_id IMMEDIATELY before polling so restarts never re-upload
        ts = {
          ...ts,
          job_id: submitOutcome.jobId,
          status: 'pending',
          upload_submitted_at: new Date().toISOString(),
          error_message: null,
        };
        await saveTruthScanState(ctx.imageId, ctx.claimId, ts);
      }

      // Step B: Controlled stepped polling inside queue turn (short burst)
      const isInitialBurst = ts.poll_attempts < INITIAL_POLL_DELAYS_MS.length;
      const pollLoopCount = isInitialBurst ? INITIAL_POLL_DELAYS_MS.length - ts.poll_attempts : 1;

      for (let i = 0; i < pollLoopCount; i++) {
        if (isInitialBurst) {
          const delayMs = INITIAL_POLL_DELAYS_MS[ts.poll_attempts] ?? 4000;
          await new Promise((r) => setTimeout(r, delayMs));
        }

        const queryRes = await queryTruthScanJobOnce(ts.job_id!, ts);
        ts = {
          ...ts,
          poll_attempts: ts.poll_attempts + 1,
          last_polled_at: new Date().toISOString(),
        };

        if (queryRes.kind === 'done' && queryRes.recordPatch) {
          ts = {
            ...ts,
            ...queryRes.recordPatch,
          };
          await saveTruthScanState(ctx.imageId, ctx.claimId, ts);
          await syncClaimStatusFromDetections(ctx.claimId);
          if (
            ts.analysis_results_status === 'pending' ||
            ts.analysis_results_status === 'analyzing'
          ) {
            scheduleAnalysisDetailsFollowUp(ctx.imageId, 0);
          }
          return;
        }

        if (queryRes.kind === 'failed') {
          ts = {
            ...ts,
            status: 'failed',
            error_message: queryRes.errorMessage || 'TruthScan reported detection failure.',
            checked_at: new Date().toISOString(),
          };
          await saveTruthScanState(ctx.imageId, ctx.claimId, ts);
          await scheduleFallbackOnce(ctx, ts, ts.error_message!);
          return;
        }

        if (queryRes.kind === 'transient_error') {
          ts = {
            ...ts,
            error_message: queryRes.errorMessage || null,
          };
          if (queryRes.retryAfterMs) {
            await new Promise((r) => setTimeout(r, Math.min(queryRes.retryAfterMs!, 8000)));
          }
        } else if (queryRes.recordPatch) {
          ts = {
            ...ts,
            ...queryRes.recordPatch,
          };
        }

        await saveTruthScanState(ctx.imageId, ctx.claimId, ts);
      }

      // Still pending/analyzing: persist state and schedule non-blocking deferred poll WITHOUT running Detectra!
      if (ts.poll_attempts < MAX_TOTAL_POLL_ATTEMPTS) {
        scheduleDeferredTruthScanPoll(ctx.imageId, ts.poll_attempts);
      } else {
        ts = {
          ...ts,
          status: 'unavailable',
          error_message: 'TruthScan analysis timed out while awaiting job completion.',
          checked_at: new Date().toISOString(),
        };
        await saveTruthScanState(ctx.imageId, ctx.claimId, ts);
        await scheduleFallbackOnce(ctx, ts, ts.error_message!);
      }
    } finally {
      activeImagePipelines.delete(imageId);
      tryReclaimMemory();
    }
  });
}

export function enqueueTruthScanForClaimImages(imageIds: number[]): void {
  for (const id of imageIds) {
    if (Number.isFinite(id) && id > 0) {
      void enqueueTruthScanImageProcessing(id).catch((err) => {
        console.error(
          `[TrustLens AI][TruthScan] Unhandled pipeline error for image ${id}:`,
          err instanceof Error ? err.message : err
        );
      });
    }
  }
}

/**
 * Controlled single-job refresh for admin inspection when TruthScan is still pending/analyzing.
 * Protected by per-job cooldown and never re-uploads the image.
 */
export async function refreshPendingTruthScanJobForAdmin(
  imageId: number,
  claimId: number,
  current: TruthScanAnalysis
): Promise<TruthScanAnalysis> {
  if (
    !current.job_id ||
    !isTruthScanConfigured() ||
    (current.status !== 'pending' &&
      current.status !== 'analyzing' &&
      !(
        current.status === 'done' &&
        (current.analysis_results_status === 'pending' ||
          current.analysis_results_status === 'analyzing')
      ))
  ) {
    return current;
  }

  const lastChecked = adminRefreshLastCheckedMs.get(current.job_id) || 0;
  if (Date.now() - lastChecked < ADMIN_REFRESH_COOLDOWN_MS) {
    return current;
  }
  adminRefreshLastCheckedMs.set(current.job_id, Date.now());

  const queryRes = await queryTruthScanJobOnce(current.job_id, current);
  if (queryRes.kind === 'done' && queryRes.recordPatch) {
    const updated: TruthScanAnalysis = {
      ...current,
      ...queryRes.recordPatch,
      poll_attempts: current.poll_attempts + 1,
    };
    await saveTruthScanState(imageId, claimId, updated);
    await syncClaimStatusFromDetections(claimId);
    return updated;
  }

  if (queryRes.kind === 'failed') {
    const updated: TruthScanAnalysis = {
      ...current,
      status: 'failed',
      error_message: queryRes.errorMessage || 'TruthScan detection failed.',
      checked_at: new Date().toISOString(),
      poll_attempts: current.poll_attempts + 1,
    };
    await saveTruthScanState(imageId, claimId, updated);
    const ctx = await loadImageExecutionContext(imageId);
    if (ctx) {
      await scheduleFallbackOnce(ctx, updated, updated.error_message!);
    }
    return updated;
  }

  if (queryRes.recordPatch) {
    const updated: TruthScanAnalysis = {
      ...current,
      ...queryRes.recordPatch,
      poll_attempts: current.poll_attempts + 1,
    };
    await saveTruthScanState(imageId, claimId, updated);
    return updated;
  }

  return current;
}

/**
 * Admin Manual Review: explicitly runs Detectra v3 on a single image even if TruthScan succeeded.
 * Never overwrites TruthScan (univfd_*). Prevents concurrent duplicate runs via activeAdminDetectraReviewImageIds.
 */
export async function runAdminManualDetectraReview(
  claimId: number,
  imageId: number
): Promise<{
  status: number;
  error?: string;
  openai_analysis?: OpenAIImageAnalysis;
  truthscan_analysis?: TruthScanAnalysis;
  detector_disagreement?: DetectorDisagreementInfo;
  message?: string;
}> {
  if (activeAdminDetectraReviewImageIds.has(imageId)) {
    return {
      status: 409,
      error: 'Detectra review is already queued or running for this image.',
    };
  }

  const ctx = await loadImageExecutionContext(imageId);
  if (!ctx || ctx.claimId !== claimId) {
    return { status: 404, error: 'Image not found for this claim.' };
  }
  if (ctx.isDemo) {
    return {
      status: 400,
      error: 'Demo sample images cannot be re-verified with live detectors.',
    };
  }

  activeAdminDetectraReviewImageIds.add(imageId);
  try {
    return await enqueueGlobalVerification(`detectra-manual:img-${imageId}`, async () => {
      const freshCtx = await loadImageExecutionContext(imageId);
      if (!freshCtx) {
        return { status: 404, error: 'Image record no longer exists.' };
      }

      const fileHandle = await acquireTempFileForContext(freshCtx);
      if (!fileHandle) {
        return {
          status: 404,
          error: 'Image file could not be loaded for Detectra review.',
        };
      }

      try {
        const payload = await runImageDetectionCore(fileHandle.filePath, freshCtx.mimeType);
        const decoratedSlot1 = decorateSlot1Analysis(payload.openai, 'admin_manual');
        await saveSlot1DetectionResult(
          freshCtx.imageId,
          freshCtx.claimId,
          decoratedSlot1,
          payload.combined
        );

        const ts = parseTruthScanAnalysisFromRow(freshCtx.detectionRow);
        // Only sync claim summary from Slot 1 if TruthScan was NOT done
        if (ts.status !== 'done') {
          await syncClaimStatusFromDetections(freshCtx.claimId);
        }

        const disagreement = computeDetectorDisagreement(decoratedSlot1, ts);
        return {
          status: 200,
          openai_analysis: decoratedSlot1,
          truthscan_analysis: ts,
          detector_disagreement: disagreement,
          message: decoratedSlot1.available
            ? `Manual review completed using ${decoratedSlot1.engine_name || 'Detectra v3'}.`
            : 'Detectra v3 manual review unavailable; image requires human inspection.',
        };
      } finally {
        fileHandle.cleanupTemp();
        tryReclaimMemory();
      }
    });
  } finally {
    activeAdminDetectraReviewImageIds.delete(imageId);
  }
}

/**
 * Admin Re-verify: retries incomplete/failed TruthScan images without re-uploading completed ones.
 * If TruthScan fails permanently, schedules Detectra fallback once per image.
 */
export async function reverifyClaimWithTruthScanFirst(claimId: number): Promise<{
  status: number;
  error?: string;
  message?: string;
}> {
  const claimInfo =
    config.dataBackend === 'supabase'
      ? await (async () => {
          const admin = getSupabaseAdminClient();
          const { data } = await admin
            .from('claims')
            .select('id, is_demo')
            .eq('id', claimId)
            .maybeSingle();
          return data ? { id: Number(data.id), isDemo: Boolean(data.is_demo) } : null;
        })()
      : (() => {
          const row = db
            .prepare('SELECT id, is_demo FROM claims WHERE id = ?')
            .get(claimId) as { id: number; is_demo: number } | undefined;
          return row ? { id: row.id, isDemo: row.is_demo === 1 } : null;
        })();

  if (!claimInfo) return { status: 404, error: 'Claim not found.' };
  if (claimInfo.isDemo) {
    return { status: 400, error: 'Demo sample claims cannot be re-verified.' };
  }

  const imageRows =
    config.dataBackend === 'supabase'
      ? await (async () => {
          const admin = getSupabaseAdminClient();
          const [{ data: imgs }, { data: dets }] = await Promise.all([
            admin.from('uploaded_images').select('id').eq('claim_id', claimId).order('id', { ascending: true }),
            admin.from('ai_detection_results').select('*').eq('claim_id', claimId),
          ]);
          const detMap = new Map<number, Record<string, unknown>>();
          for (const d of dets || []) detMap.set(Number(d.image_id), d as Record<string, unknown>);
          return (imgs || []).map((i) => ({
            imageId: Number(i.id),
            det: detMap.get(Number(i.id)) || null,
          }));
        })()
      : (() => {
          const imgs = db
            .prepare('SELECT id FROM uploaded_images WHERE claim_id = ? ORDER BY id ASC')
            .all(claimId) as Array<{ id: number }>;
          return imgs.map((i) => ({
            imageId: i.id,
            det:
              (db
                .prepare('SELECT * FROM ai_detection_results WHERE image_id = ?')
                .get(i.id) as Record<string, unknown> | undefined) || null,
          }));
        })();

  if (imageRows.length === 0) {
    return { status: 400, error: 'No uploaded images associated with this claim.' };
  }

  let queuedCount = 0;
  for (const row of imageRows) {
    const ts = parseTruthScanAnalysisFromRow(row.det);
    if (ts.status === 'done' && ts.final_result) {
      if (
        ts.analysis_results_status === 'pending' ||
        ts.analysis_results_status === 'analyzing'
      ) {
        await refreshPendingTruthScanJobForAdmin(row.imageId, claimId, ts);
      }
      continue;
    }

    // Reset failed/unavailable TruthScan ONLY when admin explicitly clicks Re-verify
    // while preserving any existing job_id if status was pending/analyzing
    if (ts.status !== 'pending' && ts.status !== 'analyzing') {
      const resetRecord = createInitialPendingTruthScanRecord();
      await saveTruthScanState(row.imageId, claimId, resetRecord);
    }
    queuedCount += 1;
    void enqueueTruthScanImageProcessing(row.imageId).catch((err) => {
      console.error(
        `[TrustLens AI][TruthScan] Unhandled reverify pipeline error for image ${row.imageId}:`,
        err instanceof Error ? err.message : err
      );
    });
  }

  if (queuedCount === 0) {
    await syncClaimStatusFromDetections(claimId);
  }

  return {
    status: 200,
    message:
      queuedCount > 0
        ? `Queued ${queuedCount} image(s) for primary TruthScan verification.`
        : 'All images on this claim already have completed TruthScan results. Use "Run Detectra Review" on an image if you want an additional Detectra check.',
  };
}

/**
 * Boot recovery for interrupted TruthScan jobs and interrupted fallback states.
 * Never duplicates completed or permanently failed jobs across Render restarts.
 */
export async function recoverPendingDetectionJobs(): Promise<void> {
  try {
    const headroom = checkMemoryHeadroom(SOFT_MEMORY_LIMIT_MB);
    if (!headroom.ok) {
      console.warn(
        `[TrustLens AI][Recovery] Deferring startup job recovery (${headroom.snapshot.rssMB} MB RSS >= ${headroom.limitMb} MB soft limit).`
      );
      return;
    }

    const candidates: Array<{
      imageId: number;
      claimId: number;
      row: Record<string, unknown>;
    }> = [];

    if (config.dataBackend === 'supabase') {
      const admin = getSupabaseAdminClient();
      const { data: detRows } = await admin
        .from('ai_detection_results')
        .select('*')
        .eq('is_demo', false)
        .order('id', { ascending: false })
        .limit(40);
      for (const r of detRows || []) {
        candidates.push({
          imageId: Number(r.image_id),
          claimId: Number(r.claim_id),
          row: r as Record<string, unknown>,
        });
      }
    } else {
      const detRows = db
        .prepare(
          `SELECT * FROM ai_detection_results
           WHERE is_demo = 0
           ORDER BY id DESC
           LIMIT 40`
        )
        .all() as Array<Record<string, unknown>>;
      for (const r of detRows) {
        candidates.push({
          imageId: Number(r.image_id),
          claimId: Number(r.claim_id),
          row: r,
        });
      }
    }

    let resumedCount = 0;
    for (const c of candidates) {
      if (resumedCount >= 10) break;
      const ts = parseTruthScanAnalysisFromRow(c.row);

      // Ignore non-TruthScan legacy/old rows
      const raw = typeof c.row.univfd_explanation === 'string' ? c.row.univfd_explanation.trim() : '';
      if (!raw.startsWith('{')) continue;
      let isTsRow = false;
      try {
        isTsRow = (JSON.parse(raw) as { engine?: string })?.engine === 'truthscan';
      } catch {
        isTsRow = false;
      }
      if (!isTsRow) continue;

      if (ts.status === 'pending' || ts.status === 'analyzing') {
        if (ts.poll_attempts < MAX_TOTAL_POLL_ATTEMPTS) {
          resumedCount += 1;
          void enqueueTruthScanImageProcessing(c.imageId);
        }
        continue;
      }

      if (ts.status === 'done' && ts.final_result) {
        if (
          ts.analysis_results_status === 'pending' ||
          ts.analysis_results_status === 'analyzing'
        ) {
          scheduleAnalysisDetailsFollowUp(c.imageId, 0);
        }
        continue;
      }

      // TruthScan failed / unavailable / not_configured
      if (ts.fallback_status === 'completed' || ts.fallback_status === 'failed') {
        continue;
      }

      // Reconcile if Slot 1 already succeeded before restart
      const slot1 = parseOpenAIAnalysisFromRow(c.row);
      if (Boolean(c.row.smaug_available) && slot1?.available) {
        await saveTruthScanState(c.imageId, c.claimId, {
          ...ts,
          fallback_status: 'completed',
          fallback_updated_at: new Date().toISOString(),
        });
        await syncClaimStatusFromDetections(c.claimId);
        continue;
      }

      // Recover interrupted 'not_started' | 'queued' | 'running' once
      if (
        (ts.fallback_status === 'not_started' ||
          ts.fallback_status === 'queued' ||
          ts.fallback_status === 'running') &&
        !activeFallbackImageIds.has(c.imageId)
      ) {
        resumedCount += 1;
        void enqueueTruthScanImageProcessing(c.imageId);
      }
    }

    if (resumedCount > 0) {
      console.info(
        `[TrustLens AI][Recovery] Resumed ${resumedCount} interrupted TruthScan/fallback job(s) via single global queue.`
      );
    }
  } catch (err) {
    console.warn(
      '[TrustLens AI][Recovery] Startup recovery warning:',
      err instanceof Error ? err.message : err
    );
  }
}
