import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { config } from '../config.ts';
import { db } from '../database/db.ts';
import {
  clearAuthCookie,
  extractUserFromRequest,
  requireAuth,
  setAuthCookie,
  signAuthToken,
} from '../middleware/auth.ts';
import {
  getSupabaseMe,
  loginInSupabase,
  registerCustomerInSupabase,
  requestPasswordResetInSupabase,
  updatePasswordInSupabase,
  updateProfileInSupabase,
} from '../services/supabaseRepository.ts';

const router = Router();

router.get('/demo-access', (_req, res) => {
  const isDevelopment = config.nodeEnv !== 'production';
  if (!isDevelopment) {
    res.json({ isDevelopment: false });
    return;
  }
  res.json({
    isDevelopment: true,
    demoCustomer: {
      name: config.demoCustomer.name,
      email: config.demoCustomer.email,
      password: config.demoCustomer.password,
    },
    demoAdmin: {
      name: config.demoAdmin.name,
      email: config.demoAdmin.email,
      password: config.demoAdmin.password,
    },
  });
});

router.post('/register', async (req, res) => {
  const { full_name, email, password, phone = '', address = '' } = req.body ?? {};

  if (!full_name || typeof full_name !== 'string' || full_name.trim().length < 2) {
    res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    return;
  }

  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  if (!password || typeof password !== 'string' || password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      const trustedAppUrl =
        process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL.trim())
          ? process.env.APP_URL.trim()
          : undefined;
      const result = await registerCustomerInSupabase({
        full_name: full_name.trim(),
        email: email.trim().toLowerCase(),
        password,
        phone: String(phone).trim(),
        address: String(address).trim(),
        emailRedirectTo: trustedAppUrl,
      });
      if (result.token && !result.requiresEmailConfirmation) {
        setAuthCookie(req, res, result.token, result.refreshToken || undefined);
        res.status(201).json({
          user: result.user,
          token: result.token,
          requiresEmailConfirmation: false,
        });
        return;
      }
      res.status(201).json({
        user: result.user,
        token: null,
        session: null,
        requiresEmailConfirmation: true,
        message:
          result.message ||
          'Account created! Please check your email inbox and confirm your email address before signing in.',
      });
      return;
    } catch (err) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
      return;
    }
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const passwordHash = bcrypt.hashSync(password, 12);
  const result = db
    .prepare(
      `INSERT INTO users (full_name, email, password_hash, role, phone, address)
       VALUES (?, ?, ?, 'customer', ?, ?)`
    )
    .run(
      full_name.trim(),
      normalizedEmail,
      passwordHash,
      String(phone).trim(),
      String(address).trim()
    );

  const user = db
    .prepare('SELECT id, full_name, email, role, phone, address, is_demo, created_at FROM users WHERE id = ?')
    .get(result.lastInsertRowid) as {
      id: number;
      full_name: string;
      email: string;
      role: 'customer';
      phone: string;
      address: string;
      is_demo: number;
      created_at: string;
    };

  db.prepare(
    `INSERT INTO notifications (user_id, claim_id, title, message, type)
     VALUES (?, NULL, ?, ?, 'info')`
  ).run(
    user.id,
    'Welcome to TrustLens AI',
    'Your customer return verification account is ready. Submit a return claim whenever you need authenticity verification.'
  );

  const token = signAuthToken(user);
  setAuthCookie(req, res, token);

  res.status(201).json({ user, token });
});

router.post('/login/customer', async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      const result = await loginInSupabase({
        email: String(email),
        password: String(password),
        requiredRole: 'customer',
      });
      setAuthCookie(req, res, result.token, result.refreshToken);
      res.json({ user: result.user, token: result.token });
      return;
    } catch (err) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Sign-in failed.' });
      return;
    }
  }

  const row = db
    .prepare('SELECT id, full_name, email, password_hash, role, phone, address, is_demo, created_at FROM users WHERE email = ?')
    .get(String(email).trim().toLowerCase()) as
    | {
        id: number;
        full_name: string;
        email: string;
        password_hash: string;
        role: 'customer' | 'admin';
        phone: string;
        address: string;
        is_demo: number;
        created_at: string;
      }
    | undefined;

  if (!row || !bcrypt.compareSync(String(password), row.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  if (row.role !== 'customer') {
    res.status(401).json({
      error: 'Administrator accounts must sign in through the Admin Portal tab.',
    });
    return;
  }

  const user = {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    phone: row.phone,
    address: row.address,
    is_demo: row.is_demo,
    created_at: row.created_at,
  };

  const token = signAuthToken(user);
  setAuthCookie(req, res, token);
  res.json({ user, token });
});

router.post('/login/admin', async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ error: 'Administrator email and password are required.' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      const result = await loginInSupabase({
        email: String(email),
        password: String(password),
        requiredRole: 'admin',
      });
      setAuthCookie(req, res, result.token, result.refreshToken);
      res.json({ user: result.user, token: result.token });
      return;
    } catch (err) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Admin sign-in failed.' });
      return;
    }
  }

  const row = db
    .prepare('SELECT id, full_name, email, password_hash, role, phone, address, is_demo, created_at FROM users WHERE email = ?')
    .get(String(email).trim().toLowerCase()) as
    | {
        id: number;
        full_name: string;
        email: string;
        password_hash: string;
        role: 'customer' | 'admin';
        phone: string;
        address: string;
        is_demo: number;
        created_at: string;
      }
    | undefined;

  if (!row || !bcrypt.compareSync(String(password), row.password_hash)) {
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  if (row.role !== 'admin') {
    res.status(401).json({
      error: 'Customer accounts are not authorized to access the Admin Dashboard.',
    });
    return;
  }

  const user = {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    phone: row.phone,
    address: row.address,
    is_demo: row.is_demo,
    created_at: row.created_at,
  };

  const token = signAuthToken(user);
  setAuthCookie(req, res, token);
  res.json({ user, token });
});

router.post('/logout', (req, res) => {
  clearAuthCookie(req, res);
  res.json({ ok: true });
});

router.get('/me', async (req, res) => {
  const authUser = await extractUserFromRequest(req, res);
  if (!authUser) {
    res.json({ authenticated: false, user: null, unreadNotifications: 0 });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      const me = await getSupabaseMe(String(authUser.id), req.accessToken);
      res.json(me);
      return;
    } catch {
      res.json({ authenticated: false, user: null, unreadNotifications: 0 });
      return;
    }
  }

  const user = db
    .prepare('SELECT id, full_name, email, role, phone, address, is_demo, created_at FROM users WHERE id = ?')
    .get(authUser.id);

  if (!user) {
    res.json({ authenticated: false, user: null, unreadNotifications: 0 });
    return;
  }

  const unread = db
    .prepare('SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(authUser.id) as { count: number };

  res.json({ authenticated: true, user, unreadNotifications: unread.count });
});

router.put('/profile', requireAuth, async (req, res) => {
  const { full_name, phone = '', address = '' } = req.body ?? {};
  if (!full_name || typeof full_name !== 'string' || full_name.trim().length < 2) {
    res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      const updated = await updateProfileInSupabase(
        String(req.user!.id),
        { full_name, phone: String(phone), address: String(address) },
        req.accessToken
      );
      res.json({ user: updated });
      return;
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Profile update failed.' });
      return;
    }
  }

  db.prepare(
    `UPDATE users SET full_name = ?, phone = ?, address = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(full_name.trim(), String(phone).trim(), String(address).trim(), req.user!.id);

  const updated = db
    .prepare('SELECT id, full_name, email, role, phone, address, is_demo, created_at FROM users WHERE id = ?')
    .get(req.user!.id);

  res.json({ user: updated });
});

router.put('/password', requireAuth, async (req, res) => {
  const { current_password, new_password } = req.body ?? {};
  if (!current_password || !new_password) {
    res.status(400).json({ error: 'Current password and new password are required.' });
    return;
  }
  if (String(new_password).length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      await updatePasswordInSupabase(
        String(req.user!.id),
        req.user!.email,
        String(current_password),
        String(new_password)
      );
      res.json({ message: 'Password updated successfully.' });
      return;
    } catch (err) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Password update failed.' });
      return;
    }
  }

  const row = db
    .prepare('SELECT password_hash FROM users WHERE id = ?')
    .get(req.user!.id) as { password_hash: string } | undefined;

  if (!row || !bcrypt.compareSync(String(current_password), row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const nextHash = bcrypt.hashSync(String(new_password), 12);
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
    nextHash,
    req.user!.id
  );

  res.json({ message: 'Password updated successfully.' });
});

router.post('/forgot-password', async (req, res) => {
  const { email } = req.body ?? {};
  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  if (config.dataBackend === 'supabase') {
    try {
      await requestPasswordResetInSupabase(email.trim().toLowerCase());
      res.json({
        message: 'If an account matches that email, a password reset link has been sent.',
      });
      return;
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to send password reset email.',
      });
      return;
    }
  }

  res.status(501).json({
    error: 'Email password reset requires Supabase Auth (DATA_BACKEND=supabase).',
  });
});

export default router;
