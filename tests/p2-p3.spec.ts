import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createSnapshot,
  deleteSnapshot,
  isValidSnapshotId,
  listSnapshots,
  rollbackToSnapshot,
} from '../src/backup/snapshot.js';
import {
  buildWebdavHeaders,
  sanitizeWebdavHeaders,
} from '../src/backup/index.js';
import {
  clearWebdavSecret,
  getWebdavAuthFor,
  getWebdavPasswordFor,
  readWebdavSecretMeta,
  webdavSecretPath,
  writeWebdavSecret,
} from '../src/backup/webdav-secret.js';
import { checkSelfUpdate, compareVersions, resolveChannel } from '../src/channels/index.js';
import { runDiagnostics } from '../src/diagnostics/index.js';
import { MarketActionError, MarketService } from '../src/manager.js';
import {
  checkPluginDirectoryCompatibility,
  satisfiesNodeRange,
} from '../src/plugins/compatibility.js';
import { scanInstalledPlugins } from '../src/plugins/inventory.js';
import { MarketStore } from '../src/store/index.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function makeFakePlugin(
  pluginsDir: string,
  dirName: string,
  opts?: {
    version?: string;
    enginesNode?: string;
    mcpCommand?: string;
  },
): string {
  const full = path.join(pluginsDir, dirName);
  fs.mkdirSync(full, { recursive: true });
  fs.writeFileSync(
    path.join(full, 'plugin.json'),
    JSON.stringify({ name: dirName, displayName: dirName, version: opts?.version ?? '1.0.0' }),
  );
  fs.writeFileSync(
    path.join(full, 'package.json'),
    JSON.stringify({
      name: dirName,
      version: opts?.version ?? '1.0.0',
      ...(opts?.enginesNode ? { engines: { node: opts.enginesNode } } : {}),
    }),
  );
  if (opts?.mcpCommand) {
    fs.writeFileSync(
      path.join(full, 'mcp_config.json'),
      JSON.stringify({
        mcpServers: {
          main: { command: opts.mcpCommand, args: [] },
        },
      }),
    );
  }
  return full;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('P2-8: Local History Snapshots & Rollback', () => {
  it('creates, prunes by retention cap, blocks unsafe IDs, and rolls back with safety snapshot', () => {
    const root = makeTempDir('agy-snap-');
    const dataDir = path.join(root, 'data');
    const pluginsDir = path.join(root, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });

    makeFakePlugin(pluginsDir, 'demo-alpha');
    const store = new MarketStore({ dataDir, pluginsDir });
    store.toggleFavorite('agy-dbtool');
    store.createGroup('Core');
    store.assignPluginToGroup('demo-alpha', 'Core');
    store.setNote('demo-alpha', 'original note');

    const installed = scanInstalledPlugins(pluginsDir, store.getState());
    const snap1 = createSnapshot(store, installed, 'initial-state', 3);
    expect(isValidSnapshotId(snap1.id)).toBe(true);
    expect(isValidSnapshotId('../escape')).toBe(false);
    expect(snap1.pluginCount).toBe(1);
    expect(snap1.favoriteCount).toBe(1);

    // Mutate state & create additional snapshots to verify pruning to cap = 3
    store.toggleFavorite('agy-dbtool'); // remove
    store.setNote('demo-alpha', 'mutated note');
    const snap2 = createSnapshot(store, installed, 'after-edit', 3);
    const snap3 = createSnapshot(store, installed, 'snap-3', 3);
    const snap4 = createSnapshot(store, installed, 'snap-4', 3);
    const listed = listSnapshots(dataDir);
    expect(listed.length).toBe(3);
    expect(listed.some((s) => s.id === snap1.id)).toBe(false);
    expect(listed[0]?.id).toBe(snap4.id);

    // Roll back to snap2 (mutated state) after mutating again -> creates safety snapshot
    store.setNote('demo-alpha', 'even newer note');
    const rb = rollbackToSnapshot(store, installed, snap2.id);
    expect(rb.snapshotId).toBe(snap2.id);
    expect(rb.safetySnapshotId).toMatch(/^snapshot-/);
    expect(store.getState().notes['demo-alpha']).toBe('mutated note');

    // Deleting invalid ID throws
    expect(() => deleteSnapshot(dataDir, '../../etc/passwd')).toThrow();
    expect(deleteSnapshot(dataDir, snap3.id)).toBe(true);
  });

  it('auto-creates a local snapshot before applying a backup restore', () => {
    const root = makeTempDir('agy-restore-snap-');
    const service = new MarketService({
      dataDir: path.join(root, 'data'),
      pluginsDir: path.join(root, 'plugins'),
    });
    fs.mkdirSync(service.store.pluginsDir, { recursive: true });
    const backup = service.exportBackup();
    backup.state.favorites.push('agy-fast');

    expect(service.listSnapshots().length).toBe(0);
    service.restoreBackup(backup, { requireConfirm: false });
    const snaps = service.listSnapshots();
    expect(snaps.length).toBe(1);
    expect(snaps[0]?.reason).toBe('pre-backup-restore');
  });
});

describe('P2-8: Remembered WebDAV Secret (0600, URL+username bound)', () => {
  it('stores credentials bound to exact URL+username and excludes them from backup exports', () => {
    const root = makeTempDir('agy-webdav-');
    const dataDir = path.join(root, 'data');
    const pluginsDir = path.join(root, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });

    writeWebdavSecret(dataDir, {
      url: 'https://dav.example.com/agy-backup.json',
      username: 'alice',
      password: 'super-secret-password-999',
    });

    // Safe metadata never returns password
    const meta = readWebdavSecretMeta(dataDir);
    expect(meta).toEqual({
      remembered: true,
      url: 'https://dav.example.com/agy-backup.json',
      username: 'alice',
    });
    expect(JSON.stringify(meta)).not.toContain('super-secret-password-999');

    // Exact URL + username match returns password; mismatch returns null
    expect(getWebdavPasswordFor(dataDir, 'https://dav.example.com/agy-backup.json', 'alice')).toBe(
      'super-secret-password-999',
    );
    expect(getWebdavPasswordFor(dataDir, 'https://evil.example.com/agy-backup.json', 'alice')).toBeNull();
    expect(getWebdavPasswordFor(dataDir, 'https://dav.example.com/agy-backup.json', 'bob')).toBeNull();

    // Check POSIX 0600 mode on Unix
    if (process.platform !== 'win32') {
      const mode = fs.statSync(webdavSecretPath(dataDir)).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    // Exported backup JSON never leaks secret
    const service = new MarketService({ dataDir, pluginsDir });
    const exported = JSON.stringify(service.exportBackup());
    expect(exported).not.toContain('super-secret-password-999');

    clearWebdavSecret(dataDir);
    expect(readWebdavSecretMeta(dataDir).remembered).toBe(false);
  });

  it('validates custom WebDAV headers, preserves custom Authorization, and remembers header-only secrets safely', () => {
    const root = makeTempDir('agy-webdav-headers-');
    const dataDir = path.join(root, 'data');
    const pluginsDir = path.join(root, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });

    // Reject CRLF injection & forbidden hop-by-hop headers
    expect(() => sanitizeWebdavHeaders({ Host: 'evil.com' })).toThrow();
    expect(() => sanitizeWebdavHeaders({ 'X-Test': 'ok\r\nEvil: 1' })).toThrow();
    expect(() => sanitizeWebdavHeaders({ 'Bad Header': 'val' })).toThrow();

    // Custom Authorization overrides Basic auth cleanly
    const built = buildWebdavHeaders({
      username: 'alice',
      password: 'pw',
      headers: {
        Authorization: 'Bearer my-secret-jwt-token',
        'CF-Access-Client-Id': 'client-123',
        'CF-Access-Client-Secret': 'cf-secret-xyz',
      },
      defaultContentType: 'application/json; charset=utf-8',
    });
    expect(built['Authorization']).toBe('Bearer my-secret-jwt-token');
    expect(built['CF-Access-Client-Id']).toBe('client-123');
    expect(built['Content-Type']).toBe('application/json; charset=utf-8');

    // Remember header-only credentials (without password) in 0600 file
    writeWebdavSecret(dataDir, {
      url: 'https://dav.example.com/backup.json',
      username: '',
      headers: {
        'CF-Access-Client-Id': 'client-123',
        'CF-Access-Client-Secret': 'cf-secret-xyz',
      },
    });

    // Safe metadata exposes only headerNames, never values
    const meta = readWebdavSecretMeta(dataDir);
    expect(meta.remembered).toBe(true);
    expect(meta.headerNames).toEqual(['CF-Access-Client-Id', 'CF-Access-Client-Secret']);
    expect(JSON.stringify(meta)).not.toContain('cf-secret-xyz');

    // Exact URL+username match returns saved headers; mismatched URL returns null
    const auth = getWebdavAuthFor(dataDir, 'https://dav.example.com/backup.json', '');
    expect(auth?.headers?.['CF-Access-Client-Secret']).toBe('cf-secret-xyz');
    expect(getWebdavAuthFor(dataDir, 'https://other.example.com/backup.json', '')).toBeNull();

    // Exported backup JSON never leaks remembered custom headers
    const service = new MarketService({ dataDir, pluginsDir });
    expect(JSON.stringify(service.exportBackup())).not.toContain('cf-secret-xyz');
  });
});

describe('P2-9: Runtime & Dependency Compatibility Checker', () => {
  it('evaluates engines.node semver ranges accurately', () => {
    expect(satisfiesNodeRange('v22.14.0', '>=20.0.0')).toBe(true);
    expect(satisfiesNodeRange('v18.19.0', '>=20.0.0')).toBe(false);
    expect(satisfiesNodeRange('v20.11.0', '^20.10.0')).toBe(true);
    expect(satisfiesNodeRange('v21.0.0', '^20.10.0')).toBe(false);
    expect(satisfiesNodeRange('v22.5.0', '>=18 <20 || >=22')).toBe(true);
    expect(satisfiesNodeRange('v22.5.0', 'nonsense-range')).toBeNull();
  });

  it('detects missing MCP runtime binaries and surfaces them in diagnostics', () => {
    const root = makeTempDir('agy-compat-');
    const pluginsDir = path.join(root, 'plugins');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(pluginsDir, { recursive: true });

    const dir = makeFakePlugin(pluginsDir, 'py-mcp-plugin', {
      enginesNode: '>=99.0.0',
      mcpCommand: 'definitely-nonexistent-binary-xyz-999',
    });

    const report = checkPluginDirectoryCompatibility(dir, {
      nodeVersion: 'v22.10.0',
      resolveBinary: () => ({ available: false }),
    });
    expect(report.status).toBe('incompatible');
    expect(report.missingRuntimes).toContain('definitely-nonexistent-binary-xyz-999');
    expect(report.issues.some((i) => i.code === 'node-version-mismatch')).toBe(true);
    expect(report.issues.some((i) => i.code === 'missing-runtime-binary')).toBe(true);

    // Also surfaced through inventory + runDiagnostics
    const store = new MarketStore({ dataDir, pluginsDir });
    const installed = scanInstalledPlugins(pluginsDir, store.getState());
    const diag = runDiagnostics(pluginsDir, installed);
    expect(diag.findings.some((f) => f.code === 'missing-runtime-binary')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'incompatible-node-version')).toBe(true);
  });
});

describe('P3: Plugin Presets & Self-Update Channels', () => {
  it('lists built-in presets, saves/imports/diffs custom presets, and enforces confirmation on apply', () => {
    const root = makeTempDir('agy-presets-');
    const pluginsDir = path.join(root, 'plugins');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(pluginsDir, { recursive: true });
    makeFakePlugin(pluginsDir, 'agy-dbtool');

    const service = new MarketService({ dataDir, pluginsDir });
    const initialPresets = service.listPresets();
    expect(initialPresets.some((p) => p.builtin && p.id === 'builtin-db-ops')).toBe(true);
    expect(() => service.deletePreset('builtin-db-ops')).toThrow();

    // Save current installed plugins as a named preset
    const saved = service.savePreset({ name: 'My Ops Kit', description: 'Daily drivers' });
    expect(saved.plugins.map((p) => p.name)).toEqual(['agy-dbtool']);

    // Preview built-in preset diff -> agy-dbtool installed, agy-sshtool missing
    const diff = service.previewPreset('builtin-db-ops');
    expect(diff.alreadyInstalled).toContain('agy-dbtool');
    expect(diff.toInstall.map((p) => p.name)).toEqual(['agy-sshtool']);
    expect(diff.noop).toBe(false);

    // Require confirmation on model-side apply, then succeed with challengeId + auto-snapshot
    let challengeId = '';
    try {
      service.prepareApplyPreset('builtin-db-ops', { requireConfirm: true });
      throw new Error('Expected NEEDS_CONFIRMATION');
    } catch (err) {
      expect(err).toBeInstanceOf(MarketActionError);
      const actErr = err as MarketActionError;
      expect(actErr.code).toBe('NEEDS_CONFIRMATION');
      challengeId = actErr.challenge!.challengeId;
    }

    const applied = service.prepareApplyPreset('builtin-db-ops', { requireConfirm: true, challengeId });
    expect(applied.snapshot.reason).toContain('pre-preset:');
    expect(service.listSnapshots().length).toBeGreaterThanOrEqual(1);

    // Import & delete custom preset
    const imported = service.importPreset({
      name: 'Imported Set',
      plugins: [{ name: 'agy-fast', dir: 'agy-fast' }],
    });
    expect(imported.name).toBe('Imported Set');
    expect(service.deletePreset(imported.id)).toBe(true);
  });

  it('resolves stable/beta/dev channels and checks npm / GitHub self-update cleanly', async () => {
    expect(resolveChannel(undefined, '1.2.0')).toBe('stable');
    expect(resolveChannel(undefined, '1.3.0-beta.1')).toBe('beta');
    expect(resolveChannel(undefined, '1.4.0-dev.20261210-abc1234')).toBe('dev');
    // Explicit setting always wins (allowing switch back from beta to stable)
    expect(resolveChannel('stable', '1.3.0-beta.2')).toBe('stable');
    expect(compareVersions('1.2.0', '1.2.0-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0-beta.2', '1.2.0-beta.1')).toBeGreaterThan(0);

    const root = makeTempDir('agy-channel-');
    const mockFetch: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/agy-market')) {
        return new Response(
          JSON.stringify({
            'dist-tags': {
              latest: '1.1.0',
              beta: '1.2.0-beta.3',
              dev: '1.3.0-dev.20261210-abcdef',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const betaInfo = await checkSelfUpdate({
      currentVersion: '1.0.0',
      pluginsDir: root,
      settings: {
        locale: 'zh',
        region: 'global',
        githubProxy: '',
        npmRegistry: '',
        enableNpmDiscovery: true,
        allowLifecycleScripts: false,
        autoCheckIntervalHours: 0,
        updateChannel: 'beta',
      },
      fetchImpl: mockFetch,
    });
    expect(betaInfo.channel).toBe('beta');
    expect(betaInfo.distTag).toBe('beta');
    expect(betaInfo.latestVersion).toBe('1.2.0-beta.3');
    expect(betaInfo.updateAvailable).toBe(true);
    expect(betaInfo.installCommand).toContain('agy-market@beta');
  });
});

describe('P2-10: Bilingual Web Guides & Storefront Health Check', () => {
  it('validates built storefront /browse/, /zh/browse/, /guides/, and detects missing pages', async () => {
    const root = makeTempDir('agy-site-health-');
    const { buildSite } = await import('../scripts/build-site.mjs');
    const { checkLocalSiteDir, extractBrowseSlugs } = await import('../scripts/check-site-health.mjs');

    const built = await buildSite({ outDir: root, origin: 'https://example.com/agy-market' });
    expect(built.pluginCount).toBeGreaterThan(0);

    const okRes = checkLocalSiteDir(root, { tolerance: 0 });
    expect(okRes.ok).toBe(true);
    expect(okRes.summary?.enBrowseCount).toBe(okRes.summary?.catalogCount);
    expect(okRes.summary?.zhBrowseCount).toBe(okRes.summary?.catalogCount);

    // Check extractBrowseSlugs directly
    const enHtml = fs.readFileSync(path.join(root, 'browse', 'index.html'), 'utf8');
    expect(extractBrowseSlugs(enHtml).size).toBe(built.pluginCount);

    // Remove a guide page and verify health check catches it
    fs.rmSync(path.join(root, 'guides', 'capabilities', 'index.html'));
    const failRes = checkLocalSiteDir(root, { tolerance: 0 });
    expect(failRes.ok).toBe(false);
    expect(failRes.errors.some((e: string) => e.includes('guides/capabilities/index.html'))).toBe(true);
  });
});

describe('Release Changelog Generator', () => {
  it('categorizes conventional commits, excludes bot sync noise, and upserts CHANGELOG.md idempotently', async () => {
    const { generateReleaseNotes, upsertChangelog } = await import('../scripts/generate-changelog.mjs');
    const res = generateReleaseNotes({
      tag: 'v1.1.0',
      fromTag: 'v1.0.0',
      repo: 'Yawanaika/agy-market',
      date: '2026-12-10',
      commits: [
        { sha: 'aaaaaaa1111', subject: 'feat(webdav): support custom HTTP headers (#12)', body: '' },
        { sha: 'bbbbbbb2222', subject: 'fix(sync): handle offline DNS errors gracefully', body: '' },
        { sha: 'ccccccc3333', subject: 'security(webdav): enforce 0600 mode and redact header secrets', body: '' },
        { sha: 'ddddddd4444', subject: 'feat(api)!: rename backup endpoint', body: 'BREAKING CHANGE: old route removed' },
        { sha: 'eeeeeee5555', subject: 'chore(catalog): daily GitHub plugin sync (12 plugins) [skip ci]', body: '' },
        { sha: 'fffffff6666', subject: 'Merge pull request #99 from Yawanaika/main', body: '' },
      ],
    });

    expect(res.count).toBe(4);
    expect(res.markdown).toContain('## [v1.1.0] - 2026-12-10');
    expect(res.markdown).toContain('### Breaking Changes / 破坏性变更');
    expect(res.markdown).toContain('### Features / 新增功能');
    expect(res.markdown).toContain('[#12](https://github.com/Yawanaika/agy-market/pull/12)');
    expect(res.markdown).toContain('### Bug Fixes / 问题修复');
    expect(res.markdown).toContain('### Security / 安全加固');
    expect(res.markdown).not.toContain('daily GitHub plugin sync');
    expect(res.markdown).not.toContain('Merge pull request');
    expect(res.markdown).toContain('compare/v1.0.0...v1.1.0');

    const baseChangelog = '# Changelog\n\n## [Unreleased]\n\n## [v1.0.0] - 2026-12-01\n\n- Initial release\n';
    const firstInsert = upsertChangelog(baseChangelog, res.markdown, 'v1.1.0');
    expect(firstInsert).toContain('## [Unreleased]\n\n## [v1.1.0] - 2026-12-10');
    expect(firstInsert).toContain('## [v1.0.0] - 2026-12-01');

    // Re-running for same tag replaces section idempotently (no duplicate headers)
    const secondInsert = upsertChangelog(firstInsert, res.markdown, 'v1.1.0');
    expect(secondInsert.match(/## \[v1\.1\.0\]/g)?.length).toBe(1);
  });

  it('keeps package.json, plugin.json, and package-lock.json aligned and blocks tag mismatch', async () => {
    const {
      bumpProjectVersion,
      checkVersionConsistency,
      computeNextVersion,
    } = await import('../scripts/bump-version.mjs');

    expect(computeNextVersion('1.0.0', 'patch')).toBe('1.0.1');
    expect(computeNextVersion('1.0.0', 'minor')).toBe('1.1.0');
    expect(computeNextVersion('1.0.0', 'major')).toBe('2.0.0');
    expect(computeNextVersion('1.0.0', 'preminor', 'beta')).toBe('1.1.0-beta.1');
    expect(computeNextVersion('1.1.0-beta.1', 'prerelease', 'beta')).toBe('1.1.0-beta.2');
    expect(computeNextVersion('1.1.0-beta.2', 'prerelease', 'dev')).toBe('1.1.0-dev.1');
    expect(computeNextVersion('1.0.0', 'v1.2.3-rc.1')).toBe('1.2.3-rc.1');

    const root = makeTempDir('agy-bump-');
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'agy-market', version: '1.0.0' }, null, 2),
    );
    fs.writeFileSync(
      path.join(root, 'plugin.json'),
      JSON.stringify({ name: 'agy-market', version: '1.0.0' }, null, 2),
    );
    fs.writeFileSync(
      path.join(root, 'package-lock.json'),
      JSON.stringify(
        { name: 'agy-market', version: '1.0.0', packages: { '': { name: 'agy-market', version: '1.0.0' } } },
        null,
        2,
      ),
    );

    expect(checkVersionConsistency({ rootDir: root, expectedTag: 'v1.0.0' }).ok).toBe(true);

    // Tag mismatch must fail
    const mismatchTag = checkVersionConsistency({ rootDir: root, expectedTag: 'v1.1.0' });
    expect(mismatchTag.ok).toBe(false);
    expect(mismatchTag.errors.some((e: string) => e.includes('does not match package.json'))).toBe(true);

    // Bump minor updates all 3 files cleanly
    const bumped = bumpProjectVersion({ rootDir: root, target: 'minor' });
    expect(bumped.nextVersion).toBe('1.1.0');
    expect(bumped.tag).toBe('v1.1.0');
    expect(bumped.updatedFiles).toEqual(['package.json', 'plugin.json', 'package-lock.json']);
    expect(checkVersionConsistency({ rootDir: root, expectedTag: 'v1.1.0' }).ok).toBe(true);

    // Drifting plugin.json must fail check
    fs.writeFileSync(
      path.join(root, 'plugin.json'),
      JSON.stringify({ name: 'agy-market', version: '1.0.0' }, null, 2),
    );
    const drift = checkVersionConsistency({ rootDir: root });
    expect(drift.ok).toBe(false);
    expect(drift.errors.some((e: string) => e.includes('package.json (1.1.0) and plugin.json (1.0.0)'))).toBe(true);
  });
});
