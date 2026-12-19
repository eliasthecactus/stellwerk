import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const env = process.env;

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

const dataDir = path.resolve(env.DATA_DIR || './data');
fs.mkdirSync(path.join(dataDir, 'files'), { recursive: true });

/** The secret key protects stored secrets and signs form seals. It is generated once and kept in the data directory. */
function loadSecret(): string {
  if (env.SECRET_KEY && env.SECRET_KEY.length >= 32) return env.SECRET_KEY;
  const file = path.join(dataDir, 'secret.key');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('base64url');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export const config = {
  version: env.APP_VERSION || '0.1.0',
  port: Number(env.PORT || 8080),
  host: env.HOST || '0.0.0.0',
  dataDir,
  filesDir: path.join(dataDir, 'files'),
  dbFile: env.DB_FILE || path.join(dataDir, 'stellwerk.db'),
  /** Public URL of the instance, used in mails, SSO redirects and supplier links. */
  baseUrl: (env.BASE_URL || `https://localhost:${env.PORT || 8080}`).replace(/\/+$/, ''),
  secret: loadSecret(),
  adminEmail: (env.ADMIN_EMAIL || 'admin@example.com').toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD || '',
  trustProxy: bool(env.TRUST_PROXY, false),
  /** `ACCESS_CONTROL=off` stops the access rules from being enforced: the way back in after a lockout. */
  accessControl: bool(env.ACCESS_CONTROL, true),
  cookieSecure: bool(env.COOKIE_SECURE, !env.BASE_URL || env.BASE_URL.startsWith('https://')),
  sessionHours: Number(env.SESSION_HOURS || 12),
  tlsCert: env.TLS_CERT || '',
  tlsKey: env.TLS_KEY || '',
  webDir: path.resolve(env.WEB_DIR || path.join(import.meta.dirname, '../../web/dist')),
  maxUploadMb: Number(env.MAX_UPLOAD_MB || 25),
  /** Where backups go. Meant to be a separate mount, so a lost data volume does not take the backups with it. */
  backupDir: path.resolve(env.BACKUP_DIR || path.join(dataDir, 'backups')),
  logLevel: env.LOG_LEVEL || 'info',
  seedDemo: bool(env.SEED_DEMO, false),
};
