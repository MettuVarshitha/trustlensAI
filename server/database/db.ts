import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { config } from '../config.ts';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
fs.mkdirSync(config.uploadDir, { recursive: true });

export const db = new Database(config.dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('customer', 'admin')),
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      claim_code TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      product_category TEXT NOT NULL,
      product_description TEXT NOT NULL,
      purchase_date TEXT DEFAULT NULL,
      return_reason TEXT NOT NULL,
      damage_description TEXT NOT NULL,
      claim_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN (
        'Submitted',
        'AI Verification Pending',
        'AI Verification Completed',
        'Manual Review Required',
        'Additional Evidence Requested',
        'Accepted',
        'Rejected',
        'Refund Processing',
        'Refund Completed'
      )),
      overall_ai_assessment TEXT NOT NULL DEFAULT 'Detection Unavailable' CHECK (overall_ai_assessment IN (
        'Likely AI-Generated',
        'Likely Genuine',
        'Uncertain – Manual Review Required',
        'Detection Unavailable'
      )),
      overall_confidence_score REAL DEFAULT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS uploaded_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      claim_id INTEGER NOT NULL,
      view_type TEXT NOT NULL CHECK (view_type IN ('front', 'back', 'side', 'damaged')),
      file_path TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_detection_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      image_id INTEGER NOT NULL UNIQUE,
      claim_id INTEGER NOT NULL,
      smaug_available INTEGER NOT NULL DEFAULT 0,
      smaug_prediction TEXT DEFAULT NULL,
      smaug_confidence REAL DEFAULT NULL,
      smaug_explanation TEXT DEFAULT NULL,
      univfd_available INTEGER NOT NULL DEFAULT 0,
      univfd_prediction TEXT DEFAULT NULL,
      univfd_confidence REAL DEFAULT NULL,
      univfd_explanation TEXT DEFAULT NULL,
      combined_assessment TEXT NOT NULL CHECK (combined_assessment IN (
        'Likely AI-Generated',
        'Likely Genuine',
        'Uncertain – Manual Review Required',
        'Detection Unavailable'
      )),
      combined_confidence REAL DEFAULT NULL,
      decision_rule_notes TEXT NOT NULL,
      model_status_message TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      verified_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (image_id) REFERENCES uploaded_images(id) ON DELETE CASCADE,
      FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS admin_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      claim_id INTEGER NOT NULL,
      admin_id INTEGER NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN (
        'Accepted',
        'Rejected',
        'Additional Evidence Requested',
        'Manual Review Required'
      )),
      reason TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      reviewed_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE,
      FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS refunds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      claim_id INTEGER NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL,
      refund_amount REAL NOT NULL,
      refund_status TEXT NOT NULL DEFAULT 'Pending' CHECK (refund_status IN (
        'Pending',
        'Processing',
        'Completed',
        'Failed'
      )),
      transaction_ref TEXT NOT NULL,
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      initiated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      claim_id INTEGER DEFAULT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      is_read INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const tablesWithDemoFlag = [
    'users',
    'claims',
    'uploaded_images',
    'ai_detection_results',
    'admin_reviews',
    'refunds',
    'notifications',
  ];
  for (const tableName of tablesWithDemoFlag) {
    const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'is_demo')) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0`);
    }
  }

  const imageCols = db.prepare('PRAGMA table_info(uploaded_images)').all() as Array<{ name: string }>;
  if (!imageCols.some((c) => c.name === 'supabase_storage_path')) {
    db.exec('ALTER TABLE uploaded_images ADD COLUMN supabase_storage_path TEXT DEFAULT NULL');
  }

  // Seed default development admin ONLY if no admin exists yet
  const existingAdmin = db
    .prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
    .get();

  if (!existingAdmin) {
    const hash = bcrypt.hashSync(config.demoAdmin.password, 12);
    db.prepare(
      `INSERT INTO users (full_name, email, password_hash, role, phone, address)
       VALUES (?, ?, ?, 'admin', '', 'Trust & Safety Operations')`
    ).run(config.demoAdmin.name, config.demoAdmin.email.toLowerCase(), hash);
  }

  // Seed default app settings if missing
  const defaultSettings: Record<string, string> = {
    platform_name: 'TrustLens AI',
    support_email: 'support@trustlens.ai',
    max_upload_mb: String(config.maxFileSizeMb),
    currency_symbol: '$',
    demo_mode_enabled: '1',
    demo_data_cleared: '0',
  };

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)'
  );
  for (const [key, value] of Object.entries(defaultSettings)) {
    insertSetting.run(key, value);
  }
}

export function getSetting(key: string, fallback = ''): string {
  try {
    const row = db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : fallback;
  } catch {
    return fallback;
  }
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(key, value);
}

export function isDemoModeEnabled(): boolean {
  return getSetting('demo_mode_enabled', '1') === '1';
}

export function getAllSettings(): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const result: Record<string, string> = {};
  for (const row of rows) {
    result[row.key] = row.value;
  }
  return result;
}

initializeDatabase();

