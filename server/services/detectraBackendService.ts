import fs from 'fs';
import path from 'path';
import sharp, { type OutputInfo } from 'sharp';
import {
  calibrateDetectraLogit,
  classifyDetectraScore,
  computeShortestEdgeResizeDimensions,
  DETECTRA_CROP_SIZE,
  DETECTRA_MIN_DIMENSION,
  packRgbaCrop384ToDetectraTensor,
  type DetectraAdvisoryBand,
} from '../../src/services/detectraPreprocess.ts';
import { ensureDetectraModelPath } from './detectraAssetService.ts';
import {
  checkMemoryHeadroom,
  CRITICAL_MEMORY_LIMIT_MB,
  logMemoryUsage,
  tryReclaimMemory,
} from './memoryMonitor.ts';

// Disable libvips operation cache & limit thread arena to minimize RAM/CPU overhead on 512 MB / 0.1 CPU.
sharp.cache(false);
sharp.concurrency(1);

export const DETECTRA_BACKEND_MODEL_NAME = 'TensorFold/detectra-v1 (Detectra v3)';
const MAX_INPUT_PIXELS = 40_000_000;
const WASM_MIN_HEADROOM_LIMIT_MB = 250;

export interface DetectraBackendInferenceResult {
  available: boolean;
  status: 'completed' | 'uncertain_insufficient_evidence' | 'failed';
  /** Platt-calibrated AI signal probability in (0, 1); null when unavailable. */
  score: number | null;
  /** Raw uncalibrated scalar logit output from ONNX `logit` tensor. */
  logit: number | null;
  advisoryBand: DetectraAdvisoryBand | null;
  advisoryLabel: string;
  inferenceMs: number;
  imageDimensions?: { width: number; height: number };
  errorMessage?: string;
}

interface UnifiedOrtSession {
  runtime: 'node' | 'wasm';
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number>; dispose?: () => void }>>;
  createFloat32Tensor(data: Float32Array, dims: readonly number[]): unknown & { dispose?: () => void };
}

let unifiedSessionPromise: Promise<UnifiedOrtSession> | null = null;
let inferenceQueue: Promise<void> = Promise.resolve();

function resolveOrtWasmDirectory(): string {
  const cwd = process.cwd();
  const candidates = [
    path.resolve(cwd, 'public', 'ort'),
    path.resolve(cwd, 'dist', 'ort'),
    path.resolve(cwd, 'node_modules', 'onnxruntime-web', 'dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'ort-wasm-simd-threaded.wasm'))) {
      return dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
    }
  }
  const fallback = path.resolve(cwd, 'node_modules', 'onnxruntime-web', 'dist');
  return fallback.endsWith(path.sep) ? fallback : `${fallback}${path.sep}`;
}

async function createNodeSession(modelPath: string): Promise<UnifiedOrtSession> {
  const ortNode = await import('onnxruntime-node');
  const session = await ortNode.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    graphOptimizationLevel: 'all',
    enableCpuMemArena: false,
    enableMemPattern: true,
  });

  console.info(
    `[TrustLens AI][Detectra v3] Native onnxruntime-node session initialized (inputs=${session.inputNames.join(',')}, outputs=${session.outputNames.join(',')}).`
  );
  logMemoryUsage('detectra:node-session-ready');

  return {
    runtime: 'node',
    inputNames: session.inputNames,
    outputNames: session.outputNames,
    run: (feeds) =>
      session.run(feeds as Record<string, import('onnxruntime-node').Tensor>) as Promise<
        Record<string, { data: ArrayLike<number>; dispose?: () => void }>
      >,
    createFloat32Tensor: (data, dims) => new ortNode.Tensor('float32', data, dims),
  };
}

async function createWasmFallbackSession(modelPath: string): Promise<UnifiedOrtSession> {
  const headroom = checkMemoryHeadroom(WASM_MIN_HEADROOM_LIMIT_MB);
  if (!headroom.ok) {
    throw new Error(
      `Insufficient memory headroom (${headroom.snapshot.rssMB} MB RSS) to start WASM ONNX fallback.`
    );
  }

  const ortWeb = await import('onnxruntime-web');
  ortWeb.env.wasm.wasmPaths = resolveOrtWasmDirectory();
  ortWeb.env.wasm.numThreads = 1;
  ortWeb.env.wasm.simd = true;
  ortWeb.env.wasm.proxy = false;

  let modelBytes: Buffer | null = fs.readFileSync(modelPath);
  const session = await ortWeb.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
    enableCpuMemArena: false,
    enableMemPattern: true,
  });
  modelBytes = null;

  console.info(
    `[TrustLens AI][Detectra v3] WASM fallback session initialized (inputs=${session.inputNames.join(',')}, outputs=${session.outputNames.join(',')}).`
  );
  logMemoryUsage('detectra:wasm-session-ready');

  return {
    runtime: 'wasm',
    inputNames: session.inputNames,
    outputNames: session.outputNames,
    run: (feeds) =>
      session.run(feeds as Record<string, import('onnxruntime-web').Tensor>) as Promise<
        Record<string, { data: ArrayLike<number>; dispose?: () => void }>
      >,
    createFloat32Tensor: (data, dims) => new ortWeb.Tensor('float32', data, dims),
  };
}

async function getDetectraSession(): Promise<UnifiedOrtSession> {
  if (!unifiedSessionPromise) {
    unifiedSessionPromise = (async () => {
      const modelPath = await ensureDetectraModelPath();
      try {
        return await createNodeSession(modelPath);
      } catch (nodeErr) {
        console.warn(
          `[TrustLens AI][Detectra v3] Native onnxruntime-node unavailable (${nodeErr instanceof Error ? nodeErr.message : String(nodeErr)}); checking WASM fallback.`
        );
        return await createWasmFallbackSession(modelPath);
      }
    })().catch((err) => {
      unifiedSessionPromise = null;
      throw err;
    });
  }
  return unifiedSessionPromise;
}

function enqueueInference<T>(task: () => Promise<T>): Promise<T> {
  const run = inferenceQueue.then(task, task);
  inferenceQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function checkDetectraBackendReady(): Promise<{
  available: boolean;
  model: string;
  message: string;
}> {
  try {
    const modelPath = await ensureDetectraModelPath();
    if (!fs.existsSync(modelPath)) {
      return {
        available: false,
        model: DETECTRA_BACKEND_MODEL_NAME,
        message: 'Detectra v3 ONNX model file is missing on backend.',
      };
    }
    return {
      available: true,
      model: DETECTRA_BACKEND_MODEL_NAME,
      message:
        'Detectra v3 (ONNX ViT forensic detector) is active as the primary default image verification engine.',
    };
  } catch (err) {
    return {
      available: false,
      model: DETECTRA_BACKEND_MODEL_NAME,
      message:
        err instanceof Error
          ? `Detectra v3 unavailable: ${err.message}`
          : 'Detectra v3 ONNX model could not be initialized.',
    };
  }
}

export async function runDetectraBackendInference(
  input: Buffer | string
): Promise<DetectraBackendInferenceResult> {
  const startedAt = Date.now();
  try {
    const headroom = checkMemoryHeadroom(CRITICAL_MEMORY_LIMIT_MB);
    if (!headroom.ok) {
      logMemoryUsage('detectra:low-headroom-skip', true);
      return {
        available: false,
        status: 'failed',
        score: null,
        logit: null,
        advisoryBand: null,
        advisoryLabel: 'Detection Unavailable',
        inferenceMs: Date.now() - startedAt,
        errorMessage: `Insufficient memory headroom (${headroom.snapshot.rssMB} MB / ${headroom.limitMb} MB limit) for local Detectra inference.`,
      };
    }

    // Inspect image metadata first without allocating an uncompressed RGBA pixel buffer
    const meta = await sharp(input, {
      failOn: 'none',
      limitInputPixels: MAX_INPUT_PIXELS,
    }).metadata();

    const rawWidth = meta.width || 0;
    const rawHeight = meta.height || 0;
    const swapsAxes = typeof meta.orientation === 'number' && meta.orientation >= 5;
    const effectiveWidth = swapsAxes ? rawHeight : rawWidth;
    const effectiveHeight = swapsAxes ? rawWidth : rawHeight;

    if (!effectiveWidth || !effectiveHeight) {
      return {
        available: false,
        status: 'failed',
        score: null,
        logit: null,
        advisoryBand: null,
        advisoryLabel: 'Detection Unavailable',
        inferenceMs: Date.now() - startedAt,
        errorMessage: 'Image dimensions could not be read.',
      };
    }

    if (effectiveWidth < DETECTRA_MIN_DIMENSION || effectiveHeight < DETECTRA_MIN_DIMENSION) {
      return {
        available: true,
        status: 'uncertain_insufficient_evidence',
        score: null,
        logit: null,
        advisoryBand: 'uncertain_manual_review',
        advisoryLabel: 'Uncertain – Manual Review Required',
        inferenceMs: Date.now() - startedAt,
        imageDimensions: { width: effectiveWidth, height: effectiveHeight },
        errorMessage: `Image resolution (${effectiveWidth}×${effectiveHeight}) is below ${DETECTRA_MIN_DIMENSION}px minimum for reliable neural detection.`,
      };
    }

    const { resizedWidth, resizedHeight, cropLeft, cropTop } =
      computeShortestEdgeResizeDimensions(effectiveWidth, effectiveHeight);

    // Antialiased Sharp cubic resize (440px shortest edge) + 384x384 center crop directly from
    // decoded pixels (never recompressing to JPEG), keeping the raw RGBA Buffer at only ~0.56 MB.
    let decoded: { data: Buffer; info: OutputInfo } | null = await sharp(input, {
      sequentialRead: true,
      failOn: 'none',
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .rotate()
      .resize(resizedWidth, resizedHeight, {
        kernel: 'cubic',
        fastShrinkOnLoad: true,
      })
      .extract({
        left: cropLeft,
        top: cropTop,
        width: DETECTRA_CROP_SIZE,
        height: DETECTRA_CROP_SIZE,
      })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const { width, height, channels } = decoded.info;
    if (width !== DETECTRA_CROP_SIZE || height !== DETECTRA_CROP_SIZE || channels !== 4) {
      decoded = null;
      return {
        available: false,
        status: 'failed',
        score: null,
        logit: null,
        advisoryBand: null,
        advisoryLabel: 'Detection Unavailable',
        inferenceMs: Date.now() - startedAt,
        errorMessage: 'Image could not be decoded into 384×384 4-channel RGBA pixels.',
      };
    }

    let tensorPrep: ReturnType<typeof packRgbaCrop384ToDetectraTensor> | null =
      packRgbaCrop384ToDetectraTensor(
        decoded.data,
        resizedWidth,
        resizedHeight,
        cropLeft,
        cropTop
      );
    // Immediately release raw 384x384 RGBA pixel buffer before ONNX runs
    decoded = null;

    const rawLogit = await enqueueInference(async () => {
      const session = await getDetectraSession();
      const inputName = session.inputNames[0] || 'pixel_values';
      const outputName = session.outputNames[0] || 'logit';
      const inputTensor = session.createFloat32Tensor(tensorPrep!.data, tensorPrep!.dims);
      tensorPrep = null;

      try {
        const resultMap = await session.run({ [inputName]: inputTensor });
        const outTensor = resultMap[outputName] || Object.values(resultMap)[0];
        if (!outTensor || !outTensor.data || outTensor.data.length === 0) {
          throw new Error('Detectra v3 ONNX session returned an empty output tensor.');
        }
        const logitVal = Number(outTensor.data[0]);
        for (const t of Object.values(resultMap)) {
          if (typeof t?.dispose === 'function') {
            t.dispose();
          }
        }
        return logitVal;
      } finally {
        if (typeof (inputTensor as { dispose?: () => void }).dispose === 'function') {
          (inputTensor as { dispose: () => void }).dispose();
        }
      }
    });

    tryReclaimMemory();

    // Apply Platt calibration exactly once to the raw scalar logit output.
    const calibratedScore = calibrateDetectraLogit(rawLogit);
    if (!Number.isFinite(calibratedScore)) {
      return {
        available: false,
        status: 'failed',
        score: null,
        logit: null,
        advisoryBand: null,
        advisoryLabel: 'Detection Unavailable',
        inferenceMs: Date.now() - startedAt,
        imageDimensions: { width: effectiveWidth, height: effectiveHeight },
        errorMessage: 'Detectra v3 returned a non-finite logit score.',
      };
    }

    const classified = classifyDetectraScore(calibratedScore);
    const inferenceMs = Date.now() - startedAt;

    console.info(
      `[TrustLens AI][Detectra v3] Analyzed ${effectiveWidth}x${effectiveHeight} image in ${inferenceMs}ms | rawLogit=${rawLogit.toFixed(4)} | calibratedScore=${calibratedScore.toFixed(4)} (${classified.band})`
    );

    return {
      available: true,
      status: 'completed',
      score: calibratedScore,
      logit: rawLogit,
      advisoryBand: classified.band,
      advisoryLabel: classified.label,
      inferenceMs,
      imageDimensions: { width: effectiveWidth, height: effectiveHeight },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Detectra v3 inference error.';
    console.warn(`[TrustLens AI][Detectra v3] Inference failed: ${msg}`);
    logMemoryUsage('detectra:inference-error', true);
    return {
      available: false,
      status: 'failed',
      score: null,
      logit: null,
      advisoryBand: null,
      advisoryLabel: 'Detection Unavailable',
      inferenceMs: Date.now() - startedAt,
      errorMessage: msg,
    };
  }
}
