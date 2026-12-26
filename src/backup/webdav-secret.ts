import * as fs from 'node:fs';
import * as path from 'node:path';
import { FILE_MODE, writeJsonAtomic } from 'agy-plugin-kit/io';
import { FileSecretVault, isSecretEnvelope, type SecretEnvelope } from 'agy-plugin-kit/vault';
import { sanitizeWebdavHeaders } from './index.js';

/**
 * Remembered WebDAV credentials — opt-in, stored in a dedicated 0600 file
 * (`<dataDir>/webdav-secret.json`) strictly outside exported backups and `state.json`.
 *
 * Password and custom HTTP header values are encrypted at rest with AES-256-GCM via
 * `FileSecretVault` (master key in `<dataDir>/.master.key` or `AGY_MARKET_MASTER_KEY`).
 * Legacy plaintext `webdav-secret.json` files are transparently read and upgraded on next save.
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

interface StoredWebdavSecretFile {
  version: 2;
  url: string;
  username: string;
  password?: SecretEnvelope;
  headers?: Record<string, SecretEnvelope>;
  savedAt: string;
}

function getVault(dataDir: string): FileSecretVault {
  return new FileSecretVault(dataDir, { envKeyName: 'AGY_MARKET_MASTER_KEY' });
}

function passwordContext(url: string, username: string): string {
  return `webdav:${url}:${username}:password`;
}

function headerContext(url: string, username: string, headerName: string): string {
  return `webdav:${url}:${username}:header:${headerName}`;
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
    const url = raw.url.trim();
    const username = raw.username;
    const vault = getVault(dataDir);

    let password: string | undefined;
    if (isSecretEnvelope(raw.password)) {
      const dec = vault.decrypt(raw.password, passwordContext(url, username));
      if (dec !== '') password = dec;
    } else if (typeof raw.password === 'string' && raw.password !== '') {
      // Transparent backward-compatibility for legacy plaintext webdav-secret.json
      password = raw.password;
    }

    let headers: Record<string, string> | undefined;
    if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
      const decodedHeaders: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw.headers as Record<string, unknown>)) {
        if (isSecretEnvelope(v)) {
          decodedHeaders[k] = vault.decrypt(v, headerContext(url, username, k));
        } else if (typeof v === 'string') {
          // Legacy plaintext header value
          decodedHeaders[k] = v;
        }
      }
      const cleaned = sanitizeWebdavHeaders(decodedHeaders);
      if (Object.keys(cleaned).length > 0) headers = cleaned;
    }

    if (!password && !headers) return null;
    return {
      url,
      username,
      ...(password ? { password } : {}),
      ...(headers ? { headers } : {}),
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
    };
  } catch {
    // Missing, malformed, or undecryptable — treat as unremembered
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
  const headerEntries = Object.entries(cleanedHeaders);
  const hasHeaders = headerEntries.length > 0;
  if (!trimmedUrl || (!password && !hasHeaders)) {
    throw new Error('WebDAV URL and at least a password or custom header are required to save credentials');
  }

  const vault = getVault(dataDir);
  const encryptedPassword = password
    ? vault.encrypt(password, passwordContext(trimmedUrl, value.username))
    : undefined;

  let encryptedHeaders: Record<string, SecretEnvelope> | undefined;
  if (hasHeaders) {
    encryptedHeaders = {};
    for (const [k, v] of headerEntries) {
      encryptedHeaders[k] = vault.encrypt(v, headerContext(trimmedUrl, value.username, k));
    }
  }

  const payload: StoredWebdavSecretFile = {
    version: 2,
    url: trimmedUrl,
    username: value.username,
    ...(encryptedPassword ? { password: encryptedPassword } : {}),
    ...(encryptedHeaders ? { headers: encryptedHeaders } : {}),
    savedAt: new Date().toISOString(),
  };

  writeJsonAtomic(webdavSecretPath(dataDir), payload, FILE_MODE);
}

export function clearWebdavSecret(dataDir: string): void {
  fs.rmSync(webdavSecretPath(dataDir), { force: true });
}
