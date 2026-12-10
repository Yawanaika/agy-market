import * as fs from 'node:fs';
import * as path from 'node:path';
import { sanitizeWebdavHeaders } from './index.js';

/**
 * Remembered WebDAV credentials — opt-in, stored in a dedicated 0600 file
 * (`<dataDir>/webdav-secret.json`) strictly outside exported backups and `state.json`.
 *
 * Bound to the exact `(url, username)` pair it was saved for so stored
 * passwords or custom auth headers are never sent to a different server or account.
 */
export interface RememberedWebdavSecret {
  url: string;
  username: string;
  password?: string;
  headers?: Record<string, string>;
  savedAt: string;
}

export function webdavSecretPath(dataDir: string): string {
  return path.join(dataDir, 'webdav-secret.json');
}

export function readWebdavSecret(dataDir: string): RememberedWebdavSecret | null {
  const filePath = webdavSecretPath(dataDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    if (typeof raw.url !== 'string' || raw.url.trim() === '' || typeof raw.username !== 'string') {
      return null;
    }
    const password = typeof raw.password === 'string' && raw.password !== '' ? raw.password : undefined;
    let headers: Record<string, string> | undefined;
    if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
      const cleaned = sanitizeWebdavHeaders(raw.headers as Record<string, unknown>);
      if (Object.keys(cleaned).length > 0) headers = cleaned;
    }
    if (!password && !headers) return null;
    return {
      url: raw.url.trim(),
      username: raw.username,
      ...(password ? { password } : {}),
      ...(headers ? { headers } : {}),
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
    };
  } catch {
    // Missing or unreadable — treat as unremembered
  }
  return null;
}

/**
 * Safe metadata view for UI / model responses — NEVER exposes password or header values.
 */
export function readWebdavSecretMeta(dataDir: string): {
  remembered: boolean;
  url?: string;
  username?: string;
  headerNames?: string[];
} {
  const stored = readWebdavSecret(dataDir);
  if (!stored) return { remembered: false };
  const headerNames = stored.headers ? Object.keys(stored.headers) : [];
  return {
    remembered: true,
    url: stored.url,
    username: stored.username,
    ...(headerNames.length > 0 ? { headerNames } : {}),
  };
}

/**
 * Returns remembered password + custom headers ONLY if both `url` and `username` match verbatim.
 */
export function getWebdavAuthFor(
  dataDir: string,
  url: string,
  username: string,
): { password?: string; headers?: Record<string, string> } | null {
  const stored = readWebdavSecret(dataDir);
  if (!stored) return null;
  if (stored.url !== url.trim() || stored.username !== username) return null;
  return {
    ...(stored.password ? { password: stored.password } : {}),
    ...(stored.headers ? { headers: { ...stored.headers } } : {}),
  };
}

/**
 * Returns the remembered password ONLY if both `url` and `username` match verbatim.
 */
export function getWebdavPasswordFor(dataDir: string, url: string, username: string): string | null {
  return getWebdavAuthFor(dataDir, url, username)?.password ?? null;
}

export function writeWebdavSecret(
  dataDir: string,
  value: { url: string; username: string; password?: string; headers?: Record<string, string> },
): void {
  const trimmedUrl = value.url.trim();
  const password = value.password && value.password.length > 0 ? value.password : undefined;
  const cleanedHeaders = sanitizeWebdavHeaders(value.headers);
  const hasHeaders = Object.keys(cleanedHeaders).length > 0;
  if (!trimmedUrl || (!password && !hasHeaders)) {
    throw new Error('WebDAV URL and at least a password or custom header are required to save credentials');
  }
  const filePath = webdavSecretPath(dataDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const payload: RememberedWebdavSecret = {
    url: trimmedUrl,
    username: value.username,
    ...(password ? { password } : {}),
    ...(hasHeaders ? { headers: cleanedHeaders } : {}),
    savedAt: new Date().toISOString(),
  };
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      // ignore non-POSIX fs
    }
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // best effort
    }
    throw err;
  }
}

export function clearWebdavSecret(dataDir: string): void {
  fs.rmSync(webdavSecretPath(dataDir), { force: true });
}
