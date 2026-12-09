import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import OpenAI from 'openai';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import sharp from 'sharp';
import { config } from '../config.ts';
import {
  checkDetectraBackendReady,
  DETECTRA_BACKEND_MODEL_NAME,
  runDetectraBackendInference,
  type DetectraBackendInferenceResult,
} from './detectraBackendService.ts';
import {
  checkMemoryHeadroom,
  CRITICAL_MEMORY_LIMIT_MB,
  enqueueGlobalVerification,
  logMemoryUsage,
  tryReclaimMemory,
} from './memoryMonitor.ts';

export type VisionProviderName = 'detectra' | 'openai' | 'gemini';

export type OpenAIReadinessStatus =
  | 'ready'
  | 'not_configured'
  | 'unsupported_format'
  | 'rate_limited'
  | 'api_error';

export type OpenAIAssessmentCategory =
  | 'ai_generated'
  | 'photographic'
  | 'edited'
  | 'inconclusive'
  | 'unavailable';

export type CombinedAssessmentLabel =
  | 'Likely AI-Generated'
  | 'Likely Genuine'
  | 'Uncertain – Manual Review Required'
  | 'Detection Unavailable';

export interface OpenAIModelStatus {
  available: boolean;
  status: OpenAIReadinessStatus;
  model: string;
  message: string;
}

export interface ForensicDetectorStatus {
  available: boolean;
  configured: boolean;
  provider: string;
  message: string;
}

export interface TruthScanHealthStatus {
  available: boolean;
  configured: boolean;
  base_url: string;
  message: string;
}

export interface AIHealthResponse {
  mode: 'active' | 'not_configured';
  provider: VisionProviderName | 'truthscan';
  model: string;
  truthscan?: TruthScanHealthStatus;
  detectra: OpenAIModelStatus;
  openai: OpenAIModelStatus;
  gemini: OpenAIModelStatus;
  forensic_detector?: ForensicDetectorStatus;
}

export type StructuredImageClassification =
  | 'Likely AI-Generated'
  | 'Likely Genuine Photograph'
  | 'Uncertain – Manual Review Required';

export type VisionSignalLevel = 'Low' | 'Medium' | 'High';

export interface ProviderComparisonResult {
  provider: VisionProviderName;
  model: string;
  available: boolean;
  status: OpenAIReadinessStatus;
  image_classification: StructuredImageClassification | 'Detection Unavailable';
  assessment: OpenAIAssessmentCategory;
  ai_signal_level: VisionSignalLevel | null;
  confidence: VisionSignalLevel | null;
  visual_indicators: string[];
  genuine_indicators: string[];
  explanation: string;
  limitations: string;
  error_message?: string | null;
}

export interface OpenAIImageAnalysis {
  provider: VisionProviderName;
  engine_name?: string;
  model: string;
  available: boolean;
  status: OpenAIReadinessStatus;
  assessment: OpenAIAssessmentCategory;
  assessment_label: string;
  image_classification?: StructuredImageClassification;
  ai_signal_level?: VisionSignalLevel | null;
  visual_indicators?: string[];
  genuine_indicators?: string[];
  confidence?: VisionSignalLevel | null;
  detectra_score?: number | null;
  detectra_logit?: number | null;
  detectra_band?: 'low_ai_signal' | 'uncertain_manual_review' | 'elevated_ai_signal' | null;
  inference_ms?: number | null;
  explanation: string;
  observations: string[];
  confidence_level: 'Low' | 'Moderate' | 'High' | null;
  confidence_description: string;
  limitations: string;
  fallback_from?: string | null;
  error_message?: string | null;
  trigger_mode?: 'truthscan_fallback' | 'admin_manual';
  reviewed_at?: string | null;
  provider_results?: {
    detectra?: ProviderComparisonResult | null;
    openai?: ProviderComparisonResult | null;
    gemini?: ProviderComparisonResult | null;
  } | null;
}

export interface ImageDetectionPayload {
  image_path: string;
  openai: OpenAIImageAnalysis;
  combined: {
    combined_assessment: CombinedAssessmentLabel;
    combined_confidence: number | null;
    decision_rule_notes: string;
    model_status_message: string;
  };
}

export interface ImageDetectorProvider {
  readonly id: string;
  readonly name: string;
  readonly kind: 'vision_heuristic' | 'dedicated_forensic';
  isConfigured(): boolean;
  analyzeImage(imagePath: string, mimeTypeHint?: string): Promise<ImageDetectionPayload>;
}

export const NON_FORENSIC_LIMITATION_NOTICE =
  'Visual analysis using an AI vision model is heuristic inspection—not a scientific or forensic detector—and may be incorrect. Final claim decisions must always be verified by an authorized human reviewer.';

const SUPPORTED_VISION_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MAX_VISION_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB limit
const GEMINI_PRIMARY_TIMEOUT_MS = 28_000;
const GEMINI_FALLBACK_TIMEOUT_MS = 32_000;
const GEMINI_TRANSIENT_BACKOFF_STEPS_MS = [1_500, 3_200, 5_200];
const GEMINI_BATCH_CONCURRENCY = 1;
const GEMINI_BATCH_INTER_IMAGE_DELAY_MS = 350;
const GEMINI_PRIMARY_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes cooldown after 429/503 spike
const OPENAI_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes cooldown after temporary OpenAI rate limit
const OPENAI_BILLING_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hour cooldown when OpenAI account has no credits
const OPENAI_COOLDOWN_CACHE_FILE = path.join(os.tmpdir(), 'trustlens-openai-cooldown-v1.json');

const MAX_VISION_FALLBACK_EDGE_PX = 1536;
const VISION_FALLBACK_JPEG_QUALITY = 82;

let geminiPrimaryCooldownUntil = 0;
let geminiPrimaryCooldownReason = '';
let openaiCooldownUntil = 0;
let openaiCooldownReason = '';
let openaiCooldownDetail = '';
let lastOpenAIKeySnapshot = '';
let cachedOpenAIClient: { key: string; client: OpenAI } | null = null;
let cachedGeminiClient: { key: string; client: GoogleGenAI } | null = null;

function getSharedOpenAIClient(): OpenAI {
  const key = getConfiguredOpenAIKey();
  if (!cachedOpenAIClient || cachedOpenAIClient.key !== key) {
    cachedOpenAIClient = {
      key,
      client: new OpenAI({
        apiKey: key,
        timeout: 20_000,
        maxRetries: 0, // Fail fast on 429/401 so Gemini fallback triggers immediately without hanging
      }),
    };
  }
  return cachedOpenAIClient.client;
}

function getSharedGeminiClient(): GoogleGenAI {
  const key = getConfiguredGeminiKey();
  if (!cachedGeminiClient || cachedGeminiClient.key !== key) {
    cachedGeminiClient = {
      key,
      client: new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }),
    };
  }
  return cachedGeminiClient.client;
}

function hashKeyFingerprint(key: string): string {
  if (!key) return '';
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
}

function persistOpenAICooldownState(key: string): void {
  try {
    const payload = {
      keyHash: hashKeyFingerprint(key),
      until: openaiCooldownUntil,
      reason: openaiCooldownReason,
      detail: openaiCooldownDetail,
    };
    fs.writeFileSync(OPENAI_COOLDOWN_CACHE_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // Ignore temp file persistence errors
  }
}

function syncOpenAIKeyCooldownState(): void {
  const currentKey = getConfiguredOpenAIKey();
  if (currentKey !== lastOpenAIKeySnapshot) {
    lastOpenAIKeySnapshot = currentKey;
    openaiCooldownUntil = 0;
    openaiCooldownReason = '';
    openaiCooldownDetail = '';

    if (currentKey) {
      try {
        if (fs.existsSync(OPENAI_COOLDOWN_CACHE_FILE)) {
          const cached = JSON.parse(fs.readFileSync(OPENAI_COOLDOWN_CACHE_FILE, 'utf8')) as {
            keyHash?: string;
            until?: number;
            reason?: string;
            detail?: string;
          };
          if (
            cached &&
            cached.keyHash === hashKeyFingerprint(currentKey) &&
            typeof cached.until === 'number' &&
            cached.until > Date.now()
          ) {
            openaiCooldownUntil = cached.until;
            openaiCooldownReason = cached.reason || 'OpenAI Vision (OpenAI Billing Credits Exhausted)';
            openaiCooldownDetail = cached.detail || 'OpenAI Billing Credits Exhausted';
          }
        }
      } catch {
        // Ignore corrupt cache file
      }
    }
  }
}

const PLACEHOLDER_KEY_PATTERNS = [
  /^your[-_]/i,
  /^replace[-_]/i,
  /^changeme/i,
  /^example/i,
  /^sk-your/i,
  /^sk-placeholder/i,
  /^aiza-your/i,
];

function getConfiguredOpenAIKey(): string {
  return (process.env.OPENAI_API_KEY || config.openai.apiKey || '').trim();
}

function getConfiguredOpenAIModel(): string {
  return (process.env.OPENAI_VISION_MODEL || config.openai.model || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
}

function getConfiguredGeminiKey(): string {
  return (process.env.GEMINI_API_KEY || config.gemini.apiKey || '').trim();
}

function getConfiguredGeminiModel(): string {
  return (
    (process.env.GEMINI_VISION_MODEL || config.gemini.model || 'gemini-3.1-flash-lite').trim() ||
    'gemini-3.1-flash-lite'
  );
}

function getSecondaryGeminiModel(primary: string): string {
  return primary === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
}

export function isOpenAIConfigured(): boolean {
  const key = getConfiguredOpenAIKey();
  if (!key || key.length < 12) return false;
  return !PLACEHOLDER_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

export function isGeminiConfigured(): boolean {
  const key = getConfiguredGeminiKey();
  if (!key || key.length < 12) return false;
  return !PLACEHOLDER_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

export function isAnyVisionConfigured(): boolean {
  return isOpenAIConfigured() || isGeminiConfigured();
}

function sanitizeProviderError(err: unknown, fallbackLabel = 'Vision API request failed'): string {
  let raw =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message?: unknown }).message || fallbackLabel)
      : String(err || fallbackLabel);

  // Unwrap nested JSON error payloads returned by SDKs (e.g., {"error":{"code":429,"message":"..."}})
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: string; status?: string; code?: number };
        message?: string;
      };
      const inner = parsed?.error?.message || parsed?.message;
      if (typeof inner === 'string' && inner.trim()) {
        const firstLine = inner.trim().split('\n')[0].trim();
        const codeTag = parsed?.error?.code ? `HTTP ${parsed.error.code}` : '';
        const statusTag = parsed?.error?.status ? ` (${parsed.error.status})` : '';
        raw = `${codeTag}${statusTag}${codeTag || statusTag ? ': ' : ''}${firstLine}`;
      }
    } catch {
      // keep raw message
    }
  }

  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, '[REDACTED_OPENAI_KEY]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/AQ\.[A-Za-z0-9._-]{16,}/g, '[REDACTED_GEMINI_KEY]');
}

function detectMimeTypeFromFileHeader(
  filePath: string,
  hint?: string
): { sizeBytes: number; detectedMime: string | null } {
  const stat = fs.statSync(filePath);
  const sizeBytes = stat.size;
  if (sizeBytes === 0) {
    return { sizeBytes: 0, detectedMime: null };
  }

  const headerLen = Math.min(sizeBytes, 256);
  const buffer = Buffer.allocUnsafe(headerLen);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, buffer, 0, headerLen, 0);
  } finally {
    fs.closeSync(fd);
  }

  // Sniff magic bytes first for security and accuracy
  if (headerLen >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { sizeBytes, detectedMime: 'image/jpeg' };
  }
  if (
    headerLen >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { sizeBytes, detectedMime: 'image/png' };
  }
  if (
    headerLen >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { sizeBytes, detectedMime: 'image/webp' };
  }
  if (
    headerLen >= 6 &&
    (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      buffer.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return { sizeBytes, detectedMime: 'image/gif' };
  }

  // Explicitly reject SVG/XML payloads
  const headText = buffer.toString('utf8').trimStart().toLowerCase();
  if (headText.startsWith('<svg') || headText.startsWith('<?xml')) {
    return { sizeBytes, detectedMime: 'image/svg+xml' };
  }

  if (hint && SUPPORTED_VISION_MIME_TYPES.has(hint.toLowerCase())) {
    return { sizeBytes, detectedMime: hint.toLowerCase() };
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return { sizeBytes, detectedMime: 'image/jpeg' };
  if (ext === '.png') return { sizeBytes, detectedMime: 'image/png' };
  if (ext === '.webp') return { sizeBytes, detectedMime: 'image/webp' };
  if (ext === '.gif') return { sizeBytes, detectedMime: 'image/gif' };
  if (ext === '.svg') return { sizeBytes, detectedMime: 'image/svg+xml' };
  return { sizeBytes, detectedMime: null };
}

async function prepareCompressedVisionFallbackBuffer(
  imagePath: string,
  detectedMime: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  // Resize and JPEG-compress oversized photos before Base64 encoding to avoid multi-MB strings in memory
  if (detectedMime !== 'image/gif') {
    try {
      const compressed = await sharp(imagePath, {
        sequentialRead: true,
        failOn: 'none',
        limitInputPixels: 40_000_000,
      })
        .rotate()
        .resize(MAX_VISION_FALLBACK_EDGE_PX, MAX_VISION_FALLBACK_EDGE_PX, {
          fit: 'inside',
          withoutEnlargement: true,
          fastShrinkOnLoad: true,
        })
        .jpeg({ quality: VISION_FALLBACK_JPEG_QUALITY, mozjpeg: true })
        .toBuffer();
      return { buffer: compressed, mimeType: 'image/jpeg' };
    } catch (err) {
      console.warn(
        `[TrustLens AI][Vision Fallback] Sharp compression skipped (${err instanceof Error ? err.message : 'error'}); reading original image.`
      );
    }
  }
  return { buffer: fs.readFileSync(imagePath), mimeType: detectedMime };
}

function assessmentCategoryToLabel(category: OpenAIAssessmentCategory): string {
  switch (category) {
    case 'ai_generated':
      return 'Likely AI-Generated';
    case 'photographic':
      return 'Appears Photographically Captured';
    case 'edited':
      return 'Appears Edited or Manipulated';
    case 'inconclusive':
      return 'Inconclusive';
    default:
      return 'Detection Unavailable';
  }
}

function mapAssessmentToCombined(category: OpenAIAssessmentCategory): CombinedAssessmentLabel {
  switch (category) {
    case 'ai_generated':
      return 'Likely AI-Generated';
    case 'photographic':
      return 'Likely Genuine';
    case 'edited':
    case 'inconclusive':
      return 'Uncertain – Manual Review Required';
    default:
      return 'Detection Unavailable';
  }
}

function providerDisplayName(provider: VisionProviderName): string {
  if (provider === 'detectra') return 'Detectra v3';
  return provider === 'gemini' ? 'Gemini Vision' : 'OpenAI Vision';
}

/**
 * Maps a backend Detectra inference result into the structured claim detection payload.
 * Note: `det.score` is already Platt-calibrated (`calibrateDetectraLogit(det.logit)`) and must not
 * be calibrated a second time here.
 */
function buildDetectraPayload(
  imagePath: string,
  det: DetectraBackendInferenceResult
): ImageDetectionPayload {
  const score = det.score;
  const logit = det.logit;
  const band = det.advisoryBand || 'uncertain_manual_review';

  let assessment: OpenAIAssessmentCategory = 'inconclusive';
  let combinedAssessment: CombinedAssessmentLabel = 'Uncertain – Manual Review Required';
  let imageClassification: StructuredImageClassification = 'Uncertain – Manual Review Required';
  let aiSignalLevel: VisionSignalLevel = 'Medium';
  let confidence: VisionSignalLevel = 'Low';
  let confidenceLevel: 'Low' | 'Moderate' | 'High' = 'Low';
  let combinedConfidence: number | null = null;
  let explanation = '';

  if (det.status === 'completed' && score !== null) {
    const pctAi = (score * 100).toFixed(1);

    if (band === 'elevated_ai_signal') {
      assessment = 'ai_generated';
      combinedAssessment = 'Likely AI-Generated';
      imageClassification = 'Likely AI-Generated';
      aiSignalLevel = 'High';
      confidence = score >= 0.85 ? 'High' : 'Medium';
      confidenceLevel = score >= 0.85 ? 'High' : 'Moderate';
      combinedConfidence = Number(score.toFixed(4));
      explanation = `Detectra v3 measured an elevated calibrated AI-generation signal of ${pctAi}% (raw logit ${logit?.toFixed(3) ?? 'n/a'}). Image requires human administrator verification and must never automatically reject a customer claim solely from this score.`;
    } else if (band === 'low_ai_signal') {
      assessment = 'photographic';
      combinedAssessment = 'Likely Genuine';
      imageClassification = 'Likely Genuine Photograph';
      aiSignalLevel = 'Low';
      confidence = score <= 0.15 ? 'High' : 'Medium';
      confidenceLevel = score <= 0.15 ? 'High' : 'Moderate';
      combinedConfidence = Number((1 - score).toFixed(4));
      explanation = `Detectra v3 measured a low calibrated AI-generation signal of ${pctAi}% (below 35.0% threshold, raw logit ${logit?.toFixed(3) ?? 'n/a'}). A low neural score is a supporting screening signal only—not proof of authenticity—and claims remain subject to administrator review.`;
    } else {
      assessment = 'inconclusive';
      combinedAssessment = 'Uncertain – Manual Review Required';
      imageClassification = 'Uncertain – Manual Review Required';
      aiSignalLevel = 'Medium';
      confidence = 'Low';
      confidenceLevel = 'Low';
      combinedConfidence = Number(Math.max(score, 1 - score).toFixed(4));
      explanation = `Detectra v3 measured an intermediate calibrated AI signal of ${pctAi}% (0.35–0.65 uncertain range, raw logit ${logit?.toFixed(3) ?? 'n/a'}). Routed to manual administrator review.`;
    }
  } else {
    explanation =
      det.errorMessage ||
      'Detectra v3 could not conclusively evaluate this image due to insufficient resolution; routed to manual administrator review.';
  }

  const observations: string[] = [];
  if (score !== null && logit !== null) {
    observations.push(
      `[Detectra v3 Calibrated Score] AI Probability ${(score * 100).toFixed(1)}% · Raw Logit ${logit.toFixed(3)}`
    );
  }
  if (det.imageDimensions) {
    observations.push(
      `[Image Geometry] Decoded ${det.imageDimensions.width}×${det.imageDimensions.height} px · 440px cubic resize -> 384×384 center-crop (${det.inferenceMs} ms)`
    );
  }
  if (det.errorMessage) {
    observations.push(`[Detectra Note] ${det.errorMessage}`);
  }

  const confidenceDescription =
    score !== null
      ? `${confidenceLevel} — Detectra v3 Platt-calibrated AI signal: ${(score * 100).toFixed(1)}% (supporting indicator only; low scores do not prove authenticity).`
      : 'Low — Insufficient image dimensions for reliable neural inference.';

  const analysis: OpenAIImageAnalysis = {
    provider: 'detectra',
    engine_name: 'Detectra v3',
    model: DETECTRA_BACKEND_MODEL_NAME,
    available: true,
    status: 'ready',
    assessment,
    assessment_label: det.advisoryLabel,
    image_classification: imageClassification,
    ai_signal_level: aiSignalLevel,
    visual_indicators:
      band === 'elevated_ai_signal' && score !== null
        ? [`Detectra v3 calibrated AI-signal score ${(score * 100).toFixed(1)}% (threshold >= 65.0%)`]
        : [],
    genuine_indicators:
      band === 'low_ai_signal' && score !== null
        ? [`Detectra v3 calibrated AI signal ${(score * 100).toFixed(1)}% (< 35.0% advisory threshold; not proof of authenticity)`]
        : [],
    confidence,
    detectra_score: score,
    detectra_logit: logit,
    detectra_band: band,
    inference_ms: det.inferenceMs,
    explanation,
    observations,
    confidence_level: confidenceLevel,
    confidence_description: confidenceDescription,
    limitations: `Detectra v3 (${DETECTRA_BACKEND_MODEL_NAME}) neural classifier is an automated screening signal—not definitive legal proof. ${NON_FORENSIC_LIMITATION_NOTICE}`,
    fallback_from: null,
    error_message: null,
    provider_results: {
      detectra: {
        provider: 'detectra',
        model: DETECTRA_BACKEND_MODEL_NAME,
        available: true,
        status: 'ready',
        image_classification: imageClassification,
        assessment,
        ai_signal_level: aiSignalLevel,
        confidence,
        visual_indicators:
          band === 'elevated_ai_signal' && score !== null
            ? [`Calibrated AI Probability ${(score * 100).toFixed(1)}%`]
            : [],
        genuine_indicators:
          band === 'low_ai_signal' && score !== null
            ? [`Low Calibrated AI Signal ${(score * 100).toFixed(1)}% (non-proof screening indicator)`]
            : [],
        explanation,
        limitations: NON_FORENSIC_LIMITATION_NOTICE,
      },
      openai: null,
      gemini: null,
    },
  };

  return {
    image_path: imagePath,
    openai: analysis,
    combined: {
      combined_assessment: combinedAssessment,
      combined_confidence: combinedConfidence,
      decision_rule_notes: `Detectra v3 (${DETECTRA_BACKEND_MODEL_NAME}): ${det.advisoryLabel}. ${explanation} ${NON_FORENSIC_LIMITATION_NOTICE}`,
      model_status_message: `Detectra v3 · ${det.advisoryLabel}`,
    },
  };
}

function buildUnavailablePayload(
  imagePath: string,
  status: Exclude<OpenAIReadinessStatus, 'ready'>,
  explanation: string,
  statusMessage: string,
  errorMessage?: string,
  provider: VisionProviderName = 'detectra',
  modelOverride?: string
): ImageDetectionPayload {
  const model =
    modelOverride ||
    (provider === 'detectra'
      ? DETECTRA_BACKEND_MODEL_NAME
      : provider === 'gemini'
      ? getConfiguredGeminiModel()
      : getConfiguredOpenAIModel());

  const analysis: OpenAIImageAnalysis = {
    provider,
    engine_name: providerDisplayName(provider),
    model,
    available: false,
    status,
    assessment: 'unavailable',
    assessment_label: 'Detection Unavailable',
    explanation,
    observations: [],
    confidence_level: null,
    confidence_description: 'Not applicable — image verification could not be completed.',
    limitations: NON_FORENSIC_LIMITATION_NOTICE,
    fallback_from: null,
    error_message: errorMessage || explanation,
  };

  return {
    image_path: imagePath,
    openai: analysis,
    combined: {
      combined_assessment: 'Detection Unavailable',
      combined_confidence: null,
      decision_rule_notes: `${explanation} ${NON_FORENSIC_LIMITATION_NOTICE}`,
      model_status_message: statusMessage,
    },
  };
}

function getDedicatedForensicStatus(detectraAvailable: boolean): ForensicDetectorStatus {
  if (detectraAvailable) {
    return {
      available: true,
      configured: true,
      provider: 'detectra_v3_onnx',
      message: `Detectra v3 (${DETECTRA_BACKEND_MODEL_NAME}) local ONNX classifier is active as primary engine.`,
    };
  }
  const endpoint = (process.env.FORENSIC_DETECTOR_ENDPOINT || '').trim();
  const configured = Boolean(endpoint && /^https?:\/\//i.test(endpoint));
  if (configured) {
    return {
      available: true,
      configured: true,
      provider: 'external_forensic_classifier',
      message: 'Dedicated forensic AI-image classifier endpoint is configured.',
    };
  }
  return {
    available: false,
    configured: false,
    provider: 'not_configured',
    message:
      'Detectra v3 model is unavailable; falling back to configured Vision API providers.',
  };
}

/**
 * Reports Detectra v3 (primary) plus OpenAI Vision & Gemini Vision (secondary fallbacks)
 * without ever exposing secrets.
 */
export async function checkAIHealth(): Promise<AIHealthResponse> {
  syncOpenAIKeyCooldownState();
  const detectraHealth = await checkDetectraBackendReady();
  const openaiModel = getConfiguredOpenAIModel();
  const geminiModel = getConfiguredGeminiModel();
  const openaiConfigured = isOpenAIConfigured();
  const geminiReady = isGeminiConfigured();
  const forensic = getDedicatedForensicStatus(detectraHealth.available);
  const openaiInCooldown = openaiConfigured && Date.now() < openaiCooldownUntil;
  const openaiReady = openaiConfigured && !openaiInCooldown;

  const detectraStatus: OpenAIModelStatus = {
    available: detectraHealth.available,
    status: detectraHealth.available ? 'ready' : 'api_error',
    model: detectraHealth.model,
    message: detectraHealth.message,
  };

  const openaiStatus: OpenAIModelStatus = openaiReady
    ? {
        available: true,
        status: 'ready',
        model: openaiModel,
        message: detectraHealth.available
          ? `OpenAI Vision (${openaiModel}) is standing by as secondary fallback if Detectra v3 is unavailable.`
          : geminiReady
          ? `OpenAI Vision (${openaiModel}) is active with Gemini Vision (${geminiModel}) fallback.`
          : `OpenAI Vision (${openaiModel}) is active as fallback engine.`,
      }
    : openaiInCooldown
    ? {
        available: false,
        status: 'rate_limited',
        model: openaiModel,
        message: geminiReady
          ? `OpenAI Vision fallback is paused (${openaiCooldownDetail || 'billing/quota limit reached'}); Gemini Vision (${geminiModel}) handles Vision fallback.`
          : `OpenAI Vision fallback is unavailable (${openaiCooldownDetail || 'billing/quota limit reached'}).`,
      }
    : {
        available: false,
        status: 'not_configured',
        model: openaiModel,
        message: 'OpenAI Vision secondary fallback is not configured (OPENAI_API_KEY not set).',
      };

  const geminiStatus: OpenAIModelStatus = geminiReady
    ? {
        available: true,
        status: 'ready',
        model: geminiModel,
        message: detectraHealth.available
          ? `Gemini Vision (${geminiModel}) is standing by as secondary fallback if Detectra v3 is unavailable.`
          : `Gemini Vision (${geminiModel}) is active as Vision fallback engine.`,
      }
    : {
        available: false,
        status: 'not_configured',
        model: geminiModel,
        message: 'Gemini Vision secondary fallback is not configured (GEMINI_API_KEY not set).',
      };

  const tsKey = (process.env.TRUTHSCAN_API_KEY || config.truthscan.apiKey || '').trim();
  const truthscanConfigured = Boolean(
    tsKey && tsKey.length >= 10 && !PLACEHOLDER_KEY_PATTERNS.some((pattern) => pattern.test(tsKey))
  );
  const truthscanStatus: TruthScanHealthStatus = {
    available: truthscanConfigured,
    configured: truthscanConfigured,
    base_url: config.truthscan.baseUrl,
    message: truthscanConfigured
      ? 'TruthScan primary AI image detector is configured and active.'
      : 'TRUTHSCAN_API_KEY is not configured; claims will automatically fall back to Detectra v3.',
  };

  const activeProvider: VisionProviderName | 'truthscan' = truthscanConfigured
    ? 'truthscan'
    : detectraHealth.available
    ? 'detectra'
    : openaiReady
    ? 'openai'
    : geminiReady
    ? 'gemini'
    : 'detectra';
  const activeModel =
    activeProvider === 'truthscan'
      ? 'TruthScan Primary API'
      : activeProvider === 'detectra'
      ? detectraHealth.model
      : activeProvider === 'gemini'
      ? geminiModel
      : openaiModel;
  const anyReady = truthscanConfigured || detectraHealth.available || openaiReady || geminiReady;

  return {
    mode: anyReady ? 'active' : 'not_configured',
    provider: activeProvider,
    model: activeModel,
    truthscan: truthscanStatus,
    detectra: detectraStatus,
    openai: openaiStatus,
    gemini: geminiStatus,
    forensic_detector: forensic,
  };
}

interface RawVisionJson {
  image_classification: StructuredImageClassification;
  evidence_category: 'ai_generated' | 'photographic' | 'edited' | 'inconclusive';
  ai_signal_level: VisionSignalLevel;
  visual_indicators: string[];
  genuine_indicators: string[];
  explanation: string;
  confidence: VisionSignalLevel;
  limitations: string;
}

const SYSTEM_VISION_PROMPT =
  'You are a careful visual inspection assistant for TrustLens AI, an e-commerce product damage return verification platform. ' +
  'Your task is strictly AI-generated and synthetically altered image detection—NOT product damage grading or claim eligibility evaluation. ' +
  'Inspect the image systematically across five visual dimensions:\n' +
  'A. Texture and details: check for unnaturally smooth or plastic-looking surfaces, repeated or inconsistent textures, missing fine micro-details, artificially uniform fabric/skin/wood/metal/other materials, or details that appear painted or melted.\n' +
  'B. Lighting and shadows: check for inconsistent light direction, unrealistic reflections, shadows that do not match object shapes or surfaces, and unnatural highlights or over-smoothed lighting.\n' +
  'C. Object structure and geometry: check for distorted edges or shapes, inconsistent proportions, unnatural merging of objects, impossible or inconsistent physical structures, and incorrect perspective or depth.\n' +
  'D. Fine visual artifacts: check for strange patterns around object boundaries, unnatural sharpness vs blur, repeated small details, inconsistent background patterns, and unnatural foreground-background transitions.\n' +
  'E. Image consistency: check for inconsistent material appearance, conflicting details across regions, unnatural transitions between damaged and undamaged areas, and signs of artificial editing or compositing.\n\n' +
  'CRITICAL RULES AGAINST FALSE POSITIVES & FABRICATION:\n' +
  '- Distinguish carefully among: (1) AI-generated images, (2) genuine photographs, (3) edited or manipulated photographs, and (4) images with insufficient visual evidence.\n' +
  '- Visual indicators are possible clues, NEVER definitive forensic proof. Real photographs can have smooth surfaces, shallow depth-of-field blur, JPEG compression artifacts, harsh/studio lighting, or minor post-processing.\n' +
  '- Do NOT classify an image as AI-generated merely because it is clean, smooth, well-lit, professional-looking, or shot with studio lighting.\n' +
  '- Do NOT assume a damaged-looking product image is AI-generated, and do NOT assume an undamaged or studio-lit product photo is genuine. Product damage detection and AI-image detection are separate tasks.\n' +
  '- NEVER invent visual artifacts. Only report clues you actually see in the pixels. If no suspicious indicators are visible, return an empty visual_indicators array [].\n' +
  '- Whenever image resolution, compression, cropping, lighting, or conflicting cues leave reasonable doubt—or when signs point to selective editing/compositing rather than clear generation or clean camera capture—choose "Uncertain – Manual Review Required".';

const USER_VISION_PROMPT =
  'Inspect this product claim image for signs of AI generation or synthetic manipulation across Texture & Details, Lighting & Shadows, Object Structure & Geometry, Fine Visual Artifacts, and Image Consistency. ' +
  'Return a strict JSON object with these keys:\n' +
  '- image_classification: "Likely AI-Generated" | "Likely Genuine Photograph" | "Uncertain – Manual Review Required"\n' +
  '- evidence_category: "ai_generated" | "photographic" | "edited" | "inconclusive" (use "edited" for real photos with signs of selective editing/compositing, and route both "edited" and ambiguous images to "Uncertain – Manual Review Required")\n' +
  '- ai_signal_level: "Low" | "Medium" | "High"\n' +
  '- visual_indicators: array of concrete observed suspicious visual clues (empty [] if none observed; never invent clues)\n' +
  '- genuine_indicators: array of concrete observed photographic characteristics (e.g., natural sensor noise, physically consistent shadows/perspective, authentic surface texture/wear; empty [] if unclear)\n' +
  '- explanation: 2-3 concise sentences explaining the decision based strictly on visible evidence\n' +
  '- confidence: "Low" | "Medium" | "High" qualitative confidence (never numeric percentages)\n' +
  '- limitations: candid statement explaining how compression, resolution, lighting, framing, or ambiguity limits visual inspection, noting this is heuristic visual inspection rather than forensic proof.';

const OPENAI_RESPONSE_SCHEMA = {
  name: 'trustlens_ai_image_inspection',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'image_classification',
      'evidence_category',
      'ai_signal_level',
      'visual_indicators',
      'genuine_indicators',
      'explanation',
      'confidence',
      'limitations',
    ],
    properties: {
      image_classification: {
        type: 'string',
        enum: [
          'Likely AI-Generated',
          'Likely Genuine Photograph',
          'Uncertain – Manual Review Required',
        ],
        description: 'Top-level advisory visual classification.',
      },
      evidence_category: {
        type: 'string',
        enum: ['ai_generated', 'photographic', 'edited', 'inconclusive'],
        description:
          'Distinguishes AI-generated imagery (ai_generated), genuine photographs (photographic), edited/composited photos (edited), and insufficient/ambiguous evidence (inconclusive).',
      },
      ai_signal_level: {
        type: 'string',
        enum: ['Low', 'Medium', 'High'],
        description: 'Strength of observed synthetic/AI-generation visual cues.',
      },
      visual_indicators: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Concrete suspicious visual clues actually observed across texture, lighting/shadows, geometry, fine artifacts, or regional consistency. Empty if none visible.',
      },
      genuine_indicators: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Concrete genuine photographic characteristics observed (e.g., natural camera noise, consistent shadows, authentic material micro-texture). Empty if unclear.',
      },
      explanation: {
        type: 'string',
        description:
          'Short 2-3 sentence explanation grounded strictly in visible evidence without claiming forensic proof.',
      },
      confidence: {
        type: 'string',
        enum: ['Low', 'Medium', 'High'],
        description: 'Qualitative confidence level ("Low", "Medium", or "High").',
      },
      limitations: {
        type: 'string',
        description:
          'Specific limitations for this image (compression, resolution, lighting, insufficient evidence) and explicit non-forensic disclaimer.',
      },
    },
  },
} as const;

function sanitizeIndicatorList(input: unknown, maxItems = 6): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of input) {
    const text = String(item || '').trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(text);
    if (cleaned.length >= maxItems) break;
  }
  return cleaned;
}

function buildProviderComparisonSummary(
  analysis: OpenAIImageAnalysis
): ProviderComparisonResult {
  return {
    provider: analysis.provider,
    model: analysis.model,
    available: analysis.available,
    status: analysis.status,
    image_classification: analysis.available
      ? analysis.image_classification || 'Uncertain – Manual Review Required'
      : 'Detection Unavailable',
    assessment: analysis.assessment,
    ai_signal_level: analysis.ai_signal_level ?? null,
    confidence: analysis.confidence ?? null,
    visual_indicators: analysis.visual_indicators ?? [],
    genuine_indicators: analysis.genuine_indicators ?? [],
    explanation: analysis.explanation,
    limitations: analysis.limitations,
    error_message: analysis.error_message ?? null,
  };
}

function parseStructuredVisionResponse(
  rawJsonText: string,
  provider: VisionProviderName,
  model: string,
  imagePath: string,
  fallbackFrom?: string | null
): ImageDetectionPayload {
  let cleaned = rawJsonText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  const parsed = JSON.parse(cleaned) as Partial<RawVisionJson> & {
    assessment?: string;
    observations?: unknown;
    confidence_level?: string;
  };

  const validClassifications: StructuredImageClassification[] = [
    'Likely AI-Generated',
    'Likely Genuine Photograph',
    'Uncertain – Manual Review Required',
  ];
  const rawClassification = validClassifications.includes(
    parsed.image_classification as StructuredImageClassification
  )
    ? (parsed.image_classification as StructuredImageClassification)
    : 'Uncertain – Manual Review Required';

  const validCategories: Array<RawVisionJson['evidence_category']> = [
    'ai_generated',
    'photographic',
    'edited',
    'inconclusive',
  ];
  const rawCategory = (parsed.evidence_category || parsed.assessment || '') as RawVisionJson['evidence_category'];
  const evidenceCategory: RawVisionJson['evidence_category'] = validCategories.includes(rawCategory)
    ? rawCategory
    : rawClassification === 'Likely AI-Generated'
    ? 'ai_generated'
    : rawClassification === 'Likely Genuine Photograph'
    ? 'photographic'
    : 'inconclusive';

  const validLevels: VisionSignalLevel[] = ['Low', 'Medium', 'High'];
  const aiSignalLevel: VisionSignalLevel = validLevels.includes(
    parsed.ai_signal_level as VisionSignalLevel
  )
    ? (parsed.ai_signal_level as VisionSignalLevel)
    : evidenceCategory === 'ai_generated'
    ? 'High'
    : 'Low';

  const rawConfidence = (parsed.confidence ||
    (parsed.confidence_level === 'Moderate' ? 'Medium' : parsed.confidence_level) ||
    'Low') as VisionSignalLevel;
  let confidence: VisionSignalLevel = validLevels.includes(rawConfidence) ? rawConfidence : 'Low';

  const visualIndicators = sanitizeIndicatorList(parsed.visual_indicators, 6);
  const genuineIndicators = sanitizeIndicatorList(parsed.genuine_indicators, 6);

  // Conservative reconciliation so contradictory or unsubstantiated AI labels route safely to Manual Review Required
  let assessment: OpenAIAssessmentCategory;
  let imageClassification: StructuredImageClassification;

  if (evidenceCategory === 'edited') {
    assessment = 'edited';
    imageClassification = 'Uncertain – Manual Review Required';
  } else if (
    rawClassification === 'Likely AI-Generated' &&
    (evidenceCategory === 'ai_generated' || evidenceCategory === 'inconclusive') &&
    aiSignalLevel !== 'Low' &&
    visualIndicators.length > 0
  ) {
    assessment = 'ai_generated';
    imageClassification = 'Likely AI-Generated';
  } else if (
    rawClassification === 'Likely Genuine Photograph' &&
    evidenceCategory === 'photographic' &&
    aiSignalLevel !== 'High'
  ) {
    assessment = 'photographic';
    imageClassification = 'Likely Genuine Photograph';
  } else {
    assessment = 'inconclusive';
    imageClassification = 'Uncertain – Manual Review Required';
    if (confidence === 'High') {
      confidence = 'Low';
    }
  }

  const assessmentLabel =
    assessment === 'photographic'
      ? 'Likely Genuine Photograph'
      : assessmentCategoryToLabel(assessment);

  const explanation =
    typeof parsed.explanation === 'string' && parsed.explanation.trim()
      ? parsed.explanation.trim()
      : 'Visual inspection completed, but no detailed explanation was returned.';

  const observations: string[] = [];
  for (const clue of visualIndicators) {
    observations.push(`[Suspicious Visual Clue] ${clue}`);
  }
  for (const clue of genuineIndicators) {
    observations.push(`[Photographic Clue] ${clue}`);
  }
  if (observations.length === 0 && Array.isArray(parsed.observations)) {
    for (const item of parsed.observations) {
      const s = String(item || '').trim();
      if (s) observations.push(s);
    }
  }

  const confidenceLevel: 'Low' | 'Moderate' | 'High' =
    confidence === 'Medium' ? 'Moderate' : confidence;

  const confidenceDescription = `${confidenceLevel} — Qualitative visual confidence (AI Signal Level: ${aiSignalLevel}). Heuristic visual inspection based only on visible evidence.`;

  const modelLimitations =
    typeof parsed.limitations === 'string' && parsed.limitations.trim()
      ? parsed.limitations.trim()
      : '';
  const limitations =
    modelLimitations.toLowerCase().includes('not a') &&
    modelLimitations.toLowerCase().includes('forensic')
      ? modelLimitations
      : modelLimitations
      ? `${modelLimitations} ${NON_FORENSIC_LIMITATION_NOTICE}`
      : NON_FORENSIC_LIMITATION_NOTICE;

  const analysis: OpenAIImageAnalysis = {
    provider,
    model,
    available: true,
    status: 'ready',
    assessment,
    assessment_label: assessmentLabel,
    image_classification: imageClassification,
    ai_signal_level: aiSignalLevel,
    visual_indicators: visualIndicators,
    genuine_indicators: genuineIndicators,
    confidence,
    explanation,
    observations: observations.slice(0, 8),
    confidence_level: confidenceLevel,
    confidence_description: confidenceDescription,
    limitations,
    fallback_from: fallbackFrom || null,
    error_message: null,
  };

  const combinedAssessment = mapAssessmentToCombined(assessment);
  const labelName = providerDisplayName(provider);
  const fallbackNote = fallbackFrom ? ` (automatic fallback after ${fallbackFrom})` : '';

  return {
    image_path: imagePath,
    openai: analysis,
    combined: {
      combined_assessment: combinedAssessment,
      combined_confidence: null, // Qualitative confidence only — avoids fabricated forensic percentages
      decision_rule_notes: `${labelName} (${model})${fallbackNote}: ${imageClassification} | AI Signal: ${aiSignalLevel} | Confidence: ${confidence}. ${explanation} ${NON_FORENSIC_LIMITATION_NOTICE}`,
      model_status_message: `${labelName} (${model}) · ${imageClassification}`,
    },
  };
}

async function runOpenAIVisionCall(
  imagePath: string,
  buffer: Buffer,
  detectedMime: string
): Promise<ImageDetectionPayload> {
  const model = getConfiguredOpenAIModel();
  let dataUrl: string | null = `data:${detectedMime};base64,${buffer.toString('base64')}`;
  const startedAt = Date.now();

  console.info(
    `[TrustLens AI][OpenAI Vision] Analyzing image (${detectedMime}, ${(buffer.length / 1024).toFixed(1)} KB) using model=${model}`
  );

  try {
    const client = getSharedOpenAIClient();

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: SYSTEM_VISION_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text: USER_VISION_PROMPT },
          {
            type: 'image_url',
            image_url: {
              url: dataUrl,
              detail: 'high',
            },
          },
        ],
      },
    ];
    dataUrl = null;

    let completion: OpenAI.Chat.Completions.ChatCompletion;
    try {
      completion = await client.chat.completions.create({
        model,
        temperature: 0.1,
        max_tokens: 950,
        response_format: {
          type: 'json_schema',
          json_schema: OPENAI_RESPONSE_SCHEMA,
        },
        messages,
      });
    } catch (schemaErr: unknown) {
      const schemaMsg = sanitizeProviderError(schemaErr, 'OpenAI schema error');
      if (/json_schema|response_format/i.test(schemaMsg)) {
        console.warn(
          `[TrustLens AI][OpenAI Vision] Model ${model} rejected json_schema; falling back to json_object.`
        );
        completion = await client.chat.completions.create({
          model,
          temperature: 0.1,
          max_tokens: 950,
          response_format: { type: 'json_object' },
          messages,
        });
      } else {
        throw schemaErr;
      }
    }

    const content = completion.choices?.[0]?.message?.content;
    if (!content) {
      console.warn(`[TrustLens AI][OpenAI Vision] Empty response content from model=${model}`);
      return buildUnavailablePayload(
        imagePath,
        'api_error',
        'OpenAI Vision returned an empty response. Claim routed to manual administrator review.',
        'OpenAI Vision Empty Response',
        'OpenAI Vision returned an empty response.',
        'openai',
        model
      );
    }

    const payload = parseStructuredVisionResponse(content, 'openai', model, imagePath, null);
    console.info(
      `[TrustLens AI][OpenAI Vision] Success in ${Date.now() - startedAt}ms | category=${payload.openai.assessment} | combined="${payload.combined.combined_assessment}" | confidence=${payload.openai.confidence_level}`
    );
    return payload;
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : undefined;
    const errCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    const safeMsg = sanitizeProviderError(err, 'OpenAI API request failed');
    const isQuotaOrBilling =
      statusCode === 429 ||
      /credit_balance_exhausted|rate_limit|insufficient_quota|too many requests|quota|no credits/i.test(
        `${errCode} ${safeMsg}`
      );
    const hasGeminiFallback = isGeminiConfigured();

    // Avoid emitting stderr console.error when Gemini Vision fallback is ready to handle the image cleanly
    if (hasGeminiFallback) {
      console.info(
        `[TrustLens AI][OpenAI Vision] Provider unavailable (status=${statusCode ?? 'unknown'}, code=${errCode || 'none'}); handing off to Gemini Vision fallback.`
      );
    } else {
      console.warn(
        `[TrustLens AI][OpenAI Vision] API error (status=${statusCode ?? 'unknown'}, code=${errCode || 'none'}): ${safeMsg}`
      );
    }

    if (isQuotaOrBilling) {
      const isNoCredits = /credit_balance_exhausted|insufficient_quota|no credits/i.test(
        `${errCode} ${safeMsg}`
      );
      return buildUnavailablePayload(
        imagePath,
        'rate_limited',
        isNoCredits
          ? 'OpenAI API account has no remaining billing credits while analyzing this image.'
          : 'OpenAI API rate limit or quota was reached while analyzing this image.',
        isNoCredits ? 'OpenAI Billing Credits Exhausted' : 'OpenAI Rate Limited',
        safeMsg,
        'openai',
        model
      );
    }

    if (statusCode === 401 || /invalid_api_key|incorrect api key/i.test(`${errCode} ${safeMsg}`)) {
      return buildUnavailablePayload(
        imagePath,
        'api_error',
        'OpenAI API authentication failed. Please verify OPENAI_API_KEY in backend environment secrets.',
        'OpenAI Authentication Error',
        'Invalid or unauthorized OPENAI_API_KEY.',
        'openai',
        model
      );
    }

    if (statusCode === 400 && /unsupported image|invalid image|image/i.test(safeMsg)) {
      return buildUnavailablePayload(
        imagePath,
        'unsupported_format',
        'OpenAI Vision could not process this image format or encoding.',
        'Unsupported Image Format',
        safeMsg,
        'openai',
        model
      );
    }

    return buildUnavailablePayload(
      imagePath,
      'api_error',
      `OpenAI Vision API request failed (${statusCode ? `HTTP ${statusCode}` : 'network/service error'}).`,
      'OpenAI Vision API Error',
      safeMsg,
      'openai',
      model
    );
  }
}

function isTransientGeminiError(result: ImageDetectionPayload): boolean {
  if (result.openai.available) return false;
  if (
    result.combined.model_status_message === 'Gemini Authentication Error' ||
    result.combined.model_status_message === 'Gemini Model Not Found'
  ) {
    return false;
  }
  return (
    result.openai.status === 'api_error' &&
    /timed out|503|500|502|504|UNAVAILABLE|INTERNAL|high demand|overloaded|fetch failed|ECONNRESET|socket hang up/i.test(
      result.openai.error_message || ''
    )
  );
}

async function sleepWithJitter(baseMs: number): Promise<void> {
  const jitter = Math.floor(Math.random() * 400);
  await new Promise((resolve) => setTimeout(resolve, baseMs + jitter));
}

async function runGeminiVisionSingleModel(
  imagePath: string,
  buffer: Buffer,
  detectedMime: string,
  model: string,
  fallbackFrom?: string | null
): Promise<ImageDetectionPayload> {
  const startedAt = Date.now();

  console.info(
    `[TrustLens AI][Gemini Vision] Analyzing image (${detectedMime}, ${(buffer.length / 1024).toFixed(1)} KB) using model=${model}${fallbackFrom ? ` [fallback from ${fallbackFrom}]` : ''}`
  );

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    const ai = getSharedGeminiClient();

    let imagePart: { inlineData: { mimeType: string; data: string } } | null = {
      inlineData: {
        mimeType: detectedMime,
        data: buffer.toString('base64'),
      },
    };
    const textPart = {
      text: USER_VISION_PROMPT,
    };

    const configObj: {
      systemInstruction: string;
      thinkingConfig?: { thinkingLevel: ThinkingLevel };
      responseMimeType: string;
      responseSchema: Record<string, unknown>;
    } = {
      systemInstruction: SYSTEM_VISION_PROMPT,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        required: [
          'image_classification',
          'evidence_category',
          'ai_signal_level',
          'visual_indicators',
          'genuine_indicators',
          'explanation',
          'confidence',
          'limitations',
        ],
        properties: {
          image_classification: {
            type: Type.STRING,
            enum: [
              'Likely AI-Generated',
              'Likely Genuine Photograph',
              'Uncertain – Manual Review Required',
            ],
            description: 'Top-level advisory visual classification.',
          },
          evidence_category: {
            type: Type.STRING,
            enum: ['ai_generated', 'photographic', 'edited', 'inconclusive'],
            description:
              'Distinguishes AI-generated images, genuine photographs, edited/composited photos, and insufficient evidence.',
          },
          ai_signal_level: {
            type: Type.STRING,
            enum: ['Low', 'Medium', 'High'],
            description: 'Strength of observed synthetic/AI-generation visual cues.',
          },
          visual_indicators: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              'Concrete suspicious visual clues actually observed across texture, lighting, geometry, fine artifacts, or consistency. Empty if none.',
          },
          genuine_indicators: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              'Concrete genuine photographic characteristics actually observed. Empty if unclear.',
          },
          explanation: {
            type: Type.STRING,
            description:
              'Short 2-3 sentence explanation based only on visible evidence without claiming forensic proof.',
          },
          confidence: {
            type: Type.STRING,
            enum: ['Low', 'Medium', 'High'],
            description: 'Qualitative confidence level ("Low", "Medium", or "High").',
          },
          limitations: {
            type: Type.STRING,
            description:
              'Specific limitations from compression, resolution, lighting, or ambiguity plus non-forensic disclaimer.',
          },
        },
      },
    };

    if (model === 'gemini-3.1-flash-lite' || model === 'gemini-4-hydrogen') {
      configObj.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }

    const generatePromise = ai.models.generateContent({
      model,
      contents: { parts: [imagePart, textPart] },
      config: configObj,
    });
    imagePart = null;

    const timeoutMs =
      model === getConfiguredGeminiModel() ? GEMINI_PRIMARY_TIMEOUT_MS : GEMINI_FALLBACK_TIMEOUT_MS;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutHandle = setTimeout(
        () => reject(new Error(`Gemini Vision timed out after ${timeoutMs / 1000}s.`)),
        timeoutMs
      );
    });

    const response = await Promise.race([generatePromise, timeoutPromise]);
    const text = response.text;

    if (!text || !text.trim()) {
      console.warn(`[TrustLens AI][Gemini Vision] Empty response text from model=${model}`);
      return buildUnavailablePayload(
        imagePath,
        'api_error',
        'Gemini Vision returned an empty response. Claim routed to manual administrator review.',
        'Gemini Vision Empty Response',
        'Gemini Vision returned an empty response.',
        'gemini',
        model
      );
    }

    const payload = parseStructuredVisionResponse(text, 'gemini', model, imagePath, fallbackFrom);
    console.info(
      `[TrustLens AI][Gemini Vision] Success (${model}) in ${Date.now() - startedAt}ms | category=${payload.openai.assessment} | combined="${payload.combined.combined_assessment}" | confidence=${payload.openai.confidence_level}`
    );
    return payload;
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : undefined;
    const safeMsg = sanitizeProviderError(err, 'Gemini API request failed');
    const canRetrySecondary =
      model !== getSecondaryGeminiModel(model) &&
      statusCode !== 401 &&
      statusCode !== 403;
    if (canRetrySecondary) {
      console.info(
        `[TrustLens AI][Gemini Vision] Model ${model} returned status=${statusCode ?? 'unknown'}; checking fallback/retry.`
      );
    } else {
      console.warn(
        `[TrustLens AI][Gemini Vision] API warning (model=${model}, status=${statusCode ?? 'unknown'}): ${safeMsg}`
      );
    }

    if (
      statusCode === 429 ||
      /RESOURCE_EXHAUSTED|rate.?limit|quota|too many requests/i.test(safeMsg)
    ) {
      return buildUnavailablePayload(
        imagePath,
        'rate_limited',
        'Gemini API quota or rate limit was reached while analyzing this image. Your upload was saved and routed to manual review; an administrator can retry once quota is available or select a billing-enabled API key in Settings > Secrets.',
        'Gemini Rate Limited',
        safeMsg,
        'gemini',
        model
      );
    }

    if (
      statusCode === 401 ||
      statusCode === 403 ||
      /API_KEY_INVALID|PERMISSION_DENIED|invalid api key|unauthorized/i.test(safeMsg)
    ) {
      return buildUnavailablePayload(
        imagePath,
        'api_error',
        'Gemini API authentication failed. Please verify GEMINI_API_KEY in Settings > Secrets. Claim routed to manual administrator review.',
        'Gemini Authentication Error',
        safeMsg,
        'gemini',
        model
      );
    }

    if (statusCode === 404 || /NOT_FOUND|not found/i.test(safeMsg)) {
      return buildUnavailablePayload(
        imagePath,
        'api_error',
        `Gemini Vision model "${model}" was not found. Claim routed to manual administrator review.`,
        'Gemini Model Not Found',
        safeMsg,
        'gemini',
        model
      );
    }

    return buildUnavailablePayload(
      imagePath,
      'api_error',
      `Gemini Vision API request failed (${statusCode ? `HTTP ${statusCode}` : 'service/network error'}). Claim was saved and routed to manual administrator review.`,
      'Gemini Vision API Error',
      safeMsg,
      'gemini',
      model
    );
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

async function runGeminiVisionCall(
  imagePath: string,
  buffer: Buffer,
  detectedMime: string,
  fallbackFrom?: string | null,
  preferredModel?: string
): Promise<ImageDetectionPayload> {
  const configuredPrimary = getConfiguredGeminiModel();
  const primaryModel = preferredModel || configuredPrimary;
  const secondaryModel = getSecondaryGeminiModel(primaryModel);

  // If primary model recently hit quota (429), start with secondary model
  const startWithSecondary = !preferredModel && Date.now() < geminiPrimaryCooldownUntil;
  const firstModel = startWithSecondary ? secondaryModel : primaryModel;
  const alternateModel = startWithSecondary ? primaryModel : secondaryModel;
  const initialFallbackLabel = startWithSecondary
    ? fallbackFrom || geminiPrimaryCooldownReason || `Gemini ${primaryModel} (Unavailable)`
    : fallbackFrom;

  let result = await runGeminiVisionSingleModel(
    imagePath,
    buffer,
    detectedMime,
    firstModel,
    initialFallbackLabel
  );
  if (result.openai.available) return result;

  // Do not retry on hard authentication errors (401/403)
  if (result.combined.model_status_message === 'Gemini Authentication Error') {
    return result;
  }

  // If primary model hit quota (429) or missing model (404), pause primary for 5 minutes and switch to alternate
  const isQuotaOrMissing =
    result.openai.status === 'rate_limited' ||
    result.combined.model_status_message === 'Gemini Model Not Found';
  if (isQuotaOrMissing && firstModel === primaryModel) {
    const reasonTag =
      result.openai.status === 'rate_limited'
        ? `Gemini ${primaryModel} (Quota Reached)`
        : `Gemini ${primaryModel} (Temporarily Unavailable)`;
    geminiPrimaryCooldownUntil = Date.now() + GEMINI_PRIMARY_COOLDOWN_MS;
    geminiPrimaryCooldownReason = reasonTag;
  }

  // Multi-step exponential backoff across primary and secondary Gemini models to survive temporary 503 demand spikes
  const retryPlan: Array<{ model: string; delayMs: number }> = [
    { model: firstModel, delayMs: GEMINI_TRANSIENT_BACKOFF_STEPS_MS[0] },
    { model: alternateModel, delayMs: GEMINI_TRANSIENT_BACKOFF_STEPS_MS[1] },
    { model: firstModel, delayMs: GEMINI_TRANSIENT_BACKOFF_STEPS_MS[2] },
  ];

  // If the first model failed due to quota (429) or 404 rather than transient 503, immediately try the alternate model first
  if (isQuotaOrMissing && firstModel !== alternateModel) {
    const reasonTag =
      result.openai.status === 'rate_limited'
        ? `Gemini ${firstModel} (Quota Reached)`
        : `Gemini ${firstModel} (Temporarily Unavailable)`;
    console.info(
      `[TrustLens AI][Gemini Vision] Routing this image to alternate model ${alternateModel} (${reasonTag}).`
    );
    result = await runGeminiVisionSingleModel(
      imagePath,
      buffer,
      detectedMime,
      alternateModel,
      fallbackFrom || reasonTag
    );
    if (result.openai.available) return result;
    if (isTransientGeminiError(result)) {
      await sleepWithJitter(GEMINI_TRANSIENT_BACKOFF_STEPS_MS[1]);
      const retryAlt = await runGeminiVisionSingleModel(
        imagePath,
        buffer,
        detectedMime,
        alternateModel,
        fallbackFrom || reasonTag
      );
      if (retryAlt.openai.available) return retryAlt;
      return retryAlt;
    }
    return result;
  }

  for (let step = 0; step < retryPlan.length; step++) {
    if (!isTransientGeminiError(result)) {
      break;
    }
    const { model: nextModel, delayMs } = retryPlan[step];
    const nextFallbackLabel =
      nextModel !== firstModel
        ? fallbackFrom || `Gemini ${firstModel} (High Demand 503)`
        : initialFallbackLabel;
    console.info(
      `[TrustLens AI][Gemini Vision] Transient 503/timeout on Gemini; retry #${step + 1}/${retryPlan.length} with ${nextModel} after ~${delayMs}ms.`
    );
    await sleepWithJitter(delayMs);
    result = await runGeminiVisionSingleModel(
      imagePath,
      buffer,
      detectedMime,
      nextModel,
      nextFallbackLabel
    );
    if (result.openai.available) {
      return result;
    }
  }

  return result;
}

interface DetectionOptions {
  skipDetectra?: boolean;
  skipOpenAI?: boolean;
  fallbackFromLabel?: string | null;
  preferredGeminiModel?: string;
}

function combineIndependentDualVisionResults(
  imagePath: string,
  openaiPayload: ImageDetectionPayload,
  geminiPayload: ImageDetectionPayload
): ImageDetectionPayload {
  const oa = openaiPayload.openai;
  const gm = geminiPayload.openai;
  const providerResults = {
    openai: buildProviderComparisonSummary(oa),
    gemini: buildProviderComparisonSummary(gm),
  };

  if (!gm.available) {
    return {
      ...openaiPayload,
      openai: {
        ...oa,
        provider_results: providerResults,
      },
      combined: {
        ...openaiPayload.combined,
        decision_rule_notes: `${openaiPayload.combined.decision_rule_notes} Independent Gemini Vision check was unavailable (${geminiPayload.combined.model_status_message}).`,
      },
    };
  }

  const oaClass = oa.image_classification || 'Uncertain – Manual Review Required';
  const gmClass = gm.image_classification || 'Uncertain – Manual Review Required';
  const agreed = oa.assessment === gm.assessment && oaClass === gmClass;

  if (agreed) {
    return {
      ...openaiPayload,
      openai: {
        ...oa,
        provider_results: providerResults,
      },
      combined: {
        ...openaiPayload.combined,
        decision_rule_notes: `Both OpenAI Vision (${oa.model}) and Gemini Vision (${gm.model}) independently assessed ${oaClass}. OpenAI: ${oa.explanation} | Gemini: ${gm.explanation} ${NON_FORENSIC_LIMITATION_NOTICE}`,
        model_status_message: `OpenAI & Gemini Concur · ${oaClass}`,
      },
    };
  }

  const mergedObservations = [
    `[OpenAI Vision (${oa.model}): ${oaClass} · AI Signal ${oa.ai_signal_level || 'Low'}] ${oa.explanation}`,
    `[Gemini Vision (${gm.model}): ${gmClass} · AI Signal ${gm.ai_signal_level || 'Low'}] ${gm.explanation}`,
    ...oa.observations.slice(0, 3),
    ...gm.observations.slice(0, 3),
  ].slice(0, 8);

  const mergedVisualIndicators = sanitizeIndicatorList(
    [...(oa.visual_indicators || []), ...(gm.visual_indicators || [])],
    6
  );
  const mergedGenuineIndicators = sanitizeIndicatorList(
    [...(oa.genuine_indicators || []), ...(gm.genuine_indicators || [])],
    6
  );

  const disagreementExplanation = `Independent visual inspections disagreed: OpenAI Vision (${oa.model}) returned "${oaClass}", whereas Gemini Vision (${gm.model}) returned "${gmClass}". Routed to Uncertain – Manual Review Required for human verification.`;

  return {
    image_path: imagePath,
    openai: {
      ...oa,
      assessment: 'inconclusive',
      assessment_label: 'Uncertain – Manual Review Required',
      image_classification: 'Uncertain – Manual Review Required',
      ai_signal_level:
        oa.ai_signal_level === 'High' || gm.ai_signal_level === 'High'
          ? 'Medium'
          : oa.ai_signal_level || gm.ai_signal_level || 'Low',
      confidence: 'Low',
      visual_indicators: mergedVisualIndicators,
      genuine_indicators: mergedGenuineIndicators,
      explanation: disagreementExplanation,
      observations: mergedObservations,
      confidence_level: 'Low',
      confidence_description:
        'Low — Independent OpenAI Vision and Gemini Vision assessments disagreed; human review is required.',
      limitations: `${oa.limitations} Provider disagreement indicates visual ambiguity.`,
      provider_results: providerResults,
    },
    combined: {
      combined_assessment: 'Uncertain – Manual Review Required',
      combined_confidence: null,
      decision_rule_notes: `${disagreementExplanation} ${NON_FORENSIC_LIMITATION_NOTICE}`,
      model_status_message: `OpenAI (${oaClass}) vs Gemini (${gmClass}) · Manual Review`,
    },
  };
}

/**
 * Analyzes an uploaded product return image on the server:
 * 1. Detectra v3 (local ONNX ViT classifier) is ALWAYS the primary default engine.
 * 2. OpenAI Vision / Gemini Vision APIs act strictly as secondary fallback ONLY when
 *    Detectra v3 fails or is unavailable.
 * 3. If both Detectra v3 and Vision API fallback fail/are unavailable, returns
 *    'Detection Unavailable' with combined_confidence = null (never fabricates scores).
 */
export async function runImageDetection(
  imagePath: string,
  mimeTypeHint?: string,
  options?: DetectionOptions
): Promise<ImageDetectionPayload> {
  return enqueueGlobalVerification(`verify:${path.basename(imagePath || 'image')}`, () =>
    runImageDetectionCore(imagePath, mimeTypeHint, options)
  );
}

export async function runImageDetectionCore(
  imagePath: string,
  mimeTypeHint?: string,
  options?: DetectionOptions
): Promise<ImageDetectionPayload> {
  syncOpenAIKeyCooldownState();
  const openaiConfigured = isOpenAIConfigured();
  const geminiConfigured = isGeminiConfigured();

  // 1. Validate local/temp image file via header inspection (without buffering full file into JS heap)
  if (!imagePath || !fs.existsSync(imagePath)) {
    return buildUnavailablePayload(
      imagePath || '',
      'api_error',
      'Uploaded image file could not be read on the server for verification. Claim routed to manual administrator review.',
      'Image File Unreadable'
    );
  }

  let sizeBytes = 0;
  let detectedMime: string | null = null;
  try {
    const headerInfo = detectMimeTypeFromFileHeader(imagePath, mimeTypeHint);
    sizeBytes = headerInfo.sizeBytes;
    detectedMime = headerInfo.detectedMime;
  } catch {
    return buildUnavailablePayload(
      imagePath,
      'api_error',
      'Unable to read uploaded image bytes for verification. Claim routed to manual administrator review.',
      'Image Read Error'
    );
  }

  if (sizeBytes === 0) {
    return buildUnavailablePayload(
      imagePath,
      'unsupported_format',
      'Uploaded image file is empty and cannot be analyzed.',
      'Unsupported Image Format'
    );
  }

  if (sizeBytes > MAX_VISION_IMAGE_BYTES) {
    return buildUnavailablePayload(
      imagePath,
      'unsupported_format',
      'Uploaded image exceeds the 20 MB analysis size limit. Claim routed to manual administrator review.',
      'Image Exceeds Size Limit'
    );
  }

  if (!detectedMime || !SUPPORTED_VISION_MIME_TYPES.has(detectedMime)) {
    return buildUnavailablePayload(
      imagePath,
      'unsupported_format',
      `Unsupported image format (${detectedMime || 'unknown'}) for detection. Supported formats: JPEG, PNG, WEBP, and GIF.`,
      'Unsupported Image Format'
    );
  }

  // 2. PRIMARY DEFAULT ENGINE: Detectra v3 (local ONNX inference streamed from disk)
  let detectraFailureNote: string | null = null;
  if (!options?.skipDetectra) {
    const detRes = await runDetectraBackendInference(imagePath);
    if (detRes.available) {
      logMemoryUsage(`detectra:done:${path.basename(imagePath)}`);
      return buildDetectraPayload(imagePath, detRes);
    }
    detectraFailureNote = detRes.errorMessage || 'Detectra v3 model unavailable';
    console.warn(
      `[TrustLens AI][Fallback] Detectra v3 failed (${detectraFailureNote}); checking secondary Vision API fallback.`
    );
  }

  // 3. SECONDARY FALLBACK: OpenAI Vision / Gemini Vision ONLY when Detectra v3 fails/is unavailable
  const fallbackOriginLabel =
    options?.fallbackFromLabel ||
    (detectraFailureNote ? `Detectra v3 (${detectraFailureNote})` : 'Detectra v3 (Unavailable)');

  if (!openaiConfigured && !geminiConfigured) {
    return buildUnavailablePayload(
      imagePath,
      'api_error',
      `Primary engine Detectra v3 failed (${detectraFailureNote || 'unavailable'}) and no secondary Vision API key (OPENAI_API_KEY / GEMINI_API_KEY) is configured. Claim routed to manual administrator review.`,
      'Detection Unavailable',
      detectraFailureNote || 'Detectra v3 unavailable and no Vision fallback configured.',
      'detectra',
      DETECTRA_BACKEND_MODEL_NAME
    );
  }

  const headroom = checkMemoryHeadroom(CRITICAL_MEMORY_LIMIT_MB);
  if (!headroom.ok) {
    logMemoryUsage('vision-fallback:low-headroom-skip', true);
    return buildUnavailablePayload(
      imagePath,
      'api_error',
      `Primary engine unavailable and server memory is near its 512 MB limit (${headroom.snapshot.rssMB} MB RSS). Claim was saved safely and routed to manual administrator review.`,
      'Detection Unavailable',
      `Skipped Vision fallback due to memory pressure (${headroom.snapshot.rssMB} MB / ${headroom.limitMb} MB).`,
      'detectra',
      DETECTRA_BACKEND_MODEL_NAME
    );
  }

  let fallbackBuffer: Buffer | null = null;
  let fallbackMime = detectedMime;
  try {
    const prepared = await prepareCompressedVisionFallbackBuffer(imagePath, detectedMime);
    fallbackBuffer = prepared.buffer;
    fallbackMime = prepared.mimeType;
  } catch {
    return buildUnavailablePayload(
      imagePath,
      'api_error',
      'Unable to prepare uploaded image for secondary Vision API fallback. Claim routed to manual administrator review.',
      'Image Read Error'
    );
  }

  try {
    const openaiInCooldown = geminiConfigured && Date.now() < openaiCooldownUntil;
    if (openaiConfigured && !options?.skipOpenAI && !openaiInCooldown) {
      const openaiResult = await runOpenAIVisionCall(imagePath, fallbackBuffer, fallbackMime);
      if (openaiResult.openai.available) {
        openaiResult.openai.fallback_from = openaiResult.openai.fallback_from || fallbackOriginLabel;
        openaiResult.openai.engine_name = 'OpenAI Vision';
        if (geminiConfigured) {
          const geminiResult = await runGeminiVisionCall(
            imagePath,
            fallbackBuffer,
            fallbackMime,
            fallbackOriginLabel,
            options?.preferredGeminiModel
          );
          return combineIndependentDualVisionResults(imagePath, openaiResult, geminiResult);
        }
        return {
          ...openaiResult,
          openai: {
            ...openaiResult.openai,
            provider_results: {
              openai: buildProviderComparisonSummary(openaiResult.openai),
              gemini: null,
            },
          },
        };
      }

      if (geminiConfigured && openaiResult.openai.status !== 'unsupported_format') {
        const reasonLabel = `${fallbackOriginLabel} -> OpenAI Vision (${openaiResult.combined.model_status_message})`;
        if (
          openaiResult.openai.status === 'rate_limited' ||
          openaiResult.combined.model_status_message === 'OpenAI Authentication Error'
        ) {
          const isBillingExhausted =
            openaiResult.combined.model_status_message === 'OpenAI Billing Credits Exhausted' ||
            /credit_balance_exhausted|insufficient_quota|no credits/i.test(
              openaiResult.openai.error_message || ''
            );
          openaiCooldownUntil =
            Date.now() + (isBillingExhausted ? OPENAI_BILLING_COOLDOWN_MS : OPENAI_COOLDOWN_MS);
          openaiCooldownReason = reasonLabel;
          openaiCooldownDetail = openaiResult.combined.model_status_message;
          persistOpenAICooldownState(getConfiguredOpenAIKey());
        }
        console.info(
          `[TrustLens AI][Fallback] ${reasonLabel}; routing to Gemini Vision (${getConfiguredGeminiModel()}).`
        );
        const geminiResult = await runGeminiVisionCall(
          imagePath,
          fallbackBuffer,
          fallbackMime,
          reasonLabel
        );
        const comparison = {
          openai: buildProviderComparisonSummary(openaiResult.openai),
          gemini: buildProviderComparisonSummary(geminiResult.openai),
        };
        if (geminiResult.openai.available) {
          geminiResult.openai.engine_name = 'Gemini Vision';
          return {
            ...geminiResult,
            openai: {
              ...geminiResult.openai,
              provider_results: comparison,
            },
          };
        }

        console.warn(
          `[TrustLens AI][Detection] Detectra v3, OpenAI (${openaiResult.combined.model_status_message}), and Gemini (${geminiResult.combined.model_status_message}) all unavailable; routing image to manual administrator review.`
        );
        const unavailable = buildUnavailablePayload(
          imagePath,
          geminiResult.openai.status === 'ready' ? 'api_error' : geminiResult.openai.status,
          `Detectra v3 failed (${detectraFailureNote || 'unavailable'}) and secondary Vision API fallbacks encountered errors. Claim saved and routed to manual administrator review.`,
          'Detection Unavailable',
          `Detectra: ${detectraFailureNote || 'failed'} | OpenAI: ${openaiResult.openai.error_message || openaiResult.openai.explanation} | Gemini: ${geminiResult.openai.error_message || geminiResult.openai.explanation}`,
          'gemini',
          getConfiguredGeminiModel()
        );
        unavailable.openai.provider_results = comparison;
        return unavailable;
      }

      return {
        ...openaiResult,
        openai: {
          ...openaiResult.openai,
          provider_results: {
            openai: buildProviderComparisonSummary(openaiResult.openai),
            gemini: null,
          },
        },
      };
    }

    if (geminiConfigured) {
      const geminiResult = await runGeminiVisionCall(
        imagePath,
        fallbackBuffer,
        fallbackMime,
        fallbackOriginLabel,
        options?.preferredGeminiModel
      );
      if (geminiResult.openai.available) {
        geminiResult.openai.engine_name = 'Gemini Vision';
      }
      const openaiStatusSummary: ProviderComparisonResult | null = openaiInCooldown
        ? {
            provider: 'openai',
            model: getConfiguredOpenAIModel(),
            available: false,
            status: 'rate_limited',
            image_classification: 'Detection Unavailable',
            assessment: 'unavailable',
            ai_signal_level: null,
            confidence: null,
            visual_indicators: [],
            genuine_indicators: [],
            explanation: `OpenAI Vision paused (${openaiCooldownDetail || 'billing/quota limit reached'}).`,
            limitations: NON_FORENSIC_LIMITATION_NOTICE,
            error_message: openaiCooldownDetail || 'OpenAI Billing Credits Exhausted',
          }
        : null;

      return {
        ...geminiResult,
        openai: {
          ...geminiResult.openai,
          provider_results: {
            openai: openaiStatusSummary,
            gemini: buildProviderComparisonSummary(geminiResult.openai),
          },
        },
      };
    }

    return buildUnavailablePayload(
      imagePath,
      'not_configured',
      'Detectra v3 and Vision API fallback providers are unavailable. Claim routed to manual administrator review.',
      'Detection Unavailable'
    );
  } finally {
    fallbackBuffer = null;
    tryReclaimMemory();
    logMemoryUsage(`vision-fallback:done:${path.basename(imagePath)}`);
  }
}

export const openAIVisionProvider: ImageDetectorProvider = {
  id: 'openai_vision',
  name: 'OpenAI Vision Heuristic Inspector',
  kind: 'vision_heuristic',
  isConfigured: () => isOpenAIConfigured(),
  analyzeImage: (imagePath: string, mimeTypeHint?: string) =>
    runImageDetection(imagePath, mimeTypeHint, { skipDetectra: true }),
};

export const geminiVisionProvider: ImageDetectorProvider = {
  id: 'gemini_vision',
  name: 'Gemini Vision Heuristic Inspector',
  kind: 'vision_heuristic',
  isConfigured: () => isGeminiConfigured(),
  analyzeImage: (imagePath: string, mimeTypeHint?: string) =>
    runImageDetection(imagePath, mimeTypeHint, { skipDetectra: true, skipOpenAI: true }),
};

export async function runBatchImageDetection(
  items: Array<{ imagePath: string; mimeTypeHint?: string }>
): Promise<ImageDetectionPayload[]> {
  if (items.length === 0) return [];
  const results: ImageDetectionPayload[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const res = await runImageDetection(item.imagePath, item.mimeTypeHint);
    results.push(res);
    // Gentle pacing only if external Vision API fallback was invoked on multi-image claims
    if (
      i < items.length - 1 &&
      res.openai.provider !== 'detectra' &&
      GEMINI_BATCH_INTER_IMAGE_DELAY_MS > 0
    ) {
      await new Promise((resolve) => setTimeout(resolve, GEMINI_BATCH_INTER_IMAGE_DELAY_MS));
    }
  }
  return results;
}

/**
 * Serializes structured detection analysis into the existing ai_detection_results text column
 * so no database schema migration is required.
 */
export function serializeOpenAIAnalysis(analysis: OpenAIImageAnalysis): string {
  return JSON.stringify(analysis);
}

/**
 * Reconstructs structured analysis from an existing ai_detection_results row,
 * supporting Detectra v3, OpenAI Vision, and Gemini Vision records seamlessly.
 */
export function parseOpenAIAnalysisFromRow(
  row?: Record<string, unknown> | null
): OpenAIImageAnalysis | null {
  if (!row) return null;

  const rawText = typeof row.smaug_explanation === 'string' ? row.smaug_explanation.trim() : '';
  if (rawText.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawText) as Partial<OpenAIImageAnalysis>;
      if (
        parsed &&
        (parsed.provider === 'detectra' ||
          parsed.provider === 'openai' ||
          parsed.provider === 'gemini')
      ) {
        const provider: VisionProviderName = parsed.provider;
        const defaultModel =
          provider === 'detectra'
            ? DETECTRA_BACKEND_MODEL_NAME
            : provider === 'gemini'
            ? getConfiguredGeminiModel()
            : getConfiguredOpenAIModel();
        return {
          provider,
          engine_name: parsed.engine_name ? String(parsed.engine_name) : providerDisplayName(provider),
          model: String(parsed.model || defaultModel),
          available: Boolean(parsed.available),
          status:
            (parsed.status as OpenAIReadinessStatus) || (parsed.available ? 'ready' : 'api_error'),
          assessment: (parsed.assessment as OpenAIAssessmentCategory) || 'unavailable',
          assessment_label: String(parsed.assessment_label || 'Detection Unavailable'),
          image_classification: parsed.image_classification,
          ai_signal_level: parsed.ai_signal_level ?? null,
          visual_indicators: Array.isArray(parsed.visual_indicators)
            ? parsed.visual_indicators.map((v) => String(v)).filter(Boolean)
            : undefined,
          genuine_indicators: Array.isArray(parsed.genuine_indicators)
            ? parsed.genuine_indicators.map((v) => String(v)).filter(Boolean)
            : undefined,
          confidence: parsed.confidence ?? null,
          detectra_score:
            typeof parsed.detectra_score === 'number' ? parsed.detectra_score : null,
          detectra_logit:
            typeof parsed.detectra_logit === 'number' ? parsed.detectra_logit : null,
          detectra_band: parsed.detectra_band ?? null,
          inference_ms: typeof parsed.inference_ms === 'number' ? parsed.inference_ms : null,
          explanation: String(parsed.explanation || ''),
          observations: Array.isArray(parsed.observations)
            ? parsed.observations.map((o) => String(o)).filter(Boolean)
            : [],
          confidence_level:
            parsed.confidence_level === 'Low' ||
            parsed.confidence_level === 'Moderate' ||
            parsed.confidence_level === 'High'
              ? parsed.confidence_level
              : null,
          confidence_description: String(
            parsed.confidence_description || 'Detection confidence unavailable.'
          ),
          limitations: String(parsed.limitations || NON_FORENSIC_LIMITATION_NOTICE),
          fallback_from: parsed.fallback_from ? String(parsed.fallback_from) : null,
          error_message: parsed.error_message ? String(parsed.error_message) : null,
          trigger_mode:
            parsed.trigger_mode === 'truthscan_fallback' || parsed.trigger_mode === 'admin_manual'
              ? parsed.trigger_mode
              : undefined,
          reviewed_at: typeof parsed.reviewed_at === 'string' ? parsed.reviewed_at : null,
          provider_results: parsed.provider_results ?? null,
        };
      }
    } catch {
      // Fall through to legacy synthesis
    }
  }

  return {
    provider: 'detectra',
    engine_name: 'Detectra v3',
    model: DETECTRA_BACKEND_MODEL_NAME,
    available: false,
    status: 'not_configured',
    assessment: 'unavailable',
    assessment_label: 'Not Run',
    explanation:
      'Detectra v3 has not been executed for this image. It runs automatically only if TruthScan is unavailable or fails, or when triggered manually by an administrator.',
    observations: [],
    confidence_level: null,
    confidence_description: 'Not executed.',
    limitations: NON_FORENSIC_LIMITATION_NOTICE,
    fallback_from: null,
    error_message: null,
  };
}

export function describeDetectionEngineFromRows(rows: Array<Record<string, unknown>>): string {
  if (!rows || rows.length === 0) return 'Not Analyzed';
  const engines = new Set<string>();
  for (const r of rows) {
    const rawTs = typeof r.univfd_explanation === 'string' ? r.univfd_explanation.trim() : '';
    if (rawTs.startsWith('{')) {
      try {
        const tsParsed = JSON.parse(rawTs) as { engine?: string; status?: string };
        if (tsParsed?.engine === 'truthscan') {
          if (tsParsed.status === 'done') {
            engines.add('TruthScan');
          } else if (tsParsed.status === 'pending' || tsParsed.status === 'analyzing') {
            engines.add('TruthScan (Pending)');
          }
        }
      } catch {
        // ignore invalid JSON
      }
    }

    const parsed = parseOpenAIAnalysisFromRow(r);
    if (!parsed) continue;
    if (!parsed.available && parsed.assessment === 'unavailable') continue;
    if (parsed.engine_name && parsed.engine_name.trim()) {
      engines.add(parsed.engine_name.trim());
    } else if (parsed.provider === 'detectra') {
      engines.add('Detectra v3');
    } else if (parsed.provider === 'openai') {
      engines.add(`OpenAI Vision (${parsed.model})`);
    } else if (parsed.provider === 'gemini') {
      engines.add(`Gemini Vision (${parsed.model})`);
    }
  }
  if (engines.size === 0) return 'Unavailable';
  return Array.from(engines).join(' + ');
}

export function summarizeClaimAssessment(
  imageResults: ImageDetectionPayload[]
): {
  overallAssessment: CombinedAssessmentLabel;
  overallConfidence: number | null;
  nextClaimStatus: 'AI Verification Completed' | 'Manual Review Required';
} {
  if (imageResults.length === 0) {
    return {
      overallAssessment: 'Detection Unavailable',
      overallConfidence: null,
      nextClaimStatus: 'Manual Review Required',
    };
  }

  const assessments = imageResults.map((r) => r.combined.combined_assessment);
  const numericConfidences = imageResults
    .map((r) => r.combined.combined_confidence)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  if (assessments.includes('Likely AI-Generated')) {
    const aiConfidences = imageResults
      .filter((r) => r.combined.combined_assessment === 'Likely AI-Generated')
      .map((r) => r.combined.combined_confidence)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const score = aiConfidences.length > 0 ? Math.max(...aiConfidences) : null;
    return {
      overallAssessment: 'Likely AI-Generated',
      overallConfidence: score !== null ? Number(score.toFixed(4)) : null,
      nextClaimStatus: 'Manual Review Required',
    };
  }

  if (assessments.includes('Uncertain – Manual Review Required')) {
    const minScore = numericConfidences.length > 0 ? Math.min(...numericConfidences) : null;
    return {
      overallAssessment: 'Uncertain – Manual Review Required',
      overallConfidence: minScore !== null ? Number(minScore.toFixed(4)) : null,
      nextClaimStatus: 'Manual Review Required',
    };
  }

  if (assessments.every((a) => a === 'Detection Unavailable')) {
    return {
      overallAssessment: 'Detection Unavailable',
      overallConfidence: null,
      nextClaimStatus: 'Manual Review Required',
    };
  }

  if (assessments.includes('Detection Unavailable')) {
    return {
      overallAssessment: 'Uncertain – Manual Review Required',
      overallConfidence: null,
      nextClaimStatus: 'Manual Review Required',
    };
  }

  const minGenuineScore =
    numericConfidences.length === imageResults.length && numericConfidences.length > 0
      ? Number(Math.min(...numericConfidences).toFixed(4))
      : null;

  return {
    overallAssessment: 'Likely Genuine',
    overallConfidence: minGenuineScore,
    nextClaimStatus: 'AI Verification Completed',
  };
}

/**
 * Derives a conservative qualitative confidence level ('Low' | 'Moderate' | 'High' | null)
 * and readiness status across all ai_detection_results rows for a claim without fabricating percentages.
 */
export function summarizeQualitativeConfidence(
  rows: Array<Record<string, unknown>>
): {
  confidence_level: 'Low' | 'Moderate' | 'High' | null;
  ai_status: OpenAIReadinessStatus | null;
  detection_engine: string;
} {
  if (!rows || rows.length === 0) {
    return { confidence_level: null, ai_status: null, detection_engine: 'Not Analyzed' };
  }

  const parsed = rows
    .map((r) => parseOpenAIAnalysisFromRow(r))
    .filter((a): a is OpenAIImageAnalysis => Boolean(a));

  if (parsed.length === 0) {
    return { confidence_level: null, ai_status: null, detection_engine: 'Not Analyzed' };
  }

  const detectionEngine = describeDetectionEngineFromRows(rows);
  const readyItems = parsed.filter((a) => a.available && a.status === 'ready');
  if (readyItems.length === 0) {
    const firstNonReady = parsed[0];
    return {
      confidence_level: null,
      ai_status: firstNonReady.status,
      detection_engine: detectionEngine,
    };
  }

  const rank: Record<'Low' | 'Moderate' | 'High', number> = { Low: 1, Moderate: 2, High: 3 };
  let lowest: 'Low' | 'Moderate' | 'High' | null = null;
  for (const item of readyItems) {
    if (!item.confidence_level) continue;
    if (!lowest || rank[item.confidence_level] < rank[lowest]) {
      lowest = item.confidence_level;
    }
  }

  return {
    confidence_level: lowest,
    ai_status: 'ready',
    detection_engine: detectionEngine,
  };
}

export const AI_GENERATED_BLOCK_TITLE = 'AI-Generated Image Detected';
export const AI_GENERATED_BLOCK_MESSAGE =
  'Our image verification system detected that this image may be AI-generated. You cannot submit this product return claim using this image. Please upload an original photograph of the actual product.';

export function buildPreVerifySummary(
  filenames: string[],
  _detections: ImageDetectionPayload[]
) {
  const results = filenames.map((filename, index) => ({
    index,
    filename: filename || `image-${index + 1}`,
    combined_assessment: 'Detection Unavailable' as CombinedAssessmentLabel,
    combined_confidence: null,
    confidence_level: null,
    engine_name: 'TruthScan',
    provider: 'truthscan' as const,
    model: 'truthscan-queued',
    advisory_label: 'Ready for Verification',
    explanation:
      'Image format validated. Automated verification will run asynchronously via TruthScan once you submit.',
    blocked: false,
    manual_review_notice: false,
    unavailable: false,
  }));

  return {
    allPassed: true,
    blocked: false,
    flaggedCount: 0,
    results,
  };
}

export function buildFormatValidatedPreVerifySummary(filenames: string[]) {
  return buildPreVerifySummary(filenames, []);
}

