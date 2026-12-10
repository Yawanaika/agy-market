import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commentsTerm, getGiscusConfig } from '../src/comments/config.js';
import { MarketService } from '../src/manager.js';
import { clearChangelogCache, fetchPluginChangelog } from '../src/net/changelog.js';
import { clearReadmeCache, extractReadmeScreenshots, fetchPluginReadme } from '../src/net/readme.js';
import { probeDownloadRegion } from '../src/net/region-probe.js';
import { defaultSettings } from '../src/store/index.js';
// @ts-expect-error ESM module without .d.ts
import { buildSite } from '../scripts/build-site.mjs';
// @ts-expect-error ESM module without .d.ts
import { commentsTerm as webCommentsTerm } from '../site/comments.mjs';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'agy-p1-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearReadmeCache();
  clearChangelogCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('P1-1: README & Screenshot Extraction', () => {
  it('extracts screenshots, resolves relative & GitHub blob URLs, and filters out badges & small logos', () => {
    const md = `
[![npm](https://img.shields.io/npm/v/agy-demo)](https://npmjs.com/package/agy-demo)
<img src="assets/logo.svg" width="96" alt="logo">
![Main Console](./assets/demo-zh.png)
![Dark Mode](https://github.com/acme/agy-demo/blob/main/docs/dark.webp)
![GitHub Attachment](https://github.com/user-attachments/assets/abc-123-def)
![Insecure](http://example.com/bad.png)
`;
    const shots = extractReadmeScreenshots(md, 'acme/agy-demo', 'main');
    expect(shots).toEqual([
      'https://raw.githubusercontent.com/acme/agy-demo/main/assets/demo-zh.png',
      'https://raw.githubusercontent.com/acme/agy-demo/main/docs/dark.webp',
      'https://github.com/user-attachments/assets/abc-123-def',
    ]);
  });

  it('loads README & merges screenshots from local readmes-snapshot.json offline', async () => {
    const tmp = makeTempDir();
    const snapPath = path.join(tmp, 'readmes-snapshot.json');
    fs.writeFileSync(
      snapPath,
      JSON.stringify({
        readmes: {
          'agy-demo': {
            zh: '# 演示插件\n中文说明',
            en: '# Demo Plugin\nEnglish docs',
            screenshots: ['https://raw.githubusercontent.com/acme/agy-demo/main/shot1.png'],
          },
        },
      }),
    );

    const res = await fetchPluginReadme({
      pluginName: 'agy-demo',
      github: 'acme/agy-demo',
      curatedScreenshots: ['https://raw.githubusercontent.com/acme/agy-demo/main/curated.png'],
      locale: 'zh',
      settings: defaultSettings(),
      snapshotPath: snapPath,
      skipNetwork: true,
    });

    expect(res.source).toBe('snapshot');
    expect(res.markdown).toContain('中文说明');
    expect(res.screenshots).toEqual([
      'https://raw.githubusercontent.com/acme/agy-demo/main/curated.png',
      'https://raw.githubusercontent.com/acme/agy-demo/main/shot1.png',
    ]);
  });
});

describe('P1-2: Inline Changelog & Auto-Update Scheduler', () => {
  it('fetches newer GitHub releases and falls back to commits when no releases exist', async () => {
    const releaseFetch = (async (url: string | URL) => {
      const s = String(url);
      if (s.includes('/releases')) {
        return new Response(
          JSON.stringify([
            { tag_name: 'v1.3.0', name: 'Release 1.3.0', body: '- Added SQL diff', published_at: '2026-12-09T00:00:00Z', html_url: 'https://github.com/u/p/releases/tag/v1.3.0' },
            { tag_name: 'v1.2.0', name: 'Release 1.2.0', body: '- Added Redis', published_at: '2026-12-05T00:00:00Z', html_url: 'https://github.com/u/p/releases/tag/v1.2.0' },
            { tag_name: 'v1.0.0', name: 'Initial', body: '- First', published_at: '2026-12-01T00:00:00Z', html_url: 'https://github.com/u/p/releases/tag/v1.0.0' },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const relRes = await fetchPluginChangelog({
      pluginName: 'demo-rel',
      github: 'u/p',
      currentVersion: '1.1.0',
      latestVersion: '1.3.0',
      settings: defaultSettings(),
      fetchImpl: releaseFetch,
    });
    expect(relRes.source).toBe('github-release');
    expect(relRes.releases.map((r) => r.tag)).toEqual(['v1.3.0', 'v1.2.0']);

    const commitsFetch = (async (url: string | URL) => {
      const s = String(url);
      if (s.includes('/releases')) return new Response('[]', { status: 200 });
      if (s.includes('/commits')) {
        return new Response(
          JSON.stringify([
            { sha: 'abcdef1234567', html_url: 'https://github.com/u/p2/commit/abcdef1', commit: { message: 'fix: handle timeout\nbody', author: { date: '2026-12-10T01:00:00Z' } } },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const commitRes = await fetchPluginChangelog({
      pluginName: 'demo-commit',
      github: 'u/p2',
      settings: defaultSettings(),
      fetchImpl: commitsFetch,
    });
    expect(commitRes.source).toBe('github-commits');
    expect(commitRes.commits[0]?.sha).toBe('abcdef1');
    expect(commitRes.commits[0]?.message).toBe('fix: handle timeout');
  });

  it('reconfigures and stops background auto-update scheduler cleanly without throwing', () => {
    const tmp = makeTempDir();
    const svc = new MarketService({
      dataDir: path.join(tmp, 'data'),
      pluginsDir: path.join(tmp, 'plugins'),
    });
    svc.store.patchSettings({ autoCheckIntervalHours: 6 });
    svc.reconfigureAutoUpdateScheduler({ initialDelayMs: 60_000 });
    svc.stopAutoUpdateScheduler();
    expect(svc.store.getState().settings.autoCheckIntervalHours).toBe(6);
  });
});

describe('P1-3: First-Past-The-Post Region Probe', () => {
  it('picks fastest valid mirror, rejects HTML captive portals, and respects manual override', async () => {
    const cnFastFetch = (async (url: string | URL) => {
      const s = String(url);
      if (s.includes('npmjs.org')) {
        // Fake-200 HTML captive portal should be rejected
        return new Response('<!doctype html><html><body>Login required</body></html>', { status: 200 });
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const probe = await probeDownloadRegion({ timeoutMs: 1_500, fetchImpl: cnFastFetch });
    expect(probe.region).toBe('cn');
    expect(probe.fallback).toBe(false);

    const tmp = makeTempDir();
    const svc = new MarketService({
      dataDir: path.join(tmp, 'data'),
      pluginsDir: path.join(tmp, 'plugins'),
    });
    // First-run auto probe applies cn and marks regionDecided
    const first = await svc.ensureAutoRegionProbed({ fetchImpl: cnFastFetch });
    expect(first?.region).toBe('cn');
    expect(svc.store.getState().settings.region).toBe('cn');
    expect(svc.store.getState().settings.regionDecided).toBe(true);

    // User manually switches back to global -> subsequent auto-probe must NOT override
    svc.store.patchSettings({ region: 'global' });
    await svc.ensureAutoRegionProbed({ fetchImpl: cnFastFetch });
    expect(svc.store.getState().settings.region).toBe('global');
  });
});

describe('P1-4: Unified Discussions / Giscus & Web Storefront Rendering', () => {
  it('keeps identical plugin:<slug> term between app and web and renders discussions + README on web pages', async () => {
    expect(commentsTerm('agy-dbtool')).toBe('plugin:agy-dbtool');
    expect(webCommentsTerm('agy-dbtool')).toBe(commentsTerm('agy-dbtool'));
    const cfg = getGiscusConfig({
      AGY_GISCUS_REPO: 'Yawanaika/agy-market',
      AGY_GISCUS_REPO_ID: 'R_123',
      AGY_GISCUS_CATEGORY: 'Plugin Discussions',
      AGY_GISCUS_CATEGORY_ID: 'DIC_456',
    });
    expect(cfg.embeddedEnabled).toBe(true);

    const outDir = makeTempDir();
    await buildSite({ outDir, origin: 'https://example.github.io/agy-market' });
    const zhMarketPage = fs.readFileSync(path.join(outDir, 'zh/p/agy-market/index.html'), 'utf8');
    expect(zhMarketPage).toContain('id="discussions"');
    expect(zhMarketPage).toContain('plugin:agy-market');
    expect(zhMarketPage).toContain('class="detail-box web-readme"');
    expect(fs.existsSync(path.join(outDir, 'readmes.json'))).toBe(true);
  });
});
