import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_CATALOG, BUILTIN_CATEGORIES } from '../src/catalog/builtin.js';
import { CatalogService } from '../src/catalog/index.js';
import { defaultSettings } from '../src/store/index.js';
// @ts-expect-error ESM script module without .d.ts
import {
  syncGithubPlugins,
  isLikelyAntigravityPlugin,
  hasAgyKeywordSignal,
  resolvePluginIcon,
} from '../scripts/sync-github-plugins.mjs';
// @ts-expect-error ESM script module without .d.ts
import { validateCatalog } from '../scripts/validate-catalog.mjs';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'agy-sync-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('GitHub Daily Plugin Sync (sync-github-plugins)', () => {
  it('discovers valid AGY plugins, rejects non-AGY repos/forks/blocklist, preserves curated bilingual copy, and passes validateCatalog', async () => {
    const tmp = makeTempDir();
    const outPath = path.join(tmp, 'catalog-snapshot.json');
    const seedsPath = path.join(tmp, 'curated-seeds.json');

    fs.writeFileSync(
      seedsPath,
      JSON.stringify({
        searchQueries: ['topic:agy-plugin'],
        codeSearchQueries: ['filename:plugin.json "antigravity"'],
        seeds: [{ github: 'Yawanaika/agy-dbtool', categories: ['database', 'devops'] }],
        excludedRepos: ['spammer/blocked-agy-plugin'],
      }),
    );

    const mockFetch = async (rawUrl: string): Promise<Response> => {
      const url = String(rawUrl);

      if (url.startsWith('https://api.github.com/search/repositories')) {
        return jsonResponse({
          items: [
            {
              full_name: 'alice/agy-docker',
              name: 'agy-docker',
              owner: { login: 'alice' },
              html_url: 'https://github.com/alice/agy-docker',
              description: 'Docker container manager for Google Antigravity',
              stargazers_count: 77,
              default_branch: 'main',
              topics: ['agy-plugin', 'docker'],
              archived: false,
              disabled: false,
              fork: false,
            },
            {
              full_name: 'bob/figma-helper',
              name: 'figma-helper',
              owner: { login: 'bob' },
              html_url: 'https://github.com/bob/figma-helper',
              description: 'A random Figma plugin',
              stargazers_count: 500,
              default_branch: 'main',
              topics: ['figma'],
              archived: false,
              disabled: false,
              fork: false,
            },
            {
              full_name: 'forker/agy-docker-fork',
              name: 'agy-docker-fork',
              owner: { login: 'forker' },
              html_url: 'https://github.com/forker/agy-docker-fork',
              description: 'Forked plugin',
              stargazers_count: 1,
              default_branch: 'main',
              topics: ['agy-plugin'],
              archived: false,
              disabled: false,
              fork: true,
            },
            {
              full_name: 'spammer/blocked-agy-plugin',
              name: 'blocked-agy-plugin',
              owner: { login: 'spammer' },
              html_url: 'https://github.com/spammer/blocked-agy-plugin',
              description: 'Blocked',
              stargazers_count: 999,
              default_branch: 'main',
              topics: ['agy-plugin'],
              archived: false,
              disabled: false,
              fork: false,
            },
          ],
        });
      }

      if (url.startsWith('https://api.github.com/search/code')) {
        return jsonResponse({
          items: [{ repository: { full_name: 'carol/agy-k8s' } }],
        });
      }

      if (url === 'https://api.github.com/repos/Yawanaika/agy-dbtool') {
        return jsonResponse({
          full_name: 'Yawanaika/agy-dbtool',
          name: 'agy-dbtool',
          owner: { login: 'Yawanaika' },
          html_url: 'https://github.com/Yawanaika/agy-dbtool',
          description: 'Updated English repo bio on GitHub',
          stargazers_count: 188,
          default_branch: 'main',
          topics: ['agy-plugin', 'database'],
        });
      }

      if (url === 'https://api.github.com/repos/carol/agy-k8s') {
        return jsonResponse({
          full_name: 'carol/agy-k8s',
          name: 'agy-k8s',
          owner: { login: 'carol' },
          html_url: 'https://github.com/carol/agy-k8s',
          description: 'Kubernetes inspector for Antigravity',
          stargazers_count: 55,
          default_branch: 'main',
          topics: ['kubernetes', 'antigravity-plugin'],
        });
      }

      // Raw files
      if (url === 'https://raw.githubusercontent.com/Yawanaika/agy-dbtool/main/plugin.json') {
        return textResponse(JSON.stringify({ name: 'agy-dbtool', version: '1.2.0' }));
      }
      if (url === 'https://raw.githubusercontent.com/alice/agy-docker/main/plugin.json') {
        return textResponse('// jsonc comment\n{ "name": "agy-docker", "displayName": "AGY Docker", "version": "0.5.1", }');
      }
      if (url === 'https://raw.githubusercontent.com/alice/agy-docker/main/mcp_config.json') {
        return textResponse(JSON.stringify({ mcpServers: { docker: { command: 'node', args: ['dist/index.js'] } } }));
      }
      if (url === 'https://raw.githubusercontent.com/bob/figma-helper/main/plugin.json') {
        return textResponse(JSON.stringify({ name: 'figma-helper', editorType: ['figma'], api: '1.0.0' }));
      }
      if (url === 'https://raw.githubusercontent.com/carol/agy-k8s/main/plugin.json') {
        return textResponse(JSON.stringify({ name: 'agy-k8s', version: '0.2.0' }));
      }

      if (url === 'https://api.github.com/repos/alice/agy-docker/contents') {
        return jsonResponse([{ name: 'skills' }, { name: 'rules' }, { name: 'hooks' }]);
      }
      if (url === 'https://api.github.com/repos/carol/agy-k8s/contents') {
        return jsonResponse([{ name: 'skills' }]);
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-month/agy-dbtool') {
        return jsonResponse({ downloads: 2048 });
      }

      return new Response('Not Found', { status: 404 });
    };

    const curatedSubset = BUILTIN_CATALOG.filter((p) => p.name === 'agy-dbtool');
    const { snapshot } = await syncGithubPlugins({
      outPath,
      seedsPath,
      fetchImpl: mockFetch,
      token: 'ghp_test_token_12345678901234567890',
      builtinCatalog: curatedSubset,
      builtinCategories: BUILTIN_CATEGORIES,
      enableNpm: true,
      now: new Date('2026-12-10T03:15:00Z'),
      logger: { warn: () => {}, log: () => {} },
    });

    expect(fs.existsSync(outPath)).toBe(true);
    const names = snapshot.plugins.map((p: { name: string }) => p.name);
    expect(names).toContain('agy-dbtool');
    expect(names).toContain('agy-docker');
    expect(names).toContain('agy-k8s');
    // Excluded: Figma non-AGY repo, fork, and blocklisted repo
    expect(names).not.toContain('figma-helper');
    expect(names).not.toContain('agy-docker-fork');
    expect(names).not.toContain('blocked-agy-plugin');

    // Curated plugin refreshed live metrics while keeping curated bilingual description
    const dbtool = snapshot.plugins.find((p: { name: string }) => p.name === 'agy-dbtool');
    expect(dbtool.stars).toBe(188);
    expect(dbtool.version).toBe('1.2.0');
    expect(dbtool.downloads).toBe(2048);
    expect(dbtool.description.zh).toContain('Antigravity 专属多数据库');

    // Community plugin got inferred categories, components & capabilities
    const docker = snapshot.plugins.find((p: { name: string }) => p.name === 'agy-docker');
    expect(docker.stars).toBe(77);
    expect(docker.version).toBe('0.5.1');
    expect(docker.categories).toContain('devops');
    expect(docker.capabilities).toContain('mcp-server');
    expect(docker.capabilities).toContain('hooks');
    expect(docker.components?.mcpServers).toEqual(['docker']);
    expect(docker.source.id).toBe('github-sync');

    // Snapshot passes catalog validator cleanly
    const validation = validateCatalog(snapshot, {
      now: new Date('2026-12-10T05:00:00Z'),
      maxAgeHours: 24,
    });
    expect(validation.ok, validation.errors.join('\n')).toBe(true);
  });

  it('rejects non-AGY plugin manifests in isLikelyAntigravityPlugin', () => {
    expect(
      isLikelyAntigravityPlugin({
        repo: { name: 'obsidian-notes', full_name: 'u/obsidian-notes', description: 'Notes', topics: ['obsidian'] },
        pluginJson: { name: 'obsidian-notes', minAppVersion: '1.0.0' },
        packageJson: null,
        mcpConfig: null,
        rootNames: ['src'],
      }),
    ).toBe(false);

    // Rejects awesome-list aggregators without plugin.json / mcp_config.json
    expect(
      isLikelyAntigravityPlugin({
        repo: {
          name: 'awesome-antigravity-plugins',
          full_name: 'u/awesome-antigravity-plugins',
          description: 'Curated list of antigravity plugins',
          topics: ['antigravity-plugin', 'awesome-list'],
        },
        pluginJson: null,
        packageJson: null,
        mcpConfig: null,
        rootNames: ['README.md'],
        hasReadme: true,
      }),
    ).toBe(false);

    // Matches any of agy, agy-, antigravity, antigravity- without false-matching unrelated words
    expect(hasAgyKeywordSignal({ repo: { name: 'my-tool', description: 'Plugin for agy workspace' } })).toBe(true);
    expect(hasAgyKeywordSignal({ repo: { name: 'agy-capsule', description: 'HUD' } })).toBe(true);
    expect(hasAgyKeywordSignal({ repo: { name: 'antigravity-observer', description: 'HUD' } })).toBe(true);
    expect(hasAgyKeywordSignal({ repo: { name: 'strategy-game', description: 'A strategy board game' } })).toBe(false);

    // Resolves plugin.json logo, subdir logo, and owner avatar fallback
    expect(
      resolvePluginIcon({
        pluginJson: { logo: 'assets/logo.svg' },
        githubSlug: 'WhiteBr1ck/agy-powertools',
        branch: 'main',
      }),
    ).toBe('https://raw.githubusercontent.com/WhiteBr1ck/agy-powertools/main/assets/logo.svg');
    expect(
      resolvePluginIcon({
        pluginJson: { logo: './icon.png' },
        pluginDir: 'agy-capsule',
        githubSlug: 'Lumidarin/agy-capsule',
        branch: 'main',
      }),
    ).toBe('https://raw.githubusercontent.com/Lumidarin/agy-capsule/main/agy-capsule/icon.png');
    expect(
      resolvePluginIcon({
        pluginJson: null,
        githubSlug: 'foo/bar',
        repo: { owner: { avatar_url: 'https://avatars.githubusercontent.com/u/12345' } },
      }),
    ).toBe('https://avatars.githubusercontent.com/u/12345?s=96');
  });

  it('prioritizes explicit antigravity-plugin topic repos ahead of high-star broad name search repos', async () => {
    const tmp = makeTempDir();
    const outPath = path.join(tmp, 'catalog-snapshot.json');
    const seedsPath = path.join(tmp, 'curated-seeds.json');

    fs.writeFileSync(
      seedsPath,
      JSON.stringify({
        searchQueries: ['topic:antigravity-plugin', 'antigravity- in:name'],
        codeSearchQueries: [],
        seeds: [],
        excludedRepos: [],
      }),
    );

    const mockFetch = async (rawUrl: string): Promise<Response> => {
      const url = String(rawUrl);
      if (url.includes('topic%3Aantigravity-plugin')) {
        return jsonResponse({
          total_count: 1,
          items: [
            {
              full_name: 'indie/agy-niche-helper',
              name: 'agy-niche-helper',
              owner: { login: 'indie', avatar_url: 'https://avatars.githubusercontent.com/u/1' },
              html_url: 'https://github.com/indie/agy-niche-helper',
              description: 'Zero-star niche Antigravity plugin',
              stargazers_count: 0,
              default_branch: 'main',
              topics: ['antigravity-plugin'],
              archived: false,
              disabled: false,
              fork: false,
            },
          ],
        });
      }
      if (url.includes('antigravity-%20in%3Aname')) {
        return jsonResponse({
          total_count: 1,
          items: [
            {
              full_name: 'big/antigravity-manager-app',
              name: 'antigravity-manager-app',
              owner: { login: 'big', avatar_url: 'https://avatars.githubusercontent.com/u/2' },
              html_url: 'https://github.com/big/antigravity-manager-app',
              description: 'Popular unrelated desktop app',
              stargazers_count: 9000,
              default_branch: 'main',
              topics: ['antigravity'],
              archived: false,
              disabled: false,
              fork: false,
            },
          ],
        });
      }
      if (url === 'https://raw.githubusercontent.com/indie/agy-niche-helper/main/plugin.json') {
        return textResponse(JSON.stringify({ name: 'agy-niche-helper', version: '0.1.0', logo: 'assets/logo.svg' }));
      }
      return new Response('Not Found', { status: 404 });
    };

    const { snapshot } = await syncGithubPlugins({
      outPath,
      seedsPath,
      fetchImpl: mockFetch,
      token: 'ghp_test_token',
      builtinCatalog: [],
      builtinCategories: BUILTIN_CATEGORIES,
      enableNpm: false,
      enableCodeSearch: false,
      maxRepos: 1,
      logger: { warn: () => {}, log: () => {} },
    });

    // With maxRepos=1, the 0-star antigravity-plugin repo MUST beat the 9000-star broad-search repo
    expect(snapshot.plugins.map((p: { name: string }) => p.name)).toEqual(['agy-niche-helper']);
    expect(snapshot.plugins[0].icon).toBe(
      'https://raw.githubusercontent.com/indie/agy-niche-helper/main/assets/logo.svg',
    );
  });
});

describe('Catalog Validator (validate-catalog)', () => {
  it('catches duplicate repos, invalid categories, count mismatches, and staleness', () => {
    const bad = {
      schema: 'agy-market/catalog/v1',
      generatedAt: '2026-01-01T00:00:00Z',
      count: 99,
      categories: { devops: { zh: '运维', en: 'DevOps' } },
      plugins: [
        {
          id: 'p1',
          name: 'p1',
          owner: 'u',
          url: 'https://github.com/u/p1',
          github: 'u/p1',
          categories: ['unknown-cat'],
          description: { zh: '中文', en: '' },
          addedAt: '2099-01-01',
        },
        {
          id: 'p2',
          name: 'p1',
          owner: 'u',
          url: 'http://insecure.example.com',
          github: 'u/p1',
          npm: 'INVALID NPM NAME!',
          stars: -5,
          categories: ['devops'],
          description: { zh: '中文', en: 'English' },
        },
      ],
    };

    const res = validateCatalog(bad, { now: new Date('2026-12-10T00:00:00Z'), maxAgeHours: 48 });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e: string) => e.startsWith('E1:'))).toBe(true);
    expect(res.errors.some((e: string) => e.startsWith('E3:'))).toBe(true);
    expect(res.errors.some((e: string) => e.startsWith('E4:'))).toBe(true);
    expect(res.errors.some((e: string) => e.startsWith('E5:'))).toBe(true);
    expect(res.errors.some((e: string) => e.startsWith('E6:'))).toBe(true);
    expect(res.errors.some((e: string) => e.startsWith('E7:'))).toBe(true);
    expect(res.errors.some((e: string) => e.startsWith('E8:'))).toBe(true);
    expect(res.errors.some((e: string) => e.startsWith('E9:'))).toBe(true);
    expect(res.errors.some((e: string) => e.startsWith('E10:'))).toBe(true);
  });
});

describe('CatalogService local snapshot integration', () => {
  it('merges newly synced plugins and live metrics from local catalog-snapshot.json offline', async () => {
    const tmp = makeTempDir();
    const snapPath = path.join(tmp, 'catalog-snapshot.json');
    fs.writeFileSync(
      snapPath,
      JSON.stringify({
        schema: 'agy-market/catalog/v1',
        generatedAt: '2026-12-10T03:15:00Z',
        count: 2,
        categories: BUILTIN_CATEGORIES,
        plugins: [
          {
            id: 'agy-dbtool',
            name: 'agy-dbtool',
            owner: 'Yawanaika',
            url: 'https://github.com/Yawanaika/agy-dbtool',
            github: 'Yawanaika/agy-dbtool',
            categories: ['database'],
            description: { zh: 'short', en: 'short' },
            version: '1.9.9',
            stars: 321,
          },
          {
            id: 'agy-synced-demo',
            name: 'agy-synced-demo',
            displayName: 'AGY Synced Demo',
            owner: 'community',
            url: 'https://github.com/community/agy-synced-demo',
            github: 'community/agy-synced-demo',
            categories: ['utility'],
            description: { zh: '来自每日 GitHub 同步的演示插件', en: 'Demo plugin from daily GitHub sync' },
            version: '0.1.0',
            stars: 12,
          },
        ],
      }),
    );

    const svc = new CatalogService();
    const loaded = await svc.load(defaultSettings(), [], {
      skipNetwork: true,
      forceRefresh: true,
      snapshotPath: snapPath,
    });

    const dbtool = loaded.plugins.find((p) => p.name === 'agy-dbtool');
    expect(dbtool?.stars).toBe(321);
    expect(dbtool?.version).toBe('1.9.9');
    // Curated Chinese description preserved over shorter snapshot bio
    expect(dbtool?.description.zh).toContain('Antigravity 专属多数据库');

    const demo = loaded.plugins.find((p) => p.name === 'agy-synced-demo');
    expect(demo).toBeDefined();
    expect(demo?.source.id).toBe('github-sync');
  });
});
