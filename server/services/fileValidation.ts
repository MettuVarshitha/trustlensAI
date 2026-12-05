import fs from 'fs';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/webp',
]);

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Verifies magic bytes on disk to prevent disguised malicious payloads.
 */
export function validateImageSignature(filePath: string): { valid: boolean; detectedMime: string | null } {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);

    if (bytesRead < 4) {
      return { valid: false, detectedMime: null };
    }

    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { valid: true, detectedMime: 'image/jpeg' };
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytesRead >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return { valid: true, detectedMime: 'image/png' };
    }

    // WEBP: RIFF....WEBP
    if (
      bytesRead >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { valid: true, detectedMime: 'image/webp' };
    }

    return { valid: false, detectedMime: null };
  } catch {
    return { valid: false, detectedMime: null };
  }
}

export function isAllowedMime(mimeType: string): boolean {
  return ALLOWED_MIME_TYPES.has((mimeType || '').toLowerCase().trim());
}

export function isAllowedImageUpload(mimeType: string, originalFilename: string): boolean {
  if (isAllowedMime(mimeType)) {
    return true;
  }
  const normalizedMime = (mimeType || '').toLowerCase().trim();
  const dotIdx = (originalFilename || '').lastIndexOf('.');
  const ext = dotIdx >= 0 ? originalFilename.slice(dotIdx).toLowerCase() : '';
  // Some browsers/OSes send empty or octet-stream MIME for valid .jpg/.png/.webp files;
  // magic-byte inspection still enforces true file contents after upload.
  if (
    (normalizedMime === '' || normalizedMime === 'application/octet-stream') &&
    ALLOWED_EXTENSIONS.has(ext)
  ) {
    return true;
  }
  return false;
}
