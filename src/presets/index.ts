import { createSnapshot } from '../backup/snapshot.js';
import type { MarketStore } from '../store/index.js';
import type {
  InstalledPlugin,
  MarketBackupPluginEntry,
  PluginPreset,
  PresetDiff,
  SnapshotSummary,
} from '../types.js';

export const MAX_PRESETS = 50;
const PRESET_NAME_RE = /^[\p{L}\p{N}_ .-]{1,48}$/u;

export const BUILTIN_PRESETS: readonly PluginPreset[] = [
  {
    id: 'builtin-db-ops',
    name: 'Database & Server Ops',
    description: {
      zh: '数据库与远程运维黄金组合：AGY DB Tool + AGY SSH Tool',
      en: 'Database & remote server ops essentials: AGY DB Tool + AGY SSH Tool',
    },
    builtin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    plugins: [
      { dir: 'agy-dbtool', name: 'agy-dbtool', installSource: 'catalog', installSpec: 'agy-dbtool' },
      { dir: 'agy-sshtool', name: 'agy-sshtool', installSource: 'catalog', installSpec: 'agy-sshtool' },
    ],
  },
  {
    id: 'builtin-speed-memory',
    name: 'Speed & Context Boost',
    description: {
      zh: '极速检索、跨会话记忆与上下文保护：AGY Fast + AGY Memory + Context Mode',
      en: 'Fast batched tools, persistent memory & context protection: AGY Fast + AGY Memory + Context Mode',
    },
    builtin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    plugins: [
      { dir: 'agy-fast', name: 'agy-fast', installSource: 'catalog', installSpec: 'agy-fast' },
      { dir: 'agy-memory', name: 'agy-memory', installSource: 'catalog', installSpec: 'agy-memory' },
      { dir: 'context-mode', name: 'context-mode', installSource: 'catalog', installSpec: 'context-mode' },
    ],
  },
  {
    id: 'builtin-full-suite',
    name: 'AGY Power Suite',
    description: {
      zh: '全能开发套件：数据库 + SSH + 极速工具 + 记忆 + 上下文保护 + 外部模型协同',
      en: 'Full AGY workspace suite: DB + SSH + Fast + Memory + Context Mode + Powertools',
    },
    builtin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    plugins: [
      { dir: 'agy-dbtool', name: 'agy-dbtool', installSource: 'catalog', installSpec: 'agy-dbtool' },
      { dir: 'agy-sshtool', name: 'agy-sshtool', installSource: 'catalog', installSpec: 'agy-sshtool' },
      { dir: 'agy-fast', name: 'agy-fast', installSource: 'catalog', installSpec: 'agy-fast' },
      { dir: 'agy-memory', name: 'agy-memory', installSource: 'catalog', installSpec: 'agy-memory' },
      { dir: 'agy-powertools', name: 'agy-powertools', installSource: 'catalog', installSpec: 'agy-powertools' },
      { dir: 'context-mode', name: 'context-mode', installSource: 'catalog', installSpec: 'context-mode' },
    ],
  },
];

function slugifyPresetId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const suffix = Date.now().toString(36).slice(-4);
  return `preset-${base ? base.slice(0, 24) : 'custom'}-${suffix}`;
}

export function listAllPresets(store: MarketStore): PluginPreset[] {
  const userPresets = store.getUserPresets().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...userPresets, ...BUILTIN_PRESETS.map((p) => structuredClone(p))];
}

export function findPreset(store: MarketStore, idOrName: string): PluginPreset | null {
  const needle = idOrName.trim().toLowerCase();
  if (!needle) return null;
  return (
    listAllPresets(store).find(
      (p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle,
    ) ?? null
  );
}

export function savePresetFromInstalled(
  store: MarketStore,
  installed: InstalledPlugin[],
  opts: {
    name: string;
    description?: string;
    selectedDirs?: string[];
  },
): PluginPreset {
  const name = opts.name.trim();
  if (!PRESET_NAME_RE.test(name)) {
    throw new Error('Invalid preset name (1-48 chars: letters, digits, spaces, _ or -) / 预设名称无效');
  }
  const existing = store.getUserPresets();
  if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`A preset named "${name}" already exists / 同名预设已存在`);
  }
  if (existing.length >= MAX_PRESETS) {
    throw new Error(`Preset quota reached (${MAX_PRESETS}) — delete one first / 预设数量已达上限 (${MAX_PRESETS})`);
  }

  const filterSet = opts.selectedDirs && opts.selectedDirs.length > 0 ? new Set(opts.selectedDirs) : null;
  const plugins: MarketBackupPluginEntry[] = installed
    .filter((p) => !p.isSelf && (!filterSet || filterSet.has(p.dir)))
    .map((p) => ({
      dir: p.dir,
      name: p.name,
      ...(p.version ? { version: p.version } : {}),
      ...(p.installSource ? { installSource: p.installSource } : {}),
      ...(p.installSpec ? { installSpec: p.installSpec } : {}),
      ...(p.npm ? { npm: p.npm } : {}),
      ...(p.github ? { github: p.github } : {}),
    }));

  if (plugins.length === 0) {
    throw new Error('No plugins selected for this preset / 预设至少需要包含 1 个插件');
  }

  const now = new Date().toISOString();
  const desc = opts.description?.trim();
  const preset: PluginPreset = {
    id: slugifyPresetId(name),
    name,
    ...(desc ? { description: { zh: desc, en: desc } } : {}),
    builtin: false,
    plugins,
    createdAt: now,
    updatedAt: now,
  };

  existing.push(preset);
  store.setUserPresets(existing);
  store.log('preset_save', true, preset.id, `${preset.name} (${plugins.length} plugins)`);
  return preset;
}

export function importPresetDocument(store: MarketStore, raw: unknown): PluginPreset {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Preset JSON must be an object / 预设 JSON 必须是对象');
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!PRESET_NAME_RE.test(name)) {
    throw new Error('Invalid preset name in JSON / 预设 JSON 中名称无效');
  }
  if (!Array.isArray(obj.plugins) || obj.plugins.length === 0) {
    throw new Error('Preset JSON must include a non-empty plugins array / 预设 JSON 缺少非空 plugins 数组');
  }

  const existing = store.getUserPresets();
  if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`A preset named "${name}" already exists / 同名预设已存在`);
  }
  if (existing.length >= MAX_PRESETS) {
    throw new Error(`Preset quota reached (${MAX_PRESETS}) / 预设数量已达上限`);
  }

  const plugins: MarketBackupPluginEntry[] = [];
  for (const item of obj.plugins) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const pName = typeof rec.name === 'string' ? rec.name.trim() : '';
    const pDir = typeof rec.dir === 'string' && rec.dir.trim() ? rec.dir.trim() : pName;
    if (!pName || pName === 'agy-market') continue;
    plugins.push({
      dir: pDir,
      name: pName,
      ...(typeof rec.version === 'string' ? { version: rec.version } : {}),
      ...(typeof rec.installSource === 'string'
        ? { installSource: rec.installSource as MarketBackupPluginEntry['installSource'] }
        : {}),
      ...(typeof rec.installSpec === 'string' ? { installSpec: rec.installSpec } : {}),
      ...(typeof rec.npm === 'string' ? { npm: rec.npm } : {}),
      ...(typeof rec.github === 'string' ? { github: rec.github } : {}),
    });
  }
  if (plugins.length === 0) {
    throw new Error('Preset contains no valid plugin entries / 预设不包含有效插件条目');
  }

  const descObj =
    obj.description && typeof obj.description === 'object'
      ? (obj.description as { zh?: unknown; en?: unknown })
      : null;
  const description =
    typeof obj.description === 'string' && obj.description.trim()
      ? { zh: obj.description.trim(), en: obj.description.trim() }
      : descObj && (typeof descObj.zh === 'string' || typeof descObj.en === 'string')
        ? {
            zh: String(descObj.zh ?? descObj.en ?? ''),
            en: String(descObj.en ?? descObj.zh ?? ''),
          }
        : undefined;

  const now = new Date().toISOString();
  const preset: PluginPreset = {
    id: slugifyPresetId(name),
    name,
    ...(description ? { description } : {}),
    builtin: false,
    plugins,
    createdAt: now,
    updatedAt: now,
  };
  existing.push(preset);
  store.setUserPresets(existing);
  store.log('preset_import', true, preset.id, `${preset.name} (${plugins.length} plugins)`);
  return preset;
}

export function deleteUserPreset(store: MarketStore, idOrName: string): boolean {
  const needle = idOrName.trim().toLowerCase();
  if (BUILTIN_PRESETS.some((p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle)) {
    throw new Error('Built-in presets cannot be deleted / 内置预设不可删除');
  }
  const existing = store.getUserPresets();
  const next = existing.filter(
    (p) => p.id.toLowerCase() !== needle && p.name.toLowerCase() !== needle,
  );
  if (next.length === existing.length) return false;
  store.setUserPresets(next);
  store.log('preset_delete', true, idOrName);
  return true;
}

export function previewPresetDiff(
  store: MarketStore,
  installed: InstalledPlugin[],
  idOrName: string,
): PresetDiff {
  const preset = findPreset(store, idOrName);
  if (!preset) {
    throw new Error(`Preset "${idOrName}" not found / 未找到预设 "${idOrName}"`);
  }

  const installedNames = new Set(installed.map((p) => p.name.toLowerCase()));
  const installedDirs = new Set(installed.map((p) => p.dir.toLowerCase()));
  const presetNames = new Set(preset.plugins.map((p) => p.name.toLowerCase()));
  const presetDirs = new Set(preset.plugins.map((p) => p.dir.toLowerCase()));

  const alreadyInstalled: string[] = [];
  const toInstall: MarketBackupPluginEntry[] = [];
  for (const p of preset.plugins) {
    if (installedNames.has(p.name.toLowerCase()) || installedDirs.has(p.dir.toLowerCase())) {
      alreadyInstalled.push(p.name);
    } else {
      toInstall.push(p);
    }
  }

  const extraInstalled = installed
    .filter((p) => !p.isSelf && !presetNames.has(p.name.toLowerCase()) && !presetDirs.has(p.dir.toLowerCase()))
    .map((p) => p.dir);

  return {
    presetId: preset.id,
    presetName: preset.name,
    alreadyInstalled,
    toInstall,
    extraInstalled,
    noop: toInstall.length === 0,
  };
}

export function preparePresetApply(
  store: MarketStore,
  installed: InstalledPlugin[],
  idOrName: string,
): { preset: PluginPreset; diff: PresetDiff; snapshot: SnapshotSummary } {
  const preset = findPreset(store, idOrName);
  if (!preset) {
    throw new Error(`Preset "${idOrName}" not found / 未找到预设 "${idOrName}"`);
  }
  const diff = previewPresetDiff(store, installed, preset.id);
  const snapshot = createSnapshot(store, installed, `pre-preset:${preset.name}`);
  store.log('preset_apply_prepare', true, preset.id, `snapshot=${snapshot.id}, toInstall=${diff.toInstall.length}`);
  return { preset, diff, snapshot };
}
