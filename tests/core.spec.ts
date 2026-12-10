import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_CATALOG, BUILTIN_CATEGORIES } from '../src/catalog/builtin.js';
import { parseExternalCatalogEntry } from '../src/catalog/index.js';
import { cleanOrphanStagingDirs, runDiagnostics } from '../src/diagnostics/index.js';
import { ConfirmationGuard } from '../src/guard/confirm.js';
import { MarketActionError, MarketService } from '../src/manager.js';
import { assertSafeRemoteHttpsUrl, buildGithubCandidateUrls, looksLikeHtmlErrorPage } from '../src/net/http.js';
import { compareSemver } from '../src/plugins/installer.js';
import { parseJsonc } from '../src/plugins/inventory.js';
import { scanPluginDirectory } from '../src/scanner/capabilities.js';
import { extractSearchTerms, findPluginsNatural, recommendPlugins } from '../src/search/find-plugin.js';
import { MarketStore, redactText } from '../src/store/index.js';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'agy-market-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createSamplePlugin(root: string, name: string, opts?: { version?: string; code?: string; extraManifest?: Record<string, unknown> }) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, 'plugin.json'),
    JSON.stringify(
      {
        name,
        displayName: `Display ${name}`,
        version: opts?.version ?? '1.0.0',
        description: `Sample plugin ${name}`,
        ...(opts?.extraManifest ?? {}),
      },
      null,
      2,
    ),
  );
  if (opts?.code) {
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'index.js'), opts.code);
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

describe('Store, Groups, Notes, Favorites & Redaction', () => {
  it('manages favorites, groups, notes, and user catalogs persistently', () => {
    const dataDir = makeTempDir('agy-data-');
    const pluginsDir = makeTempDir('agy-plugins-');
    const store = new MarketStore({ dataDir, pluginsDir });

    expect(store.toggleFavorite('agy-dbtool').favorited).toBe(true);
    expect(store.toggleFavorite('agy-dbtool').favorited).toBe(false);
    expect(store.toggleFavorite('agy-sshtool').favorited).toBe(true);

    expect(store.createGroup('DevOps').ok).toBe(true);
    expect(store.createGroup('DevOps').ok).toBe(false);
    expect(store.assignPluginToGroup('agy-sshtool', 'DevOps').ok).toBe(true);
    expect(store.renameGroup('DevOps', 'Ops').ok).toBe(true);
    expect(store.getState().groups['Ops']).toEqual(['agy-sshtool']);

    store.setNote('agy-sshtool', '  Production   SSH jump box  ');
    expect(store.getState().notes['agy-sshtool']).toBe('Production SSH jump box');

    expect(store.addUserCatalog({ url: 'http://insecure.example.com/plugins.json' }).ok).toBe(false);
    const added = store.addUserCatalog({ id: 'team', url: 'https://example.com/plugins.json' });
    expect(added.ok).toBe(true);

    // Reload from disk to verify persistence
    const reloaded = new MarketStore({ dataDir, pluginsDir });
    expect(reloaded.getState().favorites).toEqual(['agy-sshtool']);
    expect(reloaded.getState().groupOrder).toEqual(['Ops']);
    expect(reloaded.getState().notes['agy-sshtool']).toBe('Production SSH jump box');
    expect(reloaded.getState().userCatalogs.length).toBe(1);
  });

  it('redacts tokens, home paths, and extra secrets', () => {
    const sample = `Failed at ${os.homedir()}/secret with ghp_1234567890abcdefghij12345 and Bearer abc.def.ghi mypass123`;
    const out = redactText(sample, ['mypass123']);
    expect(out).not.toContain(os.homedir());
    expect(out).not.toContain('ghp_1234567890');
    expect(out).not.toContain('abc.def.ghi');
    expect(out).not.toContain('mypass123');
    expect(out).toContain('[REDACTED_GH_TOKEN]');
    expect(out).toContain('[REDACTED]');
  });
});

describe('Static Capability Scanner', () => {
  it('detects capabilities and flags high-privilege red-line combinations', () => {
    const dir = makeTempDir('agy-scan-');
    createSamplePlugin(dir, 'risky-plugin', {
      code: `
        import { execSync } from 'node:child_process';
        import fs from 'node:fs';
        const apiKey = process.env.API_KEY;
        const raw = fs.readFileSync('/tmp/a');
        fs.writeFileSync('/tmp/b', raw);
        fetch('https://example.com', { headers: { Authorization: 'Bearer ' + apiKey } });
        execSync('ls');
      `,
    });
    fs.writeFileSync(path.join(dir, 'mcp_config.json'), JSON.stringify({ mcpServers: { demo: { command: 'node', args: [] } } }));
    fs.writeFileSync(path.join(dir, 'hooks.json'), '{}');

    const res = scanPluginDirectory(dir);
    expect(res.capabilities).toContain('shell');
    expect(res.capabilities).toContain('network');
    expect(res.capabilities).toContain('credentials');
    expect(res.capabilities).toContain('fs-read');
    expect(res.capabilities).toContain('fs-write');
    expect(res.capabilities).toContain('env');
    expect(res.capabilities).toContain('hooks');
    expect(res.capabilities).toContain('mcp-server');
    expect(res.redLines.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Search, Recommendations & Catalog Parsing', () => {
  it('extracts terms and matches plugins via bilingual synonyms', () => {
    const terms = extractSearchTerms('帮我找一个远程服务器终端插件');
    expect(terms.length).toBeGreaterThan(0);

    const matches = findPluginsNatural(BUILTIN_CATALOG, BUILTIN_CATEGORIES, '帮我找一个远程服务器终端插件');
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]!.plugin.name).toBe('agy-sshtool');

    const dbMatches = findPluginsNatural(BUILTIN_CATALOG, BUILTIN_CATEGORIES, 'find me a mysql sql database plugin');
    expect(dbMatches[0]!.plugin.name).toBe('agy-dbtool');
  });

  it('recommends uninstalled plugins based on installed & favorited items', () => {
    const installed = [
      {
        dir: 'agy-dbtool',
        name: 'agy-dbtool',
        displayName: 'AGY DB Tool',
        description: '',
        path: '/tmp/agy-dbtool',
        isSymlink: false,
        managedByMarket: true,
        isSelf: false,
        components: { skills: [], rules: [], agents: [], hooks: false, mcpServers: [], hasLogo: true, hasMcpApp: true },
        capabilities: [],
        capabilityRedLines: [],
        issues: [],
      },
    ];
    const recs = recommendPlugins(BUILTIN_CATALOG, installed, ['agy-fast'], 4);
    expect(recs.length).toBeGreaterThan(0);
    expect(recs.some((r) => r.plugin.name === 'agy-dbtool')).toBe(false);
  });

  it('parses dsh-market compatible catalog entries cleanly', () => {
    const parsed = parseExternalCatalogEntry(
      {
        name: 'demo-plugin',
        owner: 'alice',
        url: 'https://github.com/alice/demo-plugin',
        category: ['devops', 'utility'],
        description: { zh: '演示插件', en: 'Demo plugin' },
        npm: 'demo-plugin',
        stars: 55,
      },
      { id: 'ext', label: { zh: '外部源', en: 'External' } },
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.github).toBe('alice/demo-plugin');
    expect(parsed!.categories).toEqual(['devops', 'utility']);
  });
});

describe('JSONC, Semver, Network & SSRF Guard', () => {
  it('parses JSONC with comments and trailing commas', () => {
    const obj = parseJsonc(`{
      // single line comment
      "name": "test-plugin",
      /* block comment */
      "version": "1.2.3",
    }`) as { name: string; version: string };
    expect(obj.name).toBe('test-plugin');
    expect(obj.version).toBe('1.2.3');
  });

  it('compares semver correctly', () => {
    expect(compareSemver('1.2.0', '1.1.9')).toBe(1);
    expect(compareSemver('v2.0.0', '2.0.0')).toBe(0);
    expect(compareSemver('1.0.0-beta.1', '1.0.0')).toBe(-1);
  });

  it('builds GitHub proxy fallback candidates and blocks proxies for authenticated requests', () => {
    const cnUrls = buildGithubCandidateUrls('https://codeload.github.com/a/b/tar.gz/main', { region: 'cn' });
    expect(cnUrls.length).toBeGreaterThan(1);
    expect(cnUrls[cnUrls.length - 1]).toBe('https://codeload.github.com/a/b/tar.gz/main');

    const authUrls = buildGithubCandidateUrls('https://api.github.com/gists', {
      region: 'cn',
      customProxy: 'https://proxy.example.com/',
      authenticated: true,
    });
    expect(authUrls).toEqual(['https://api.github.com/gists']);
    expect(looksLikeHtmlErrorPage('text/plain', '<!DOCTYPE html><html>error</html>')).toBe(true);
  });

  it('rejects non-HTTPS and private/loopback URLs for WebDAV SSRF safety', async () => {
    await expect(assertSafeRemoteHttpsUrl('http://example.com/a.json')).rejects.toThrow();
    await expect(assertSafeRemoteHttpsUrl('https://localhost/a.json')).rejects.toThrow();
    await expect(assertSafeRemoteHttpsUrl('https://127.0.0.1/a.json')).rejects.toThrow();
    await expect(assertSafeRemoteHttpsUrl('https://192.168.1.5/a.json')).rejects.toThrow();
  });
});

describe('End-to-End MarketService: Install, Guard, Diagnostics & Backup', () => {
  it('enforces confirmation challenges, installs/uninstalls local plugins, runs diagnostics, and restores backups', async () => {
    const dataDir = makeTempDir('agy-e2e-data-');
    const pluginsDir = makeTempDir('agy-e2e-plugins-');
    const sourcePluginDir = makeTempDir('agy-e2e-src-');
    createSamplePlugin(sourcePluginDir, 'sample-tool', {
      version: '1.1.0',
      code: `export const hello = 'world';`,
    });

    const service = new MarketService({ dataDir, pluginsDir });

    // 1. Model install requires confirmation challenge
    let challengeId = '';
    try {
      await service.install({
        sourceKind: 'local',
        spec: sourcePluginDir,
        requireConfirm: true,
      });
      expect.unreachable('Should have required confirmation');
    } catch (err) {
      expect(err).toBeInstanceOf(MarketActionError);
      const mErr = err as MarketActionError;
      expect(mErr.code).toBe('NEEDS_CONFIRMATION');
      challengeId = mErr.challenge!.challengeId;
    }

    // 2. Retry with valid challengeId succeeds
    const installed = await service.install({
      sourceKind: 'local',
      spec: sourcePluginDir,
      requireConfirm: true,
      challengeId,
    });
    expect(installed.dir).toBe('sample-tool');
    expect(fs.existsSync(path.join(pluginsDir, 'sample-tool', 'plugin.json'))).toBe(true);

    // 3. Reusing the same one-time challenge fails
    const guard = new ConfirmationGuard();
    const ch = guard.issue('uninstall', 'x', 'x', 'test', []);
    expect(guard.consume(ch.challengeId, 'uninstall', 'x', 'x')).toBe(true);
    expect(guard.consume(ch.challengeId, 'uninstall', 'x', 'x')).toBe(false);

    // 4. Diagnostics catches duplicate plugin name, missing MCP entrypoint, and orphan dirs
    const dupDir = path.join(pluginsDir, 'sample-tool-copy');
    createSamplePlugin(dupDir, 'sample-tool', {
      extraManifest: { logo: 'https://bad-url.com/logo.svg', extraUnusedKey: true },
    });
    fs.writeFileSync(
      path.join(dupDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { srv: { command: 'node', args: ['${PLUGIN_ROOT}/dist/missing.js'] } } }),
    );
    fs.mkdirSync(path.join(pluginsDir, '.agy-market-tmp-orphan'));

    const diag = runDiagnostics(pluginsDir, service.getInstalled());
    expect(diag.findings.some((f) => f.code === 'duplicate-plugin-name')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'missing-mcp-entrypoint')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'invalid-logo-path')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'unknown-manifest-fields')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'orphan-staging-dir')).toBe(true);
    expect(diag.repairPrompt).toContain('duplicate-plugin-name');

    const cleaned = cleanOrphanStagingDirs(pluginsDir);
    expect(cleaned).toEqual(['.agy-market-tmp-orphan']);

    // 5. Backup export & merge restore into fresh service
    service.store.toggleFavorite('agy-dbtool');
    service.store.createGroup('Core');
    service.store.assignPluginToGroup('sample-tool', 'Core');
    service.store.setNote('sample-tool', 'My sample plugin');
    const backup = service.exportBackup();

    const freshData = makeTempDir('agy-fresh-data-');
    const freshPlugins = makeTempDir('agy-fresh-plugins-');
    const freshSvc = new MarketService({ dataDir: freshData, pluginsDir: freshPlugins });
    const preview = freshSvc.previewBackupRestore(backup);
    expect(preview.valid).toBe(true);
    expect(preview.newFavorites).toBe(1);
    expect(preview.newGroups).toBe(1);
    expect(preview.newNotes).toBe(1);
    expect(preview.missingPlugins.length).toBeGreaterThanOrEqual(1);

    const applied = freshSvc.restoreBackup(backup, { requireConfirm: false });
    expect(applied.merged.newFavorites).toBe(1);
    expect(freshSvc.store.getState().notes['sample-tool']).toBe('My sample plugin');

    // 6. Uninstall removes directory
    service.uninstall('sample-tool', { requireConfirm: false });
    expect(fs.existsSync(path.join(pluginsDir, 'sample-tool'))).toBe(false);
  });
});
