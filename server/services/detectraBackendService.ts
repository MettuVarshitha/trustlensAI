import fs from 'fs';
import path from 'path';
import * as ort from 'onnxruntime-web';
import sharp from 'sharp';
import {
  classifyDetectraScore,
  DETECTRA_MIN_DIMENSION,
  preprocessRgbaToDetectraTensor,
  sigmoid,
  type DetectraAdvisoryBand,
} from '../../src/services/detectraPreprocess.ts';
import { ensureDetectraModelPath } from './detectraAssetService.ts';

export const DETECTRA_BACKEND_MODEL_NAME = 'TensorFold/detectra-v1 (Detectra v3)';

export interface DetectraBackendInferenceResult {
  available: boolean;
  status: 'completed' | 'uncertain_insufficient_evidence' | 'failed';
  score: number | null;
  logit: number | null;
  advisoryBand: DetectraAdvisoryBand | null;
  advisoryLabel: string;
  inferenceMs: number;
  imageDimensions?: { width: number; height: number };
  errorMessage?: string;
}

let ortSessionPromise: Promise<ort.InferenceSession> | null = null;
let inferenceQueue: Promise<void> = Promise.resolve();
let wasmConfigured = false;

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

function configureOrtWasmEnv(): void {
  if (wasmConfigured) return;
  ort.env.wasm.wasmPaths = resolveOrtWasmDirectory();
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.wasm.proxy = false;
  wasmConfigured = true;
}

async function getDetectraSession(): Promise<ort.InferenceSession> {
  if (!ortSessionPromise) {
    ortSessionPromise = (async () => {
      configureOrtWasmEnv();
      const modelPath = await ensureDetectraModelPath();
      const modelBytes = fs.readFileSync(modelPath);
      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      console.info(
        `[TrustLens AI][Detectra v3] Server ONNX session initialized (inputs=${session.inputNames.join(',')}, outputs=${session.outputNames.join(',')}).`
      );
      return session;
    })().catch((err) => {
      ortSessionPromise = null;
      throw err;
    });
  }
  return ortSessionPromise;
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
  buffer: Buffer
): Promise<DetectraBackendInferenceResult> {
  const startedAt = Date.now();
  try {
    const decoded = await sharp(buffer, { failOn: 'none' })
      .rotate()
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const { width, height, channels } = decoded.info;
    if (!width || !height || channels !== 4) {
      return {
        available: false,
        status: 'failed',
        score: null,
        logit: null,
        advisoryBand: null,
        advisoryLabel: 'Detection Unavailable',
        inferenceMs: Date.now() - startedAt,
        errorMessage: 'Image could not be decoded into 4-channel RGBA pixels.',
      };
    }

    if (width < DETECTRA_MIN_DIMENSION || height < DETECTRA_MIN_DIMENSION) {
      return {
        available: true,
        status: 'uncertain_insufficient_evidence',
        score: null,
        logit: null,
        advisoryBand: 'uncertain_manual_review',
        advisoryLabel: 'Uncertain – Manual Review Required',
        inferenceMs: Date.now() - startedAt,
        imageDimensions: { width, height },
        errorMessage: `Image resolution (${width}×${height}) is below ${DETECTRA_MIN_DIMENSION}px minimum for reliable neural detection.`,
      };
    }

    const tensorPrep = preprocessRgbaToDetectraTensor(decoded.data, width, height);

    const output = await enqueueInference(async () => {
      const session = await getDetectraSession();
      const inputName = session.inputNames[0] || 'pixel_values';
      const outputName = session.outputNames[0] || 'logit';
      const inputTensor = new ort.Tensor('float32', tensorPrep.data, tensorPrep.dims);
      try {
        const resultMap = await session.run({ [inputName]: inputTensor });
        const outTensor = resultMap[outputName] || Object.values(resultMap)[0];
        if (!outTensor || !outTensor.data || outTensor.data.length === 0) {
          throw new Error('Detectra v3 ONNX session returned an empty output tensor.');
        }
        const rawLogit = Number(outTensor.data[0]);
        for (const t of Object.values(resultMap)) {
          if (typeof (t as { dispose?: () => void }).dispose === 'function') {
            (t as { dispose: () => void }).dispose();
          }
        }
        return rawLogit;
      } finally {
        if (typeof (inputTensor as { dispose?: () => void }).dispose === 'function') {
          (inputTensor as { dispose: () => void }).dispose();
        }
      }
    });

    const score = sigmoid(output);
    if (!Number.isFinite(score)) {
      return {
        available: false,
        status: 'failed',
        score: null,
        logit: null,
        advisoryBand: null,
        advisoryLabel: 'Detection Unavailable',
        inferenceMs: Date.now() - startedAt,
        imageDimensions: { width, height },
        errorMessage: 'Detectra v3 returned a non-finite logit score.',
      };
    }

    const classified = classifyDetectraScore(score);
    const inferenceMs = Date.now() - startedAt;

    console.info(
      `[TrustLens AI][Detectra v3] Analyzed ${width}x${height} image in ${inferenceMs}ms | score=${score.toFixed(4)} (${classified.band})`
    );

    return {
      available: true,
      status: 'completed',
      score,
      logit: output,
      advisoryBand: classified.band,
      advisoryLabel: classified.label,
      inferenceMs,
      imageDimensions: { width, height },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Detectra v3 inference error.';
    console.warn(`[TrustLens AI][Detectra v3] Inference failed: ${msg}`);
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
