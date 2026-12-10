#!/usr/bin/env node
/**
 * Catalog data gate for agy-market (inspired by dsh-market's validate-registry.mjs).
 *
 * Zero-dependency validation of `data/catalog-snapshot.json`, `docs/plugins.json`,
 * or a live published catalog URL.
 *
 * Rules checked:
 *   E1  top-level schema, categories object, plugins array, and count === plugins.length
 *   E2  required non-empty strings (id, name, owner, url)
 *   E3  bilingual description with non-empty "zh" and "en"
 *   E4  npm is null/absent or a syntactically valid npm package name
 *   E5  stars & downloads are non-negative integers or null/absent
 *   E6  url is HTTPS; github (when present) is valid owner/repo
 *   E7  categories is a non-empty list of IDs present in top-level `categories`
 *   E8  addedAt (when present) is YYYY-MM-DD and not in the future
 *   E9  no duplicate plugin name, id, github slug, or npm package
 *   E10 optional freshness gate (--max-age-hours N) checks generatedAt recency
 *
 * Usage:
 *   node scripts/validate-catalog.mjs --file data/catalog-snapshot.json
 *   node scripts/validate-catalog.mjs --file docs/plugins.json
 *   node scripts/validate-catalog.mjs --url https://yawanaika.github.io/agy-market/plugins.json --max-age-hours 48
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const NPM_NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const GITHUB_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseFlag(argv, flag) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === flag && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
    if (argv[i].startsWith(`${flag}=`)) return argv[i].slice(flag.length + 1);
  }
  return undefined;
}

/**
 * Validate a parsed catalog JSON object.
 * @returns {{ ok: boolean, errors: string[], warnings: string[], count: number }}
 */
export function validateCatalog(doc, opts = {}) {
  const errors = [];
  const warnings = [];
  const now = opts.now ?? new Date();
  const maxAgeHours = opts.maxAgeHours != null ? Number(opts.maxAgeHours) : null;

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: ['E1: Catalog root must be a JSON object'], warnings, count: 0 };
  }

  if (doc.schema !== 'agy-market/catalog/v1') {
    warnings.push(`W1: Unexpected schema "${String(doc.schema ?? '')}" (expected "agy-market/catalog/v1")`);
  }

  if (!doc.categories || typeof doc.categories !== 'object' || Array.isArray(doc.categories)) {
    errors.push('E1: Top-level "categories" must be an object');
  }
  if (!Array.isArray(doc.plugins)) {
    errors.push('E1: Top-level "plugins" must be an array');
    return { ok: false, errors, warnings, count: 0 };
  }
  if (typeof doc.count === 'number' && doc.count !== doc.plugins.length) {
    errors.push(`E1: Top-level count (${doc.count}) does not match plugins.length (${doc.plugins.length})`);
  }
  if (doc.plugins.length === 0) {
    errors.push('E1: Catalog has 0 plugins');
  }

  if (maxAgeHours != null && Number.isFinite(maxAgeHours) && maxAgeHours > 0) {
    if (typeof doc.generatedAt !== 'string' || Number.isNaN(Date.parse(doc.generatedAt))) {
      errors.push('E10: Missing or invalid generatedAt timestamp for freshness check');
    } else {
      const ageHours = (now.getTime() - Date.parse(doc.generatedAt)) / 3_600_000;
      if (ageHours > maxAgeHours) {
        errors.push(`E10: Catalog is stale (${ageHours.toFixed(1)}h old, max allowed ${maxAgeHours}h)`);
      }
    }
  }

  const validCats = new Set(Object.keys(doc.categories ?? {}).map((k) => k.toLowerCase()));
  const seenNames = new Map();
  const seenIds = new Map();
  const seenGithub = new Map();
  const seenNpm = new Map();
  const maxDateMs = now.getTime() + 86_400_000; // allow 24h UTC/local skew

  doc.plugins.forEach((p, idx) => {
    const label = `plugins[${idx}] (${p?.name ?? p?.id ?? 'unknown'})`;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      errors.push(`E2: ${label} must be an object`);
      return;
    }

    for (const field of ['id', 'name', 'owner', 'url']) {
      if (typeof p[field] !== 'string' || p[field].trim() === '') {
        errors.push(`E2: ${label} missing required non-empty "${field}"`);
      }
    }

    // E3 bilingual description
    if (
      !p.description ||
      typeof p.description !== 'object' ||
      typeof p.description.zh !== 'string' ||
      p.description.zh.trim() === '' ||
      typeof p.description.en !== 'string' ||
      p.description.en.trim() === ''
    ) {
      errors.push(`E3: ${label} must have non-empty bilingual description.{zh,en}`);
    }

    // E4 npm syntax
    if (p.npm != null && (typeof p.npm !== 'string' || !NPM_NAME_RE.test(p.npm))) {
      errors.push(`E4: ${label} has invalid npm package name "${String(p.npm)}"`);
    }

    // E5 stars & downloads
    for (const metric of ['stars', 'downloads']) {
      if (p[metric] != null) {
        if (typeof p[metric] !== 'number' || !Number.isInteger(p[metric]) || p[metric] < 0) {
          errors.push(`E5: ${label} "${metric}" must be a non-negative integer or null`);
        }
      }
    }

    // E6 URL & github slug
    if (typeof p.url === 'string' && !/^https:\/\/.+/i.test(p.url)) {
      errors.push(`E6: ${label} url must use https:// ("${p.url}")`);
    }
    if (p.github != null && (typeof p.github !== 'string' || !GITHUB_SLUG_RE.test(p.github))) {
      errors.push(`E6: ${label} github must be "owner/repo" ("${String(p.github)}")`);
    }

    // E7 categories
    if (!Array.isArray(p.categories) || p.categories.length === 0) {
      errors.push(`E7: ${label} must have at least one category`);
    } else {
      for (const c of p.categories) {
        if (typeof c !== 'string' || !validCats.has(c.toLowerCase())) {
          errors.push(`E7: ${label} references undeclared category "${String(c)}"`);
        }
      }
    }

    // E8 addedAt
    if (p.addedAt != null) {
      if (typeof p.addedAt !== 'string' || !DATE_RE.test(p.addedAt)) {
        errors.push(`E8: ${label} addedAt must be YYYY-MM-DD ("${String(p.addedAt)}")`);
      } else if (Date.parse(`${p.addedAt}T00:00:00Z`) > maxDateMs) {
        errors.push(`E8: ${label} addedAt is in the future ("${p.addedAt}")`);
      }
    }

    // E9 duplicates
    const checkDup = (map, rawVal, kind) => {
      if (!rawVal || typeof rawVal !== 'string') return;
      const key = rawVal.toLowerCase();
      if (map.has(key)) {
        errors.push(`E9: Duplicate ${kind} "${rawVal}" at ${label} (already seen at ${map.get(key)})`);
      } else {
        map.set(key, label);
      }
    };
    checkDup(seenNames, p.name, 'name');
    checkDup(seenIds, p.id, 'id');
    checkDup(seenGithub, p.github, 'github');
    checkDup(seenNpm, p.npm, 'npm');
  });

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    count: doc.plugins.length,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const fileArg = parseFlag(argv, '--file');
  const urlArg = parseFlag(argv, '--url');
  const maxAgeArg = parseFlag(argv, '--max-age-hours');

  let rawDoc;
  let sourceLabel;

  if (urlArg) {
    sourceLabel = urlArg;
    const res = await fetch(urlArg, {
      headers: { 'User-Agent': 'agy-market-validator/1.0.0' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.error(`[validate-catalog] Failed to fetch ${urlArg}: HTTP ${res.status}`);
      process.exit(1);
    }
    rawDoc = await res.json();
  } else {
    const defaultSnapshot = path.join(ROOT, 'data', 'catalog-snapshot.json');
    const defaultDocs = path.join(ROOT, 'docs', 'plugins.json');
    const targetFile = path.resolve(
      fileArg ?? (fs.existsSync(defaultSnapshot) ? defaultSnapshot : defaultDocs),
    );
    sourceLabel = targetFile;
    if (!fs.existsSync(targetFile)) {
      console.error(`[validate-catalog] File not found: ${targetFile}`);
      process.exit(1);
    }
    rawDoc = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
  }

  const result = validateCatalog(rawDoc, {
    maxAgeHours: maxAgeArg ? Number(maxAgeArg) : null,
  });

  for (const w of result.warnings) {
    console.warn(`[validate-catalog] ${w}`);
  }
  if (!result.ok) {
    console.error(`[validate-catalog] FAILED (${result.errors.length} error(s)) on ${sourceLabel}:`);
    for (const e of result.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(`[validate-catalog] OK: ${result.count} plugins validated (${sourceLabel})`);
}

const isEntrypoint =
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(path.resolve(__filename));

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[validate-catalog] Error:', err);
    process.exit(1);
  });
}
