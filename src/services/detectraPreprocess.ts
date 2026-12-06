export const DETECTRA_SHORTEST_EDGE = 440;
export const DETECTRA_CROP_SIZE = 384;
export const DETECTRA_MIN_DIMENSION = 128;

export const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
export const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

/**
 * Upstream Detectra v3 (TensorFold/detectra-v1) Platt scaling parameters.
 * Maps raw model output logit -> calibrated AI probability via:
 *   calibratedScore = sigmoid(DETECTRA_PLATT_SCALE * rawLogit + DETECTRA_PLATT_BIAS)
 */
export const DETECTRA_PLATT_SCALE = 1.121656;
export const DETECTRA_PLATT_BIAS = 0.506874;

/**
 * Thresholds evaluated against the Platt-calibrated score in (0, 1):
 * - Below 0.35: Low AI Signal (Likely Genuine advisory; never proof of authenticity)
 * - 0.35 to below 0.65: Uncertain – Manual Review Required
 * - 0.65 and above: Elevated AI Signal (Likely AI-Generated advisory; never auto-rejects claims)
 */
export const DETECTRA_LOW_THRESHOLD = 0.35;
export const DETECTRA_HIGH_THRESHOLD = 0.65;

export type DetectraAdvisoryBand =
  | 'low_ai_signal'
  | 'uncertain_manual_review'
  | 'elevated_ai_signal';

export interface DetectraResizeDimensions {
  resizedWidth: number;
  resizedHeight: number;
  cropLeft: number;
  cropTop: number;
}

export interface DetectraPreprocessOutput {
  data: Float32Array;
  dims: [1, 3, 384, 384];
  resizedWidth: number;
  resizedHeight: number;
  cropLeft: number;
  cropTop: number;
}

/**
 * Computes aspect-ratio-preserving dimensions where the shortest edge equals 440 px,
 * along with the exact centered 384x384 crop offsets.
 */
export function computeShortestEdgeResizeDimensions(
  width: number,
  height: number,
  shortestEdge = DETECTRA_SHORTEST_EDGE,
  cropSize = DETECTRA_CROP_SIZE
): DetectraResizeDimensions {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid image dimensions for Detectra preprocessing.');
  }

  let resizedWidth: number;
  let resizedHeight: number;

  if (width <= height) {
    resizedWidth = shortestEdge;
    resizedHeight = Math.max(shortestEdge, Math.round((height / width) * shortestEdge));
  } else {
    resizedHeight = shortestEdge;
    resizedWidth = Math.max(shortestEdge, Math.round((width / height) * shortestEdge));
  }

  const cropLeft = Math.floor((resizedWidth - cropSize) / 2);
  const cropTop = Math.floor((resizedHeight - cropSize) / 2);

  return { resizedWidth, resizedHeight, cropLeft, cropTop };
}

/**
 * Catmull-Rom cubic kernel (a = -0.5, matching Sharp/libvips `cubic` kernel).
 */
function catmullRomWeight(x: number): number {
  const ax = Math.abs(x);
  if (ax < 1) {
    return (1.5 * ax - 2.5) * ax * ax + 1;
  }
  if (ax < 2) {
    return ((-0.5 * ax + 2.5) * ax - 4) * ax + 2;
  }
  return 0;
}

interface AxisTapTable {
  starts: Int32Array;
  counts: Int32Array;
  offsets: Int32Array;
  weights: Float32Array;
  minSrc: number;
  maxSrc: number;
}

function buildAntialiasedCubicAxisTable(
  srcLen: number,
  dstLen: number,
  cropStart: number,
  cropCount: number
): AxisTapTable {
  const scale = srcLen / dstLen;
  // Widen filter support proportionally when downsampling so all covered pixels contribute (antialiasing).
  const support = scale > 1 ? 2 * scale : 2;
  const invSupportScale = scale > 1 ? 1 / scale : 1;
  const maxTaps = Math.ceil(support * 2) + 2;

  const starts = new Int32Array(cropCount);
  const counts = new Int32Array(cropCount);
  const offsets = new Int32Array(cropCount);
  const weights = new Float32Array(cropCount * maxTaps);

  let weightCursor = 0;
  let minSrc = srcLen - 1;
  let maxSrc = 0;

  for (let i = 0; i < cropCount; i += 1) {
    const dstCoord = cropStart + i;
    const center = (dstCoord + 0.5) * scale - 0.5;
    const left = Math.max(0, Math.ceil(center - support));
    const right = Math.min(srcLen - 1, Math.floor(center + support));

    starts[i] = left;
    offsets[i] = weightCursor;

    let sum = 0;
    let count = 0;
    for (let srcCoord = left; srcCoord <= right; srcCoord += 1) {
      const w = catmullRomWeight((srcCoord - center) * invSupportScale);
      if (w !== 0) {
        weights[weightCursor + count] = w;
        sum += w;
        count += 1;
      }
    }

    if (count === 0 || Math.abs(sum) < 1e-8) {
      const clamped = Math.max(0, Math.min(srcLen - 1, Math.round(center)));
      starts[i] = clamped;
      counts[i] = 1;
      weights[weightCursor] = 1;
      weightCursor += 1;
      if (clamped < minSrc) minSrc = clamped;
      if (clamped > maxSrc) maxSrc = clamped;
    } else {
      const invSum = 1 / sum;
      for (let k = 0; k < count; k += 1) {
        weights[weightCursor + k] *= invSum;
      }
      counts[i] = count;
      weightCursor += count;
      if (left < minSrc) minSrc = left;
      if (right > maxSrc) maxSrc = right;
    }
  }

  return {
    starts,
    counts,
    offsets,
    weights: weights.subarray(0, weightCursor),
    minSrc,
    maxSrc,
  };
}

/**
 * Packs an already antialiased-resized & center-cropped 384x384 RGBA buffer into
 * an ImageNet-normalized NCHW Float32Array tensor [1, 3, 384, 384] in RGB channel order.
 *
 * Used by the Sharp backend (which executes antialiased cubic resize + 384x384 crop in libvips).
 */
export function packRgbaCrop384ToDetectraTensor(
  rgba384: Uint8ClampedArray | Uint8Array,
  resizedWidth = DETECTRA_CROP_SIZE,
  resizedHeight = DETECTRA_CROP_SIZE,
  cropLeft = 0,
  cropTop = 0
): DetectraPreprocessOutput {
  const cropSize = DETECTRA_CROP_SIZE;
  const planeSize = cropSize * cropSize;
  if (rgba384.length < planeSize * 4) {
    throw new Error('Cropped RGBA pixel buffer is smaller than 384x384x4.');
  }

  const tensorData = new Float32Array(3 * planeSize);
  const inv255 = 1 / 255;
  const meanR = IMAGENET_MEAN[0];
  const meanG = IMAGENET_MEAN[1];
  const meanB = IMAGENET_MEAN[2];
  const invStdR = 1 / IMAGENET_STD[0];
  const invStdG = 1 / IMAGENET_STD[1];
  const invStdB = 1 / IMAGENET_STD[2];

  for (let i = 0; i < planeSize; i += 1) {
    const off = i * 4;
    tensorData[i] = (rgba384[off] * inv255 - meanR) * invStdR;
    tensorData[planeSize + i] = (rgba384[off + 1] * inv255 - meanG) * invStdG;
    tensorData[2 * planeSize + i] = (rgba384[off + 2] * inv255 - meanB) * invStdB;
  }

  return {
    data: tensorData,
    dims: [1, 3, 384, 384],
    resizedWidth,
    resizedHeight,
    cropLeft,
    cropTop,
  };
}

/**
 * Antialiased Detectra v3 (TensorFold/detectra-v1) preprocessing pipeline from raw RGBA pixels:
 * 1. Separable antialiased Catmull-Rom cubic downsampling (support scaled by src/dst)
 *    to shortest edge 440 px + 384x384 center crop.
 * 2. Clamp interpolated channels to [0, 255] and rescale to [0, 1] in RGB channel order.
 * 3. Normalize using ImageNet mean [0.485, 0.456, 0.406] and std [0.229, 0.224, 0.225].
 * 4. Pack into NCHW Float32Array of shape [1, 3, 384, 384].
 */
export function preprocessRgbaToDetectraTensor(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): DetectraPreprocessOutput {
  if (rgba.length < width * height * 4) {
    throw new Error('RGBA pixel buffer is smaller than expected image dimensions.');
  }

  const { resizedWidth, resizedHeight, cropLeft, cropTop } =
    computeShortestEdgeResizeDimensions(width, height);

  const cropSize = DETECTRA_CROP_SIZE;
  const planeSize = cropSize * cropSize;
  const tensorData = new Float32Array(3 * planeSize);

  const xTable = buildAntialiasedCubicAxisTable(width, resizedWidth, cropLeft, cropSize);
  const yTable = buildAntialiasedCubicAxisTable(height, resizedHeight, cropTop, cropSize);

  const activeRowCount = yTable.maxSrc - yTable.minSrc + 1;
  // Pass 1: Horizontal antialiased cubic resampling for only the source rows required by the 384 crop
  const horizRgb = new Float32Array(activeRowCount * cropSize * 3);

  for (let sy = yTable.minSrc; sy <= yTable.maxSrc; sy += 1) {
    const srcRowByteOffset = sy * width * 4;
    const dstRowFloatOffset = (sy - yTable.minSrc) * cropSize * 3;

    for (let cx = 0; cx < cropSize; cx += 1) {
      const startX = xTable.starts[cx];
      const countX = xTable.counts[cx];
      const wOff = xTable.offsets[cx];

      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < countX; k += 1) {
        const w = xTable.weights[wOff + k];
        const px = srcRowByteOffset + (startX + k) * 4;
        r += rgba[px] * w;
        g += rgba[px + 1] * w;
        b += rgba[px + 2] * w;
      }

      const outIdx = dstRowFloatOffset + cx * 3;
      horizRgb[outIdx] = r < 0 ? 0 : r > 255 ? 255 : r;
      horizRgb[outIdx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      horizRgb[outIdx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  }

  const inv255 = 1 / 255;
  const meanR = IMAGENET_MEAN[0];
  const meanG = IMAGENET_MEAN[1];
  const meanB = IMAGENET_MEAN[2];
  const invStdR = 1 / IMAGENET_STD[0];
  const invStdG = 1 / IMAGENET_STD[1];
  const invStdB = 1 / IMAGENET_STD[2];

  // Pass 2: Vertical antialiased cubic resampling + RGB ImageNet normalization into NCHW [1, 3, 384, 384]
  for (let cy = 0; cy < cropSize; cy += 1) {
    const startY = yTable.starts[cy];
    const countY = yTable.counts[cy];
    const wOff = yTable.offsets[cy];
    const dstRowOffset = cy * cropSize;

    for (let cx = 0; cx < cropSize; cx += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      const colOffset = cx * 3;

      for (let k = 0; k < countY; k += 1) {
        const w = yTable.weights[wOff + k];
        const rowOffset = (startY + k - yTable.minSrc) * cropSize * 3 + colOffset;
        r += horizRgb[rowOffset] * w;
        g += horizRgb[rowOffset + 1] * w;
        b += horizRgb[rowOffset + 2] * w;
      }

      const clampedR = r < 0 ? 0 : r > 255 ? 255 : r;
      const clampedG = g < 0 ? 0 : g > 255 ? 255 : g;
      const clampedB = b < 0 ? 0 : b > 255 ? 255 : b;

      const pixelIdx = dstRowOffset + cx;
      tensorData[pixelIdx] = (clampedR * inv255 - meanR) * invStdR;
      tensorData[planeSize + pixelIdx] = (clampedG * inv255 - meanG) * invStdG;
      tensorData[2 * planeSize + pixelIdx] = (clampedB * inv255 - meanB) * invStdB;
    }
  }

  return {
    data: tensorData,
    dims: [1, 3, 384, 384],
    resizedWidth,
    resizedHeight,
    cropLeft,
    cropTop,
  };
}

/**
 * Numerically stable logistic sigmoid: 1 / (1 + exp(-x)).
 *
 * NOTE: Expects a real-valued log-odds scalar `x` (either raw or already Platt-scaled).
 * For Detectra's raw model output logit, call `calibrateDetectraLogit(rawLogit)` instead
 * so Platt calibration is applied exactly once.
 */
export function sigmoid(x: number): number {
  if (!Number.isFinite(x)) {
    return Number.NaN;
  }
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

/**
 * Applies Detectra v3's upstream Platt calibration to a RAW model output logit:
 *   calibratedScore = sigmoid(1.121656 * rawLogit + 0.506874)
 *
 * IMPORTANT:
 * - Input `rawLogit` MUST be the uncalibrated scalar from the `logit` output tensor.
 * - NEVER pass an already-calibrated probability or score to this function.
 */
export function calibrateDetectraLogit(rawLogit: number): number {
  if (!Number.isFinite(rawLogit)) {
    return Number.NaN;
  }
  return sigmoid(DETECTRA_PLATT_SCALE * rawLogit + DETECTRA_PLATT_BIAS);
}

/**
 * Maps a Platt-calibrated Detectra score in (0, 1) into TrustLens AI's 3-band non-decisive advisory scale:
 * - Below 0.35: Low AI Signal (Likely Genuine advisory; never proof of authenticity)
 * - 0.35 to below 0.65: Uncertain – Manual Review Required
 * - 0.65 and above: Elevated AI Signal (Likely AI-Generated advisory; requires human review)
 *
 * IMPORTANT: Input `calibratedScore` MUST already be Platt-calibrated via `calibrateDetectraLogit(rawLogit)`.
 */
export function classifyDetectraScore(calibratedScore: number): {
  band: DetectraAdvisoryBand;
  label: string;
  summary: string;
} {
  if (!Number.isFinite(calibratedScore)) {
    return {
      band: 'uncertain_manual_review',
      label: 'Uncertain – Manual Review Required',
      summary: 'Detector output was non-numeric; route to human administrator review.',
    };
  }
  if (calibratedScore < DETECTRA_LOW_THRESHOLD) {
    return {
      band: 'low_ai_signal',
      label: 'Low AI Signal',
      summary:
        'Calibrated neural AI signal is below 0.35. Supporting indicator only—a low score does not prove image authenticity and remains open to human review.',
    };
  }
  if (calibratedScore >= DETECTRA_HIGH_THRESHOLD) {
    return {
      band: 'elevated_ai_signal',
      label: 'Elevated AI Signal',
      summary:
        'Calibrated neural AI signal is at or above 0.65. Supporting indicator only—requires human verification and must never automatically reject a customer claim.',
    };
  }
  return {
    band: 'uncertain_manual_review',
    label: 'Uncertain – Manual Review Required',
    summary:
      'Calibrated neural AI signal falls in the 0.35–0.65 uncertain band. Manual administrator review is required.',
  };
}
