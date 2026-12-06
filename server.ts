import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { config } from './server/config.ts';
import { initializeDatabase } from './server/database/db.ts';
import { seedDemoDataIfNeeded } from './server/database/demoSeeder.ts';
import { verifySameOriginForCookieAuth } from './server/middleware/auth.ts';
import { corsMiddleware } from './server/middleware/cors.ts';
import adminRoutes from './server/routes/adminRoutes.ts';
import authRoutes from './server/routes/authRoutes.ts';
import customerRoutes from './server/routes/customerRoutes.ts';
import healthRoutes from './server/routes/healthRoutes.ts';
import imageRoutes from './server/routes/imageRoutes.ts';
import {
  ensureSupabaseStorageBucket,
  validateSupabaseEnv,
} from './server/services/supabaseClient.ts';
import {
  handleDetectraModelRequest,
  handleDetectraOrtAssetRequest,
  warmupDetectraAssets,
} from './server/services/detectraAssetService.ts';
import { recoverStuckPendingClaimsSupabase } from './server/services/supabaseRepository.ts';
import { logMemoryUsage } from './server/services/memoryMonitor.ts';

async function bootstrap() {
  sharp.cache(false);
  sharp.concurrency(1);
  fs.mkdirSync(config.uploadDir, { recursive: true });
  fs.accessSync(config.uploadDir, fs.constants.R_OK | fs.constants.W_OK);

  const supabaseEnv = validateSupabaseEnv();
  if (!supabaseEnv.configured) {
    const details = [
      supabaseEnv.missing.length > 0 ? `missing=[${supabaseEnv.missing.join(', ')}]` : null,
      supabaseEnv.invalid.length > 0 ? `invalid=[${supabaseEnv.invalid.join('; ')}]` : null,
    ]
      .filter(Boolean)
      .join(' ');
    const message = `[Supabase Env Validation] Required Supabase environment variables are not configured (${details}). Set them in .env or environment secrets to enable Supabase connectivity.`;
    if (config.supabase.strictEnv || config.dataBackend === 'supabase') {
      throw new Error(message);
    }
    console.warn(message);
  } else {
    console.log(
      `[Supabase Env Validation] Environment variables validated (active backend: ${config.dataBackend}, storage bucket: ${supabaseEnv.storageBucket}).`
    );
    if (supabaseEnv.warnings.length > 0) {
      console.warn(`[Supabase Env Validation] ${supabaseEnv.warnings.join(' ')}`);
    }
    ensureSupabaseStorageBucket()
      .then((res) => {
        if (res.ready) {
          console.log(`[Supabase Storage] ${res.message}`);
        } else {
          console.warn(`[Supabase Storage] Bucket check warning: ${res.message}`);
        }
      })
      .catch(() => {});
  }

  if (config.dataBackend === 'sqlite') {
    initializeDatabase();
    seedDemoDataIfNeeded();
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(corsMiddleware);
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  app.use('/api/health', healthRoutes);
  app.use('/api', verifySameOriginForCookieAuth);

  app.use('/api/auth', authRoutes);
  app.use('/api/customer', customerRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/images', imageRoutes);

  // Explicit JSON 404 for any unmatched /api/* route so it never falls through to HTML SPA fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Centralized error handling (including Multer upload validation errors)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (!req.complete) {
      req.resume();
    }
    if (res.headersSent) {
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: 'Uploaded file exceeds the maximum allowed request size (50 MB).',
        });
        return;
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        res.status(400).json({
          error: 'A maximum of 4 product images can be uploaded per request.',
        });
        return;
      }
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 400;
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(status).json({ error: message });
  });

  // Serve local Detectra ONNX model and ONNX Runtime WASM/MJS binaries explicitly
  // before Vite dev middleware or SPA fallback so they never return index.html.
  app.get('/models/detectra/model.onnx', handleDetectraModelRequest);
  app.use('/models', (_req, res) => {
    res.status(404).json({ error: 'Model asset not found.' });
  });
  app.get('/ort/:filename', handleDetectraOrtAssetRequest);
  app.use('/ort', (_req, res) => {
    res.status(404).json({ error: 'ONNX Runtime asset not found.' });
  });

  if (config.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api')) {
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`TrustLens AI server running at http://localhost:${config.port}`);
    logMemoryUsage('server:startup');
    warmupDetectraAssets();
    if (config.dataBackend === 'supabase' && supabaseEnv.configured) {
      setTimeout(() => {
        void recoverStuckPendingClaimsSupabase();
      }, 10_000);
    }
  });

  // Prevent Node's default 5s keepAliveTimeout from racing with Nginx/Cloud Run reverse proxies
  // and causing ECONNRESET ("Network error during image upload") on multipart POST uploads.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 300_000;
}

bootstrap().catch((err) => {
  console.error('Failed to start TrustLens AI server:', err);
  process.exit(1);
});
