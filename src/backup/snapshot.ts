import * as fs from 'node:fs';
import * as path from 'node:path';
import type { MarketStore } from '../store/index.js';
import type {
  InstalledPlugin,
  MarketBackupPluginEntry,
  MarketSnapshotDoc,
  PluginPreset,
  SnapshotSummary,
  UserCatalogConfig,
} from '../types.js';

export const SNAPSHOT_FORMAT = 'agy-market/snapshot' as const;
export const DEFAULT_MAX_SNAPSHOTS = 20;

/**
 * Strict snapshot ID format — prevents path traversal / arbitrary file access.
 */
const SNAPSHOT_ID_RE = /^snapshot-[0-9A-Za-z-]+$/;

let snapshotSeq = 0;

export function isValidSnapshotId(id: string): boolean {
  return SNAPSHOT_ID_RE.test(id);
}

export function snapshotsDir(dataDir: string): string {
  return path.join(dataDir, 'snapshots');
}

function nextSnapshotId(now = new Date()): string {
  snapshotSeq = (snapshotSeq + 1) % 10000;
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const seq = String(snapshotSeq).padStart(4, '0');
  return `snapshot-${stamp}-${seq}`;
}

function writeAtomic0600(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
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
      // best-effort cleanup
    }
    throw err;
  }
}

export function validateSnapshotDoc(raw: unknown): { ok: true; doc: MarketSnapshotDoc } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Snapshot document must be an object / 快照文档损坏' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== SNAPSHOT_FORMAT || obj.version !== 1) {
    return { ok: false, error: 'Unsupported snapshot format or version / 不支持的快照格式或版本' };
  }
  if (typeof obj.id !== 'string' || !isValidSnapshotId(obj.id)) {
    return { ok: false, error: 'Invalid snapshot id / 快照 ID 无效' };
  }
  if (typeof obj.createdAt !== 'string' || Number.isNaN(Date.parse(obj.createdAt))) {
    return { ok: false, error: 'Invalid snapshot timestamp / 快照时间戳无效' };
  }
  if (!Array.isArray(obj.plugins)) {
    return { ok: false, error: 'Snapshot missing plugins array / 快照缺少 plugins 数组' };
  }
  const st = obj.state && typeof obj.state === 'object' && !Array.isArray(obj.state)
    ? (obj.state as Record<string, unknown>)
    : null;
  if (!st) {
    return { ok: false, error: 'Snapshot missing state object / 快照缺少 state 字段' };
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

  const doc: MarketSnapshotDoc = {
    format: SNAPSHOT_FORMAT,
    version: 1,
    id: obj.id,
    createdAt: obj.createdAt,
    reason: typeof obj.reason === 'string' && obj.reason.trim() ? obj.reason.trim().slice(0, 120) : 'manual',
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
      ...(Array.isArray(st.presets) ? { presets: st.presets as PluginPreset[] } : {}),
    },
  };
  return { ok: true, doc };
}

export function summarizeSnapshot(doc: MarketSnapshotDoc): SnapshotSummary {
  return {
    id: doc.id,
    createdAt: doc.createdAt,
    reason: doc.reason,
    pluginCount: doc.plugins.length,
    favoriteCount: doc.state.favorites.length,
    groupCount: Object.keys(doc.state.groups).length,
    noteCount: Object.keys(doc.state.notes).length,
    catalogCount: doc.state.userCatalogs.length,
    presetCount: doc.state.presets?.length ?? 0,
  };
}

export function createSnapshot(
  store: MarketStore,
  installed: InstalledPlugin[],
  reason = 'manual',
  maxSnapshots?: number,
): SnapshotSummary {
  const state = store.getState();
  const cap = Math.max(1, Math.min(100, Math.round(maxSnapshots ?? state.settings.maxSnapshots ?? DEFAULT_MAX_SNAPSHOTS)));
  const now = new Date();
  const id = nextSnapshotId(now);
  const plugins: MarketBackupPluginEntry[] = installed.map((p) => ({
    dir: p.dir,
    name: p.name,
    ...(p.version ? { version: p.version } : {}),
    ...(p.installSource ? { installSource: p.installSource } : {}),
    ...(p.installSpec ? { installSpec: p.installSpec } : {}),
    ...(p.npm ? { npm: p.npm } : {}),
    ...(p.github ? { github: p.github } : {}),
  }));

  const doc: MarketSnapshotDoc = {
    format: SNAPSHOT_FORMAT,
    version: 1,
    id,
    createdAt: now.toISOString(),
    reason: reason.trim().slice(0, 120) || 'manual',
    plugins,
    state: {
      favorites: [...state.favorites],
      groups: structuredClone(state.groups),
      groupOrder: [...state.groupOrder],
      notes: { ...state.notes },
      userCatalogs: structuredClone(state.userCatalogs),
      presets: structuredClone(state.presets ?? []),
    },
  };

  const dir = snapshotsDir(store.dataDir);
  const filePath = path.join(dir, `${id}.json`);
  writeAtomic0600(filePath, `${JSON.stringify(doc, null, 2)}\n`);
  pruneSnapshots(store.dataDir, cap);
  store.log('snapshot_create', true, id, `reason=${doc.reason}, plugins=${plugins.length}`);
  return summarizeSnapshot(doc);
}

export function pruneSnapshots(dataDir: string, maxSnapshots = DEFAULT_MAX_SNAPSHOTS): number {
  const all = listSnapshots(dataDir);
  if (all.length <= maxSnapshots) return 0;
  let removed = 0;
  const dir = snapshotsDir(dataDir);
  for (const old of all.slice(maxSnapshots)) {
    try {
      fs.rmSync(path.join(dir, `${old.id}.json`), { force: true });
      removed += 1;
    } catch {
      // best effort
    }
  }
  return removed;
}

export function listSnapshots(dataDir: string): SnapshotSummary[] {
  const dir = snapshotsDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  const out: SnapshotSummary[] = [];
  for (const file of files) {
    const id = file.slice(0, -5);
    if (!isValidSnapshotId(id)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const valid = validateSnapshotDoc(parsed);
      if (valid.ok && valid.doc.id === id) {
        out.push(summarizeSnapshot(valid.doc));
      }
    } catch {
      // skip corrupt snapshot files cleanly
    }
  }
  out.sort((a, b) => {
    const cmp = b.createdAt.localeCompare(a.createdAt);
    return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
  });
  return out;
}

export function readSnapshot(dataDir: string, id: string): MarketSnapshotDoc | null {
  if (!isValidSnapshotId(id)) return null;
  const filePath = path.join(snapshotsDir(dataDir), `${id}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const valid = validateSnapshotDoc(parsed);
    if (!valid.ok || valid.doc.id !== id) return null;
    return valid.doc;
  } catch {
    return null;
  }
}

export function deleteSnapshot(dataDir: string, id: string): boolean {
  if (!isValidSnapshotId(id)) {
    throw new Error('Invalid snapshot id / 快照 ID 无效');
  }
  const filePath = path.join(snapshotsDir(dataDir), `${id}.json`);
  if (!fs.existsSync(filePath)) return false;
  fs.rmSync(filePath, { force: true });
  return true;
}

export interface SnapshotRollbackResult {
  snapshotId: string;
  safetySnapshotId: string;
  restored: {
    favorites: number;
    groups: number;
    notes: number;
    catalogs: number;
    presets: number;
  };
  missingPlugins: MarketBackupPluginEntry[];
  extraInstalled: string[];
}

export function rollbackToSnapshot(
  store: MarketStore,
  installed: InstalledPlugin[],
  id: string,
): SnapshotRollbackResult {
  const doc = readSnapshot(store.dataDir, id);
  if (!doc) {
    throw new Error(`Snapshot "${id}" not found or corrupted / 快照不存在或已损坏`);
  }

  // Capture a pre-rollback safety snapshot so a rollback itself can be undone
  const safety = createSnapshot(store, installed, `pre-rollback:${id}`);

  store.replaceWorkspaceState({
    favorites: doc.state.favorites,
    groups: doc.state.groups,
    groupOrder: doc.state.groupOrder,
    notes: doc.state.notes,
    userCatalogs: doc.state.userCatalogs,
    presets: doc.state.presets,
  });

  const installedNames = new Set(installed.map((p) => p.name.toLowerCase()));
  const installedDirs = new Set(installed.map((p) => p.dir.toLowerCase()));
  const snapNames = new Set(doc.plugins.map((p) => p.name.toLowerCase()));
  const snapDirs = new Set(doc.plugins.map((p) => p.dir.toLowerCase()));

  const missingPlugins = doc.plugins.filter(
    (p) => !installedNames.has(p.name.toLowerCase()) && !installedDirs.has(p.dir.toLowerCase()),
  );
  const extraInstalled = installed
    .filter((p) => !p.isSelf && !snapNames.has(p.name.toLowerCase()) && !snapDirs.has(p.dir.toLowerCase()))
    .map((p) => p.dir);

  store.log(
    'snapshot_rollback',
    true,
    id,
    `safety=${safety.id}, missingPlugins=${missingPlugins.length}, extraInstalled=${extraInstalled.length}`,
  );

  return {
    snapshotId: id,
    safetySnapshotId: safety.id,
    restored: {
      favorites: doc.state.favorites.length,
      groups: Object.keys(doc.state.groups).length,
      notes: Object.keys(doc.state.notes).length,
      catalogs: doc.state.userCatalogs.length,
      presets: doc.state.presets?.length ?? 0,
    },
    missingPlugins,
    extraInstalled,
  };
}
