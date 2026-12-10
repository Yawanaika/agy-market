import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Remembered WebDAV credentials — opt-in, stored in a dedicated 0600 file
 * (`<dataDir>/webdav-secret.json`) strictly outside exported backups and `state.json`.
 *
 * Bound to the exact `(url, username)` pair it was saved for so a stored
 * password is never sent to a different server or account if the user edits the form.
 */
export interface RememberedWebdavSecret {
  url: string;
  username: string;
  password: string;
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
    if (
      typeof raw.url === 'string' &&
      raw.url.trim() !== '' &&
      typeof raw.username === 'string' &&
      typeof raw.password === 'string' &&
      raw.password !== ''
    ) {
      return {
        url: raw.url.trim(),
        username: raw.username,
        password: raw.password,
        savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
      };
    }
  } catch {
    // Missing or unreadable — treat as unremembered
  }
  return null;
}

/**
 * Safe metadata view for UI / model responses — NEVER exposes the password.
 */
export function readWebdavSecretMeta(dataDir: string): { remembered: boolean; url?: string; username?: string } {
  const stored = readWebdavSecret(dataDir);
  if (!stored) return { remembered: false };
  return {
    remembered: true,
    url: stored.url,
    username: stored.username,
  };
}

/**
 * Returns the remembered password ONLY if both `url` and `username` match verbatim.
 */
export function getWebdavPasswordFor(dataDir: string, url: string, username: string): string | null {
  const stored = readWebdavSecret(dataDir);
  if (!stored) return null;
  return stored.url === url.trim() && stored.username === username ? stored.password : null;
}

export function writeWebdavSecret(
  dataDir: string,
  value: { url: string; username: string; password: string },
): void {
  const trimmedUrl = value.url.trim();
  if (!trimmedUrl || !value.password) {
    throw new Error('WebDAV URL and password are required to save credentials');
  }
  const filePath = webdavSecretPath(dataDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const payload: RememberedWebdavSecret = {
    url: trimmedUrl,
    username: value.username,
    password: value.password,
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
