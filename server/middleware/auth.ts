import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.ts';
import { db } from '../database/db.ts';
import {
  getSupabaseAdminClient,
  refreshSupabaseSession,
  verifySupabaseAccessToken,
} from '../services/supabaseClient.ts';

export type UserId = string | number;

export interface AuthUser {
  id: UserId;
  full_name: string;
  email: string;
  role: 'customer' | 'admin';
  phone?: string;
  address?: string;
  is_demo?: number;
  created_at?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      accessToken?: string;
    }
  }
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = decodeURIComponent(pair.slice(idx + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}

function normalizeHostHeader(raw: string): string {
  return raw.split(',')[0].trim().toLowerCase().replace(/:(80|443)$/, '');
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && /^https:\/\//i.test(origin)) {
    return true;
  }
  const referer = req.headers.referer;
  if (typeof referer === 'string' && /^https:\/\//i.test(referer)) {
    return true;
  }
  const appUrl = (process.env.APP_URL || '').trim();
  if (/^https:\/\//i.test(appUrl)) {
    try {
      const appHost = new URL(appUrl).host.toLowerCase();
      const forwardedHost = req.headers['x-forwarded-host'];
      if (typeof forwardedHost === 'string' && normalizeHostHeader(forwardedHost) === appHost) {
        return true;
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return false;
}

export function signAuthToken(user: AuthUser): string {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, full_name: user.full_name },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'] }
  );
}

export function setAuthCookie(
  req: Request,
  res: Response,
  token: string,
  refreshToken?: string
): void {
  const https = isHttpsRequest(req);
  const cookieOpts = {
    httpOnly: true,
    sameSite: (https ? 'none' : 'lax') as 'none' | 'lax',
    secure: https,
    ...(https ? { partitioned: true } : {}),
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  };
  res.cookie(config.cookieName, token, cookieOpts);
  if (refreshToken) {
    res.cookie(config.refreshCookieName, refreshToken, {
      ...cookieOpts,
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }
}

export function clearAuthCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const clearOpts = {
    path: '/',
    sameSite: (https ? 'none' : 'lax') as 'none' | 'lax',
    secure: https,
    ...(https ? { partitioned: true } : {}),
  };
  res.clearCookie(config.cookieName, clearOpts);
  res.clearCookie(config.refreshCookieName, clearOpts);
}

/**
 * Defense-in-depth CSRF check for cookie-authenticated mutating API requests.
 * Requests authenticating with an explicit Authorization: Bearer header are exempt.
 */
export function verifySameOriginForCookieAuth(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = normalizeHostHeader(new URL(origin).host);
      const expectedHost = normalizeHostHeader(String(host));
      if (originHost !== expectedHost) {
        if (!req.complete) req.resume();
        res.status(403).json({ error: 'Cross-origin request rejected.' });
        return;
      }
    } catch {
      if (!req.complete) req.resume();
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
  }

  next();
}

async function resolveSupabaseUserFromRequest(
  req: Request,
  res?: Response
): Promise<{ user: AuthUser; accessToken: string } | null> {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const queryToken =
    req.method === 'GET' && typeof req.query.token === 'string'
      ? req.query.token.trim()
      : null;

  const cookieToken = cookies[config.cookieName] || null;
  let accessToken = bearerToken || cookieToken || queryToken;
  const refreshToken = cookies[config.refreshCookieName] || '';

  if (!accessToken && !refreshToken) return null;

  let authUser = accessToken ? await verifySupabaseAccessToken(accessToken) : null;

  // If the client sent a stale localStorage Bearer token but the HttpOnly cookie has a valid token, try the cookie
  if (!authUser && bearerToken && cookieToken && cookieToken !== bearerToken) {
    const cookieUser = await verifySupabaseAccessToken(cookieToken);
    if (cookieUser) {
      authUser = cookieUser;
      accessToken = cookieToken;
      if (res && !res.headersSent) {
        res.setHeader('X-TrustLens-Refreshed-Token', accessToken);
      }
    }
  }

  // Transparently refresh expired access token using the HttpOnly refresh cookie
  if (!authUser && refreshToken) {
    const refreshed = await refreshSupabaseSession(refreshToken);
    if (refreshed) {
      accessToken = refreshed.accessToken;
      if (res && !res.headersSent) {
        setAuthCookie(req, res, refreshed.accessToken, refreshed.refreshToken);
        res.setHeader('X-TrustLens-Refreshed-Token', refreshed.accessToken);
      }
      authUser = await verifySupabaseAccessToken(accessToken);
    }
  }

  if (!authUser || !accessToken) return null;

  const admin = getSupabaseAdminClient();
  // Select authoritative profile from public.profiles (never trust client-sent role claims)
  const { data: profile, error } = await admin
    .from('profiles')
    .select('id, full_name, email, role, phone, address, is_demo, created_at')
    .eq('id', authUser.id)
    .maybeSingle();

  if (error) {
    // Graceful fallback if migration_v2 (is_demo column) is not yet applied
    if (error.code === '42703') {
      const { data: baseProfile } = await admin
        .from('profiles')
        .select('id, full_name, email, role, phone, address, created_at')
        .eq('id', authUser.id)
        .maybeSingle();
      if (!baseProfile) return null;
      return {
        accessToken,
        user: {
          id: baseProfile.id,
          full_name: baseProfile.full_name,
          email: baseProfile.email,
          role: baseProfile.role as 'customer' | 'admin',
          phone: baseProfile.phone || '',
          address: baseProfile.address || '',
          is_demo: 0,
          created_at: baseProfile.created_at,
        },
      };
    }
    return null;
  }

  if (!profile) return null;

  return {
    accessToken,
    user: {
      id: profile.id,
      full_name: profile.full_name,
      email: profile.email,
      role: profile.role as 'customer' | 'admin',
      phone: profile.phone || '',
      address: profile.address || '',
      is_demo: profile.is_demo ? 1 : 0,
      created_at: profile.created_at,
    },
  };
}

function resolveSqliteUserFromRequest(req: Request): AuthUser | null {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const queryToken =
    req.method === 'GET' && typeof req.query.token === 'string'
      ? req.query.token.trim()
      : null;

  const token = bearerToken || cookies[config.cookieName] || queryToken;
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, config.jwtSecret) as AuthUser;
    const dbUser = db
      .prepare('SELECT id, full_name, email, role, phone, address, is_demo, created_at FROM users WHERE id = ?')
      .get(decoded.id) as AuthUser | undefined;
    return dbUser || null;
  } catch {
    return null;
  }
}

export async function extractUserFromRequest(
  req: Request,
  res?: Response
): Promise<AuthUser | null> {
  if (config.dataBackend === 'supabase') {
    const resolved = await resolveSupabaseUserFromRequest(req, res);
    if (!resolved) return null;
    req.accessToken = resolved.accessToken;
    return resolved.user;
  }
  return resolveSqliteUserFromRequest(req);
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await extractUserFromRequest(req, res);
    if (!user) {
      if (!req.complete) req.resume();
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    req.user = user;
    next();
  } catch {
    if (!req.complete) req.resume();
    res.status(401).json({ error: 'Authentication failed. Please sign in again.' });
  }
}

export function requireRole(role: 'admin' | 'customer') {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      if (!req.complete) req.resume();
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.user.role !== role) {
      if (!req.complete) req.resume();
      res.status(403).json({
        error: `Access denied. ${role === 'admin' ? 'Administrator' : 'Customer'} privileges required.`,
      });
      return;
    }
    next();
  };
}
