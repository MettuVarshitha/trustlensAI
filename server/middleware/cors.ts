import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.ts';

const DEFAULT_ALLOWED_ORIGINS = ['https://trustlens-ai-seven.vercel.app'];

const DEV_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Content-Type, Authorization, X-Idempotency-Key, X-Requested-With, Accept';
const EXPOSED_HEADERS = 'X-TrustLens-Refreshed-Token';

export function normalizeHostHeader(raw: string): string {
  return raw.split(',')[0].trim().toLowerCase().replace(/:(80|443)$/, '');
}

function parseOrigin(raw: string | undefined): { origin: string; host: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return {
      origin: parsed.origin,
      host: normalizeHostHeader(parsed.host),
    };
  } catch {
    return null;
  }
}

function getConfiguredAllowedOrigins(): Set<string> {
  const allowed = new Set<string>(DEFAULT_ALLOWED_ORIGINS);

  const envCandidates = [
    process.env.APP_URL,
    process.env.FRONTEND_URL,
    ...(process.env.CORS_ALLOWED_ORIGINS || '').split(','),
  ];

  for (const candidate of envCandidates) {
    const parsed = parseOrigin(candidate);
    if (parsed) {
      allowed.add(parsed.origin);
    }
  }

  if (config.nodeEnv !== 'production') {
    for (const devOrigin of DEV_ALLOWED_ORIGINS) {
      allowed.add(devOrigin);
    }
  }

  return allowed;
}

export function resolveAllowedCorsOrigin(originHeader: string | undefined, req: Request): string | null {
  const parsed = parseOrigin(originHeader);
  if (!parsed) return null;

  const allowedOrigins = getConfiguredAllowedOrigins();
  if (allowedOrigins.has(parsed.origin)) {
    return parsed.origin;
  }

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (host) {
    const expectedHost = normalizeHostHeader(String(host));
    if (parsed.host === expectedHost) {
      return parsed.origin;
    }
  }

  return null;
}

export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.vary('Origin');

  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const allowedOrigin = rawOrigin ? resolveAllowedCorsOrigin(rawOrigin, req) : null;

  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);
  }

  if (req.method.toUpperCase() === 'OPTIONS') {
    if (rawOrigin && !allowedOrigin) {
      res.status(403).json({ error: 'Cross-origin preflight request rejected.' });
      return;
    }
    res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
    res.setHeader('Access-Control-Max-Age', '86400');
    res.status(204).end();
    return;
  }

  next();
}
