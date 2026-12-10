#!/usr/bin/env node
/**
 * End-to-end Storefront Health Check for agy-market (inspired by dsh-market's check-site-health.mjs).
 *
 * Guards against silent deploy freezes where `plugins.json` advances (or stays stale)
 * while `/browse/` or `/p/<slug>/` pages stop updating.
 *
 * Modes:
 *   1. Local build directory check:
 *      node scripts/check-site-health.mjs --dir docs [--tolerance 0]
 *   2. Live deployed storefront check:
 *      node scripts/check-site-health.mjs --live https://yawanaika.github.io/agy-market [--tolerance 5] [--max-age-hours 48]
 *
 * Exits 1 on any mismatch, missing page, stale catalog, or fetch failure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = 'true';
    }
  }
  return out;
}

function slugOf(p) {
  return String(p.id || p.name)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Match plugin detail page links in rendered /browse/ HTML (relative or absolute).
 * Examples: href="../p/agy-dbtool/", href="../../zh/p/agy-dbtool/", href="/p/agy-dbtool/", href="/zh/p/agy-dbtool/"
 */
const BROWSE_PLUGIN_LINK_RE = /href="(?:https?:\/\/[^"]*)?(?:(?:\.\.\/)+|\/)?(?:zh\/)?p\/([a-z0-9._-]+)\/"/gi;

export function extractBrowseSlugs(html) {
  const slugs = new Set();
  let m;
  const re = new RegExp(BROWSE_PLUGIN_LINK_RE.source, 'gi');
  while ((m = re.exec(html)) !== null) {
    if (m[1]) slugs.add(m[1].toLowerCase());
  }
  return slugs;
}

async function fetchText(url, attempts = 3) {
  let lastErr;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        headers: { 'user-agent': 'agy-market-site-health-check/1.0' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (i < attempts) await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
  throw new Error(`${url} — ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

export function checkLocalSiteDir(dirPath, opts = {}) {
  const root = path.resolve(dirPath);
  const tolerance = Number(opts.tolerance ?? 0);
  const errors = [];

  const pluginsJsonPath = path.join(root, 'plugins.json');
  if (!fs.existsSync(pluginsJsonPath)) {
    return { ok: false, errors: [`Missing ${pluginsJsonPath}`], summary: null };
  }

  let catalog;
  try {
    catalog = JSON.parse(fs.readFileSync(pluginsJsonPath, 'utf8'));
  } catch (err) {
    return { ok: false, errors: [`Invalid JSON in plugins.json: ${err.message}`], summary: null };
  }

  const plugins = Array.isArray(catalog.plugins) ? catalog.plugins : [];
  if (plugins.length === 0) {
    errors.push('plugins.json lists 0 plugins');
  }

  const expectedSlugs = new Set(plugins.map(slugOf));

  // Verify EN and ZH browse pages
  const enBrowsePath = path.join(root, 'browse', 'index.html');
  const zhBrowsePath = path.join(root, 'zh', 'browse', 'index.html');
  let enBrowseCount = 0;
  let zhBrowseCount = 0;

  if (!fs.existsSync(enBrowsePath)) {
    errors.push('Missing browse/index.html');
  } else {
    const slugs = extractBrowseSlugs(fs.readFileSync(enBrowsePath, 'utf8'));
    enBrowseCount = slugs.size;
    const gap = expectedSlugs.size - enBrowseCount;
    if (gap > tolerance) {
      errors.push(`/browse/ lists ${enBrowseCount} plugin pages vs ${expectedSlugs.size} in plugins.json (gap=${gap} > tolerance=${tolerance})`);
    }
  }

  if (!fs.existsSync(zhBrowsePath)) {
    errors.push('Missing zh/browse/index.html');
  } else {
    const slugs = extractBrowseSlugs(fs.readFileSync(zhBrowsePath, 'utf8'));
    zhBrowseCount = slugs.size;
    const gap = expectedSlugs.size - zhBrowseCount;
    if (gap > tolerance) {
      errors.push(`/zh/browse/ lists ${zhBrowseCount} plugin pages vs ${expectedSlugs.size} in plugins.json (gap=${gap} > tolerance=${tolerance})`);
    }
  }

  // Verify individual plugin pages exist in both EN and ZH
  let missingPages = 0;
  for (const slug of expectedSlugs) {
    if (!fs.existsSync(path.join(root, 'p', slug, 'index.html'))) {
      errors.push(`Missing EN plugin page: p/${slug}/index.html`);
      missingPages += 1;
    }
    if (!fs.existsSync(path.join(root, 'zh', 'p', slug, 'index.html'))) {
      errors.push(`Missing ZH plugin page: zh/p/${slug}/index.html`);
      missingPages += 1;
    }
  }

  // Verify bilingual guides & sitemap
  for (const rel of [
    'guides/index.html',
    'zh/guides/index.html',
    'guides/capabilities/index.html',
    'zh/guides/capabilities/index.html',
    'guides/troubleshooting/index.html',
    'zh/guides/troubleshooting/index.html',
    'guides/workflows/index.html',
    'zh/guides/workflows/index.html',
    'sitemap.xml',
  ]) {
    if (!fs.existsSync(path.join(root, rel))) {
      errors.push(`Missing expected storefront file: ${rel}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      catalogCount: expectedSlugs.size,
      enBrowseCount,
      zhBrowseCount,
      missingPages,
    },
  };
}

export async function checkLiveSite(liveOrigin, opts = {}) {
  const base = liveOrigin.replace(/\/+$/, '');
  const tolerance = Number(opts.tolerance ?? 5);
  const maxAgeHours = opts.maxAgeHours !== undefined ? Number(opts.maxAgeHours) : null;
  const errors = [];

  const catalogUrl = opts.catalogUrl || `${base}/plugins.json`;
  const catalogRaw = await fetchText(catalogUrl);
  const catalog = JSON.parse(catalogRaw);
  const plugins = Array.isArray(catalog.plugins) ? catalog.plugins : [];
  if (plugins.length === 0) errors.push(`Catalog ${catalogUrl} lists 0 plugins`);

  if (maxAgeHours !== null && Number.isFinite(maxAgeHours) && catalog.generatedAt) {
    const ageHours = (Date.now() - Date.parse(catalog.generatedAt)) / 3_600_000;
    if (!Number.isFinite(ageHours) || ageHours > maxAgeHours) {
      errors.push(`Catalog is stale (${ageHours.toFixed(1)}h > max ${maxAgeHours}h)`);
    }
  }

  const expectedSlugs = new Set(plugins.map(slugOf));
  const enBrowseHtml = await fetchText(`${base}/browse/`);
  const zhBrowseHtml = await fetchText(`${base}/zh/browse/`);
  const enBrowseSlugs = extractBrowseSlugs(enBrowseHtml);
  const zhBrowseSlugs = extractBrowseSlugs(zhBrowseHtml);

  const enGap = expectedSlugs.size - enBrowseSlugs.size;
  const zhGap = expectedSlugs.size - zhBrowseSlugs.size;
  if (enGap > tolerance) {
    errors.push(`Live /browse/ lists ${enBrowseSlugs.size} pages vs ${expectedSlugs.size} in plugins.json (gap=${enGap} > tolerance=${tolerance})`);
  }
  if (zhGap > tolerance) {
    errors.push(`Live /zh/browse/ lists ${zhBrowseSlugs.size} pages vs ${expectedSlugs.size} in plugins.json (gap=${zhGap} > tolerance=${tolerance})`);
  }

  // Spot-check guides index and first plugin page
  await fetchText(`${base}/guides/`);
  const firstSlug = [...expectedSlugs][0];
  if (firstSlug) {
    await fetchText(`${base}/p/${firstSlug}/`);
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      catalogCount: expectedSlugs.size,
      enBrowseCount: enBrowseSlugs.size,
      zhBrowseCount: zhBrowseSlugs.size,
      enGap,
      zhGap,
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = args.dir;
  const live = args.live;
  const tolerance = args.tolerance !== undefined ? Number(args.tolerance) : dir ? 0 : 5;
  const maxAgeHours = args['max-age-hours'] !== undefined ? Number(args['max-age-hours']) : undefined;

  if (!dir && !live) {
    console.error('Usage: node scripts/check-site-health.mjs (--dir <docs> | --live <url>) [--tolerance N] [--max-age-hours H]');
    process.exit(1);
  }

  try {
    const res = dir
      ? checkLocalSiteDir(dir, { tolerance })
      : await checkLiveSite(live, { tolerance, maxAgeHours, catalogUrl: args['catalog-url'] });

    console.log('[agy-market] Site health summary:', JSON.stringify(res.summary));
    if (!res.ok) {
      console.error('\nFAIL — storefront health check detected issues:');
      for (const e of res.errors) console.error(`  - ${e}`);
      process.exit(1);
    }
    console.log('OK — storefront /browse/, /zh/browse/, plugin pages, and guides match plugins.json.');
  } catch (err) {
    console.error('\nFAIL — storefront health check error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

const isEntrypoint =
  process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(path.resolve(__filename));

if (isEntrypoint) {
  void main();
}
