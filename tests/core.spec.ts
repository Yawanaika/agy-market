import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_CATALOG, BUILTIN_CATEGORIES } from '../src/catalog/builtin.js';
import { parseExternalCatalogEntry } from '../src/catalog/index.js';
import { cleanOrphanStagingDirs, runDiagnostics } from '../src/diagnostics/index.js';
import { ConfirmationGuard } from '../src/guard/confirm.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { APP_MIME_TYPE, APP_RESOURCE_URI, createMarketMcpServer } from '../src/mcp/server.js';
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
    const orphanPath = path.join(pluginsDir, '.agy-market-tmp-orphan');
    fs.mkdirSync(orphanPath);

    const diag = runDiagnostics(pluginsDir, service.getInstalled());
    expect(diag.findings.some((f) => f.code === 'duplicate-plugin-name')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'missing-mcp-entrypoint')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'invalid-logo-path')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'unknown-manifest-fields')).toBe(true);
    expect(diag.findings.some((f) => f.code === 'orphan-staging-dir')).toBe(true);
    expect(diag.repairPrompt).toContain('duplicate-plugin-name');

    // Fresh (<10m) staging directory must be preserved; stale (>10m) directory is removed
    expect(cleanOrphanStagingDirs(pluginsDir)).toEqual([]);
    const staleDate = new Date(Date.now() - 15 * 60_000);
    fs.utimesSync(orphanPath, staleDate, staleDate);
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

describe('MCP Server & MCP App contract', () => {
  it('exposes exactly 3 model tools (market_query, market_manage, open_market_console), 6 app-only tools, complete annotations, and ui:// resource', async () => {
    const dataDir = makeTempDir('agy-mcp-data-');
    const pluginsDir = makeTempDir('agy-mcp-plugins-');
    const service = new MarketService({ dataDir, pluginsDir });
    const server = createMarketMcpServer(service);

    const handlers = (server as unknown as { _requestHandlers: Map<string, (req: unknown) => Promise<unknown>> })._requestHandlers;
    const listTools = handlers.get(ListToolsRequestSchema.shape.method.value)!;
    const listRes = handlers.get(ListResourcesRequestSchema.shape.method.value)!;
    const readRes = handlers.get(ReadResourceRequestSchema.shape.method.value)!;

    const { tools } = (await listTools({ method: 'tools/list', params: {} })) as {
      tools: Array<{
        name: string;
        description?: string;
        annotations?: {
          title?: string;
          readOnlyHint?: boolean;
          destructiveHint?: boolean;
          idempotentHint?: boolean;
          openWorldHint?: boolean;
        };
        _meta?: Record<string, unknown>;
      }>;
    };

    const modelTools = tools.filter((t) => {
      const vis = (t._meta?.ui as { visibility?: string[] } | undefined)?.visibility;
      return !vis || vis.includes('model');
    });
    const appOnlyTools = tools.filter((t) => {
      const vis = (t._meta?.ui as { visibility?: string[] } | undefined)?.visibility;
      return Array.isArray(vis) && vis.length === 1 && vis[0] === 'app';
    });
    expect(modelTools.map((t) => t.name).sort()).toEqual([
      'market_manage',
      'market_query',
      'open_market_console',
    ]);
    expect(appOnlyTools.map((t) => t.name).sort()).toEqual([
      'app_backup',
      'app_diagnostics',
      'app_discover',
      'app_manage',
      'app_organize',
      'app_state',
    ]);

    for (const tool of tools) {
      expect(typeof tool.description).toBe('string');
      expect(tool.description!.trim().length).toBeGreaterThan(10);
      expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
      expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
      expect(typeof tool.annotations?.idempotentHint).toBe('boolean');
      expect(typeof tool.annotations?.openWorldHint).toBe('boolean');
    }

    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get('open_market_console')?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get('market_query')?.annotations).toMatchObject({
      title: 'AGY Market Query (Read-Only)',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(byName.get('market_manage')?.annotations).toMatchObject({
      title: 'AGY Market Manage (Write)',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(byName.get('app_discover')?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });

    const { resources } = (await listRes({ method: 'resources/list', params: {} })) as {
      resources: Array<{ uri: string; mimeType: string }>;
    };
    expect(resources[0]?.uri).toBe(APP_RESOURCE_URI);
    expect(resources[0]?.mimeType).toBe(APP_MIME_TYPE);

    const htmlRes = (await readRes({ method: 'resources/read', params: { uri: APP_RESOURCE_URI } })) as {
      contents: Array<{ text: string; mimeType: string }>;
    };
    expect(htmlRes.contents[0]?.mimeType).toBe(APP_MIME_TYPE);
    expect(htmlRes.contents[0]?.text.length).toBeGreaterThan(50);
  });

  it('invokes all 9 MCP tools (market_query, market_manage, open_market_console, app_state, app_discover, app_manage, app_organize, app_backup, app_diagnostics) end-to-end', async () => {
    const dataDir = makeTempDir('agy-mcp8-data-');
    const pluginsDir = makeTempDir('agy-mcp8-plugins-');
    const srcPluginDir = makeTempDir('agy-mcp8-src-');
    createSamplePlugin(srcPluginDir, 'demo-plugin', { version: '1.0.0', code: 'export const ok = 1;' });

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ plugins: [], objects: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    try {
      const service = new MarketService({ dataDir, pluginsDir });
      const server = createMarketMcpServer(service);

      type CallToolRes = {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent?: Record<string, unknown>;
      };
      const handlers = (server as unknown as { _requestHandlers: Map<string, (req: unknown) => Promise<unknown>> })._requestHandlers;
      const callTool = async (name: string, args: Record<string, unknown>): Promise<CallToolRes> =>
        (await handlers.get(CallToolRequestSchema.shape.method.value)!({
          method: 'tools/call',
          params: { name, arguments: args },
        })) as CallToolRes;

      // 1. open_market_console
      const opened = await callTool('open_market_console', { tab: 'discover', query: 'db' });
      expect(opened.isError).toBeUndefined();
      expect(Array.isArray(opened.structuredContent?.catalog)).toBe(true);

      // 2. market_query (read-only) & market_manage (write)
      const listed = await callTool('market_query', { action: 'list_installed' });
      expect(listed.structuredContent?.ok).toBe(true);
      const searched = await callTool('market_query', { action: 'find_plugin', query: 'database', limit: 3 });
      expect(searched.structuredContent?.ok).toBe(true);
      const managedFav = await callTool('market_manage', { action: 'manage_favorites', target: 'agy-sshtool' });
      expect(managedFav.structuredContent?.ok).toBe(true);

      // 3. app_state
      const stateGet = await callTool('app_state', { op: 'get' });
      expect(stateGet.structuredContent?.ok).toBe(true);
      const settingsPatched = await callTool('app_state', { op: 'patch_settings', patch: { locale: 'en' } });
      expect(settingsPatched.structuredContent?.ok).toBe(true);
      const logsOut = await callTool('app_state', { op: 'export_logs' });
      expect(logsOut.structuredContent?.ok).toBe(true);

      // 4. app_discover
      const discSearch = await callTool('app_discover', { op: 'search', query: 'ssh', limit: 5 });
      expect(discSearch.structuredContent?.ok).toBe(true);
      const discPage = await callTool('app_discover', { op: 'catalog_page', offset: 0, limit: 10 });
      expect(discPage.structuredContent?.ok).toBe(true);
      const discRec = await callTool('app_discover', { op: 'recommend', limit: 3 });
      expect(discRec.structuredContent?.ok).toBe(true);

      // 5. app_manage: install local plugin, check_compatibility, uninstall
      const installed = await callTool('app_manage', {
        op: 'install',
        sourceKind: 'local',
        spec: srcPluginDir,
      });
      expect(installed.structuredContent?.ok).toBe(true);
      const compat = await callTool('app_manage', { op: 'check_compatibility', target: 'demo-plugin' });
      expect(compat.structuredContent?.ok).toBe(true);

      // 6. app_organize: favorite, group, note
      const fav = await callTool('app_organize', { op: 'toggle_favorite', pluginId: 'agy-dbtool' });
      expect(fav.structuredContent?.ok).toBe(true);
      const grp = await callTool('app_organize', { op: 'create_group', name: 'Utilities' });
      expect(grp.structuredContent?.ok).toBe(true);
      const assigned = await callTool('app_organize', { op: 'assign_group', dir: 'demo-plugin', groupName: 'Utilities' });
      expect(assigned.structuredContent?.ok).toBe(true);
      const noted = await callTool('app_organize', { op: 'set_note', dir: 'demo-plugin', note: 'MCP test note' });
      expect(noted.structuredContent?.ok).toBe(true);

      // 7. app_backup: export, preview, snapshot, preset
      const exported = await callTool('app_backup', { op: 'export' });
      expect(exported.structuredContent?.ok).toBe(true);
      const backup = (exported.structuredContent?.data as { backup: unknown }).backup;
      const previewed = await callTool('app_backup', { op: 'preview', backup });
      expect(previewed.structuredContent?.ok).toBe(true);
      const snap = await callTool('app_backup', { op: 'snapshot_create', reason: 'mcp-test' });
      expect(snap.structuredContent?.ok).toBe(true);
      const preset = await callTool('app_backup', { op: 'preset_save', name: 'TestPreset', description: 'demo' });
      expect(preset.structuredContent?.ok).toBe(true);

      // 8. app_diagnostics: scan & clean_orphans
      fs.mkdirSync(path.join(pluginsDir, '.agy-market-tmp-mcp'));
      const diagScan = await callTool('app_diagnostics', { op: 'scan' });
      expect(diagScan.structuredContent?.ok).toBe(true);
      const cleaned = await callTool('app_diagnostics', { op: 'clean_orphans' });
      expect(cleaned.structuredContent?.ok).toBe(true);

      // Cleanup installed plugin via app_manage
      const uninstalled = await callTool('app_manage', { op: 'uninstall', dir: 'demo-plugin' });
      expect(uninstalled.structuredContent?.ok).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
