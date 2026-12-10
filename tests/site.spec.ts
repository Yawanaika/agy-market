import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseExternalCatalogEntry } from '../src/catalog/index.js';
// @ts-expect-error ESM script module without .d.ts
import { buildSite } from '../scripts/build-site.mjs';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'agy-site-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('Web Storefront Generator (build-site)', () => {
  it('generates complete bilingual static pages, relative asset paths, sitemap, and parseable plugins.json', async () => {
    const outDir = makeTempDir();
    const res = await buildSite({ outDir, origin: 'https://example.github.io/agy-market' });

    expect(res.pluginCount).toBeGreaterThanOrEqual(7);
    expect(res.pageCount).toBeGreaterThanOrEqual(20);

    const requiredFiles = [
      'index.html',
      'zh/index.html',
      'browse/index.html',
      'zh/browse/index.html',
      'install/index.html',
      'zh/install/index.html',
      'report/index.html',
      'zh/report/index.html',
      'privacy/index.html',
      'zh/privacy/index.html',
      'p/agy-dbtool/index.html',
      'zh/p/agy-dbtool/index.html',
      'plugins.json',
      'index.json',
      'sitemap.xml',
      'robots.txt',
      'assets/logo.svg',
      'assets/wordmark.svg',
      'assets/site.css',
    ];
    for (const rel of requiredFiles) {
      expect(fs.existsSync(path.join(outDir, rel)), `missing ${rel}`).toBe(true);
    }

    // Relative CSS paths match nesting depth so subpaths work everywhere
    const enHome = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    const zhHome = fs.readFileSync(path.join(outDir, 'zh/index.html'), 'utf8');
    const zhDetail = fs.readFileSync(path.join(outDir, 'zh/p/agy-dbtool/index.html'), 'utf8');

    expect(enHome).toContain('href="./assets/site.css"');
    expect(zhHome).toContain('href="../assets/site.css"');
    expect(zhDetail).toContain('href="../../../assets/site.css"');
    expect(zhDetail).toContain('AGY DB Tool');
    expect(zhDetail).toContain('静态能力披露');

    // Catalog JSON can be consumed back by agy-market's external catalog loader
    const catalog = JSON.parse(fs.readFileSync(path.join(outDir, 'plugins.json'), 'utf8')) as {
      schema: string;
      count: number;
      plugins: unknown[];
    };
    expect(catalog.schema).toBe('agy-market/catalog/v1');
    expect(catalog.count).toBe(catalog.plugins.length);
    for (const raw of catalog.plugins) {
      const parsed = parseExternalCatalogEntry(raw, { id: 'web', label: { zh: 'Web', en: 'Web' } });
      expect(parsed).not.toBeNull();
    }

    const sitemap = fs.readFileSync(path.join(outDir, 'sitemap.xml'), 'utf8');
    expect(sitemap).toContain('https://example.github.io/agy-market/zh/p/agy-dbtool/');
  });
});
