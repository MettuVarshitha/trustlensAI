import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

export const DETECTRA_MODEL_URL =
  'https://huggingface.co/TensorFold/detectra-v1/resolve/main/model.onnx';
export const DETECTRA_MODEL_SHA256 =
  '1414b9aafaa01a644ed706224973f09b53a1388282104409862df9893b1b962b';
export const DETECTRA_MODEL_BYTES = 43_684_258;
export const MIN_EXPECTED_MODEL_BYTES = 10 * 1024 * 1024; // ~41.66 MiB expected

const rootDir = process.cwd();
const modelDir = path.resolve(rootDir, 'public', 'models', 'detectra');
const modelFilePath = path.join(modelDir, 'model.onnx');
const ortDistDir = path.resolve(rootDir, 'node_modules', 'onnxruntime-web', 'dist');
const publicOrtDir = path.resolve(rootDir, 'public', 'ort');

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function copyLocalOrtWasmAssets() {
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

  let copied = 0;
  for (const filename of wasmFiles) {
    const src = path.join(ortDistDir, filename);
    const dest = path.join(publicOrtDir, filename);
    const srcStat = fs.statSync(src);
    if (fs.existsSync(dest)) {
      const destStat = fs.statSync(dest);
      if (destStat.size === srcStat.size) {
        continue;
      }
    }
    fs.copyFileSync(src, dest);
    copied += 1;
  }

  return { total: wasmFiles.length, copied };
}

async function ensureDetectraModel(forceDownload) {
  fs.mkdirSync(modelDir, { recursive: true });

  if (!forceDownload && fs.existsSync(modelFilePath)) {
    const stat = fs.statSync(modelFilePath);
    if (stat.size === DETECTRA_MODEL_BYTES) {
      const actualHash = await sha256File(modelFilePath);
      if (actualHash === DETECTRA_MODEL_SHA256) {
        return { downloaded: false, bytes: stat.size, sha256: actualHash };
      }
      console.warn(
        `Existing model.onnx SHA-256 mismatch (got ${actualHash}); re-downloading official Detectra v3 weights...`
      );
    } else {
      console.warn(
        `Existing model.onnx size mismatch (expected ${DETECTRA_MODEL_BYTES} bytes, got ${stat.size} bytes); re-downloading...`
      );
    }
  }

  console.log(`Downloading Detectra v3 ONNX model from ${DETECTRA_MODEL_URL}...`);
  const response = await fetch(DETECTRA_MODEL_URL, {
    redirect: 'follow',
    signal: AbortSignal.timeout(90_000),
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

  const tmpPath = `${modelFilePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    const nodeStream = Readable.fromWeb(response.body);
    await pipeline(nodeStream, fs.createWriteStream(tmpPath));

    const stat = fs.statSync(tmpPath);
    if (stat.size < MIN_EXPECTED_MODEL_BYTES || stat.size !== DETECTRA_MODEL_BYTES) {
      throw new Error(
        `Downloaded file size mismatch (${formatMb(stat.size)} / ${stat.size} bytes). Expected ${DETECTRA_MODEL_BYTES} bytes.`
      );
    }

    const actualHash = await sha256File(tmpPath);
    if (actualHash !== DETECTRA_MODEL_SHA256) {
      throw new Error(
        `Downloaded model.onnx SHA-256 mismatch (expected ${DETECTRA_MODEL_SHA256}, got ${actualHash}).`
      );
    }

    fs.renameSync(tmpPath, modelFilePath);
    return { downloaded: true, bytes: stat.size, sha256: actualHash };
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

  const ortResult = copyLocalOrtWasmAssets();
  console.log(
    `[OK] ONNX Runtime Web WASM/MJS assets ready in public/ort/ (${ortResult.total} files, ${ortResult.copied} updated)`
  );

  if (!skipModel) {
    const result = await ensureDetectraModel(force);
    console.log(
      result.downloaded
        ? `[OK] Downloaded & verified model.onnx (${formatMb(result.bytes)}, sha256=${result.sha256.slice(0, 12)}...) -> public/models/detectra/model.onnx`
        : `[OK] Verified existing local model.onnx (${formatMb(result.bytes)}, sha256=${result.sha256.slice(0, 12)}...) at public/models/detectra/model.onnx`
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
