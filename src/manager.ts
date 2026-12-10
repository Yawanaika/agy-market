import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyRestoreState,
  exportBackup,
  previewRestore,
  pullBackupGist,
  pullBackupWebDav,
  pushBackupGist,
  pushBackupWebDav,
} from './backup/index.js';
import { CatalogService, type LoadedCatalog } from './catalog/index.js';
import { cleanOrphanStagingDirs, runDiagnostics } from './diagnostics/index.js';
import { ConfirmationGuard } from './guard/confirm.js';
import { checkPluginUpdates, installPlugin, uninstallPlugin, type InstallOutcome } from './plugins/installer.js';
import { scanInstalledPlugins } from './plugins/inventory.js';
import { findPluginsNatural, recommendPlugins } from './search/find-plugin.js';
import { MarketStore } from './store/index.js';
import type {
  BackupRestorePreview,
  CatalogPlugin,
  ConfirmationChallenge,
  DiagnosticReport,
  InstallSourceKind,
  InstalledPlugin,
  LocalizedText,
  MarketBackup,
  MarketSettings,
  SearchMatchResult,
  SourceStatus,
  UpdateCheckItem,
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
}

export class MarketService {
  readonly store: MarketStore;
  readonly catalog: CatalogService;
  readonly guard: ConfirmationGuard;
  private lastUpdates: UpdateCheckItem[] = [];

  constructor(opts?: { dataDir?: string; pluginsDir?: string }) {
    this.store = new MarketStore(opts);
    this.catalog = new CatalogService();
    this.guard = new ConfirmationGuard();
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

    const payloadKey = JSON.stringify({
      sourceKind: params.sourceKind,
      spec: params.spec,
      targetDir: params.targetDir ?? '',
      linkLocal: Boolean(params.linkLocal),
      allowLifecycleScripts: Boolean(params.allowLifecycleScripts),
    });

    if (params.requireConfirm) {
      if (!this.guard.consume(params.challengeId, 'install', params.spec, payloadKey)) {
        const risks: string[] = [
          `Installs third-party plugin code into ${this.store.pluginsDir}.`,
          params.allowLifecycleScripts
            ? 'WARNING: npm lifecycle scripts are ENABLED for this install.'
            : 'npm lifecycle scripts are disabled (--ignore-scripts).',
        ];
        if (catalogPlugin?.capabilities?.length) {
          risks.push(`Declared capabilities: ${catalogPlugin.capabilities.join(', ')}`);
        }
        if (catalogPlugin?.capabilityRedLines?.length) {
          risks.push(...catalogPlugin.capabilityRedLines);
        }
        const challenge = this.guard.issue(
          'install',
          params.spec,
          payloadKey,
          `Install plugin "${catalogPlugin?.name ?? params.spec}" via ${params.sourceKind}`,
          risks,
        );
        throw new MarketActionError(
          'NEEDS_CONFIRMATION',
          'Explicit user confirmation is required before installing a plugin. Show the summary & capability risks and re-run with challenge_id after approval.',
          challenge,
        );
      }
    }

    return installPlugin(this.store, {
      sourceKind: params.sourceKind,
      spec: params.spec,
      targetDir: params.targetDir,
      linkLocal: params.linkLocal,
      allowLifecycleScripts: params.allowLifecycleScripts,
      catalogPlugin,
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
    const sourceKind: InstallSourceKind = target.npm
      ? 'npm'
      : target.github
        ? 'github'
        : target.installSource ?? 'npm';
    const spec = target.npm ?? target.github ?? target.installSpec;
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
    const preview = previewRestore(this.store, installed, raw);
    if (!preview.valid) {
      throw new MarketActionError('INVALID_BACKUP', preview.error ?? 'Invalid backup document');
    }
    const payloadKey = `${preview.createdAt ?? ''}:${preview.totalPluginsInBackup}:${preview.newFavorites}:${preview.newGroups}`;
    if (opts?.requireConfirm) {
      if (!this.guard.consume(opts.challengeId, 'restore_backup', 'backup', payloadKey)) {
        const challenge = this.guard.issue(
          'restore_backup',
          'backup',
          payloadKey,
          `Merge backup (${preview.newFavorites} favorites, ${preview.newGroups} groups, ${preview.newNotes} notes, ${preview.newCatalogs} catalogs)`,
          ['Merges backup state into AGY Market without removing existing items. Missing plugins are listed for optional install.'],
        );
        throw new MarketActionError('NEEDS_CONFIRMATION', 'Confirmation required before restoring backup.', challenge);
      }
    }
    return applyRestoreState(this.store, installed, raw);
  }

  async webdavPush(opts: { url: string; username?: string; password?: string; selectedDirs?: string[] }) {
    const backup = this.exportBackup(opts.selectedDirs);
    const res = await pushBackupWebDav(backup, opts);
    this.store.log('webdav_push', true, opts.url, `HTTP ${res.status}`, [opts.password ?? '']);
    return res;
  }

  async webdavPull(opts: { url: string; username?: string; password?: string }) {
    const backup = await pullBackupWebDav(opts);
    this.store.log('webdav_pull', true, opts.url, `fetched ${backup.plugins.length} plugin(s)`, [opts.password ?? '']);
    return { backup, preview: this.previewBackupRestore(backup) };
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
