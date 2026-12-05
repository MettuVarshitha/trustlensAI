import assert from 'assert';
import fs from 'fs';
import path from 'path';
import * as ort from 'onnxruntime-web';
import {
  DETECTRA_CROP_SIZE,
  DETECTRA_SHORTEST_EDGE,
  IMAGENET_MEAN,
  IMAGENET_STD,
  classifyDetectraScore,
  computeShortestEdgeResizeDimensions,
  preprocessRgbaToDetectraTensor,
  sigmoid,
} from '../src/services/detectraPreprocess.ts';

async function main() {
  console.log('\n=== Detectra v3 Preprocessing & Local ONNX Model Verification ===\n');

  // 1. Verify shortest-edge 440 resize + 384x384 center crop math
  const landscape = computeShortestEdgeResizeDimensions(1200, 800);
  assert.strictEqual(landscape.resizedHeight, DETECTRA_SHORTEST_EDGE);
  assert.strictEqual(landscape.resizedWidth, 660);
  assert.strictEqual(landscape.cropLeft, Math.floor((660 - 384) / 2));
  assert.strictEqual(landscape.cropTop, Math.floor((440 - 384) / 2));

  const portrait = computeShortestEdgeResizeDimensions(600, 1200);
  assert.strictEqual(portrait.resizedWidth, DETECTRA_SHORTEST_EDGE);
  assert.strictEqual(portrait.resizedHeight, 880);
  assert.strictEqual(portrait.cropLeft, 28);
  assert.strictEqual(portrait.cropTop, 248);

  const square = computeShortestEdgeResizeDimensions(512, 512);
  assert.strictEqual(square.resizedWidth, 440);
  assert.strictEqual(square.resizedHeight, 440);
  assert.strictEqual(square.cropLeft, 28);
  assert.strictEqual(square.cropTop, 28);
  console.log('[PASS] Shortest-edge 440px resize and 384x384 center crop dimensions verified.');

  // 2. Verify ImageNet normalization & NCHW [1, 3, 384, 384] tensor packing
  const testW = 500;
  const testH = 400;
  const uniformRgba = new Uint8ClampedArray(testW * testH * 4);
  for (let i = 0; i < testW * testH; i += 1) {
    uniformRgba[i * 4] = 128; // R
    uniformRgba[i * 4 + 1] = 64; // G
    uniformRgba[i * 4 + 2] = 192; // B
    uniformRgba[i * 4 + 3] = 255; // A
  }
  const prep = preprocessRgbaToDetectraTensor(uniformRgba, testW, testH);
  assert.deepStrictEqual(prep.dims, [1, 3, DETECTRA_CROP_SIZE, DETECTRA_CROP_SIZE]);
  assert.strictEqual(prep.data.length, 1 * 3 * 384 * 384);

  const expectedR = (128 / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
  const expectedG = (64 / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
  const expectedB = (192 / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
  const plane = 384 * 384;
  assert.ok(Math.abs(prep.data[0] - expectedR) < 1e-4, 'R channel normalization mismatch');
  assert.ok(Math.abs(prep.data[plane] - expectedG) < 1e-4, 'G channel normalization mismatch');
  assert.ok(Math.abs(prep.data[2 * plane] - expectedB) < 1e-4, 'B channel normalization mismatch');
  console.log('[PASS] Bilinear preprocessing, ImageNet mean/std normalization, and [1,3,384,384] layout verified.');

  // 3. Verify sigmoid & 3-band advisory classification
  assert.ok(Math.abs(sigmoid(0) - 0.5) < 1e-9);
  assert.ok(sigmoid(10) > 0.9999 && sigmoid(10) <= 1);
  assert.ok(sigmoid(-10) > 0 && sigmoid(-10) < 0.0001);
  assert.strictEqual(classifyDetectraScore(0.12).band, 'low_ai_signal');
  assert.strictEqual(classifyDetectraScore(0.35).band, 'uncertain_manual_review');
  assert.strictEqual(classifyDetectraScore(0.55).band, 'uncertain_manual_review');
  assert.strictEqual(classifyDetectraScore(0.65).band, 'elevated_ai_signal');
  assert.strictEqual(classifyDetectraScore(Number.NaN).band, 'uncertain_manual_review');
  console.log('[PASS] Sigmoid stability and 3-band advisory thresholds (<0.35 / 0.35-0.65 / >=0.65) verified.');

  // 4. Verify local public/ort/* and public/models/detectra/model.onnx assets + live ONNX inference
  const ortDir = path.resolve(process.cwd(), 'public', 'ort');
  const ortFiles = fs.existsSync(ortDir) ? fs.readdirSync(ortDir) : [];
  assert.ok(
    ortFiles.some((f) => f.endsWith('.wasm')),
    'Missing local .wasm runtime files in public/ort/'
  );
  console.log(`[PASS] Local ONNX Runtime WASM files present in public/ort/ (${ortFiles.length} files).`);

  const modelPath = path.resolve(process.cwd(), 'public', 'models', 'detectra', 'model.onnx');
  assert.ok(fs.existsSync(modelPath), `Missing local model file at ${modelPath}`);
  const modelBytes = fs.readFileSync(modelPath);
  assert.ok(modelBytes.byteLength > 10 * 1024 * 1024, 'model.onnx appears too small');
  console.log(`[PASS] Local model.onnx found (${(modelBytes.byteLength / (1024 * 1024)).toFixed(2)} MB).`);

  // Run a real ONNX Runtime inference pass using the downloaded model
  const session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
  });
  console.log(
    `[PASS] ONNX InferenceSession initialized | inputs=${JSON.stringify(session.inputNames)} | outputs=${JSON.stringify(session.outputNames)}`
  );

  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const inputTensor = new ort.Tensor('float32', prep.data, prep.dims);
  const t0 = Date.now();
  const outputs = await session.run({ [inputName]: inputTensor });
  const elapsedMs = Date.now() - t0;

  const outTensor = outputs[outputName];
  assert.ok(outTensor && outTensor.data && outTensor.data.length >= 1, 'Empty output tensor');
  const logit = Number(outTensor.data[0]);
  assert.ok(Number.isFinite(logit), `Expected finite logit, got ${logit}`);
  const score = sigmoid(logit);
  assert.ok(score > 0 && score < 1, `Expected sigmoid score in (0, 1), got ${score}`);

  console.log(
    `[PASS] Live model.onnx inference succeeded in ${elapsedMs}ms | logit=${logit.toFixed(4)} | sigmoid=${score.toFixed(4)} | band=${classifyDetectraScore(score).label}\n`
  );
}

main().catch((err) => {
  console.error('[FAIL] Detectra verification failed:', err);
  process.exit(1);
});
