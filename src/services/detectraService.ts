import * as ort from 'onnxruntime-web/webgpu';
import { authorizedUrl } from '../api/client';
import {
  DETECTRA_CROP_SIZE,
  DETECTRA_MIN_DIMENSION,
  DETECTRA_SHORTEST_EDGE,
  calibrateDetectraLogit,
  classifyDetectraScore,
  preprocessRgbaToDetectraTensor,
  type DetectraAdvisoryBand,
} from './detectraPreprocess';

export const DETECTRA_MODEL_URL = '/models/detectra/model.onnx';
export const DETECTRA_ORT_WASM_PATHS = '/ort/';
export const DETECTRA_MODEL_DISPLAY_NAME = 'Detectra v3 (TensorFold/detectra-v1)';
export const DETECTRA_MODEL_EXPECTED_BYTES = 43_684_258;
export const DETECTRA_MODEL_SHA256 =
  '1414b9aafaa01a644ed706224973f09b53a1388282104409862df9893b1b962b';

// 15 MiB per request stays safely below Cloud Run's 32 MiB HTTP/1.1 response limit.
const MODEL_CHUNK_BYTES = 15 * 1024 * 1024;
const MODEL_FETCH_TIMEOUT_MS = 30_000;
const IMAGE_FETCH_TIMEOUT_MS = 25_000;
const WEBGPU_INIT_TIMEOUT_MS = 45_000;
const WASM_INIT_TIMEOUT_MS = 60_000;
const INFERENCE_TIMEOUT_MS = 30_000;

export const DETECTRA_NON_PROOF_NOTICE =
  'Detectra v3 is an advisory on-device neural signal detector—not proof of image authenticity. Scores can be affected by compression, lighting, or resizing and must never be used to automatically reject claims. Final decisions require human administrator review.';

export type DetectraExecutionProvider = 'webgpu' | 'wasm';
export type DetectraRuntimeStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface DetectraRuntimeState {
  status: DetectraRuntimeStatus;
  executionProvider: DetectraExecutionProvider | null;
  fallbackNotice: string | null;
  errorMessage: string | null;
}

export interface DetectraAnalysisResult {
  imageId: number;
  status: 'completed' | 'uncertain_insufficient_evidence' | 'failed';
  /** Raw uncalibrated scalar logit output from ONNX `logit` tensor. */
  logit: number | null;
  /** Platt-calibrated AI signal probability in (0, 1); null when unavailable. */
  score: number | null;
  advisoryBand: DetectraAdvisoryBand;
  advisoryLabel: string;
  summary: string;
  executionProvider: DetectraExecutionProvider | null;
  inferenceMs: number | null;
  imageDimensions: { width: number; height: number } | null;
  preprocessInfo: {
    shortestEdge: number;
    cropSize: number;
    resizedWidth: number;
    resizedHeight: number;
  } | null;
  limitations: string;
  note: string | null;
  analyzedAt: string;
}

interface SessionBundle {
  session: ort.InferenceSession;
  executionProvider: DetectraExecutionProvider;
  inputName: string;
  outputName: string;
  fallbackNotice: string | null;
}

let cachedSessionBundle: SessionBundle | null = null;
let pendingSessionPromise: Promise<SessionBundle> | null = null;
let runtimeState: DetectraRuntimeState = {
  status: 'idle',
  executionProvider: null,
  fallbackNotice: null,
  errorMessage: null,
};

const resultCache = new Map<number, DetectraAnalysisResult>();
const inFlightImagePromises = new Map<number, Promise<DetectraAnalysisResult>>();
const runtimeListeners = new Set<(state: DetectraRuntimeState) => void>();

// ONNX Runtime Web sessions should run one inference at a time to avoid GPU/WASM contention
let inferenceQueue: Promise<unknown> = Promise.resolve();

function updateRuntimeState(next: DetectraRuntimeState) {
  runtimeState = next;
  for (const listener of runtimeListeners) {
    try {
      listener(runtimeState);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getDetectraRuntimeState(): DetectraRuntimeState {
  return runtimeState;
}

export function subscribeDetectraRuntime(
  listener: (state: DetectraRuntimeState) => void
): () => void {
  runtimeListeners.add(listener);
  listener(runtimeState);
  return () => {
    runtimeListeners.delete(listener);
  };
}

export function getCachedDetectraResult(imageId: number): DetectraAnalysisResult | null {
  return resultCache.get(imageId) ?? null;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  timeoutLabel: string
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`${timeoutLabel} timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function configureOrtEnvironment(): void {
  ort.env.wasm.wasmPaths = DETECTRA_ORT_WASM_PATHS;
  const isIsolated = typeof self !== 'undefined' && Boolean(self.crossOriginIsolated);
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 1;
  ort.env.wasm.numThreads = isIsolated ? Math.min(4, Math.max(1, cores)) : 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
}

async function detectWebGpuSupport(): Promise<{ supported: boolean; reason?: string }> {
  if (typeof navigator === 'undefined') {
    return { supported: false, reason: 'Browser GPU API unavailable.' };
  }
  const navWithGpu = navigator as Navigator & {
    gpu?: { requestAdapter?: () => Promise<unknown | null> };
  };
  if (!navWithGpu.gpu || typeof navWithGpu.gpu.requestAdapter !== 'function') {
    return { supported: false, reason: 'WebGPU is not supported in this browser.' };
  }
  try {
    const adapter = await withTimeout(
      navWithGpu.gpu.requestAdapter(),
      5_000,
      'WebGPU adapter request timed out.'
    );
    if (!adapter) {
      return { supported: false, reason: 'No active WebGPU adapter available.' };
    }
    return { supported: true };
  } catch {
    return { supported: false, reason: 'WebGPU adapter initialization was blocked or unavailable.' };
  }
}

async function extractHttpErrorDetail(response: Response): Promise<string> {
  let detail = `HTTP ${response.status}`;
  try {
    const text = await response.text();
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      detail = parsed.error.trim();
    }
  } catch {
    // Ignore non-JSON error body
  }
  return detail;
}

function assertBinaryNotHtml(response: Response, buffer?: ArrayBuffer): void {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new Error(
      `Local Detectra model asset is missing at ${DETECTRA_MODEL_URL} (received HTML fallback). Claim routed to manual review.`
    );
  }
  if (buffer && buffer.byteLength > 0 && buffer.byteLength < 10 * 1024 * 1024) {
    const preview = new TextDecoder().decode(buffer.slice(0, 64)).trimStart().toLowerCase();
    if (preview.startsWith('<!') || preview.startsWith('<html')) {
      throw new Error(
        `Local Detectra model asset is missing at ${DETECTRA_MODEL_URL} (received HTML response). Claim routed to manual review.`
      );
    }
  }
}

async function fetchViaOffsetSlices(): Promise<Uint8Array> {
  const firstSliceUrl = `${DETECTRA_MODEL_URL}?offset=0&length=${MODEL_CHUNK_BYTES}`;
  const firstRes = await fetchWithTimeout(
    firstSliceUrl,
    {
      method: 'GET',
      cache: 'no-cache',
      credentials: 'same-origin',
    },
    MODEL_FETCH_TIMEOUT_MS,
    'Detectra model slice download'
  );

  if (!firstRes.ok) {
    const detail = await extractHttpErrorDetail(firstRes);
    throw new Error(
      `Local Detectra model asset could not be loaded from ${DETECTRA_MODEL_URL} (${detail}). Claim routed to manual review.`
    );
  }

  assertBinaryNotHtml(firstRes);
  const firstBuf = await firstRes.arrayBuffer();
  assertBinaryNotHtml(firstRes, firstBuf);

  const totalHeader = Number(firstRes.headers.get('x-model-total-bytes'));
  const totalBytes =
    Number.isInteger(totalHeader) && totalHeader >= 10 * 1024 * 1024
      ? totalHeader
      : DETECTRA_MODEL_EXPECTED_BYTES;

  const firstChunk = new Uint8Array(firstBuf);
  if (firstChunk.byteLength === totalBytes) {
    return firstChunk;
  }
  if (firstChunk.byteLength === 0) {
    throw new Error('Local Detectra model slice returned 0 bytes.');
  }

  const assembled = new Uint8Array(totalBytes);
  assembled.set(firstChunk, 0);
  let offset = firstChunk.byteLength;

  while (offset < totalBytes) {
    const reqLen = Math.min(MODEL_CHUNK_BYTES, totalBytes - offset);
    const sliceUrl = `${DETECTRA_MODEL_URL}?offset=${offset}&length=${reqLen}`;
    const sliceRes = await fetchWithTimeout(
      sliceUrl,
      {
        method: 'GET',
        cache: 'no-cache',
        credentials: 'same-origin',
      },
      MODEL_FETCH_TIMEOUT_MS,
      'Detectra model slice download'
    );

    if (!sliceRes.ok) {
      const detail = await extractHttpErrorDetail(sliceRes);
      throw new Error(
        `Local Detectra model slice failed at offset ${offset} (${detail}). Claim routed to manual review.`
      );
    }

    assertBinaryNotHtml(sliceRes);
    const sliceBuf = await sliceRes.arrayBuffer();
    const sliceBytes = new Uint8Array(sliceBuf);
    if (sliceBytes.byteLength === 0) {
      throw new Error(`Local Detectra model slice at offset ${offset} returned 0 bytes.`);
    }

    const writable = sliceBytes.subarray(0, Math.min(sliceBytes.byteLength, totalBytes - offset));
    assembled.set(writable, offset);
    offset += writable.byteLength;
  }

  return assembled;
}

async function verifyDownloadedModelBytes(bytes: Uint8Array): Promise<void> {
  if (bytes.byteLength !== DETECTRA_MODEL_EXPECTED_BYTES) {
    throw new Error(
      `Local Detectra model asset size mismatch (got ${bytes.byteLength} bytes, expected ${DETECTRA_MODEL_EXPECTED_BYTES} bytes). Claim routed to manual review.`
    );
  }

  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const digestInput = bytes.slice().buffer;
    const hashBuffer = await crypto.subtle.digest('SHA-256', digestInput);
    const hashHex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    if (hashHex !== DETECTRA_MODEL_SHA256) {
      throw new Error(
        `Local Detectra model SHA-256 checksum verification failed (got ${hashHex.slice(0, 12)}..., expected ${DETECTRA_MODEL_SHA256.slice(0, 12)}...). Claim routed to manual review.`
      );
    }
  }
}

async function fetchLocalOnnxModelBytes(): Promise<Uint8Array> {
  let modelBytes: Uint8Array | null = null;

  const firstRangeEnd = MODEL_CHUNK_BYTES - 1;
  const response = await fetchWithTimeout(
    DETECTRA_MODEL_URL,
    {
      method: 'GET',
      cache: 'no-cache',
      credentials: 'same-origin',
      headers: {
        Range: `bytes=0-${firstRangeEnd}`,
      },
    },
    MODEL_FETCH_TIMEOUT_MS,
    'Detectra model download'
  );

  if (response.status === 206) {
    assertBinaryNotHtml(response);
    const contentRange = response.headers.get('content-range') || '';
    const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(contentRange.trim());
    const totalBytes = match ? Number(match[3]) : DETECTRA_MODEL_EXPECTED_BYTES;

    const firstBuf = await response.arrayBuffer();
    assertBinaryNotHtml(response, firstBuf);
    const firstChunk = new Uint8Array(firstBuf);

    if (!Number.isInteger(totalBytes) || totalBytes < 10 * 1024 * 1024 || firstChunk.byteLength === 0) {
      modelBytes = await fetchViaOffsetSlices();
    } else {
      const assembled = new Uint8Array(totalBytes);
      assembled.set(firstChunk, 0);
      let offset = firstChunk.byteLength;
      let fallbackToQuerySlices = false;

      while (offset < totalBytes) {
        const rangeEnd = Math.min(totalBytes - 1, offset + MODEL_CHUNK_BYTES - 1);
        const chunkRes = await fetchWithTimeout(
          DETECTRA_MODEL_URL,
          {
            method: 'GET',
            cache: 'no-cache',
            credentials: 'same-origin',
            headers: {
              Range: `bytes=${offset}-${rangeEnd}`,
            },
          },
          MODEL_FETCH_TIMEOUT_MS,
          'Detectra model range download'
        );

        if (chunkRes.status !== 206) {
          fallbackToQuerySlices = true;
          break;
        }

        assertBinaryNotHtml(chunkRes);
        const chunkBuf = await chunkRes.arrayBuffer();
        const chunk = new Uint8Array(chunkBuf);
        if (chunk.byteLength === 0) {
          fallbackToQuerySlices = true;
          break;
        }
        const writable = chunk.subarray(0, Math.min(chunk.byteLength, totalBytes - offset));
        assembled.set(writable, offset);
        offset += writable.byteLength;
      }

      modelBytes = fallbackToQuerySlices ? await fetchViaOffsetSlices() : assembled;
    }
  } else if (response.status === 200) {
    assertBinaryNotHtml(response);
    const fullBuf = await response.arrayBuffer();
    assertBinaryNotHtml(response, fullBuf);
    modelBytes = new Uint8Array(fullBuf);
  } else if (response.status >= 500) {
    // Upstream HTTP/1.1 proxy (e.g. Cloud Run 32 MiB cap) or range rejection:
    // fall back to Express bounded <= 15 MiB query slices.
    modelBytes = await fetchViaOffsetSlices();
  } else {
    const detail = await extractHttpErrorDetail(response);
    throw new Error(
      `Local Detectra model asset could not be loaded from ${DETECTRA_MODEL_URL} (${detail}). Claim routed to manual review.`
    );
  }

  await verifyDownloadedModelBytes(modelBytes);
  return modelBytes;
}

async function createDetectraSession(): Promise<SessionBundle> {
  if (typeof WebAssembly !== 'object') {
    throw new Error(
      'This browser does not support WebAssembly or WebGPU required for on-device ONNX inference.'
    );
  }

  configureOrtEnvironment();
  const modelBytes = await fetchLocalOnnxModelBytes();

  const webGpuCheck = await detectWebGpuSupport();
  let fallbackNotice: string | null = null;

  if (webGpuCheck.supported) {
    try {
      const session = await withTimeout(
        ort.InferenceSession.create(modelBytes, {
          executionProviders: ['webgpu'],
          graphOptimizationLevel: 'all',
        }),
        WEBGPU_INIT_TIMEOUT_MS,
        'ONNX Runtime WebGPU session initialization timed out'
      );
      const inputName = session.inputNames[0] || 'pixel_values';
      const outputName = session.outputNames[0] || 'logit';
      return {
        session,
        executionProvider: 'webgpu',
        inputName,
        outputName,
        fallbackNotice: null,
      };
    } catch (webGpuErr) {
      const detail = webGpuErr instanceof Error ? webGpuErr.message : 'WebGPU session init failed';
      fallbackNotice = `WebGPU unavailable (${detail.slice(0, 90)}); running on local WASM CPU fallback.`;
    }
  } else if (webGpuCheck.reason) {
    fallbackNotice = `${webGpuCheck.reason} Running on local WASM CPU fallback.`;
  }

  try {
    const session = await withTimeout(
      ort.InferenceSession.create(modelBytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      }),
      WASM_INIT_TIMEOUT_MS,
      'ONNX Runtime WASM session initialization timed out'
    );
    const inputName = session.inputNames[0] || 'pixel_values';
    const outputName = session.outputNames[0] || 'logit';
    return {
      session,
      executionProvider: 'wasm',
      inputName,
      outputName,
      fallbackNotice,
    };
  } catch (wasmErr) {
    const detail = wasmErr instanceof Error ? wasmErr.message : String(wasmErr);
    throw new Error(
      `Unable to initialize Detectra v3 ONNX Runtime (WebGPU and WASM fallback failed): ${detail}`
    );
  }
}

async function ensureDetectraSession(): Promise<SessionBundle> {
  if (cachedSessionBundle) {
    return cachedSessionBundle;
  }
  if (!pendingSessionPromise) {
    updateRuntimeState({
      status: 'loading',
      executionProvider: null,
      fallbackNotice: null,
      errorMessage: null,
    });
    pendingSessionPromise = createDetectraSession()
      .then((bundle) => {
        cachedSessionBundle = bundle;
        updateRuntimeState({
          status: 'ready',
          executionProvider: bundle.executionProvider,
          fallbackNotice: bundle.fallbackNotice,
          errorMessage: null,
        });
        return bundle;
      })
      .catch((err) => {
        const message =
          err instanceof Error ? err.message : 'Failed to initialize Detectra v3 model.';
        updateRuntimeState({
          status: 'error',
          executionProvider: null,
          fallbackNotice: null,
          errorMessage: message,
        });
        pendingSessionPromise = null;
        throw err;
      });
  }
  return pendingSessionPromise;
}

async function decodeBlobToRgba(
  blob: Blob
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  // Prefer createImageBitmap for clean off-main-layout decoding
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      const width = bitmap.width;
      const height = bitmap.height;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Browser 2D canvas context is unavailable for image decoding.');
      }
      ctx.drawImage(bitmap, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      return { rgba: imageData.data, width, height };
    } finally {
      bitmap.close();
    }
  }

  // Fallback to HTMLImageElement decoding
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode claim evidence image.'));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Browser 2D canvas context is unavailable for image decoding.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return { rgba: imageData.data, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function buildUncertainResult(
  imageId: number,
  status: 'uncertain_insufficient_evidence' | 'failed',
  note: string,
  imageDimensions: { width: number; height: number } | null = null,
  executionProvider: DetectraExecutionProvider | null = runtimeState.executionProvider
): DetectraAnalysisResult {
  return {
    imageId,
    status,
    logit: null,
    score: null,
    advisoryBand: 'uncertain_manual_review',
    advisoryLabel: 'Uncertain – Manual Review Required',
    summary: note,
    executionProvider,
    inferenceMs: null,
    imageDimensions,
    preprocessInfo: null,
    limitations: DETECTRA_NON_PROOF_NOTICE,
    note,
    analyzedAt: new Date().toISOString(),
  };
}

async function runSingleImageAnalysis(
  imageId: number,
  options?: { mimeType?: string; isDemo?: boolean }
): Promise<DetectraAnalysisResult> {
  // Demo SVG artwork cannot produce meaningful neural image detection signals
  if (
    options?.isDemo ||
    (options?.mimeType && options.mimeType.toLowerCase().includes('svg'))
  ) {
    const res = buildUncertainResult(
      imageId,
      'uncertain_insufficient_evidence',
      'Demo placeholder artwork cannot be evaluated by neural image detection. Route to manual review or test on a real uploaded product photograph.'
    );
    resultCache.set(imageId, res);
    return res;
  }

  let blob: Blob;
  try {
    const url = authorizedUrl(`/api/images/${imageId}/file`);
    const response = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        credentials: 'include',
      },
      IMAGE_FETCH_TIMEOUT_MS,
      'Claim evidence image fetch'
    );
    if (!response.ok) {
      throw new Error(`Could not fetch claim image (HTTP ${response.status}).`);
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('svg')) {
      const res = buildUncertainResult(
        imageId,
        'uncertain_insufficient_evidence',
        'SVG vector graphics do not contain photographic pixel evidence suitable for Detectra v3. Manual review required.'
      );
      resultCache.set(imageId, res);
      return res;
    }
    blob = await response.blob();
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Unable to load image bytes for on-device analysis.';
    const res = buildUncertainResult(imageId, 'failed', msg);
    resultCache.set(imageId, res);
    return res;
  }

  let decoded: { rgba: Uint8ClampedArray; width: number; height: number };
  try {
    decoded = await decodeBlobToRgba(blob);
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Unable to decode image for on-device analysis.';
    const res = buildUncertainResult(imageId, 'failed', msg);
    resultCache.set(imageId, res);
    return res;
  }

  const { rgba, width, height } = decoded;
  if (width < DETECTRA_MIN_DIMENSION || height < DETECTRA_MIN_DIMENSION) {
    const res = buildUncertainResult(
      imageId,
      'uncertain_insufficient_evidence',
      `Image resolution (${width}×${height}) is below the ${DETECTRA_MIN_DIMENSION}×${DETECTRA_MIN_DIMENSION} minimum needed for reliable neural inspection. Manual administrator review required.`,
      { width, height }
    );
    resultCache.set(imageId, res);
    return res;
  }

  let bundle: SessionBundle;
  try {
    bundle = await ensureDetectraSession();
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Detectra v3 model failed to load in this browser. Manual review required.';
    const res = buildUncertainResult(imageId, 'failed', msg, { width, height }, null);
    resultCache.set(imageId, res);
    return res;
  }

  let inputTensor: ort.Tensor | null = null;
  let outputs: ort.InferenceSession.OnnxValueMapType | null = null;

  try {
    const startedAt = performance.now();
    const preprocessed = preprocessRgbaToDetectraTensor(rgba, width, height);
    inputTensor = new ort.Tensor('float32', preprocessed.data, preprocessed.dims);

    const feeds: Record<string, ort.Tensor> = {
      [bundle.inputName]: inputTensor,
    };

    try {
      outputs = await withTimeout(
        bundle.session.run(feeds),
        INFERENCE_TIMEOUT_MS,
        'Detectra v3 on-device inference timed out'
      );
    } catch (runErr) {
      // If a WebGPU runtime error occurs during execution (e.g. shader/device lost),
      // transparently fall back to WASM once and retry.
      if (bundle.executionProvider === 'webgpu') {
        const fallbackDetail =
          runErr instanceof Error ? runErr.message : 'WebGPU execution failed';
        try {
          await bundle.session.release();
        } catch {
          // Ignore session release error
        }
        cachedSessionBundle = null;
        pendingSessionPromise = null;

        const modelBytes = await fetchLocalOnnxModelBytes();
        const wasmSession = await withTimeout(
          ort.InferenceSession.create(modelBytes, {
            executionProviders: ['wasm'],
            graphOptimizationLevel: 'all',
          }),
          WASM_INIT_TIMEOUT_MS,
          'ONNX Runtime WASM fallback initialization timed out'
        );
        bundle = {
          session: wasmSession,
          executionProvider: 'wasm',
          inputName: wasmSession.inputNames[0] || 'pixel_values',
          outputName: wasmSession.outputNames[0] || 'logit',
          fallbackNotice: `Switched to WASM CPU fallback after WebGPU runtime error (${fallbackDetail.slice(0, 80)}).`,
        };
        cachedSessionBundle = bundle;
        pendingSessionPromise = Promise.resolve(bundle);
        updateRuntimeState({
          status: 'ready',
          executionProvider: 'wasm',
          fallbackNotice: bundle.fallbackNotice,
          errorMessage: null,
        });
        outputs = await withTimeout(
          bundle.session.run({ [bundle.inputName]: inputTensor }),
          INFERENCE_TIMEOUT_MS,
          'Detectra v3 WASM fallback inference timed out'
        );
      } else {
        throw runErr;
      }
    }

    const outputTensor = outputs[bundle.outputName] ?? Object.values(outputs)[0];
    if (!outputTensor || !outputTensor.data || outputTensor.data.length === 0) {
      throw new Error('Detectra v3 returned an empty output tensor.');
    }

    const rawValue = Number(outputTensor.data[0]);
    if (!Number.isFinite(rawValue)) {
      throw new Error('Detectra v3 returned a non-finite logit value.');
    }

    // Apply Platt calibration exactly once to the raw scalar logit (`rawValue`).
    const calibratedScore = calibrateDetectraLogit(rawValue);
    if (!Number.isFinite(calibratedScore)) {
      throw new Error('Failed to compute Platt-calibrated probability from detector logit.');
    }

    const inferenceMs = Math.max(1, Math.round(performance.now() - startedAt));
    const classified = classifyDetectraScore(calibratedScore);

    const result: DetectraAnalysisResult = {
      imageId,
      status: 'completed',
      logit: rawValue,
      score: calibratedScore,
      advisoryBand: classified.band,
      advisoryLabel: classified.label,
      summary: classified.summary,
      executionProvider: bundle.executionProvider,
      inferenceMs,
      imageDimensions: { width, height },
      preprocessInfo: {
        shortestEdge: DETECTRA_SHORTEST_EDGE,
        cropSize: DETECTRA_CROP_SIZE,
        resizedWidth: preprocessed.resizedWidth,
        resizedHeight: preprocessed.resizedHeight,
      },
      limitations: DETECTRA_NON_PROOF_NOTICE,
      note: bundle.fallbackNotice,
      analyzedAt: new Date().toISOString(),
    };

    resultCache.set(imageId, result);
    return result;
  } catch (err) {
    const msg =
      err instanceof Error
        ? `On-device inference failed (${err.message}). Claim remains in manual review.`
        : 'On-device inference failed. Claim remains in manual review.';
    const res = buildUncertainResult(
      imageId,
      'failed',
      msg,
      { width, height },
      bundle.executionProvider
    );
    resultCache.set(imageId, res);
    return res;
  } finally {
    try {
      inputTensor?.dispose();
    } catch {
      // Ignore disposal errors
    }
    if (outputs) {
      for (const tensor of Object.values(outputs)) {
        try {
          tensor?.dispose();
        } catch {
          // Ignore disposal errors
        }
      }
    }
  }
}

/**
 * Analyzes a single claim evidence image on-device with Detectra v3.
 * Concurrent calls for the same imageId are deduplicated, and execution is serialized
 * through a lightweight queue to avoid ONNX Runtime Web session contention.
 */
export function analyzeImageWithDetectra(
  imageId: number,
  options?: { mimeType?: string; isDemo?: boolean; forceRefresh?: boolean }
): Promise<DetectraAnalysisResult> {
  if (!options?.forceRefresh) {
    const cached = resultCache.get(imageId);
    if (cached && cached.status === 'completed') {
      return Promise.resolve(cached);
    }
  }

  const existingInFlight = inFlightImagePromises.get(imageId);
  if (existingInFlight) {
    return existingInFlight;
  }

  const queued = inferenceQueue
    .catch(() => {})
    .then(() => runSingleImageAnalysis(imageId, options));

  const tracked = queued.finally(() => {
    if (inFlightImagePromises.get(imageId) === tracked) {
      inFlightImagePromises.delete(imageId);
    }
  });

  inFlightImagePromises.set(imageId, tracked);
  inferenceQueue = tracked.catch(() => {});
  return tracked;
}
