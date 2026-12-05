import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { config } from '../config.ts';
import { db } from '../database/db.ts';
import { requireAuth } from '../middleware/auth.ts';
import { downloadImageFromSupabaseStorage } from '../services/supabaseClient.ts';
import { getImageFileRecordSupabase } from '../services/supabaseRepository.ts';

const router = Router();

router.get('/:imageId/file', requireAuth, async (req, res) => {
  const imageId = Number(req.params.imageId);
  if (!Number.isInteger(imageId) || imageId <= 0) {
    res.status(400).json({ error: 'Invalid image ID.' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    const record = await getImageFileRecordSupabase(
      imageId,
      { id: String(req.user!.id), role: req.user!.role },
      req.accessToken
    );

    if (!record) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }

    // Strict owner/admin isolation check in addition to Storage & Table RLS
    if (req.user!.role !== 'admin' && String(record.customer_id) !== String(req.user!.id)) {
      res.status(403).json({ error: 'Access denied to this claim image.' });
      return;
    }

    const cloudBuf = await downloadImageFromSupabaseStorage(record.storage_path, {
      userAccessToken: req.user!.role === 'customer' ? req.accessToken : undefined,
    });
    if (!cloudBuf) {
      res.status(404).json({ error: 'Stored image file not found in cloud storage.' });
      return;
    }

    res.setHeader('Content-Type', record.mime_type);
    res.setHeader('Content-Length', String(cloudBuf.length));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (record.mime_type === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    }
    res.send(cloudBuf);
    return;
  }

  const record = db
    .prepare(
      `SELECT ui.id, ui.file_path, ui.mime_type, ui.original_filename, ui.supabase_storage_path, c.customer_id
       FROM uploaded_images ui
       JOIN claims c ON c.id = ui.claim_id
       WHERE ui.id = ?`
    )
    .get(imageId) as
    | {
        id: number;
        file_path: string;
        mime_type: string;
        original_filename: string;
        supabase_storage_path: string | null;
        customer_id: number;
      }
    | undefined;

  if (!record) {
    res.status(404).json({ error: 'Image not found.' });
    return;
  }

  // Enforce strict customer isolation: only admin or owning customer can inspect image
  if (req.user!.role !== 'admin' && String(record.customer_id) !== String(req.user!.id)) {
    res.status(403).json({ error: 'Access denied to this claim image.' });
    return;
  }

  const resolvedPath = path.resolve(config.uploadDir, path.basename(record.file_path));
  if (fs.existsSync(resolvedPath)) {
    const stat = fs.statSync(resolvedPath);
    res.setHeader('Content-Type', record.mime_type);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (record.mime_type === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    }
    const stream = fs.createReadStream(resolvedPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to read stored image file.' });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
    return;
  }

  // Fallback to private Supabase Storage bucket when mirrored there
  if (record.supabase_storage_path) {
    const cloudBuf = await downloadImageFromSupabaseStorage(record.supabase_storage_path);
    if (cloudBuf) {
      res.setHeader('Content-Type', record.mime_type);
      res.setHeader('Content-Length', String(cloudBuf.length));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(cloudBuf);
      return;
    }
  }

  res.status(404).json({ error: 'Stored image file not found on disk or cloud storage.' });
});

export default router;
