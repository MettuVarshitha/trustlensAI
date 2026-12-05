import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from '../server/config.ts';
import { db } from '../server/database/db.ts';

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export async function runSqliteBackup(): Promise<{
  backupDir: string;
  dbBackupPath: string;
  uploadCount: number;
  tableCounts: Record<string, number>;
}> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.resolve(process.cwd(), 'backups', `sqlite-snapshot-${stamp}`);
  const uploadsBackupDir = path.join(backupDir, 'uploads');
  fs.mkdirSync(uploadsBackupDir, { recursive: true });

  const dbBackupPath = path.join(backupDir, 'trustlens.db');

  // Consistent online SQLite backup (safe with WAL mode active)
  await db.backup(dbBackupPath);

  // Copy all local upload files
  let uploadCount = 0;
  const uploadChecksums: Record<string, string> = {};
  if (fs.existsSync(config.uploadDir)) {
    for (const entry of fs.readdirSync(config.uploadDir)) {
      if (entry === '.gitkeep') continue;
      const src = path.join(config.uploadDir, entry);
      if (fs.statSync(src).isFile()) {
        const dst = path.join(uploadsBackupDir, entry);
        fs.copyFileSync(src, dst);
        uploadChecksums[entry] = sha256File(dst);
        uploadCount += 1;
      }
    }
  }

  const tables = [
    'users',
    'claims',
    'uploaded_images',
    'ai_detection_results',
    'admin_reviews',
    'refunds',
    'notifications',
    'app_settings',
  ];
  const tableCounts: Record<string, number> = {};
  for (const t of tables) {
    const row = db.prepare(`SELECT COUNT(*) as c FROM ${t}`).get() as { c: number };
    tableCounts[t] = row.c;
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    sourceDb: config.dbPath,
    dbBackupSha256: sha256File(dbBackupPath),
    dbBackupBytes: fs.statSync(dbBackupPath).size,
    uploadCount,
    tableCounts,
    uploadChecksums,
  };

  fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  return { backupDir, dbBackupPath, uploadCount, tableCounts };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runSqliteBackup()
    .then((res) => {
      console.log('=== TrustLens AI SQLite Backup Complete ===');
      console.log(`Backup directory : ${res.backupDir}`);
      console.log(`Database snapshot: ${res.dbBackupPath}`);
      console.log(`Uploaded files   : ${res.uploadCount}`);
      console.log('SQLite row counts:', JSON.stringify(res.tableCounts, null, 2));
    })
    .catch((err) => {
      console.error('SQLite backup failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
