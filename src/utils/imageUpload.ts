export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/webp',
]);

export const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per image
export const MAX_IMAGES_PER_CLAIM = 4;
// Keep each multipart POST request well below Cloud Run / Nginx / corporate proxy limits
export const MAX_SAFE_BATCH_BYTES = 3.5 * 1024 * 1024; // 3.5 MB per HTTP request

function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

export function inferImageMimeType(file: File): string {
  const rawMime = (file.type || '').toLowerCase().trim();
  if (rawMime === 'image/jpg' || rawMime === 'image/pjpeg') return 'image/jpeg';
  if (rawMime === 'image/x-png') return 'image/png';
  if (ALLOWED_IMAGE_MIME_TYPES.has(rawMime)) return rawMime;

  const ext = getFileExtension(file.name);
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return rawMime;
}

export function validateSelectedImageFile(file: File): string | null {
  const ext = getFileExtension(file.name);
  const rawMime = (file.type || '').toLowerCase().trim();
  const validMime = rawMime !== '' && ALLOWED_IMAGE_MIME_TYPES.has(rawMime);
  const validExt = ALLOWED_IMAGE_EXTENSIONS.has(ext);

  if (!validMime && !validExt) {
    return `"${file.name}" has an unsupported format. Please upload JPG, JPEG, PNG, or WEBP.`;
  }

  if (file.size === 0) {
    return `"${file.name}" appears to be empty (0 bytes). Please choose a valid image file.`;
  }

  if (file.size > MAX_IMAGE_FILE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return `"${file.name}" (${sizeMb} MB) exceeds the 10 MB per-image limit.`;
  }

  return null;
}

/**
 * Copies a selected File's bytes into memory immediately upon selection.
 * This prevents Chrome's ERR_UPLOAD_FILE_CHANGED / detached file handle errors
 * when files are held across multi-step forms or selected from cloud-synced folders.
 */
export async function bufferSelectedFile(file: File): Promise<File> {
  const normalizedMime = inferImageMimeType(file) || 'image/jpeg';
  const buffer = await file.arrayBuffer();
  return new File([buffer], file.name, {
    type: normalizedMime,
    lastModified: file.lastModified || Date.now(),
  });
}

function renderCanvasToBlob(
  img: HTMLImageElement,
  maxDim: number,
  targetMime: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      const scale = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }

    // Fill white backdrop when converting transparent PNGs to JPEG
    if (targetMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
    }

    ctx.drawImage(img, 0, 0, width, height);
    canvas.toBlob((blob) => resolve(blob), targetMime, quality);
  });
}

/**
 * Resizes and compresses large images client-side while preserving crisp visual detail
 * for return inspection, keeping uploads fast and well inside proxy request limits.
 */
export async function optimizeImageForUpload(file: File): Promise<File> {
  const mime = inferImageMimeType(file) || 'image/jpeg';
  const safeInput =
    file.type === mime
      ? file
      : new File([await file.arrayBuffer()], file.name, {
          type: mime,
          lastModified: file.lastModified || Date.now(),
        });

  if (safeInput.size <= 700 * 1024) {
    return safeInput;
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(safeInput);

    img.onload = async () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const targetMime = mime === 'image/webp' ? 'image/webp' : 'image/jpeg';
        const targetExt = targetMime === 'image/webp' ? '.webp' : '.jpg';

        let blob = await renderCanvasToBlob(img, 1920, targetMime, 0.86);

        // If still large (> 2.2 MB), run one gentle second pass so it stays proxy-safe
        if (blob && blob.size > 2.2 * 1024 * 1024) {
          const smaller = await renderCanvasToBlob(img, 1600, targetMime, 0.78);
          if (smaller && smaller.size < blob.size) {
            blob = smaller;
          }
        }

        if (!blob || blob.size >= safeInput.size) {
          resolve(safeInput);
          return;
        }

        const baseName = safeInput.name.replace(/\.[^.]+$/, '') || 'evidence';
        resolve(
          new File([blob], `${baseName}${targetExt}`, {
            type: targetMime,
            lastModified: Date.now(),
          })
        );
      } catch {
        resolve(safeInput);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(safeInput);
    };

    img.src = objectUrl;
  });
}

export function buildSafeUploadBatches<T extends { file: File }>(
  items: T[],
  maxBatchBytes = MAX_SAFE_BATCH_BYTES
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let currentBytes = 0;

  for (const item of items) {
    if (current.length > 0 && currentBytes + item.file.size > maxBatchBytes) {
      batches.push(current);
      current = [item];
      currentBytes = item.file.size;
    } else {
      current.push(item);
      currentBytes += item.file.size;
    }
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return batches;
}
