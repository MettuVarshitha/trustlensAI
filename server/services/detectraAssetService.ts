import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'stream/web';
import type { Request, Response } from 'express';

export const DETECTRA_MODEL_SOURCE_URL =
  'https://huggingface.co/TensorFold/detectra-v1/resolve/main/model.onnx';
export const DETECTRA_MODEL_SHA256 =
  '1414b9aafaa01a644ed706224973f09b53a1388282104409862df9893b1b962b';
export const DETECTRA_MODEL_BYTES = 43_684_258;
const MIN_EXPECTED_MODEL_BYTES = 10 * 1024 * 1024;
const MAX_SLICE_BYTES = 16 * 1024 * 1024; // Strictly under Cloud Run's 32 MiB HTTP/1.1 limit
const MODEL_DOWNLOAD_TIMEOUT_MS = 90_000;

let verifiedModelPathCache: string | null = null;
let inFlightModelProvision: Promise<string> | null = null;

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function isReadableModelCandidate(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.R_OK);
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size === DETECTRA_MODEL_BYTES;
  } catch {
    return false;
  }
}

async function isValidLocalModel(filePath: string): Promise<boolean> {
  try {
    if (!fs.existsSync(filePath)) return false;
    fs.accessSync(filePath, fs.constants.R_OK);
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < MIN_EXPECTED_MODEL_BYTES) return false;
    if (stat.size !== DETECTRA_MODEL_BYTES) {
      console.warn(
        `[TrustLens AI][Detectra] Local model size mismatch at ${filePath}: expected ${DETECTRA_MODEL_BYTES} bytes, got ${stat.size} bytes.`
      );
      return false;
    }
    const actualHash = await sha256File(filePath);
    if (actualHash !== DETECTRA_MODEL_SHA256) {
      console.warn(
        `[TrustLens AI][Detectra] Local model SHA-256 mismatch at ${filePath}: expected ${DETECTRA_MODEL_SHA256}, got ${actualHash}.`
      );
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[TrustLens AI][Detectra] Failed validating local model at ${filePath}:`, err);
    return false;
  }
}

function getCandidateModelPaths(): string[] {
  const cwd = process.cwd();
  return [
    path.resolve(cwd, 'public', 'models', 'detectra', 'model.onnx'),
    path.resolve(cwd, 'dist', 'models', 'detectra', 'model.onnx'),
    path.join(os.tmpdir(), 'trustlens-detectra', 'model.onnx'),
  ];
}

function resolveWritableModelTarget(): string {
  const publicTarget = path.resolve(process.cwd(), 'public', 'models', 'detectra', 'model.onnx');
  try {
    fs.mkdirSync(path.dirname(publicTarget), { recursive: true });
    fs.accessSync(path.dirname(publicTarget), fs.constants.W_OK);
    return publicTarget;
  } catch {
    const tmpTarget = path.join(os.tmpdir(), 'trustlens-detectra', 'model.onnx');
    fs.mkdirSync(path.dirname(tmpTarget), { recursive: true });
    return tmpTarget;
  }
}

async function provisionModelBinary(): Promise<string> {
  for (const candidate of getCandidateModelPaths()) {
    if (await isValidLocalModel(candidate)) {
      verifiedModelPathCache = candidate;
      return candidate;
    }
  }

  const targetPath = resolveWritableModelTarget();
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;

  console.info(
    `[TrustLens AI][Detectra] Local model.onnx missing or invalid; downloading verified Detectra v3 binary into ${targetPath}...`
  );

  try {
    const response = await fetch(DETECTRA_MODEL_SOURCE_URL, {
      redirect: 'follow',
      signal: AbortSignal.timeout(MODEL_DOWNLOAD_TIMEOUT_MS),
      headers: {
        'User-Agent': 'TrustLens-AI-Detectra-Server/1.0',
      },
    });

    if (!response.ok || !response.body) {
      throw new Error(
        `Failed to fetch Detectra v3 model (HTTP ${response.status} ${response.statusText}).`
      );
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new Error('Upstream model URL returned HTML instead of an ONNX binary.');
    }

    const nodeStream = Readable.fromWeb(response.body as unknown as NodeWebReadableStream);
    await pipeline(nodeStream, fs.createWriteStream(tmpPath));

    const stat = fs.statSync(tmpPath);
    if (stat.size !== DETECTRA_MODEL_BYTES) {
      throw new Error(
        `Downloaded model.onnx size mismatch (expected ${DETECTRA_MODEL_BYTES} bytes, got ${stat.size} bytes).`
      );
    }

    const actualHash = await sha256File(tmpPath);
    if (actualHash !== DETECTRA_MODEL_SHA256) {
      throw new Error(
        `Downloaded model.onnx SHA-256 mismatch (expected ${DETECTRA_MODEL_SHA256}, got ${actualHash}).`
      );
    }

    fs.renameSync(tmpPath, targetPath);
    fs.accessSync(targetPath, fs.constants.R_OK);
    verifiedModelPathCache = targetPath;
    console.info(
      `[TrustLens AI][Detectra] Local model.onnx provisioned (${(stat.size / (1024 * 1024)).toFixed(2)} MB, sha256=${actualHash.slice(0, 12)}...).`
    );
    return targetPath;
  } catch (err) {
    console.error('[TrustLens AI][Detectra] Model provisioning error:', err);
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore temp cleanup failure
      }
    }
    throw err;
  }
}

export async function ensureDetectraModelPath(): Promise<string> {
  if (verifiedModelPathCache && isReadableModelCandidate(verifiedModelPathCache)) {
    return verifiedModelPathCache;
  }
  verifiedModelPathCache = null;

  if (!inFlightModelProvision) {
    inFlightModelProvision = provisionModelBinary().finally(() => {
      inFlightModelProvision = null;
    });
  }
  return inFlightModelProvision;
}

export function warmupDetectraAssets(): void {
  ensureDetectraModelPath().catch((err) => {
    console.warn(
      '[TrustLens AI][Detectra] Background model warmup warning:',
      err instanceof Error ? err.message : String(err)
    );
  });
}

function isClientAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code) : '';
  const message = 'message' in err ? String((err as { message?: unknown }).message) : '';
  return (
    code === 'ECONNABORTED' ||
    code === 'ECONNRESET' ||
    message.includes('Request aborted') ||
    message.includes('aborted')
  );
}

export async function handleDetectraModelRequest(req: Request, res: Response): Promise<void> {
  try {
    const modelPath = await ensureDetectraModelPath();
    const stat = fs.statSync(modelPath);
    const totalBytes = stat.size;

    const hasSliceQuery = req.query.offset !== undefined || req.query.length !== undefined;
    if (hasSliceQuery) {
      const rawOffset = Number(req.query.offset ?? 0);
      const rawLength = Number(req.query.length ?? MAX_SLICE_BYTES);
      if (
        !Number.isInteger(rawOffset) ||
        rawOffset < 0 ||
        rawOffset >= totalBytes ||
        !Number.isInteger(rawLength) ||
        rawLength <= 0
      ) {
        res.status(400).json({
          error: `Invalid model slice parameters (offset=${String(req.query.offset)}, length=${String(req.query.length)}).`,
        });
        return;
      }

      const safeLength = Math.min(rawLength, MAX_SLICE_BYTES, totalBytes - rawOffset);
      const end = rawOffset + safeLength - 1;

      res.status(200);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(safeLength));
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Model-Total-Bytes', String(totalBytes));
      res.setHeader('X-Model-Sha256', DETECTRA_MODEL_SHA256);
      res.setHeader('Cache-Control', 'public, max-age=86400');

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const stream = fs.createReadStream(modelPath, { start: rawOffset, end });
      req.on('close', () => {
        if (!res.writableEnded) {
          stream.destroy();
        }
      });
      stream.on('error', (streamErr) => {
        console.error(
          `[TrustLens AI][Detectra] Error streaming ONNX slice [${rawOffset}-${end}] from ${modelPath}:`,
          streamErr
        );
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to stream Detectra v3 ONNX model slice.' });
        } else {
          res.destroy(streamErr);
        }
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Model-Total-Bytes', String(totalBytes));
    res.setHeader('X-Model-Sha256', DETECTRA_MODEL_SHA256);
    res.setHeader('Cache-Control', 'public, max-age=86400');

    res.sendFile(modelPath, (err) => {
      if (!err) return;
      if (isClientAbortError(err)) {
        return;
      }
      console.error(
        `[TrustLens AI][Detectra] Failed serving ONNX model (${req.method} ${req.originalUrl}, range=${req.headers.range || 'none'}):`,
        err
      );
      if (!res.headersSent) {
        const statusCodeVal =
          'statusCode' in err ? (err as unknown as { statusCode?: unknown }).statusCode : undefined;
        const status = typeof statusCodeVal === 'number' ? statusCodeVal : 500;
        res.status(status).json({ error: 'Failed to stream Detectra v3 ONNX model.' });
      }
    });
  } catch (err) {
    console.error(
      `[TrustLens AI][Detectra] Model request failed (${req.method} ${req.originalUrl}):`,
      err
    );
    const msg =
      err instanceof Error
        ? err.message
        : 'Unable to load or download local Detectra v3 model asset.';
    if (!res.headersSent) {
      res.status(503).json({ error: msg });
    }
  }
}

export function handleDetectraOrtAssetRequest(req: Request, res: Response): void {
  const requested = path.basename(String(req.params.filename || ''));
  if (!requested || (!requested.endsWith('.wasm') && !requested.endsWith('.mjs'))) {
    res.status(404).json({ error: 'ONNX Runtime asset not found.' });
    return;
  }

  const cwd = process.cwd();
  const candidates = [
    path.resolve(cwd, 'public', 'ort', requested),
    path.resolve(cwd, 'dist', 'ort', requested),
    path.resolve(cwd, 'node_modules', 'onnxruntime-web', 'dist', requested),
  ];

  const found = candidates.find((p) => {
    try {
      fs.accessSync(p, fs.constants.R_OK);
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
  if (!found) {
    console.error(`[TrustLens AI][Detectra] ORT asset "${requested}" not found in any candidate path.`);
    res.status(404).json({ error: `ONNX Runtime asset "${requested}" not found.` });
    return;
  }

  if (requested.endsWith('.wasm')) {
    res.setHeader('Content-Type', 'application/wasm');
  } else {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(found, (err) => {
    if (!err || isClientAbortError(err)) return;
    console.error(`[TrustLens AI][Detectra] Error serving ORT asset "${requested}":`, err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to stream ONNX Runtime asset.' });
    }
  });
}
