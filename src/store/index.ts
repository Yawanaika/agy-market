import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  AuditEntry,
  Locale,
  ManagedPluginMeta,
  MarketSettings,
  MarketStateData,
  PluginPreset,
  RegionProbeResult,
  UserCatalogConfig,
} from '../types.js';

export const DEFAULT_PLUGINS_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins');
export const DEFAULT_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-market');
export const MAX_USER_CATALOGS = 8;
export const MAX_NOTE_LEN = 240;

const GROUP_NAME_RE = /^[\p{L}\p{N}_ -]{1,40}$/u;
const CATALOG_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export function defaultSettings(): MarketSettings {
  return {
    locale: 'zh',
    region: 'global',
    githubProxy: '',
    npmRegistry: '',
    enableNpmDiscovery: true,
    allowLifecycleScripts: false,
    autoCheckIntervalHours: 0,
    maxSnapshots: 20,
    webdavAutoBackupIntervalHours: 0,
  };
}

export function defaultState(): MarketStateData {
  return {
    version: 1,
    favorites: [],
    groups: {},
    groupOrder: [],
    notes: {},
    userCatalogs: [],
    presets: [],
    managed: {},
    dismissedUpdates: {},
    settings: defaultSettings(),
  };
}

export function redactText(input: string, extraSecrets: string[] = []): string {
  const home = os.homedir();
  let out = input;
  if (home && home.length > 1) {
    out = out.split(home).join('~');
  }
  out = out
    .replace(/\b(ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9_]{20,})\b/g, '[REDACTED_GH_TOKEN]')
    .replace(/\b(npm_[A-Za-z0-9]{20,})\b/g, '[REDACTED_NPM_TOKEN]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+):([^/\s@]+)@/gi, '$1:[REDACTED]@');
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

export class MarketStore {
  readonly dataDir: string;
  readonly pluginsDir: string;
  private readonly statePath: string;
  private readonly auditPath: string;
  private state: MarketStateData;

  constructor(opts?: { dataDir?: string; pluginsDir?: string }) {
    this.dataDir = path.resolve(opts?.dataDir ?? DEFAULT_DATA_DIR);
    this.pluginsDir = path.resolve(opts?.pluginsDir ?? DEFAULT_PLUGINS_DIR);
    this.statePath = path.join(this.dataDir, 'state.json');
    this.auditPath = path.join(this.dataDir, 'audit.jsonl');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.state = this.loadState();
  }

  private loadState(): MarketStateData {
    if (!fs.existsSync(this.statePath)) {
      return defaultState();
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as Partial<MarketStateData>;
      const base = defaultState();
      const merged: MarketStateData = {
        version: 1,
        favorites: Array.isArray(raw.favorites) ? raw.favorites.filter((x): x is string => typeof x === 'string') : [],
        groups: raw.groups && typeof raw.groups === 'object' && !Array.isArray(raw.groups) ? { ...raw.groups } : {},
        groupOrder: Array.isArray(raw.groupOrder)
          ? raw.groupOrder.filter((x): x is string => typeof x === 'string')
          : [],
        notes: raw.notes && typeof raw.notes === 'object' && !Array.isArray(raw.notes) ? { ...raw.notes } : {},
        userCatalogs: Array.isArray(raw.userCatalogs) ? raw.userCatalogs : [],
        presets: Array.isArray(raw.presets) ? raw.presets : [],
        managed: raw.managed && typeof raw.managed === 'object' && !Array.isArray(raw.managed) ? { ...raw.managed } : {},
        dismissedUpdates:
          raw.dismissedUpdates && typeof raw.dismissedUpdates === 'object' && !Array.isArray(raw.dismissedUpdates)
            ? { ...raw.dismissedUpdates }
            : {},
        settings: {
          ...base.settings,
          ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}),
        },
        lastUpdateCheck: typeof raw.lastUpdateCheck === 'string' ? raw.lastUpdateCheck : undefined,
        lastRegionProbe:
          raw.lastRegionProbe && typeof raw.lastRegionProbe === 'object'
            ? raw.lastRegionProbe
            : undefined,
        lastWebdavBackupAt: typeof raw.lastWebdavBackupAt === 'string' ? raw.lastWebdavBackupAt : undefined,
        lastWebdavBackupError: typeof raw.lastWebdavBackupError === 'string' ? raw.lastWebdavBackupError : undefined,
      };
      // Reconcile groupOrder with groups map
      merged.groupOrder = merged.groupOrder.filter((g) => Array.isArray(merged.groups[g]));
      for (const key of Object.keys(merged.groups)) {
        if (!merged.groupOrder.includes(key)) merged.groupOrder.push(key);
      }
      return merged;
    } catch {
      return defaultState();
    }
  }

  private saveState(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.statePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.statePath);
  }

  getState(): MarketStateData {
    return structuredClone(this.state);
  }

  patchSettings(patch: Partial<MarketSettings>): MarketSettings {
    const next = { ...this.state.settings };
    if (patch.locale === 'zh' || patch.locale === 'en') next.locale = patch.locale;
    if (patch.region === 'global' || patch.region === 'cn') {
      next.region = patch.region;
      next.regionDecided = true;
    }
    if (typeof patch.regionDecided === 'boolean') next.regionDecided = patch.regionDecided;
    if (typeof patch.githubProxy === 'string') next.githubProxy = patch.githubProxy.trim();
    if (typeof patch.npmRegistry === 'string') next.npmRegistry = patch.npmRegistry.trim();
    if (typeof patch.enableNpmDiscovery === 'boolean') next.enableNpmDiscovery = patch.enableNpmDiscovery;
    if (typeof patch.allowLifecycleScripts === 'boolean') next.allowLifecycleScripts = patch.allowLifecycleScripts;
    if (
      patch.autoCheckIntervalHours === 0 ||
      patch.autoCheckIntervalHours === 6 ||
      patch.autoCheckIntervalHours === 12 ||
      patch.autoCheckIntervalHours === 72 ||
      patch.autoCheckIntervalHours === 168
    ) {
      next.autoCheckIntervalHours = patch.autoCheckIntervalHours;
    }
    if (patch.updateChannel === 'stable' || patch.updateChannel === 'beta' || patch.updateChannel === 'dev') {
      next.updateChannel = patch.updateChannel;
    }
    if (typeof patch.maxSnapshots === 'number' && Number.isFinite(patch.maxSnapshots)) {
      next.maxSnapshots = Math.max(1, Math.min(100, Math.round(patch.maxSnapshots)));
    }
    if (
      patch.webdavAutoBackupIntervalHours === 0 ||
      patch.webdavAutoBackupIntervalHours === 24 ||
      patch.webdavAutoBackupIntervalHours === 72 ||
      patch.webdavAutoBackupIntervalHours === 168
    ) {
      next.webdavAutoBackupIntervalHours = patch.webdavAutoBackupIntervalHours;
    }
    this.state.settings = next;
    this.saveState();
    return { ...next };
  }

  setLastWebdavBackup(result: { ok: boolean; ts?: string; error?: string }): void {
    if (result.ok) {
      this.state.lastWebdavBackupAt = result.ts ?? new Date().toISOString();
      this.state.lastWebdavBackupError = undefined;
    } else {
      this.state.lastWebdavBackupError = result.error ?? 'Unknown WebDAV error';
    }
    this.saveState();
  }

  // --- User Presets ---

  getUserPresets(): PluginPreset[] {
    return structuredClone(this.state.presets ?? []);
  }

  setUserPresets(presets: PluginPreset[]): void {
    this.state.presets = structuredClone(presets);
    this.saveState();
  }

  /**
   * Atomically replace workspace organization state (used by local snapshot rollback).
   */
  replaceWorkspaceState(nextState: {
    favorites: string[];
    groups: Record<string, string[]>;
    groupOrder: string[];
    notes: Record<string, string>;
    userCatalogs: UserCatalogConfig[];
    presets?: PluginPreset[];
  }): void {
    this.state.favorites = [...nextState.favorites];
    this.state.groups = structuredClone(nextState.groups);
    this.state.groupOrder = [...nextState.groupOrder];
    this.state.notes = { ...nextState.notes };
    this.state.userCatalogs = structuredClone(nextState.userCatalogs);
    if (Array.isArray(nextState.presets)) {
      this.state.presets = structuredClone(nextState.presets);
    }
    this.saveState();
  }

  setLastUpdateCheck(iso: string): void {
    this.state.lastUpdateCheck = iso;
    this.saveState();
  }

  recordRegionProbe(result: RegionProbeResult, applyRegion = true): MarketSettings {
    this.state.lastRegionProbe = result;
    if (applyRegion) {
      this.state.settings.region = result.region;
      this.state.settings.regionDecided = true;
    }
    this.saveState();
    return { ...this.state.settings };
  }

  // --- Favorites ---

  toggleFavorite(pluginId: string): { favorited: boolean; favorites: string[] } {
    const id = pluginId.trim();
    if (!id) throw new Error('Invalid plugin id');
    const idx = this.state.favorites.indexOf(id);
    let favorited: boolean;
    if (idx === -1) {
      this.state.favorites.push(id);
      favorited = true;
    } else {
      this.state.favorites.splice(idx, 1);
      favorited = false;
    }
    this.saveState();
    return { favorited, favorites: [...this.state.favorites] };
  }

  pruneFavorites(validIds: ReadonlySet<string>): string[] {
    const removed = this.state.favorites.filter((id) => !validIds.has(id));
    if (removed.length > 0) {
      this.state.favorites = this.state.favorites.filter((id) => validIds.has(id));
      this.saveState();
    }
    return removed;
  }

  // --- Notes ---

  setNote(pluginDir: string, note: string): Record<string, string> {
    const key = pluginDir.trim();
    if (!key) throw new Error('Invalid plugin directory name');
    const clean = note.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE_LEN);
    if (clean === '') {
      delete this.state.notes[key];
    } else {
      this.state.notes[key] = clean;
    }
    this.saveState();
    return { ...this.state.notes };
  }

  // --- Groups ---

  createGroup(name: string): { ok: boolean; error?: string } {
    const trimmed = name.trim();
    if (!GROUP_NAME_RE.test(trimmed)) {
      return { ok: false, error: 'Invalid group name (1-40 letters, digits, spaces, _ or -) / 分组名称无效' };
    }
    if (this.state.groups[trimmed] !== undefined) {
      return { ok: false, error: 'Group already exists / 分组已存在' };
    }
    this.state.groups[trimmed] = [];
    this.state.groupOrder.push(trimmed);
    this.saveState();
    return { ok: true };
  }

  renameGroup(name: string, newName: string): { ok: boolean; error?: string } {
    const trimmedNew = newName.trim();
    if (this.state.groups[name] === undefined) {
      return { ok: false, error: 'Group not found / 分组不存在' };
    }
    if (!GROUP_NAME_RE.test(trimmedNew)) {
      return { ok: false, error: 'Invalid group name / 分组名称无效' };
    }
    if (trimmedNew !== name && this.state.groups[trimmedNew] !== undefined) {
      return { ok: false, error: 'Group already exists / 分组已存在' };
    }
    const members = this.state.groups[name]!;
    delete this.state.groups[name];
    this.state.groups[trimmedNew] = members;
    const idx = this.state.groupOrder.indexOf(name);
    if (idx !== -1) this.state.groupOrder[idx] = trimmedNew;
    this.saveState();
    return { ok: true };
  }

  deleteGroup(name: string): { ok: boolean; error?: string } {
    const existsInMap = this.state.groups[name] !== undefined;
    const idx = this.state.groupOrder.indexOf(name);
    if (!existsInMap && idx === -1) {
      return { ok: false, error: 'Group not found / 分组不存在' };
    }
    delete this.state.groups[name];
    if (idx !== -1) this.state.groupOrder.splice(idx, 1);
    this.saveState();
    return { ok: true };
  }

  setGroupMembers(name: string, members: string[], validDirs?: ReadonlySet<string>): { ok: boolean; error?: string } {
    if (this.state.groups[name] === undefined) {
      return { ok: false, error: 'Group not found / 分组不存在' };
    }
    const kept: string[] = [];
    const seen = new Set<string>();
    for (const m of members) {
      const dir = m.trim();
      if (!dir || seen.has(dir) || dir === 'agy-market') continue;
      if (validDirs && !validDirs.has(dir)) continue;
      seen.add(dir);
      kept.push(dir);
    }
    // Single-group membership (like dsh-market): remove assigned plugins from other groups
    for (const other of Object.keys(this.state.groups)) {
      if (other === name) continue;
      this.state.groups[other] = this.state.groups[other]!.filter((d) => !seen.has(d));
    }
    this.state.groups[name] = kept;
    this.saveState();
    return { ok: true };
  }

  assignPluginToGroup(pluginDir: string, groupName: string | null): { ok: boolean; error?: string } {
    const dir = pluginDir.trim();
    if (!dir || dir === 'agy-market') {
      return { ok: false, error: 'Cannot assign this plugin to a group / 无法将该插件加入分组' };
    }
    if (groupName !== null && this.state.groups[groupName] === undefined) {
      return { ok: false, error: 'Group not found / 分组不存在' };
    }
    for (const key of Object.keys(this.state.groups)) {
      this.state.groups[key] = this.state.groups[key]!.filter((d) => d !== dir);
    }
    if (groupName !== null) {
      this.state.groups[groupName]!.push(dir);
    }
    this.saveState();
    return { ok: true };
  }

  removePluginMetadata(pluginDir: string): void {
    for (const key of Object.keys(this.state.groups)) {
      this.state.groups[key] = this.state.groups[key]!.filter((d) => d !== pluginDir);
    }
    delete this.state.managed[pluginDir];
    delete this.state.dismissedUpdates[pluginDir];
    this.saveState();
  }

  // --- Managed Install Metadata ---

  setManagedMeta(meta: ManagedPluginMeta): void {
    this.state.managed[meta.dir] = { ...meta };
    this.saveState();
  }

  getManagedMeta(dir: string): ManagedPluginMeta | undefined {
    return this.state.managed[dir];
  }

  // --- Dismissed Updates ---

  dismissUpdate(dir: string, version: string): void {
    this.state.dismissedUpdates[dir] = version;
    this.saveState();
  }

  clearDismissedUpdate(dir: string): void {
    if (this.state.dismissedUpdates[dir] !== undefined) {
      delete this.state.dismissedUpdates[dir];
      this.saveState();
    }
  }

  // --- User Catalogs ---

  addUserCatalog(input: { id?: string; url?: string; file?: string; label?: { zh: string; en: string } }): {
    ok: boolean;
    catalog?: UserCatalogConfig;
    error?: string;
  } {
    if (this.state.userCatalogs.length >= MAX_USER_CATALOGS) {
      return { ok: false, error: `At most ${MAX_USER_CATALOGS} custom catalogs allowed / 最多添加 ${MAX_USER_CATALOGS} 个自定义目录源` };
    }
    const url = input.url?.trim() || undefined;
    const file = input.file?.trim() || undefined;
    if ((url && file) || (!url && !file)) {
      return { ok: false, error: 'Provide either url (HTTPS) or file (absolute path) / 请提供 HTTPS URL 或本地绝对路径' };
    }
    if (url) {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return { ok: false, error: 'Invalid catalog URL / 无效的目录源 URL' };
      }
      if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Remote catalog URL must use HTTPS / 远程目录源必须使用 HTTPS' };
      }
    }
    if (file && !path.isAbsolute(file)) {
      return { ok: false, error: 'Local catalog path must be absolute / 本地目录源必须为绝对路径' };
    }

    const derived =
      input.id?.trim().toLowerCase() ||
      (url
        ? new URL(url).hostname.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 32)
        : path.basename(file!, path.extname(file!)).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 32)) ||
      `custom-${Date.now().toString(36)}`;

    let id = derived.toLowerCase();
    if (!CATALOG_ID_RE.test(id)) {
      id = `cat-${Date.now().toString(36)}`;
    }
    if (id === 'builtin' || id === 'npm-live' || this.state.userCatalogs.some((c) => c.id === id)) {
      return { ok: false, error: `Catalog id "${id}" already exists / 目录源 ID "${id}" 已存在` };
    }
    const fallbackName = url ? new URL(url).hostname : path.basename(file!);
    const catalog: UserCatalogConfig = {
      id,
      ...(url ? { url } : {}),
      ...(file ? { file } : {}),
      label: input.label ?? { zh: fallbackName, en: fallbackName },
      enabled: true,
    };
    this.state.userCatalogs.push(catalog);
    this.saveState();
    return { ok: true, catalog };
  }

  removeUserCatalog(id: string): { ok: boolean; error?: string } {
    const idx = this.state.userCatalogs.findIndex((c) => c.id === id);
    if (idx === -1) return { ok: false, error: 'Catalog not found / 目录源不存在' };
    this.state.userCatalogs.splice(idx, 1);
    this.saveState();
    return { ok: true };
  }

  toggleUserCatalog(id: string, enabled: boolean): { ok: boolean; error?: string } {
    const found = this.state.userCatalogs.find((c) => c.id === id);
    if (!found) return { ok: false, error: 'Catalog not found / 目录源不存在' };
    found.enabled = enabled;
    this.saveState();
    return { ok: true };
  }

  // --- Merge from Backup ---

  mergeBackupState(incoming: {
    favorites?: string[];
    groups?: Record<string, string[]>;
    groupOrder?: string[];
    notes?: Record<string, string>;
    userCatalogs?: UserCatalogConfig[];
  }): { newFavorites: number; newGroups: number; newNotes: number; newCatalogs: number } {
    let newFavorites = 0;
    let newGroups = 0;
    let newNotes = 0;
    let newCatalogs = 0;

    for (const fav of incoming.favorites ?? []) {
      if (typeof fav === 'string' && fav.trim() && !this.state.favorites.includes(fav)) {
        this.state.favorites.push(fav);
        newFavorites += 1;
      }
    }

    for (const groupName of incoming.groupOrder ?? Object.keys(incoming.groups ?? {})) {
      if (!GROUP_NAME_RE.test(groupName)) continue;
      const incomingMembers = incoming.groups?.[groupName];
      if (!Array.isArray(incomingMembers)) continue;
      if (this.state.groups[groupName] === undefined) {
        this.state.groups[groupName] = [];
        this.state.groupOrder.push(groupName);
        newGroups += 1;
      }
      const current = new Set(this.state.groups[groupName]!);
      for (const m of incomingMembers) {
        if (typeof m === 'string' && m.trim() && !current.has(m)) {
          this.state.groups[groupName]!.push(m);
          current.add(m);
        }
      }
    }

    for (const [dir, note] of Object.entries(incoming.notes ?? {})) {
      if (typeof note === 'string' && note.trim() && !this.state.notes[dir]) {
        this.state.notes[dir] = note.trim().slice(0, MAX_NOTE_LEN);
        newNotes += 1;
      }
    }

    for (const cat of incoming.userCatalogs ?? []) {
      if (this.state.userCatalogs.length >= MAX_USER_CATALOGS) break;
      if (!cat || typeof cat.id !== 'string') continue;
      if (this.state.userCatalogs.some((c) => c.id === cat.id)) continue;
      if (cat.url && !cat.url.startsWith('https://')) continue;
      if (cat.file && !path.isAbsolute(cat.file)) continue;
      this.state.userCatalogs.push({
        id: cat.id,
        ...(cat.url ? { url: cat.url } : {}),
        ...(cat.file ? { file: cat.file } : {}),
        label: cat.label ?? { zh: cat.id, en: cat.id },
        enabled: cat.enabled !== false,
      });
      newCatalogs += 1;
    }

    this.saveState();
    return { newFavorites, newGroups, newNotes, newCatalogs };
  }

  // --- Audit & Diagnostic Logs ---

  log(action: string, ok: boolean, target?: string, detail?: string, extraSecrets: string[] = []): void {
    const entry: AuditEntry = {
      ts: new Date().toISOString(),
      action,
      ...(target ? { target: redactText(target, extraSecrets) } : {}),
      ok,
      ...(detail ? { detail: redactText(detail, extraSecrets).slice(0, 500) } : {}),
    };
    try {
      fs.appendFileSync(this.auditPath, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Never crash on audit write failure
    }
  }

  readAuditTail(limit = 50): AuditEntry[] {
    if (!fs.existsSync(this.auditPath)) return [];
    try {
      const lines = fs.readFileSync(this.auditPath, 'utf8').trim().split('\n').filter(Boolean);
      const slice = lines.slice(-Math.max(1, Math.min(limit, 500)));
      const out: AuditEntry[] = [];
      for (const line of slice) {
        try {
          out.push(JSON.parse(line) as AuditEntry);
        } catch {
          // ignore malformed line
        }
      }
      return out.reverse();
    } catch {
      return [];
    }
  }

  exportRedactedLog(version: string, locale: Locale = 'zh'): string {
    const entries = this.readAuditTail(100);
    const header = [
      `# AGY Market Diagnostic Log (v${version})`,
      `Generated: ${new Date().toISOString()}`,
      `Node: ${process.version} | Platform: ${process.platform}/${process.arch} | Locale: ${locale}`,
      `Plugins Dir: ${redactText(this.pluginsDir)}`,
      `Data Dir: ${redactText(this.dataDir)}`,
      `Settings: region=${this.state.settings.region}, npmDiscovery=${this.state.settings.enableNpmDiscovery}, allowScripts=${this.state.settings.allowLifecycleScripts}, proxy=${this.state.settings.githubProxy ? '[configured]' : 'none'}`,
      '',
      '## Recent Events (newest first)',
      ...(entries.length === 0
        ? ['(none)']
        : entries.map((e) => `${e.ts} [${e.ok ? 'OK' : 'ERR'}] ${e.action}${e.target ? ` (${e.target})` : ''}${e.detail ? ` — ${e.detail}` : ''}`)),
    ];
    return header.join('\n');
  }
}
