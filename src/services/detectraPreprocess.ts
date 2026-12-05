export const DETECTRA_SHORTEST_EDGE = 440;
export const DETECTRA_CROP_SIZE = 384;
export const DETECTRA_MIN_DIMENSION = 128;

export const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
export const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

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
 * Exact Detectra v3 (TensorFold/detectra-v1) preprocessing pipeline:
 * 1. Resize shortest edge to 440 px using exact bilinear interpolation.
 * 2. Center crop to 384 x 384.
 * 3. Rescale pixel values from [0, 255] to [0, 1].
 * 4. Normalize RGB channels using ImageNet mean [0.485, 0.456, 0.406] and std [0.229, 0.224, 0.225].
 * 5. Pack into NCHW Float32Array of shape [1, 3, 384, 384].
 *
 * Sampling directly across the 384x384 center-crop coordinates of the 440-shortest-edge
 * grid is mathematically identical to resizing the entire frame first and then center-cropping,
 * while avoiding intermediate buffer allocations and browser canvas interpolation differences.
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

  const scaleX = width / resizedWidth;
  const scaleY = height / resizedHeight;
  const maxSrcX = width - 1;
  const maxSrcY = height - 1;

  const inv255 = 1 / 255;
  const meanR = IMAGENET_MEAN[0];
  const meanG = IMAGENET_MEAN[1];
  const meanB = IMAGENET_MEAN[2];
  const invStdR = 1 / IMAGENET_STD[0];
  const invStdG = 1 / IMAGENET_STD[1];
  const invStdB = 1 / IMAGENET_STD[2];

  // Precompute horizontal bilinear interpolation indices & weights for the 384 crop columns
  const x0Arr = new Int32Array(cropSize);
  const x1Arr = new Int32Array(cropSize);
  const wxArr = new Float32Array(cropSize);

  for (let cx = 0; cx < cropSize; cx += 1) {
    const dstX = cropLeft + cx;
    const rawSrcX = (dstX + 0.5) * scaleX - 0.5;
    const clampedX = rawSrcX < 0 ? 0 : rawSrcX > maxSrcX ? maxSrcX : rawSrcX;
    const x0 = Math.floor(clampedX);
    const x1 = x0 < maxSrcX ? x0 + 1 : maxSrcX;
    x0Arr[cx] = x0;
    x1Arr[cx] = x1;
    wxArr[cx] = clampedX - x0;
  }

  for (let cy = 0; cy < cropSize; cy += 1) {
    const dstY = cropTop + cy;
    const rawSrcY = (dstY + 0.5) * scaleY - 0.5;
    const clampedY = rawSrcY < 0 ? 0 : rawSrcY > maxSrcY ? maxSrcY : rawSrcY;
    const y0 = Math.floor(clampedY);
    const y1 = y0 < maxSrcY ? y0 + 1 : maxSrcY;
    const wy = clampedY - y0;
    const oneMinusWy = 1 - wy;

    const row0Offset = y0 * width * 4;
    const row1Offset = y1 * width * 4;
    const dstRowOffset = cy * cropSize;

    for (let cx = 0; cx < cropSize; cx += 1) {
      const x0Off = x0Arr[cx] * 4;
      const x1Off = x1Arr[cx] * 4;
      const wx = wxArr[cx];
      const oneMinusWx = 1 - wx;

      const w00 = oneMinusWx * oneMinusWy;
      const w10 = wx * oneMinusWy;
      const w01 = oneMinusWx * wy;
      const w11 = wx * wy;

      const i00 = row0Offset + x0Off;
      const i10 = row0Offset + x1Off;
      const i01 = row1Offset + x0Off;
      const i11 = row1Offset + x1Off;

      const r = rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11;
      const g =
        rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11;
      const b =
        rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11;

      const pixelIdx = dstRowOffset + cx;
      tensorData[pixelIdx] = (r * inv255 - meanR) * invStdR;
      tensorData[planeSize + pixelIdx] = (g * inv255 - meanG) * invStdG;
      tensorData[2 * planeSize + pixelIdx] = (b * inv255 - meanB) * invStdB;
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
 * Numerically stable sigmoid mapping raw logit -> (0, 1) model score.
 */
export function sigmoid(logit: number): number {
  if (!Number.isFinite(logit)) {
    return Number.NaN;
  }
  if (logit >= 0) {
    const z = Math.exp(-logit);
    return 1 / (1 + z);
  }
  const z = Math.exp(logit);
  return z / (1 + z);
}

/**
 * Maps a Detectra sigmoid score into TrustLens AI's 3-band non-decisive advisory scale:
 * - < 0.35: Low AI Signal
 * - 0.35 to < 0.65: Uncertain – Manual Review Required
 * - >= 0.65: Elevated AI Signal
 */
export function classifyDetectraScore(score: number): {
  band: DetectraAdvisoryBand;
  label: string;
  summary: string;
} {
  if (!Number.isFinite(score)) {
    return {
      band: 'uncertain_manual_review',
      label: 'Uncertain – Manual Review Required',
      summary: 'Detector output was non-numeric; route to human administrator review.',
    };
  }
  if (score < DETECTRA_LOW_THRESHOLD) {
    return {
      band: 'low_ai_signal',
      label: 'Low AI Signal',
      summary:
        'On-device neural signal is below 0.35. Supporting indicator only—not proof of authenticity.',
    };
  }
  if (score >= DETECTRA_HIGH_THRESHOLD) {
    return {
      band: 'elevated_ai_signal',
      label: 'Elevated AI Signal',
      summary:
        'On-device neural signal is at or above 0.65. Supporting indicator only—requires human verification and never auto-rejects claims.',
    };
  }
  return {
    band: 'uncertain_manual_review',
    label: 'Uncertain – Manual Review Required',
    summary:
      'On-device neural signal falls in the 0.35–0.65 uncertain band. Manual administrator review is recommended.',
  };
}
