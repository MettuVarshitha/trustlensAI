import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'stream/web';

const MODEL_DOWNLOAD_URL =
  'https://huggingface.co/TensorFold/detectra-v1/resolve/main/model.onnx';
const DETECTRA_MODEL_SHA256 =
  '1414b9aafaa01a644ed706224973f09b53a1388282104409862df9893b1b962b';
const MIN_EXPECTED_MODEL_BYTES = 10 * 1024 * 1024; // ~41.66 MiB expected

const rootDir = process.cwd();
const modelDir = path.resolve(rootDir, 'public', 'models', 'detectra');
const modelFilePath = path.join(modelDir, 'model.onnx');
const ortDistDir = path.resolve(rootDir, 'node_modules', 'onnxruntime-web', 'dist');
const publicOrtDir = path.resolve(rootDir, 'public', 'ort');

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function copyLocalOrtWasmAssets(): number {
  if (!fs.existsSync(ortDistDir)) {
    throw new Error(
      'onnxruntime-web is not installed. Run npm install before setting up Detectra assets.'
    );
  }
  fs.mkdirSync(publicOrtDir, { recursive: true });
  const entries = fs.readdirSync(ortDistDir);
  const wasmFiles = entries.filter(
    (name) => name.startsWith('ort-wasm') && (name.endsWith('.wasm') || name.endsWith('.mjs'))
  );

  for (const filename of wasmFiles) {
    const src = path.join(ortDistDir, filename);
    const dest = path.join(publicOrtDir, filename);
    fs.copyFileSync(src, dest);
  }

  return wasmFiles.length;
}

async function ensureDetectraModel(forceDownload: boolean): Promise<{
  downloaded: boolean;
  bytes: number;
}> {
  fs.mkdirSync(modelDir, { recursive: true });

  if (!forceDownload && fs.existsSync(modelFilePath)) {
    const stat = fs.statSync(modelFilePath);
    if (stat.size >= MIN_EXPECTED_MODEL_BYTES) {
      const actualHash = await sha256File(modelFilePath);
      if (actualHash === DETECTRA_MODEL_SHA256) {
        return { downloaded: false, bytes: stat.size };
      }
      console.warn(
        `Existing model.onnx SHA-256 mismatch (got ${actualHash}); re-downloading...`
      );
    } else {
      console.warn(
        `Existing model.onnx is smaller than expected (${formatMb(stat.size)}); re-downloading...`
      );
    }
  }

  console.log(`Downloading Detectra v3 ONNX model from ${MODEL_DOWNLOAD_URL}...`);
  const response = await fetch(MODEL_DOWNLOAD_URL, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'TrustLens-AI-Detectra-Setup/1.0',
    },
  });

  if (!response.ok || !response.body) {
    throw new Error(
      `Failed to download model.onnx (HTTP ${response.status} ${response.statusText}).`
    );
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new Error(
      'Model download returned HTML instead of an ONNX binary file. Verify network access or download model.onnx manually into public/models/detectra/model.onnx.'
    );
  }

  const tmpPath = `${modelFilePath}.tmp`;
  try {
    const nodeStream = Readable.fromWeb(response.body as unknown as NodeWebReadableStream);
    await pipeline(nodeStream, fs.createWriteStream(tmpPath));

    const stat = fs.statSync(tmpPath);
    if (stat.size < MIN_EXPECTED_MODEL_BYTES) {
      throw new Error(
        `Downloaded file is unexpectedly small (${formatMb(stat.size)}). Expected ~41.66 MB.`
      );
    }

    const actualHash = await sha256File(tmpPath);
    if (actualHash !== DETECTRA_MODEL_SHA256) {
      throw new Error(
        `Downloaded model.onnx SHA-256 mismatch (expected ${DETECTRA_MODEL_SHA256}, got ${actualHash}).`
      );
    }

    fs.renameSync(tmpPath, modelFilePath);
    return { downloaded: true, bytes: stat.size };
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
    throw err;
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const force = args.has('--force');
  const skipModel = args.has('--ort-only');

  console.log('\n=== TrustLens AI: Detectra v3 Local Asset Provisioning ===\n');

  const copiedCount = copyLocalOrtWasmAssets();
  console.log(`[OK] Copied ${copiedCount} ONNX Runtime Web WASM/MJS file(s) -> public/ort/`);

  if (!skipModel) {
    const result = await ensureDetectraModel(force);
    console.log(
      result.downloaded
        ? `[OK] Downloaded model.onnx (${formatMb(result.bytes)}) -> public/models/detectra/model.onnx`
        : `[OK] Verified existing local model.onnx (${formatMb(result.bytes)}) at public/models/detectra/model.onnx`
    );
  }

  console.log('\nDetectra v3 local assets are ready.\n');
}

main().catch((err) => {
  console.error(
    'Detectra asset setup failed:',
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});
