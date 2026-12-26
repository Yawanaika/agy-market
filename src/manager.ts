import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from 'agy-plugin-kit/guard';
import {
  applyRestoreState,
  exportBackup,
  previewRestore,
  pullBackupGist,
  pullBackupWebDav,
  pushBackupGist,
  pushBackupWebDav,
  validateBackupDocument,
} from './backup/index.js';
import {
  createSnapshot as createLocalSnapshot,
  deleteSnapshot as deleteLocalSnapshot,
  listSnapshots as listLocalSnapshots,
  rollbackToSnapshot,
  type SnapshotRollbackResult,
} from './backup/snapshot.js';
import {
  clearWebdavSecret,
  getWebdavAuthFor,
  readWebdavSecret,
  readWebdavSecretMeta,
  writeWebdavSecret,
} from './backup/webdav-secret.js';
import { CatalogService, type LoadedCatalog } from './catalog/index.js';
import { checkSelfUpdate as runSelfUpdateCheck, resolveChannel } from './channels/index.js';
import { getGiscusConfig } from './comments/config.js';
import { cleanOrphanStagingDirs, runDiagnostics } from './diagnostics/index.js';
import { ConfirmationGuard } from './guard/confirm.js';
import { fetchPluginChangelog } from './net/changelog.js';
import { fetchPluginReadme } from './net/readme.js';
import { probeDownloadRegion } from './net/region-probe.js';
import {
  checkCatalogPluginCompatibility,
  checkPluginDirectoryCompatibility,
} from './plugins/compatibility.js';
import { checkPluginUpdates, installPlugin, uninstallPlugin, type InstallOutcome } from './plugins/installer.js';
import { scanInstalledPlugins } from './plugins/inventory.js';
import {
  deleteUserPreset,
  importPresetDocument,
  listAllPresets,
  preparePresetApply,
  previewPresetDiff,
  savePresetFromInstalled,
} from './presets/index.js';
import { findPluginsNatural, recommendPlugins } from './search/find-plugin.js';
import { MarketStore } from './store/index.js';
import type {
  BackupRestorePreview,
  CatalogPlugin,
  ConfirmationChallenge,
  DiagnosticReport,
  GiscusConfig,
  InstallSourceKind,
  InstalledPlugin,
  Locale,
  LocalizedText,
  MarketBackup,
  MarketSettings,
  PluginChangelogResult,
  PluginCompatibilityReport,
  PluginPreset,
  PluginReadmeResult,
  PresetDiff,
  RegionProbeResult,
  SearchMatchResult,
  SelfUpdateInfo,
  SnapshotSummary,
  SourceStatus,
  UpdateChannel,
  UpdateCheckItem,
  WebdavSecretStatus,
} from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, '../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`)
    .join(',')}}`;
}

export const MARKET_VERSION = readPackageVersion();

export class MarketActionError extends Error {
  readonly code: string;
  readonly challenge?: ConfirmationChallenge;

  constructor(code: string, message: string, challenge?: ConfirmationChallenge) {
    super(message);
    this.name = 'MarketActionError';
    this.code = code;
    this.challenge = challenge;
  }
}

export interface MarketSnapshot {
  version: string;
  pluginsDir: string;
  dataDir: string;
  installed: InstalledPlugin[];
  catalog: CatalogPlugin[];
  categories: Record<string, LocalizedText>;
  sources: SourceStatus[];
  favorites: string[];
  groups: Record<string, string[]>;
  groupOrder: string[];
  notes: Record<string, string>;
  userCatalogs: ReturnType<MarketStore['getState']>['userCatalogs'];
  settings: MarketSettings;
  updates: UpdateCheckItem[];
  diagnosticsSummary: DiagnosticReport['summary'] & { orphanCount: number };
  lastUpdateCheck?: string;
  lastRegionProbe?: RegionProbeResult;
  giscus: GiscusConfig;
  snapshots: SnapshotSummary[];
  presets: PluginPreset[];
  webdavStatus: WebdavSecretStatus;
  effectiveChannel: UpdateChannel;
  selfUpdate?: SelfUpdateInfo;
}

export class MarketService {
  readonly store: MarketStore;
  readonly catalog: CatalogService;
  readonly guard: ConfirmationGuard;
  private lastUpdates: UpdateCheckItem[] = [];
  private lastSelfUpdate?: SelfUpdateInfo;
  private autoUpdateInitTimer: ReturnType<typeof setTimeout> | null = null;
  private autoUpdateInterval: ReturnType<typeof setInterval> | null = null;
  private webdavBackupInitTimer: ReturnType<typeof setTimeout> | null = null;
  private webdavBackupInterval: ReturnType<typeof setInterval> | null = null;
  private autoProbePromise: Promise<RegionProbeResult | null> | null = null;

  constructor(opts?: { dataDir?: string; pluginsDir?: string }) {
    this.store = new MarketStore(opts);
    this.catalog = new CatalogService();
    this.guard = new ConfirmationGuard();
  }

  /**
   * Configure background periodic update checks according to `settings.autoCheckIntervalHours`.
   * Timers are `.unref()`ed so they never block clean process shutdown.
   */
  reconfigureAutoUpdateScheduler(opts?: { initialDelayMs?: number }): void {
    this.stopAutoUpdateScheduler();
    const hours = this.store.getState().settings.autoCheckIntervalHours;
    if (!hours || hours <= 0) return;

    const intervalMs = hours * 3_600_000;
    const initialDelayMs = opts?.initialDelayMs ?? 30_000;

    const runCheckSafely = () => {
      this.checkUpdates(false).catch(() => {
        // Keep last good update list on transient network error
      });
    };

    const lastCheckMs = this.store.getState().lastUpdateCheck
      ? Date.parse(this.store.getState().lastUpdateCheck!)
      : 0;
    const elapsedSinceLast = Number.isFinite(lastCheckMs) && lastCheckMs > 0 ? Date.now() - lastCheckMs : intervalMs;
    const firstWait = elapsedSinceLast >= intervalMs ? initialDelayMs : Math.max(initialDelayMs, intervalMs - elapsedSinceLast);

    this.autoUpdateInitTimer = setTimeout(() => {
      this.autoUpdateInitTimer = null;
      runCheckSafely();
      this.autoUpdateInterval = setInterval(runCheckSafely, intervalMs);
      this.autoUpdateInterval.unref?.();
    }, firstWait);
    this.autoUpdateInitTimer.unref?.();
  }

  stopAutoUpdateScheduler(): void {
    if (this.autoUpdateInitTimer) {
      clearTimeout(this.autoUpdateInitTimer);
      this.autoUpdateInitTimer = null;
    }
    if (this.autoUpdateInterval) {
      clearInterval(this.autoUpdateInterval);
      this.autoUpdateInterval = null;
    }
  }

  /**
   * Configure periodic WebDAV auto-backup when remembered WebDAV credentials exist
   * and `settings.webdavAutoBackupIntervalHours > 0`.
   */
  reconfigureWebdavAutoBackupScheduler(opts?: { initialDelayMs?: number }): void {
    this.stopWebdavAutoBackupScheduler();
    const state = this.store.getState();
    const hours = state.settings.webdavAutoBackupIntervalHours ?? 0;
    if (!hours || hours <= 0) return;
    if (!readWebdavSecret(this.store.dataDir)) return;

    const intervalMs = hours * 3_600_000;
    const initialDelayMs = opts?.initialDelayMs ?? 60_000;

    const runBackupSafely = () => {
      const secret = readWebdavSecret(this.store.dataDir);
      if (!secret) return;
      this.webdavPush({
        url: secret.url,
        username: secret.username,
        password: secret.password,
        headers: secret.headers,
      })
        .then(() => {
          this.store.setLastWebdavBackup({ ok: true });
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          this.store.setLastWebdavBackup({ ok: false, error: msg });
        });
    };

    const lastMs = state.lastWebdavBackupAt ? Date.parse(state.lastWebdavBackupAt) : 0;
    const elapsed = Number.isFinite(lastMs) && lastMs > 0 ? Date.now() - lastMs : intervalMs;
    const firstWait = elapsed >= intervalMs ? initialDelayMs : Math.max(initialDelayMs, intervalMs - elapsed);

    this.webdavBackupInitTimer = setTimeout(() => {
      this.webdavBackupInitTimer = null;
      runBackupSafely();
      this.webdavBackupInterval = setInterval(runBackupSafely, intervalMs);
      this.webdavBackupInterval.unref?.();
    }, firstWait);
    this.webdavBackupInitTimer.unref?.();
  }

  stopWebdavAutoBackupScheduler(): void {
    if (this.webdavBackupInitTimer) {
      clearTimeout(this.webdavBackupInitTimer);
      this.webdavBackupInitTimer = null;
    }
    if (this.webdavBackupInterval) {
      clearInterval(this.webdavBackupInterval);
      this.webdavBackupInterval = null;
    }
  }

  /**
   * Run first-past-the-post region probe once if the user has never explicitly chosen a region.
   */
  ensureAutoRegionProbed(opts?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<RegionProbeResult | null> {
    if (this.store.getState().settings.regionDecided) {
      return Promise.resolve(this.store.getState().lastRegionProbe ?? null);
    }
    if (this.autoProbePromise) return this.autoProbePromise;
    this.autoProbePromise = this.probeRegion({ apply: true, fetchImpl: opts?.fetchImpl, timeoutMs: opts?.timeoutMs })
      .then((res) => res.probe)
      .catch(() => null);
    return this.autoProbePromise;
  }

  async probeRegion(opts?: {
    apply?: boolean;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }): Promise<{ probe: RegionProbeResult; settings: MarketSettings }> {
    const prevRegion = this.store.getState().settings.region;
    const probe = await probeDownloadRegion({
      timeoutMs: opts?.timeoutMs,
      fetchImpl: opts?.fetchImpl,
    });
    const apply = opts?.apply !== false;
    const settings = this.store.recordRegionProbe(probe, apply);
    if (apply && prevRegion !== settings.region) {
      this.catalog.invalidate();
    }
    this.store.log(
      'probe_region',
      !probe.fallback,
      probe.region,
      `${probe.winnerUrl} (${probe.elapsedMs}ms${probe.fallback ? ', fallback' : ''})`,
    );
    return { probe, settings };
  }

  async getPluginReadme(
    pluginIdOrName: string,
    opts?: { locale?: Locale; skipNetwork?: boolean; snapshotPath?: string },
  ): Promise<PluginReadmeResult> {
    const state = this.store.getState();
    const cat = await this.loadCatalog({ skipNetwork: true });
    const needle = pluginIdOrName.trim().toLowerCase();
    const catalogMatch = cat.plugins.find(
      (p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle,
    );
    const installedMatch = this.getInstalled(cat.plugins).find(
      (p) => p.dir.toLowerCase() === needle || p.name.toLowerCase() === needle,
    );
    const github = catalogMatch?.github ?? installedMatch?.github ?? null;
    const pluginName = catalogMatch?.name ?? installedMatch?.name ?? pluginIdOrName;
    return fetchPluginReadme({
      pluginName,
      github,
      curatedScreenshots: catalogMatch?.screenshots,
      locale: opts?.locale ?? state.settings.locale,
      settings: state.settings,
      snapshotPath: opts?.snapshotPath,
      skipNetwork: opts?.skipNetwork,
    });
  }

  async getPluginChangelog(
    dirOrName: string,
    opts?: { skipNetwork?: boolean; snapshotPath?: string; fetchImpl?: typeof fetch },
  ): Promise<PluginChangelogResult> {
    const state = this.store.getState();
    const cat = await this.loadCatalog({ skipNetwork: true });
    const installed = this.getInstalled(cat.plugins);
    const needle = dirOrName.trim().toLowerCase();
    const inst = installed.find(
      (p) => p.dir.toLowerCase() === needle || p.name.toLowerCase() === needle,
    );
    const catPlugin = cat.plugins.find(
      (p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle,
    );
    return fetchPluginChangelog({
      pluginName: inst?.name ?? catPlugin?.name ?? dirOrName,
      github: inst?.github ?? catPlugin?.github ?? null,
      npm: inst?.npm ?? catPlugin?.npm ?? null,
      currentVersion: inst?.version ?? null,
      latestVersion: inst?.latestVersion ?? catPlugin?.version ?? null,
      settings: state.settings,
      snapshotPath: opts?.snapshotPath,
      skipNetwork: opts?.skipNetwork,
      fetchImpl: opts?.fetchImpl,
    });
  }

  async loadCatalog(opts?: { forceRefresh?: boolean; skipNetwork?: boolean }): Promise<LoadedCatalog> {
    const st = this.store.getState();
    return this.catalog.load(st.settings, st.userCatalogs, opts);
  }

  getInstalled(catalogPlugins: CatalogPlugin[] = []): InstalledPlugin[] {
    const state = this.store.getState();
    const list = scanInstalledPlugins(this.store.pluginsDir, state, catalogPlugins);
    const updateMap = new Map(this.lastUpdates.map((u) => [u.dir, u]));
    for (const p of list) {
      const upd = updateMap.get(p.dir);
      if (upd) {
        p.latestVersion = upd.latestVersion;
        p.updateAvailable = upd.updateAvailable;
        p.changelogUrl = upd.changelogUrl;
      }
    }
    return list;
  }

  async getSnapshot(opts?: { forceRefreshCatalog?: boolean; skipNetwork?: boolean }): Promise<MarketSnapshot> {
    const state = this.store.getState();
    const cat = await this.loadCatalog({
      forceRefresh: opts?.forceRefreshCatalog,
      skipNetwork: opts?.skipNetwork,
    });
    const installed = this.getInstalled(cat.plugins);
    const diag = runDiagnostics(this.store.pluginsDir, installed);
    return {
      version: MARKET_VERSION,
      pluginsDir: this.store.pluginsDir,
      dataDir: this.store.dataDir,
      installed,
      catalog: cat.plugins,
      categories: cat.categories,
      sources: cat.sources,
      favorites: state.favorites,
      groups: state.groups,
      groupOrder: state.groupOrder,
      notes: state.notes,
      userCatalogs: state.userCatalogs,
      settings: state.settings,
      updates: this.lastUpdates,
      diagnosticsSummary: {
        ...diag.summary,
        orphanCount: diag.orphanDirs.length,
      },
      lastUpdateCheck: state.lastUpdateCheck,
      lastRegionProbe: state.lastRegionProbe,
      giscus: getGiscusConfig(),
      snapshots: this.listSnapshots(),
      presets: this.listPresets(),
      webdavStatus: this.getWebdavStatus(),
      effectiveChannel: this.getEffectiveChannel(),
      ...(this.lastSelfUpdate ? { selfUpdate: this.lastSelfUpdate } : {}),
    };
  }

  async searchCatalog(params: {
    query?: string;
    category?: string;
    sourceId?: string;
    sort?: 'stars' | 'downloads' | 'newest' | 'name';
    natural?: boolean;
    limit?: number;
    skipNetwork?: boolean;
  }): Promise<{ items: CatalogPlugin[]; matches?: SearchMatchResult[]; total: number }> {
    const cat = await this.loadCatalog({ skipNetwork: params.skipNetwork });
    let list = [...cat.plugins];

    if (params.category && params.category !== 'all') {
      const targetCat = params.category.toLowerCase();
      list = list.filter((p) => p.categories.includes(targetCat));
    }
    if (params.sourceId && params.sourceId !== 'all') {
      list = list.filter((p) => p.source.id === params.sourceId);
    }

    const q = params.query?.trim() ?? '';
    if (q) {
      if (params.natural) {
        const matches = findPluginsNatural(list, cat.categories, q, { limit: params.limit ?? 30 });
        return {
          items: matches.map((m) => m.plugin),
          matches,
          total: matches.length,
        };
      }
      const lower = q.toLowerCase();
      list = list.filter((p) => {
        const hay = `${p.name} ${p.displayName ?? ''} ${p.owner} ${p.npm ?? ''} ${p.description.zh} ${p.description.en} ${(p.keywords ?? []).join(' ')} ${p.categories.join(' ')}`.toLowerCase();
        return hay.includes(lower);
      });
    }

    const sort = params.sort ?? 'stars';
    list.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'downloads') return (b.downloads ?? -1) - (a.downloads ?? -1);
      if (sort === 'newest') return (b.addedAt ?? '').localeCompare(a.addedAt ?? '');
      return (b.stars ?? -1) - (a.stars ?? -1) || (b.downloads ?? -1) - (a.downloads ?? -1);
    });

    const limit = params.limit ?? 100;
    return { items: list.slice(0, limit), total: list.length };
  }

  async getRecommendations(limit = 6, skipNetwork = false): Promise<SearchMatchResult[]> {
    const cat = await this.loadCatalog({ skipNetwork });
    const installed = this.getInstalled(cat.plugins);
    const state = this.store.getState();
    return recommendPlugins(cat.plugins, installed, state.favorites, limit);
  }

  async checkUpdates(skipNetwork = false): Promise<UpdateCheckItem[]> {
    const cat = await this.loadCatalog({ skipNetwork });
    const installed = this.getInstalled(cat.plugins);
    this.lastUpdates = await checkPluginUpdates(this.store, installed);
    return this.lastUpdates;
  }

  async runDiagnose(skipNetwork = true): Promise<DiagnosticReport> {
    const cat = await this.loadCatalog({ skipNetwork });
    const installed = this.getInstalled(cat.plugins);
    return runDiagnostics(this.store.pluginsDir, installed);
  }

  cleanOrphans(requireConfirm = false, challengeId?: string): { removed: string[] } {
    if (requireConfirm) {
      if (!this.guard.consume(challengeId, 'clean_orphans', this.store.pluginsDir, 'clean')) {
        const challenge = this.guard.issue(
          'clean_orphans',
          this.store.pluginsDir,
          'clean',
          'Remove leftover .agy-market-tmp-* / .agy-market-bak-* directories',
          ['Deletes staging/backup subdirectories inside the Antigravity plugins directory.'],
        );
        throw new MarketActionError('NEEDS_CONFIRMATION', 'Confirmation required before cleaning orphan directories.', challenge);
      }
    }
    const removed = cleanOrphanStagingDirs(this.store.pluginsDir);
    this.store.log('clean_orphans', true, this.store.pluginsDir, `removed ${removed.length} dir(s)`);
    return { removed };
  }

  async install(params: {
    sourceKind: InstallSourceKind;
    spec: string;
    targetDir?: string;
    linkLocal?: boolean;
    allowLifecycleScripts?: boolean;
    requireConfirm?: boolean;
    challengeId?: string;
  }): Promise<InstallOutcome> {
    let catalogPlugin: CatalogPlugin | undefined;
    if (params.sourceKind === 'catalog') {
      const cat = await this.loadCatalog({ skipNetwork: false });
      catalogPlugin = cat.plugins.find(
        (p) => p.id.toLowerCase() === params.spec.toLowerCase() || p.name.toLowerCase() === params.spec.toLowerCase(),
      );
      if (!catalogPlugin) {
        throw new MarketActionError('NOT_FOUND', `Plugin "${params.spec}" not found in any enabled catalog.`);
      }
    }

    const effectiveAllowScripts =
      params.allowLifecycleScripts ?? this.store.getState().settings.allowLifecycleScripts;

    const payloadKey = JSON.stringify({
      sourceKind: params.sourceKind,
      spec: params.spec,
      targetDir: params.targetDir ?? '',
      linkLocal: Boolean(params.linkLocal),
      allowLifecycleScripts: Boolean(effectiveAllowScripts),
    });

    let acknowledgedRedLines = new Set<string>();

    if (params.requireConfirm) {
      const consumed = this.guard.consumeWithMeta<{ acknowledgedRedLines?: string[] }>(
        params.challengeId,
        'install',
        params.spec,
        payloadKey,
      );
      if (!consumed.ok) {
        const knownRedLines = [...(catalogPlugin?.capabilityRedLines ?? [])];
        const risks: string[] = [
          `Installs third-party plugin code into ${this.store.pluginsDir}.`,
          effectiveAllowScripts
            ? 'WARNING: npm lifecycle scripts are ENABLED for this install.'
            : 'npm lifecycle scripts are disabled (--ignore-scripts).',
        ];
        if (catalogPlugin?.capabilities?.length) {
          risks.push(`Declared capabilities: ${catalogPlugin.capabilities.join(', ')}`);
        }
        if (knownRedLines.length > 0) {
          risks.push(...knownRedLines);
        }
        const challenge = this.guard.issue(
          'install',
          params.spec,
          payloadKey,
          `Install plugin "${catalogPlugin?.name ?? params.spec}" via ${params.sourceKind}`,
          risks,
          { acknowledgedRedLines: knownRedLines },
        );
        throw new MarketActionError(
          'NEEDS_CONFIRMATION',
          'Explicit user confirmation is required before installing a plugin. Show the summary & capability risks and re-run with challenge_id after approval.',
          challenge,
        );
      }
      acknowledgedRedLines = new Set(consumed.meta?.acknowledgedRedLines ?? []);
    }

    return installPlugin(this.store, {
      sourceKind: params.sourceKind,
      spec: params.spec,
      targetDir: params.targetDir,
      linkLocal: params.linkLocal,
      allowLifecycleScripts: effectiveAllowScripts,
      catalogPlugin,
      onBeforeSwap: params.requireConfirm
        ? ({ name, scan }) => {
            const unseenRedLines = scan.redLines.filter((r) => !acknowledgedRedLines.has(r));
            if (unseenRedLines.length > 0) {
              const allAck = [...new Set([...acknowledgedRedLines, ...unseenRedLines])];
              const risks: string[] = [
                'Post-extraction static scan discovered high-privilege capability red-lines not previously disclosed:',
                ...unseenRedLines,
                ...(scan.capabilities.length > 0
                  ? [`Scanned capabilities: ${scan.capabilities.join(', ')}`]
                  : []),
                ...(scan.truncated ? ['Warning: large plugin archive exceeded scan limits (partially sampled).'] : []),
              ];
              const challenge = this.guard.issue(
                'install',
                params.spec,
                payloadKey,
                `Confirm newly discovered high-privilege capabilities before installing "${name}"`,
                risks,
                { acknowledgedRedLines: allAck },
              );
              throw new MarketActionError(
                'NEEDS_CONFIRMATION',
                'Static scan after extraction detected undisclosed capability red-lines. Present these risks to the user and re-run with the new challenge_id after explicit confirmation.',
                challenge,
              );
            }
          }
        : undefined,
    });
  }

  async updatePlugin(
    dir: string,
    opts?: { requireConfirm?: boolean; challengeId?: string },
  ): Promise<InstallOutcome> {
    const cat = await this.loadCatalog({ skipNetwork: false });
    const installed = this.getInstalled(cat.plugins);
    const target = installed.find((p) => p.dir === dir || p.name === dir);
    if (!target) {
      throw new MarketActionError('NOT_FOUND', `Installed plugin "${dir}" not found.`);
    }

    const managed = this.store.getManagedMeta(target.dir);
    const latestUpdate = this.lastUpdates.find((u) => u.dir === target.dir && u.updateAvailable);
    const catalogPlugin = cat.plugins.find(
      (c) =>
        (managed?.catalogId && c.id === managed.catalogId) ||
        (target.catalogMatchId && c.id === target.catalogMatchId),
    );

    let sourceKind: InstallSourceKind;
    let spec: string | undefined;
    if (target.npm) {
      sourceKind = 'npm';
      spec = target.npm;
    } else if (target.installSource === 'github' || (!target.installSource && target.github)) {
      sourceKind = 'github';
      spec =
        (latestUpdate?.source === 'github' ? latestUpdate.installSpec : undefined) ??
        target.installSpec ??
        target.github;
    } else if (target.installSource === 'tarball' || target.installSource === 'local') {
      sourceKind = target.installSource;
      spec = target.installSpec;
    } else if (target.github) {
      sourceKind = 'github';
      spec = (latestUpdate?.source === 'github' ? latestUpdate.installSpec : undefined) ?? target.github;
    } else {
      sourceKind = target.installSource ?? 'npm';
      spec = target.installSpec;
    }

    if (!spec) {
      throw new MarketActionError('NO_UPDATE_SOURCE', `Plugin "${target.dir}" has no npm or GitHub update source.`);
    }

    if (opts?.requireConfirm) {
      if (!this.guard.consume(opts.challengeId, 'update', target.dir, `${sourceKind}:${spec}`)) {
        const challenge = this.guard.issue(
          'update',
          target.dir,
          `${sourceKind}:${spec}`,
          `Update plugin "${target.name}" (${target.version ?? 'unknown'}) from ${sourceKind}:${spec}`,
          ['Replaces the installed plugin bundle atomically (rolls back automatically on failure).'],
        );
        throw new MarketActionError('NEEDS_CONFIRMATION', 'Confirmation required before updating plugin.', challenge);
      }
    }

    const out = await installPlugin(this.store, {
      sourceKind,
      spec,
      targetDir: target.dir,
      catalogPlugin,
    });
    this.lastUpdates = this.lastUpdates.filter((u) => u.dir !== target.dir);
    return out;
  }

  uninstall(dir: string, opts?: { requireConfirm?: boolean; challengeId?: string }): { dir: string; removedPath: string } {
    if (opts?.requireConfirm) {
      if (!this.guard.consume(opts.challengeId, 'uninstall', dir, dir)) {
        const challenge = this.guard.issue(
          'uninstall',
          dir,
          dir,
          `Uninstall plugin directory "${dir}" from ${this.store.pluginsDir}`,
          ['Deletes the plugin bundle directory (plugin data under plugin_data/ is preserved).'],
        );
        throw new MarketActionError('NEEDS_CONFIRMATION', 'Confirmation required before uninstalling plugin.', challenge);
      }
    }
    const res = uninstallPlugin(this.store, dir);
    this.lastUpdates = this.lastUpdates.filter((u) => u.dir !== res.dir);
    return res;
  }

  exportBackup(selectedDirs?: string[]): MarketBackup {
    const installed = this.getInstalled();
    return exportBackup(this.store, installed, selectedDirs);
  }

  previewBackupRestore(raw: unknown): BackupRestorePreview {
    const installed = this.getInstalled();
    return previewRestore(this.store, installed, raw);
  }

  restoreBackup(
    raw: unknown,
    opts?: { requireConfirm?: boolean; challengeId?: string },
  ): ReturnType<typeof applyRestoreState> {
    const installed = this.getInstalled();
    const validated = validateBackupDocument(raw);
    if (!validated.ok) {
      throw new MarketActionError('INVALID_BACKUP', validated.error);
    }
    const preview = previewRestore(this.store, installed, validated.backup);
    if (!preview.valid) {
      throw new MarketActionError('INVALID_BACKUP', preview.error ?? 'Invalid backup document');
    }
    // Bind challenge to SHA-256 of the entire canonicalized backup document to prevent payload substitution
    const payloadKey = sha256Hex(canonicalizeJson(validated.backup));
    if (opts?.requireConfirm) {
      if (!this.guard.consume(opts.challengeId, 'restore_backup', 'backup', payloadKey)) {
        const risks: string[] = [
          'Merges backup state into AGY Market without removing existing items. Missing plugins are listed for optional install.',
        ];
        if (preview.missingPlugins.length > 0) {
          const sources = preview.missingPlugins.map((p) => {
            const src = p.installSource ?? (p.npm ? 'npm' : p.github ? 'github' : 'catalog');
            const sp = p.installSpec ?? p.npm ?? p.github ?? p.name;
            return `${p.name} (${src}: ${sp})`;
          });
          risks.push(`Missing plugins in backup: ${sources.join(', ')}`);
        }
        if (preview.newCatalogs > 0) {
          risks.push(`Adds ${preview.newCatalogs} custom catalog source(s) from backup.`);
        }
        const challenge = this.guard.issue(
          'restore_backup',
          'backup',
          payloadKey,
          `Merge backup (${preview.newFavorites} favorites, ${preview.newGroups} groups, ${preview.newNotes} notes, ${preview.newCatalogs} catalogs)`,
          risks,
        );
        throw new MarketActionError('NEEDS_CONFIRMATION', 'Confirmation required before restoring backup.', challenge);
      }
    }
    // Auto-create a local snapshot before mutating state during restore
    createLocalSnapshot(this.store, installed, 'pre-backup-restore');
    const result = applyRestoreState(this.store, installed, validated.backup);
    this.catalog.invalidate();
    return result;
  }

  // --- Local History Snapshots & Rollback ---

  listSnapshots(): SnapshotSummary[] {
    return listLocalSnapshots(this.store.dataDir);
  }

  createSnapshot(reason = 'manual'): SnapshotSummary {
    const installed = this.getInstalled();
    return createLocalSnapshot(this.store, installed, reason);
  }

  deleteSnapshot(id: string): boolean {
    const ok = deleteLocalSnapshot(this.store.dataDir, id);
    if (ok) this.store.log('snapshot_delete', true, id);
    return ok;
  }

  rollbackSnapshot(
    id: string,
    opts?: { requireConfirm?: boolean; challengeId?: string },
  ): SnapshotRollbackResult {
    const installed = this.getInstalled();
    if (opts?.requireConfirm) {
      if (!this.guard.consume(opts.challengeId, 'rollback_snapshot', id, id)) {
        const challenge = this.guard.issue(
          'rollback_snapshot',
          id,
          id,
          `Roll back workspace state (favorites, groups, notes, custom catalogs, presets) to snapshot "${id}"`,
          [
            'A safety pre-rollback snapshot is created automatically before applying.',
            'Missing plugins from the snapshot are reported for optional re-installation.',
          ],
        );
        throw new MarketActionError('NEEDS_CONFIRMATION', 'Confirmation required before rolling back snapshot.', challenge);
      }
    }
    const rolled = rollbackToSnapshot(this.store, installed, id);
    this.catalog.invalidate();
    return rolled;
  }

  // --- WebDAV Remembered Secret & Sync ---

  getWebdavStatus(): WebdavSecretStatus {
    const meta = readWebdavSecretMeta(this.store.dataDir);
    const st = this.store.getState();
    return {
      remembered: meta.remembered,
      ...(meta.url ? { url: meta.url } : {}),
      ...(meta.username !== undefined ? { username: meta.username } : {}),
      ...(meta.headerNames ? { headerNames: meta.headerNames } : {}),
      autoBackupIntervalHours: st.settings.webdavAutoBackupIntervalHours ?? 0,
      ...(st.lastWebdavBackupAt ? { lastAutoBackupAt: st.lastWebdavBackupAt } : {}),
      ...(st.lastWebdavBackupError ? { lastAutoBackupError: st.lastWebdavBackupError } : {}),
    };
  }

  saveWebdavSecret(opts: {
    url: string;
    username: string;
    password?: string;
    headers?: Record<string, string>;
  }): WebdavSecretStatus {
    writeWebdavSecret(this.store.dataDir, opts);
    const secrets = [opts.password ?? '', ...Object.values(opts.headers ?? {})];
    this.store.log('webdav_secret_save', true, opts.url, `remembered for user "${opts.username}"`, secrets);
    this.reconfigureWebdavAutoBackupScheduler();
    return this.getWebdavStatus();
  }

  clearWebdavSecret(): WebdavSecretStatus {
    clearWebdavSecret(this.store.dataDir);
    this.stopWebdavAutoBackupScheduler();
    this.store.log('webdav_secret_clear', true, 'webdav');
    return this.getWebdavStatus();
  }

  private mergeWebdavHeaders(
    remembered?: Record<string, string>,
    provided?: Record<string, string>,
  ): Record<string, string> | undefined {
    const merged: Record<string, string> = {};
    const lowerToKey = new Map<string, string>();
    for (const source of [remembered, provided]) {
      if (!source) continue;
      for (const [k, v] of Object.entries(source)) {
        const key = k.trim();
        const val = typeof v === 'string' ? v.trim() : '';
        if (!key || !val) continue;
        const lower = key.toLowerCase();
        const prev = lowerToKey.get(lower);
        if (prev && prev !== key) delete merged[prev];
        lowerToKey.set(lower, key);
        merged[key] = val;
      }
    }
    return Object.keys(merged).length > 0 ? merged : undefined;
  }

  async webdavPush(opts: {
    url: string;
    username?: string;
    password?: string;
    headers?: Record<string, string>;
    remember?: boolean;
    selectedDirs?: string[];
  }) {
    const savedAuth = getWebdavAuthFor(this.store.dataDir, opts.url, opts.username ?? '');
    const effectivePassword =
      opts.password && opts.password.length > 0 ? opts.password : savedAuth?.password;
    const effectiveHeaders = this.mergeWebdavHeaders(savedAuth?.headers, opts.headers);
    const backup = this.exportBackup(opts.selectedDirs);
    const res = await pushBackupWebDav(backup, {
      url: opts.url,
      username: opts.username,
      password: effectivePassword,
      headers: effectiveHeaders,
    });
    if (opts.remember && (effectivePassword || (effectiveHeaders && Object.keys(effectiveHeaders).length > 0))) {
      writeWebdavSecret(this.store.dataDir, {
        url: opts.url,
        username: opts.username ?? '',
        password: effectivePassword,
        headers: effectiveHeaders,
      });
      this.reconfigureWebdavAutoBackupScheduler();
    }
    this.store.setLastWebdavBackup({ ok: true });
    const secrets = [effectivePassword ?? '', ...Object.values(effectiveHeaders ?? {})];
    this.store.log('webdav_push', true, opts.url, `HTTP ${res.status}`, secrets);
    return res;
  }

  async webdavPull(opts: {
    url: string;
    username?: string;
    password?: string;
    headers?: Record<string, string>;
    remember?: boolean;
  }) {
    const savedAuth = getWebdavAuthFor(this.store.dataDir, opts.url, opts.username ?? '');
    const effectivePassword =
      opts.password && opts.password.length > 0 ? opts.password : savedAuth?.password;
    const effectiveHeaders = this.mergeWebdavHeaders(savedAuth?.headers, opts.headers);
    const backup = await pullBackupWebDav({
      url: opts.url,
      username: opts.username,
      password: effectivePassword,
      headers: effectiveHeaders,
    });
    if (opts.remember && (effectivePassword || (effectiveHeaders && Object.keys(effectiveHeaders).length > 0))) {
      writeWebdavSecret(this.store.dataDir, {
        url: opts.url,
        username: opts.username ?? '',
        password: effectivePassword,
        headers: effectiveHeaders,
      });
      this.reconfigureWebdavAutoBackupScheduler();
    }
    const secrets = [effectivePassword ?? '', ...Object.values(effectiveHeaders ?? {})];
    this.store.log('webdav_pull', true, opts.url, `fetched ${backup.plugins.length} plugin(s)`, secrets);
    return { backup, preview: this.previewBackupRestore(backup) };
  }

  // --- Runtime & Dependency Compatibility ---

  async checkCompatibility(target: string): Promise<PluginCompatibilityReport> {
    const cat = await this.loadCatalog({ skipNetwork: true });
    const installed = this.getInstalled(cat.plugins);
    const needle = target.trim().toLowerCase();
    const inst = installed.find(
      (p) => p.dir.toLowerCase() === needle || p.name.toLowerCase() === needle,
    );
    if (inst && !inst.brokenSymlink) {
      return inst.compatibility ?? checkPluginDirectoryCompatibility(inst.path);
    }
    const catPlugin = cat.plugins.find(
      (p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle,
    );
    if (catPlugin) {
      return checkCatalogPluginCompatibility(catPlugin);
    }
    throw new MarketActionError('NOT_FOUND', `Plugin "${target}" not found for compatibility check.`);
  }

  // --- Plugin Presets ---

  listPresets(): PluginPreset[] {
    return listAllPresets(this.store);
  }

  savePreset(opts: { name: string; description?: string; selectedDirs?: string[] }): PluginPreset {
    const installed = this.getInstalled();
    return savePresetFromInstalled(this.store, installed, opts);
  }

  importPreset(raw: unknown): PluginPreset {
    return importPresetDocument(this.store, raw);
  }

  deletePreset(idOrName: string): boolean {
    return deleteUserPreset(this.store, idOrName);
  }

  previewPreset(idOrName: string): PresetDiff {
    const installed = this.getInstalled();
    return previewPresetDiff(this.store, installed, idOrName);
  }

  prepareApplyPreset(
    idOrName: string,
    opts?: { requireConfirm?: boolean; challengeId?: string },
  ): { preset: PluginPreset; diff: PresetDiff; snapshot: SnapshotSummary } {
    const installed = this.getInstalled();
    const diff = previewPresetDiff(this.store, installed, idOrName);
    if (opts?.requireConfirm) {
      const payloadKey = sha256Hex(
        canonicalizeJson({
          presetId: diff.presetId,
          toInstall: diff.toInstall.map((p) => ({
            dir: p.dir,
            name: p.name,
            installSource: p.installSource ?? null,
            installSpec: p.installSpec ?? null,
            npm: p.npm ?? null,
            github: p.github ?? null,
          })),
        }),
      );
      if (!this.guard.consume(opts.challengeId, 'apply_preset', diff.presetId, payloadKey)) {
        const sources = diff.toInstall.map((p) => {
          const src = p.installSource ?? (p.npm ? 'npm' : p.github ? 'github' : 'catalog');
          const sp = p.installSpec ?? p.npm ?? p.github ?? p.name;
          return `${p.name} (${src}: ${sp})`;
        });
        const challenge = this.guard.issue(
          'apply_preset',
          diff.presetId,
          payloadKey,
          `Apply plugin preset "${diff.presetName}" (${diff.toInstall.length} plugin(s) to install)`,
          [
            'Creates an automatic local snapshot before applying.',
            diff.toInstall.length > 0
              ? `Plugins to install (with sources): ${sources.join(', ')}`
              : 'All plugins in this preset are already installed.',
          ],
        );
        throw new MarketActionError('NEEDS_CONFIRMATION', 'Confirmation required before applying preset.', challenge);
      }
    }
    return preparePresetApply(this.store, installed, idOrName);
  }

  // --- Self-Update Channels ---

  getEffectiveChannel(): UpdateChannel {
    return resolveChannel(this.store.getState().settings.updateChannel, MARKET_VERSION);
  }

  async checkSelfUpdate(opts?: { channelOverride?: UpdateChannel; fetchImpl?: typeof fetch }): Promise<SelfUpdateInfo> {
    const info = await runSelfUpdateCheck({
      currentVersion: MARKET_VERSION,
      settings: this.store.getState().settings,
      pluginsDir: this.store.pluginsDir,
      channelOverride: opts?.channelOverride,
      fetchImpl: opts?.fetchImpl,
    });
    this.lastSelfUpdate = info;
    this.store.log(
      'self_update_check',
      true,
      info.channel,
      `current=${info.currentVersion}, latest=${info.latestVersion ?? 'none'}, update=${info.updateAvailable}`,
    );
    return info;
  }

  async gistPush(opts: { token: string; gistId?: string; selectedDirs?: string[] }) {
    const backup = this.exportBackup(opts.selectedDirs);
    const res = await pushBackupGist(backup, opts);
    this.store.log('gist_push', true, res.gistId, 'uploaded private gist', [opts.token]);
    return res;
  }

  async gistPull(opts: { token: string; gistId: string }) {
    const backup = await pullBackupGist(opts);
    this.store.log('gist_pull', true, opts.gistId, `fetched ${backup.plugins.length} plugin(s)`, [opts.token]);
    return { backup, preview: this.previewBackupRestore(backup) };
  }
}
