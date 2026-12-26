import { assertSafeRemoteHttpsUrl, fetchWithTimeout, readResponseBufferWithLimit } from '../net/http.js';
import { MarketStore, redactText } from '../store/index.js';
import type {
  BackupRestorePreview,
  InstalledPlugin,
  MarketBackup,
  MarketBackupPluginEntry,
  UserCatalogConfig,
} from '../types.js';

export const BACKUP_FORMAT = 'agy-market-backup' as const;
export const MAX_BACKUP_BYTES = 2 * 1024 * 1024;
const GIST_FILENAME = 'agy-market-backup.json';

export function exportBackup(
  store: MarketStore,
  installed: InstalledPlugin[],
  selectedDirs?: string[],
): MarketBackup {
  const state = store.getState();
  const filterSet = selectedDirs && selectedDirs.length > 0 ? new Set(selectedDirs) : null;
  const plugins: MarketBackupPluginEntry[] = installed
    .filter((p) => !filterSet || filterSet.has(p.dir))
    .map((p) => ({
      dir: p.dir,
      name: p.name,
      ...(p.version ? { version: p.version } : {}),
      ...(p.installSource ? { installSource: p.installSource } : {}),
      ...(p.installSpec ? { installSpec: p.installSpec } : {}),
      ...(p.npm ? { npm: p.npm } : {}),
      ...(p.github ? { github: p.github } : {}),
    }));

  const backup: MarketBackup = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    plugins,
    state: {
      favorites: [...state.favorites],
      groups: structuredClone(state.groups),
      groupOrder: [...state.groupOrder],
      notes: { ...state.notes },
      userCatalogs: structuredClone(state.userCatalogs),
    },
  };

  if (Buffer.byteLength(JSON.stringify(backup), 'utf8') > MAX_BACKUP_BYTES) {
    throw new Error('Backup exceeds maximum allowed size (2 MB)');
  }
  return backup;
}

export function validateBackupDocument(raw: unknown): { ok: true; backup: MarketBackup } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Backup must be a JSON object / 备份必须是 JSON 对象' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT || obj.version !== 1) {
    return {
      ok: false,
      error: `Unsupported backup format (expected "${BACKUP_FORMAT}" v1) / 不支持的备份格式`,
    };
  }
  if (!Array.isArray(obj.plugins)) {
    return { ok: false, error: 'Backup is missing plugins array / 备份缺少 plugins 字段' };
  }
  const plugins: MarketBackupPluginEntry[] = [];
  for (const item of obj.plugins) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.dir !== 'string' || typeof rec.name !== 'string') continue;
    plugins.push({
      dir: rec.dir,
      name: rec.name,
      ...(typeof rec.version === 'string' ? { version: rec.version } : {}),
      ...(typeof rec.installSource === 'string'
        ? { installSource: rec.installSource as MarketBackupPluginEntry['installSource'] }
        : {}),
      ...(typeof rec.installSpec === 'string' ? { installSpec: rec.installSpec } : {}),
      ...(typeof rec.npm === 'string' ? { npm: rec.npm } : {}),
      ...(typeof rec.github === 'string' ? { github: rec.github } : {}),
    });
  }

  const st = obj.state && typeof obj.state === 'object' ? (obj.state as Record<string, unknown>) : {};
  const backup: MarketBackup = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
    plugins,
    state: {
      favorites: Array.isArray(st.favorites) ? st.favorites.filter((x): x is string => typeof x === 'string') : [],
      groups: st.groups && typeof st.groups === 'object' && !Array.isArray(st.groups)
        ? (st.groups as Record<string, string[]>)
        : {},
      groupOrder: Array.isArray(st.groupOrder)
        ? st.groupOrder.filter((x): x is string => typeof x === 'string')
        : [],
      notes: st.notes && typeof st.notes === 'object' && !Array.isArray(st.notes)
        ? (st.notes as Record<string, string>)
        : {},
      userCatalogs: Array.isArray(st.userCatalogs) ? (st.userCatalogs as UserCatalogConfig[]) : [],
    },
  };
  return { ok: true, backup };
}

export function previewRestore(
  store: MarketStore,
  installed: InstalledPlugin[],
  raw: unknown,
): BackupRestorePreview {
  const checked = validateBackupDocument(raw);
  if (!checked.ok) {
    return {
      valid: false,
      error: checked.error,
      totalPluginsInBackup: 0,
      alreadyInstalled: [],
      missingPlugins: [],
      newFavorites: 0,
      newGroups: 0,
      newNotes: 0,
      newCatalogs: 0,
    };
  }
  const backup = checked.backup;
  const curState = store.getState();
  const installedSet = new Set(installed.map((p) => p.name.toLowerCase()));
  const installedDirs = new Set(installed.map((p) => p.dir.toLowerCase()));

  const alreadyInstalled: string[] = [];
  const missingPlugins: MarketBackupPluginEntry[] = [];
  for (const p of backup.plugins) {
    if (installedSet.has(p.name.toLowerCase()) || installedDirs.has(p.dir.toLowerCase())) {
      alreadyInstalled.push(p.name);
    } else {
      missingPlugins.push(p);
    }
  }

  const newFavorites = backup.state.favorites.filter((f) => !curState.favorites.includes(f)).length;
  const newGroups = Object.keys(backup.state.groups).filter((g) => curState.groups[g] === undefined).length;
  const newNotes = Object.keys(backup.state.notes).filter((d) => !curState.notes[d]).length;
  const newCatalogs = backup.state.userCatalogs.filter(
    (c) => !curState.userCatalogs.some((cur) => cur.id === c.id),
  ).length;

  return {
    valid: true,
    createdAt: backup.createdAt,
    totalPluginsInBackup: backup.plugins.length,
    alreadyInstalled,
    missingPlugins,
    newFavorites,
    newGroups,
    newNotes,
    newCatalogs,
  };
}

export function applyRestoreState(
  store: MarketStore,
  installed: InstalledPlugin[],
  raw: unknown,
): {
  merged: { newFavorites: number; newGroups: number; newNotes: number; newCatalogs: number };
  missingPlugins: MarketBackupPluginEntry[];
} {
  const checked = validateBackupDocument(raw);
  if (!checked.ok) throw new Error(checked.error);
  const preview = previewRestore(store, installed, checked.backup);
  const merged = store.mergeBackupState(checked.backup.state);
  store.log(
    'backup_restore',
    true,
    'state',
    `merged +${merged.newFavorites} favs, +${merged.newGroups} groups, +${merged.newNotes} notes, +${merged.newCatalogs} catalogs`,
  );
  return { merged, missingPlugins: preview.missingPlugins };
}

// --- WebDAV Sync (HTTPS only, SSRF-protected; supports custom headers & optional remembered 0600 credentials) ---

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const FORBIDDEN_CUSTOM_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'proxy-authorization',
]);
const MAX_CUSTOM_HEADERS = 20;

export function sanitizeWebdavHeaders(raw?: Record<string, unknown>): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw);
  if (entries.length > MAX_CUSTOM_HEADERS) {
    throw new Error(`Too many custom WebDAV headers (max ${MAX_CUSTOM_HEADERS}) / 自定义 Header 数量超出上限`);
  }
  const out: Record<string, string> = {};
  const seenLower = new Map<string, string>();
  for (const [rawKey, rawVal] of entries) {
    const key = rawKey.trim();
    if (!key) continue;
    if (!HEADER_NAME_RE.test(key)) {
      throw new Error(`Invalid WebDAV header name "${key}" / 无效的 Header 名称`);
    }
    const lower = key.toLowerCase();
    if (FORBIDDEN_CUSTOM_HEADERS.has(lower)) {
      throw new Error(`Forbidden WebDAV header "${key}" / 不允许设置受保护的 Header "${key}"`);
    }
    const val = typeof rawVal === 'string' ? rawVal.trim() : String(rawVal ?? '').trim();
    if (/[\r\n\0]/.test(val)) {
      throw new Error(`Header "${key}" contains invalid control characters / Header 值包含非法换行符`);
    }
    if (!val) continue;
    const prevKey = seenLower.get(lower);
    if (prevKey && prevKey !== key) delete out[prevKey];
    seenLower.set(lower, key);
    out[key] = val;
  }
  return out;
}

export function buildWebdavHeaders(opts: {
  username?: string;
  password?: string;
  headers?: Record<string, string>;
  defaultContentType?: string;
}): Record<string, string> {
  const custom = sanitizeWebdavHeaders(opts.headers);
  const customLowerKeys = new Set(Object.keys(custom).map((k) => k.toLowerCase()));
  const headers: Record<string, string> = {};

  if (opts.defaultContentType && !customLowerKeys.has('content-type')) {
    headers['Content-Type'] = opts.defaultContentType;
  }

  // Only add Basic Authorization when caller did not already provide a custom Authorization header
  if ((opts.username || opts.password) && !customLowerKeys.has('authorization')) {
    const token = Buffer.from(`${opts.username ?? ''}:${opts.password ?? ''}`, 'utf8').toString('base64');
    headers['Authorization'] = `Basic ${token}`;
  }

  return { ...headers, ...custom };
}

function webdavSecretsToRedact(opts: { password?: string; headers?: Record<string, string> }): string[] {
  const secrets: string[] = [];
  if (opts.password) secrets.push(opts.password);
  if (opts.headers) {
    for (const v of Object.values(opts.headers)) {
      if (typeof v === 'string' && v.length >= 4) secrets.push(v);
    }
  }
  return secrets;
}

export async function pushBackupWebDav(
  backup: MarketBackup,
  opts: {
    url: string;
    username?: string;
    password?: string;
    headers?: Record<string, string>;
    fetchImpl?: typeof fetch;
  },
): Promise<{ ok: boolean; status: number }> {
  const parsed = await assertSafeRemoteHttpsUrl(opts.url);
  const reqHeaders = buildWebdavHeaders({
    username: opts.username,
    password: opts.password,
    headers: opts.headers,
    defaultContentType: 'application/json; charset=utf-8',
  });
  const res = await fetchWithTimeout(parsed.toString(), {
    method: 'PUT',
    headers: reqHeaders,
    body: JSON.stringify(backup, null, 2),
    timeoutMs: 20_000,
    ssrfSafe: true,
    fetchImpl: opts.fetchImpl,
  });
  if (!res.ok) {
    throw new Error(redactText(`WebDAV upload failed (HTTP ${res.status})`, webdavSecretsToRedact(opts)));
  }
  return { ok: true, status: res.status };
}

export async function pullBackupWebDav(opts: {
  url: string;
  username?: string;
  password?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<MarketBackup> {
  const parsed = await assertSafeRemoteHttpsUrl(opts.url);
  const reqHeaders = buildWebdavHeaders({
    username: opts.username,
    password: opts.password,
    headers: opts.headers,
  });
  const res = await fetchWithTimeout(parsed.toString(), {
    method: 'GET',
    headers: reqHeaders,
    timeoutMs: 20_000,
    ssrfSafe: true,
    fetchImpl: opts.fetchImpl,
  });
  if (!res.ok) {
    throw new Error(redactText(`WebDAV download failed (HTTP ${res.status})`, webdavSecretsToRedact(opts)));
  }
  const buf = await readResponseBufferWithLimit(res, MAX_BACKUP_BYTES);
  const json = JSON.parse(buf.toString('utf8'));
  const checked = validateBackupDocument(json);
  if (!checked.ok) throw new Error(checked.error);
  return checked.backup;
}

// --- Private GitHub Gist Sync (ALWAYS direct to api.github.com, never proxied) ---

export async function pushBackupGist(
  backup: MarketBackup,
  opts: { token: string; gistId?: string; fetchImpl?: typeof fetch },
): Promise<{ gistId: string; htmlUrl: string }> {
  const token = opts.token.trim();
  if (!token) throw new Error('GitHub token is required / 需要提供 GitHub Token');
  const endpoint = opts.gistId?.trim()
    ? `https://api.github.com/gists/${encodeURIComponent(opts.gistId.trim())}`
    : 'https://api.github.com/gists';
  const method = opts.gistId?.trim() ? 'PATCH' : 'POST';

  const res = await fetchWithTimeout(endpoint, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      description: 'AGY Market plugin & workspace state backup',
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(backup, null, 2),
        },
      },
    }),
    timeoutMs: 20_000,
    ssrfSafe: true,
    fetchImpl: opts.fetchImpl,
  });
  if (!res.ok) {
    throw new Error(redactText(`GitHub Gist sync failed (HTTP ${res.status})`, [token]));
  }
  const data = (await res.json()) as { id?: string; html_url?: string };
  if (!data.id) throw new Error('GitHub API did not return a Gist ID');
  return { gistId: data.id, htmlUrl: data.html_url ?? `https://gist.github.com/${data.id}` };
}

export async function pullBackupGist(opts: {
  token: string;
  gistId: string;
  fetchImpl?: typeof fetch;
}): Promise<MarketBackup> {
  const token = opts.token.trim();
  const gistId = opts.gistId.trim();
  if (!token || !gistId) throw new Error('GitHub token and Gist ID are required / 需要提供 GitHub Token 和 Gist ID');
  const res = await fetchWithTimeout(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
    },
    timeoutMs: 20_000,
    ssrfSafe: true,
    fetchImpl: opts.fetchImpl,
  });
  if (!res.ok) {
    throw new Error(redactText(`GitHub Gist fetch failed (HTTP ${res.status})`, [token]));
  }
  const data = (await res.json()) as {
    files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = data.files?.[GIST_FILENAME];
  if (!file) {
    throw new Error(`Gist ${gistId} does not contain ${GIST_FILENAME}`);
  }

  let rawContent: string;
  if (file.truncated === true) {
    if (typeof file.raw_url !== 'string' || !file.raw_url.trim()) {
      throw new Error(`Gist file ${GIST_FILENAME} is truncated and missing raw_url`);
    }
    const safeRawUrl = await assertSafeRemoteHttpsUrl(file.raw_url.trim());
    const rawRes = await fetchWithTimeout(safeRawUrl.toString(), {
      method: 'GET',
      timeoutMs: 20_000,
      ssrfSafe: true,
      fetchImpl: opts.fetchImpl,
    });
    if (!rawRes.ok) {
      throw new Error(redactText(`GitHub Gist raw fetch failed (HTTP ${rawRes.status})`, [token]));
    }
    const rawBuf = await readResponseBufferWithLimit(rawRes, MAX_BACKUP_BYTES);
    rawContent = rawBuf.toString('utf8');
  } else {
    if (typeof file.content !== 'string' || !file.content) {
      throw new Error(`Gist ${gistId} does not contain ${GIST_FILENAME}`);
    }
    if (Buffer.byteLength(file.content, 'utf8') > MAX_BACKUP_BYTES) {
      throw new Error(`Backup exceeds maximum allowed size (${MAX_BACKUP_BYTES} bytes)`);
    }
    rawContent = file.content;
  }

  const parsed = JSON.parse(rawContent);
  const checked = validateBackupDocument(parsed);
  if (!checked.ok) throw new Error(checked.error);
  return checked.backup;
}
