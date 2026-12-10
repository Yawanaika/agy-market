#!/usr/bin/env node
/**
 * Daily GitHub Plugin Sync for agy-market.
 *
 * Discovers and refreshes Google Antigravity (AGY) plugins from GitHub
 * (curated seeds + GitHub Repository Search + optional GitHub Code Search + optional npm discovery),
 * verifies each candidate against Antigravity plugin conventions (`plugin.json` / `mcp_config.json`),
 * enriches live metadata (stars, latest version, npm downloads, components, capabilities),
 * preserves curated bilingual descriptions & `addedAt` dates, and writes
 * `data/catalog-snapshot.json` in `agy-market/catalog/v1` format.
 *
 * Usage:
 *   node scripts/sync-github-plugins.mjs
 *   node scripts/sync-github-plugins.mjs --out data/catalog-snapshot.json
 *   node scripts/sync-github-plugins.mjs --dry-run
 *   node scripts/sync-github-plugins.mjs --no-search   # only refresh curated seeds
 *   node scripts/sync-github-plugins.mjs --no-npm      # skip npm discovery & download stats
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

const PLUGIN_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const NPM_NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const GITHUB_SLUG_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const BADGE_HOST_RE =
  /(?:img\.shields\.io|shields\.io|badgen\.net|badge\.fury\.io|codecov\.io|coveralls\.io|travis-ci\.org|circleci\.com|david-dm\.org|snyk\.io|komarev\.com|visitor-badge|api\.star-history\.com|github\.com\/[^/]+\/[^/]+\/actions\/workflows\/[^/]+\/badge\.svg)/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)(?:[?#].*)?$/i;

function extractScreenshotsFromMarkdown(markdown, githubSlug, branch = 'main', limit = 6) {
  if (!markdown || typeof markdown !== 'string') return [];
  const results = [];
  const seen = new Set();
  const resolveSrc = (raw) => {
    const src = String(raw || '').trim().replace(/^<|>$/g, '');
    if (!src || src.startsWith('data:') || src.startsWith('#')) return null;
    if (/^https:\/\//i.test(src)) {
      const blob = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([^/]+)\/(.+)$/i.exec(src);
      return blob ? `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}` : src;
    }
    if (/^http:\/\//i.test(src)) return null;
    const cleaned = src.replace(/^\.\//, '').replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..')) return null;
    return `https://raw.githubusercontent.com/${githubSlug}/${encodeURIComponent(branch)}/${cleaned}`;
  };
  const push = (raw, alt = '') => {
    if (results.length >= limit) return;
    const url = resolveSrc(raw);
    if (!url || seen.has(url)) return;
    if (BADGE_HOST_RE.test(url) || /badge|shield|license|coverage|stars|downloads/i.test(alt)) return;
    const isGhAttach = /^https:\/\/(?:github\.com\/user-attachments\/assets\/|user-images\.githubusercontent\.com\/)/i.test(url);
    if (!isGhAttach && !IMAGE_EXT_RE.test(url)) return;
    seen.add(url);
    results.push(url);
  };
  let m;
  const mdRe = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  while ((m = mdRe.exec(markdown)) !== null) push(m[2], m[1]);
  const htmlRe = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  while ((m = htmlRe.exec(markdown)) !== null) {
    const widthMatch = /\bwidth=["']?(\d+)/i.exec(m[0]);
    if (widthMatch && Number(widthMatch[1]) > 0 && Number(widthMatch[1]) < 160) continue;
    const altMatch = /\balt=["']([^"']*)["']/i.exec(m[0]);
    push(m[1], altMatch?.[1] ?? '');
  }
  return results;
}

const DEFAULT_SEARCH_QUERIES = [
  'topic:antigravity-plugin',
  'topic:antigravity-plugins',
  'topic:agy-plugin',
  'topic:google-antigravity',
  'topic:agy',
  'agy- in:name',
  'antigravity- in:name',
  '"antigravity" "plugin.json" in:readme,description',
  '"agy" "plugin.json" in:readme,description',
];

const DEFAULT_CODE_SEARCH_QUERIES = [
  'filename:plugin.json "antigravity"',
  'filename:plugin.json "agy"',
];

const ICON_EXT_RE = /\.(?:svg|png|jpe?g|webp|gif|avif|ico)(?:[?#].*)?$/i;

export function resolvePluginIcon({
  pluginJson,
  pluginDir = '',
  githubSlug,
  branch = 'main',
  rootNames = [],
  repo = null,
  curated = null,
  seedOverride = null,
  previous = null,
}) {
  const resolveRaw = (raw) => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim().replace(/^<|>$/g, '');
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('#')) return null;
    if (/^https:\/\//i.test(trimmed)) {
      const blob = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([^/]+)\/(.+)$/i.exec(trimmed);
      if (blob) return `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}`;
      return trimmed;
    }
    if (/^http:\/\//i.test(trimmed)) return null;
    const cleaned = trimmed.replace(/^\.\//, '').replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..') || !ICON_EXT_RE.test(cleaned)) return null;
    const fullRel = pluginDir ? `${pluginDir.replace(/\/+$/, '')}/${cleaned}` : cleaned;
    return `https://raw.githubusercontent.com/${githubSlug}/${encodeURIComponent(branch)}/${fullRel}`;
  };

  // 1. Explicit logo/icon from plugin.json
  const fromManifest = resolveRaw(pluginJson?.logo) || resolveRaw(pluginJson?.icon);
  if (fromManifest) return fromManifest;

  // 2. Curated / seed override icon
  const fromCurated = resolveRaw(curated?.icon) || resolveRaw(seedOverride?.icon);
  if (fromCurated) return fromCurated;

  // 3. Root-level logo/icon file discovered via repo contents
  const rootLogo = (rootNames || []).find((n) => /^(?:logo|icon)\.(?:svg|png|webp|jpe?g|ico)$/i.test(String(n)));
  if (rootLogo) {
    return `https://raw.githubusercontent.com/${githubSlug}/${encodeURIComponent(branch)}/${rootLogo}`;
  }

  // 4. Preserved previous icon
  const fromPrev = resolveRaw(previous?.icon);
  if (fromPrev) return fromPrev;

  // 5. Fallback to GitHub owner avatar (always HTTPS)
  const avatar = typeof repo?.owner?.avatar_url === 'string' ? repo.owner.avatar_url.trim() : '';
  if (/^https:\/\//i.test(avatar)) {
    return avatar.includes('?') ? `${avatar}&s=96` : `${avatar}?s=96`;
  }
  return null;
}

const SYNCED_SOURCE_LABEL = {
  zh: 'GitHub 每日同步目录',
  en: 'GitHub Daily Synced Catalog',
};

function parseFlag(argv, flag) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === flag && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
    if (argv[i].startsWith(`${flag}=`)) return argv[i].slice(flag.length + 1);
  }
  return undefined;
}

/**
 * Strip `//`, `/* ... * /` comments and trailing commas from JSONC while preserving strings.
 */
export function stripJsonComments(input) {
  let out = '';
  let inStr = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inStr) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, '$1');
}

export function parseJsonc(text) {
  try {
    return JSON.parse(stripJsonComments(text));
  } catch {
    return null;
  }
}

export function extractGithubSlug(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const direct = GITHUB_SLUG_RE.exec(trimmed.replace(/\.git$/i, ''));
  if (direct) return `${direct[1]}/${direct[2]}`;
  const urlMatch =
    /^(?:git\+)?(?:https?:\/\/|ssh:\/\/git@|git@)github\.com[/:]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?:[#/?].*)?$/i.exec(
      trimmed,
    );
  return urlMatch ? urlMatch[1] : null;
}

export function guessCategories(keywords = [], desc = '', validCategoryIds = null) {
  const hay = `${keywords.join(' ')} ${desc}`.toLowerCase();
  const cats = [];
  const push = (id) => {
    if (validCategoryIds && !validCategoryIds.has(id)) return;
    if (!cats.includes(id)) cats.push(id);
  };
  if (/\b(sql|mysql|postgres|postgresql|sqlite|redis|mongo|mongodb|database|dbtool)\b/.test(hay)) push('database');
  if (/\b(ssh|sftp|terminal|docker|k8s|kubernetes|devops|server|tunnel|linux)\b/.test(hay)) push('devops');
  if (/\b(memory|context|history|blackboard|rag|archive|fts5)\b/.test(hay)) push('memory');
  if (/\b(cloud|cloudflare|aws|vercel|netlify|deploy|worker|workers)\b/.test(hay)) push('cloud');
  if (/\b(market|marketplace|plugin-manager|catalog)\b/.test(hay)) push('marketplace');
  if (/\b(security|audit|guard|auth|scan|secret)\b/.test(hay)) push('security');
  if (/\b(test|qa|vitest|playwright|lint|e2e)\b/.test(hay)) push('testing');
  if (/\b(ui|theme|dashboard|console|mcp-app|panel|webview)\b/.test(hay)) push('ui');
  if (/\b(fast|speed|latency|batch|productivity|workflow|powertools)\b/.test(hay)) push('productivity');
  if (cats.length === 0) push('utility');
  return cats;
}

function normalizeVersion(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^v(?=\d)/i, '');
  return cleaned || null;
}

function dedupeStrings(items) {
  const out = [];
  const seen = new Set();
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * Match any of the core ecosystem keywords: `agy`, `agy-`, `antigravity`, `antigravity-`.
 */
const AGY_KEYWORD_RE = /(?:^|[^a-z0-9])(agy(?:-[a-z0-9]*)?|antigravity(?:-[a-z0-9]*)?)(?:$|[^a-z0-9])/i;

export function hasAgyKeywordSignal({ repo, pluginJson, packageJson }) {
  const topics = Array.isArray(repo?.topics) ? repo.topics.map((t) => String(t).toLowerCase()) : [];
  const pkgKeywords = Array.isArray(packageJson?.keywords)
    ? packageJson.keywords.map((k) => String(k).toLowerCase())
    : [];
  const pluginKeywords = Array.isArray(pluginJson?.keywords)
    ? pluginJson.keywords.map((k) => String(k).toLowerCase())
    : [];
  const allTags = new Set([...topics, ...pkgKeywords, ...pluginKeywords]);

  for (const tag of allTags) {
    if (
      tag === 'agy' ||
      tag === 'antigravity' ||
      tag.startsWith('agy-') ||
      tag.startsWith('antigravity-') ||
      tag === 'google-antigravity'
    ) {
      return true;
    }
  }

  const hay = [
    repo?.name,
    repo?.full_name,
    repo?.description,
    pluginJson?.name,
    pluginJson?.displayName,
    pluginJson?.description,
    packageJson?.name,
    packageJson?.description,
  ]
    .filter(Boolean)
    .join(' ');

  return AGY_KEYWORD_RE.test(hay);
}

/**
 * Determine whether a discovered (non-seed) GitHub repo looks like a genuine
 * Google Antigravity (AGY) plugin rather than an unrelated project that happens
 * to contain a `plugin.json` (e.g. Figma, Obsidian, Godot, WordPress, Vite) or
 * a pure awesome-list repository.
 */
export function isLikelyAntigravityPlugin({ repo, pluginJson, packageJson, mcpConfig, rootNames, hasReadme = false }) {
  const topics = Array.isArray(repo?.topics) ? repo.topics.map((t) => String(t).toLowerCase()) : [];
  const pkgKeywords = Array.isArray(packageJson?.keywords)
    ? packageJson.keywords.map((k) => String(k).toLowerCase())
    : [];

  const allTags = new Set([...topics, ...pkgKeywords]);
  const hasExplicitPluginTopic =
    allTags.has('antigravity-plugin') ||
    allTags.has('antigravity-plugins') ||
    allTags.has('agy-plugin') ||
    allTags.has('agy-plugins');

  const hasKeyword = hasAgyKeywordSignal({ repo, pluginJson, packageJson });

  const hasPluginJson = Boolean(pluginJson && typeof pluginJson === 'object' && !Array.isArray(pluginJson));
  const hasValidPluginName =
    hasPluginJson && typeof pluginJson.name === 'string' && PLUGIN_NAME_RE.test(pluginJson.name.trim());
  const hasMcpConfig = Boolean(mcpConfig && typeof mcpConfig === 'object' && mcpConfig.mcpServers);
  const rootSet = new Set((rootNames || []).map((n) => String(n).toLowerCase()));
  const hasAgyFolders =
    rootSet.has('skills') ||
    rootSet.has('rules') ||
    rootSet.has('hooks') ||
    rootSet.has('agents') ||
    rootSet.has('sidecars');

  // Reject clear non-AGY plugin manifests (e.g. Figma / WordPress / Minecraft / Obsidian)
  if (hasPluginJson && !hasMcpConfig && !hasExplicitPluginTopic) {
    if (
      'editorType' in pluginJson ||
      'networkAccess' in pluginJson ||
      'minAppVersion' in pluginJson ||
      'godot_version' in pluginJson
    ) {
      return false;
    }
  }

  // Reject pure awesome-list aggregators unless they actually ship a plugin manifest or MCP config
  const repoShortName = String(repo?.name || '').toLowerCase();
  const isAwesomeList =
    repoShortName.startsWith('awesome-') ||
    allTags.has('awesome-list') ||
    allTags.has('awesome-lists');
  if (isAwesomeList && !hasValidPluginName && !hasMcpConfig) {
    return false;
  }

  // Must match at least one AGY keyword (`agy`, `agy-`, `antigravity`, `antigravity-`)
  if (!hasKeyword) {
    return false;
  }

  // Accept if it has a valid plugin.json, mcp_config.json, AGY folder layout,
  // or carries an explicit antigravity-plugin / agy-plugin topic with real repo content.
  if (hasValidPluginName || hasMcpConfig || hasAgyFolders) {
    return true;
  }
  if (hasExplicitPluginTopic && (Boolean(packageJson) || hasReadme || Boolean(repo?.description))) {
    return true;
  }

  return false;
}

function createGithubClient({ fetchImpl, token, timeoutMs = 15_000 }) {
  const headersBase = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agy-market-sync/1.0.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headersBase.Authorization = `Bearer ${token}`;
  }

  const stats = {
    apiRequests: 0,
    rateLimited: false,
    searchRateLimited: false,
    coreRemaining: null,
    errors: [],
  };

  async function request(url, { acceptRaw = false, isGithubApi = true, reqTimeoutMs } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), reqTimeoutMs ?? (isGithubApi ? timeoutMs : 6_000));
    const headers = isGithubApi
      ? { ...headersBase, ...(acceptRaw ? { Accept: 'application/vnd.github.raw+json' } : {}) }
      : { 'User-Agent': 'agy-market-sync/1.0.0' };
    if (isGithubApi) stats.apiRequests += 1;

    try {
      const res = await fetchImpl(url, { headers, signal: controller.signal });
      const remainingRaw = res.headers?.get?.('x-ratelimit-remaining');
      const resource = res.headers?.get?.('x-ratelimit-resource') || '';
      const remaining = remainingRaw != null && remainingRaw !== '' ? Number(remainingRaw) : null;
      if (isGithubApi && Number.isFinite(remaining)) {
        if (resource === 'search' || url.includes('/search/')) {
          if (remaining === 0) stats.searchRateLimited = true;
        } else {
          stats.coreRemaining = remaining;
          if (remaining === 0) stats.rateLimited = true;
        }
      }
      if (res.status === 403 && remaining === 0) {
        if (url.includes('/search/')) stats.searchRateLimited = true;
        else stats.rateLimited = true;
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getJson(url, opts = {}) {
    let res;
    try {
      res = await request(url, opts);
    } catch (err) {
      stats.errors.push(`network(${url}): ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, status: 0, data: null };
    }
    if (res.status === 404) return { ok: false, status: 404, data: null };
    if (!res.ok) return { ok: false, status: res.status, data: null };
    try {
      const data = await res.json();
      return { ok: true, status: res.status, data };
    } catch {
      return { ok: false, status: res.status, data: null };
    }
  }

  async function getRawFile(slug, branch, filePath) {
    const url = `https://raw.githubusercontent.com/${slug}/${encodeURIComponent(branch)}/${filePath}`;
    try {
      const res = await request(url, { isGithubApi: false });
      if (!res.ok) return null;
      const text = await res.text();
      const trimmed = text.trimStart().slice(0, 80).toLowerCase();
      if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html')) return null;
      return text;
    } catch {
      return null;
    }
  }

  return { getJson, getRawFile, stats };
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

function inferCapabilities({ pluginJson, packageJson, mcpConfig, rootNames, existingCaps }) {
  const caps = new Set(Array.isArray(existingCaps) ? existingCaps : []);
  const rootSet = new Set((rootNames || []).map((n) => String(n).toLowerCase()));
  const deps = {
    ...(packageJson?.dependencies ?? {}),
    ...(packageJson?.devDependencies ?? {}),
  };
  const depNames = Object.keys(deps);

  if (mcpConfig?.mcpServers && Object.keys(mcpConfig.mcpServers).length > 0) {
    caps.add('mcp-server');
  }
  if (
    depNames.includes('@modelcontextprotocol/ext-apps') ||
    (Array.isArray(packageJson?.keywords) && packageJson.keywords.some((k) => /mcp-app/i.test(String(k))))
  ) {
    caps.add('mcp-app');
  }
  if (rootSet.has('hooks') || pluginJson?.hooks) {
    caps.add('hooks');
  }
  if (depNames.some((d) => /^(axios|undici|node-fetch|got|ssh2|mysql2|pg|mongodb|ioredis)$/.test(d))) {
    caps.add('network');
  }
  return caps.size > 0 ? [...caps] : undefined;
}

function inferComponents({ pluginJson, mcpConfig, rootEntries, existingComponents, hasMcpApp }) {
  const rootNames = (rootEntries || []).map((e) => e.name);
  const rootSet = new Set(rootNames.map((n) => n.toLowerCase()));
  const mcpServers =
    mcpConfig?.mcpServers && typeof mcpConfig.mcpServers === 'object'
      ? Object.keys(mcpConfig.mcpServers)
      : existingComponents?.mcpServers ?? [];

  const components = {
    ...(existingComponents ?? {}),
    ...(mcpServers.length > 0 ? { mcpServers } : {}),
    ...(rootSet.has('hooks') || pluginJson?.hooks ? { hooks: true } : {}),
    ...(pluginJson?.logo || rootSet.has('assets') ? { hasLogo: true } : {}),
    ...(hasMcpApp ? { hasMcpApp: true } : {}),
  };

  if (!components.rules && rootSet.has('rules')) {
    components.rules = ['rules/AGENTS.md'];
  }
  if (!components.skills && rootSet.has('skills')) {
    components.skills = [pluginJson?.name || 'skill'];
  }
  if (!components.agents && rootSet.has('agents')) {
    components.agents = ['agents'];
  }

  return Object.keys(components).length > 0 ? components : undefined;
}

async function fetchNpmDownloads(fetchImpl, pkgName) {
  if (!pkgName || !NPM_NAME_RE.test(pkgName)) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetchImpl(
        `https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(pkgName)}`,
        { headers: { 'User-Agent': 'agy-market-sync/1.0.0' }, signal: controller.signal },
      );
      if (!res.ok) return null;
      const data = await res.json();
      return typeof data?.downloads === 'number' && Number.isFinite(data.downloads) ? data.downloads : null;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

async function verifyNpmPackageExists(fetchImpl, pkgName) {
  if (!pkgName || !NPM_NAME_RE.test(pkgName)) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetchImpl(
        `https://registry.npmjs.org/${encodeURIComponent(pkgName)}/latest`,
        { headers: { 'User-Agent': 'agy-market-sync/1.0.0' }, signal: controller.signal },
      );
      if (!res.ok) return null;
      const data = await res.json();
      return typeof data?.version === 'string' ? { name: pkgName, version: data.version } : null;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

async function discoverFromNpm(fetchImpl) {
  const slugs = new Set();
  const queries = ['keywords:agy-plugin', 'keywords:antigravity-plugin'];
  for (const q of queries) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetchImpl(
          `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=50`,
          { headers: { 'User-Agent': 'agy-market-sync/1.0.0' }, signal: controller.signal },
        );
        if (!res.ok) continue;
        const data = await res.json();
        for (const obj of data?.objects ?? []) {
          const repoUrl = obj?.package?.links?.repository ?? obj?.package?.links?.homepage;
          const slug = extractGithubSlug(repoUrl);
          if (slug) slugs.add(slug);
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // best effort
    }
  }
  return [...slugs];
}

/**
 * Main sync routine. Injectable dependencies make it 100% unit-testable offline.
 */
export async function syncGithubPlugins(opts = {}) {
  const rootDir = path.resolve(opts.rootDir ?? DEFAULT_ROOT);
  const outPath = path.resolve(opts.outPath ?? path.join(rootDir, 'data', 'catalog-snapshot.json'));
  const seedsPath = path.resolve(opts.seedsPath ?? path.join(rootDir, 'data', 'curated-seeds.json'));
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const token = opts.token ?? process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '';
  const now = opts.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const dryRun = Boolean(opts.dryRun);
  const enableSearch = opts.enableSearch !== false;
  const enableCodeSearch = opts.enableCodeSearch !== false && Boolean(token);
  const enableNpm = opts.enableNpm !== false;
  const maxRepos = Number(opts.maxRepos ?? 1500);
  const maxEnrichApiRepos = Number(opts.maxEnrichApiRepos ?? 120);
  const maxReadmeSnapshotEntries = Number(opts.maxReadmeSnapshotEntries ?? 150);
  const concurrency = Number(opts.concurrency ?? 24);
  const logger = opts.logger ?? console;

  // 1. Load builtin catalog & categories
  let builtinCatalog = opts.builtinCatalog;
  let builtinCategories = opts.builtinCategories;
  if (!builtinCatalog || !builtinCategories) {
    const builtinModPath = path.join(rootDir, 'dist', 'catalog', 'builtin.js');
    if (!fs.existsSync(builtinModPath)) {
      throw new Error('dist/catalog/builtin.js not found — run `npm run build:server` first.');
    }
    const mod = await import(pathToFileURL(builtinModPath).href);
    builtinCatalog = builtinCatalog ?? mod.BUILTIN_CATALOG;
    builtinCategories = builtinCategories ?? mod.BUILTIN_CATEGORIES;
  }

  const categories = { ...builtinCategories };
  const validCategoryIds = new Set(Object.keys(categories));

  // 2. Load curated seeds & blocklist
  let seedsDoc = { seeds: [], excludedRepos: [], searchQueries: DEFAULT_SEARCH_QUERIES, codeSearchQueries: DEFAULT_CODE_SEARCH_QUERIES };
  if (fs.existsSync(seedsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(seedsPath, 'utf8'));
      seedsDoc = {
        seeds: Array.isArray(parsed.seeds) ? parsed.seeds : [],
        excludedRepos: Array.isArray(parsed.excludedRepos) ? parsed.excludedRepos : [],
        searchQueries:
          Array.isArray(parsed.searchQueries) && parsed.searchQueries.length > 0
            ? parsed.searchQueries
            : DEFAULT_SEARCH_QUERIES,
        codeSearchQueries:
          Array.isArray(parsed.codeSearchQueries) && parsed.codeSearchQueries.length > 0
            ? parsed.codeSearchQueries
            : DEFAULT_CODE_SEARCH_QUERIES,
      };
    } catch (err) {
      logger.warn?.(`[sync] Ignoring malformed ${seedsPath}: ${err.message}`);
    }
  }

  const excludedSet = new Set(
    seedsDoc.excludedRepos.map((r) => extractGithubSlug(r)?.toLowerCase()).filter(Boolean),
  );

  // 3. Load previous snapshot for incremental preservation (addedAt, curated fallbacks, rate-limit resilience)
  const previousByGithub = new Map();
  const previousByName = new Map();
  if (fs.existsSync(outPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      if (Array.isArray(prev?.plugins)) {
        for (const p of prev.plugins) {
          if (p?.github) previousByGithub.set(String(p.github).toLowerCase(), p);
          if (p?.name) previousByName.set(String(p.name).toLowerCase(), p);
        }
      }
    } catch {
      // ignore invalid previous snapshot
    }
  }

  // Index curated entries by GitHub slug & name
  const builtinByGithub = new Map();
  for (const p of builtinCatalog) {
    const slug = extractGithubSlug(p.github || p.url);
    if (slug) builtinByGithub.set(slug.toLowerCase(), p);
  }

  const seedOverrideByGithub = new Map();
  for (const s of seedsDoc.seeds) {
    const slug = extractGithubSlug(s.github || s.url);
    if (!slug) continue;
    seedOverrideByGithub.set(slug.toLowerCase(), s);
  }

  const PLUGIN_TOPIC_SET = new Set([
    'antigravity-plugin',
    'antigravity-plugins',
    'agy-plugin',
    'agy-plugins',
  ]);
  const repoHasPluginTopic = (repoData) =>
    Array.isArray(repoData?.topics) &&
    repoData.topics.some((t) => PLUGIN_TOPIC_SET.has(String(t).toLowerCase()));

  // Candidate map: lower(owner/repo) -> { slug, isSeed, hasPluginTopic, isHighSignal, repoData? }
  const candidates = new Map();
  const addCandidate = (
    rawSlug,
    { isSeed = false, hasPluginTopic = false, isHighSignal = false, repoData = null } = {},
  ) => {
    const slug = extractGithubSlug(rawSlug);
    if (!slug) return;
    const key = slug.toLowerCase();
    if (excludedSet.has(key)) return;
    const topicHit = hasPluginTopic || repoHasPluginTopic(repoData);
    const existing = candidates.get(key);
    if (existing) {
      existing.isSeed = existing.isSeed || isSeed;
      existing.hasPluginTopic = existing.hasPluginTopic || topicHit;
      existing.isHighSignal = existing.isHighSignal || isHighSignal;
      if (repoData && !existing.repoData) existing.repoData = repoData;
    } else {
      candidates.set(key, { slug, isSeed, hasPluginTopic: topicHit, isHighSignal, repoData });
    }
  };

  for (const p of builtinCatalog) {
    addCandidate(p.github || p.url, { isSeed: true });
  }
  for (const s of seedsDoc.seeds) {
    addCandidate(s.github || s.url, { isSeed: true });
  }
  // Keep previously discovered community plugins in candidate refresh set
  for (const [key, prev] of previousByGithub.entries()) {
    if (!excludedSet.has(key)) {
      const prevKeywords = Array.isArray(prev.keywords) ? prev.keywords.map((k) => String(k).toLowerCase()) : [];
      addCandidate(prev.github, {
        isSeed: builtinByGithub.has(key) || seedOverrideByGithub.has(key),
        hasPluginTopic: prevKeywords.some((k) => PLUGIN_TOPIC_SET.has(k)),
        isHighSignal: true,
      });
    }
  }

  const gh = createGithubClient({ fetchImpl, token });
  const discoveryCounts = {
    seeds: candidates.size,
    repoSearch: 0,
    codeSearch: 0,
    npm: 0,
  };

  // 4. Paginated GitHub Repository Search discovery
  // Explicit plugin topics (`topic:antigravity-plugin` / `agy-plugin`) fetch up to 10 pages (1,000 repos each);
  // broader ecosystem / name queries stay capped to keep total Search API calls under GitHub's 30 req/min limit.
  if (enableSearch) {
    const perPage = 100;
    for (const q of seedsDoc.searchQueries) {
      if (gh.stats.rateLimited || gh.stats.searchRateLimited) break;
      const trimmedQ = q.trim().toLowerCase();
      const isExplicitPluginTopicQuery =
        trimmedQ === 'topic:antigravity-plugin' ||
        trimmedQ === 'topic:antigravity-plugins' ||
        trimmedQ === 'topic:agy-plugin' ||
        trimmedQ === 'topic:agy-plugins';
      const isBroadTopicQuery = !isExplicitPluginTopicQuery && trimmedQ.startsWith('topic:');
      const maxPages = isExplicitPluginTopicQuery ? 10 : isBroadTopicQuery ? 3 : 2;
      for (let page = 1; page <= maxPages; page += 1) {
        if (gh.stats.rateLimited || gh.stats.searchRateLimited) break;
        const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perPage}&page=${page}`;
        const res = await gh.getJson(url);
        if (!res.ok || !Array.isArray(res.data?.items)) {
          if (res.status === 403 || res.status === 429) {
            gh.stats.searchRateLimited = true;
          }
          gh.stats.errors.push(`repo-search(${q}, p${page}): HTTP ${res.status}`);
          break;
        }
        const items = res.data.items;
        for (const repo of items) {
          if (!repo?.full_name) continue;
          const key = repo.full_name.toLowerCase();
          const isSeed = builtinByGithub.has(key) || seedOverrideByGithub.has(key);
          if (!isSeed && (repo.archived || repo.disabled || repo.fork)) continue;
          if (!candidates.has(key)) discoveryCounts.repoSearch += 1;
          addCandidate(repo.full_name, {
            isSeed,
            hasPluginTopic: isExplicitPluginTopicQuery,
            repoData: repo,
          });
        }
        const totalCount = Number(res.data?.total_count ?? 0);
        if (items.length < perPage || (totalCount > 0 && page * perPage >= Math.min(totalCount, 1000))) {
          break;
        }
      }
    }
  }

  // 5. GitHub Code Search discovery (requires token)
  if (enableSearch && enableCodeSearch && !gh.stats.rateLimited && !gh.stats.searchRateLimited) {
    for (const q of seedsDoc.codeSearchQueries) {
      if (gh.stats.rateLimited || gh.stats.searchRateLimited) break;
      const url = `https://api.github.com/search/code?q=${encodeURIComponent(q)}&per_page=100`;
      const res = await gh.getJson(url);
      if (!res.ok || !Array.isArray(res.data?.items)) {
        if (res.status === 403 || res.status === 429) {
          gh.stats.searchRateLimited = true;
        }
        gh.stats.errors.push(`code-search(${q}): HTTP ${res.status}`);
        continue;
      }
      for (const item of res.data.items) {
        const fullName = item?.repository?.full_name;
        if (!fullName) continue;
        const key = fullName.toLowerCase();
        if (!candidates.has(key)) discoveryCounts.codeSearch += 1;
        addCandidate(fullName, {
          isSeed: builtinByGithub.has(key) || seedOverrideByGithub.has(key),
          isHighSignal: true,
        });
      }
    }
  }

  // 6. Optional npm discovery (maps npm packages back to their GitHub repos)
  if (enableSearch && enableNpm) {
    const npmSlugs = await discoverFromNpm(fetchImpl);
    for (const slug of npmSlugs) {
      const key = slug.toLowerCase();
      if (!candidates.has(key)) discoveryCounts.npm += 1;
      addCandidate(slug, {
        isSeed: builtinByGithub.has(key) || seedOverrideByGithub.has(key),
        isHighSignal: true,
      });
    }
  }

  // Tiered candidate priority:
  //   Tier 4: curated seeds / built-in catalog
  //   Tier 3: explicit plugin-topic repos (`antigravity-plugin` / `agy-plugin`, including 0-star niche plugins)
  //   Tier 2: high-signal repos (Code Search `plugin.json`, npm `agy-plugin`, or previously synced plugins)
  //   Tier 1: broad ecosystem / name-prefix search matches
  const candidateTier = (c) => (c.isSeed ? 4 : c.hasPluginTopic ? 3 : c.isHighSignal ? 2 : 1);
  const candidateList = [...candidates.values()]
    .sort((a, b) => {
      const tierDiff = candidateTier(b) - candidateTier(a);
      if (tierDiff !== 0) return tierDiff;
      const aStars = Number(a.repoData?.stargazers_count ?? previousByGithub.get(a.slug.toLowerCase())?.stars ?? -1);
      const bStars = Number(b.repoData?.stargazers_count ?? previousByGithub.get(b.slug.toLowerCase())?.stars ?? -1);
      return bStars - aStars;
    })
    .slice(0, maxRepos);

  logger.log?.(
    `[agy-market] Inspecting ${candidateList.length} candidates (total discovered=${candidates.size}, repoSearch=${discoveryCounts.repoSearch}, codeSearch=${discoveryCounts.codeSearch}, npm=${discoveryCounts.npm})...`,
  );

  // 7. Inspect and verify each candidate repository
  let verifiedCount = 0;
  let skippedNonPlugin = 0;
  let preservedFallback = 0;
  const readmesMap = {};
  const updatesMap = {};

  const processed = await runPool(candidateList, concurrency, async (cand, candIdx) => {
    const key = cand.slug.toLowerCase();
    const curated = builtinByGithub.get(key) ?? null;
    const seedOverride = seedOverrideByGithub.get(key) ?? null;
    const previous = previousByGithub.get(key) ?? (curated ? previousByName.get(curated.name.toLowerCase()) : null) ?? null;
    const canSpendOptionalApi =
      !gh.stats.rateLimited &&
      (cand.isSeed || candIdx < maxEnrichApiRepos) &&
      (gh.stats.coreRemaining === null || gh.stats.coreRemaining > 120);

    // Fetch repo metadata if we don't have it yet
    let repo = cand.repoData;
    if (!repo && !gh.stats.rateLimited) {
      const res = await gh.getJson(`https://api.github.com/repos/${cand.slug}`);
      if (res.ok && res.data) {
        repo = res.data;
      } else if (res.status === 404 && !cand.isSeed) {
        return null; // Deleted/private community repo
      } else {
        // Transient error or rate limit -> preserve curated or previous entry
        const fallback = curated ? structuredClone(curated) : previous ? structuredClone(previous) : null;
        if (fallback) {
          preservedFallback += 1;
          return fallback;
        }
        return null;
      }
    }

    if (!repo) {
      const fallback = curated ? structuredClone(curated) : previous ? structuredClone(previous) : null;
      if (fallback) {
        preservedFallback += 1;
        return fallback;
      }
      return null;
    }

    if (!cand.isSeed && (repo.archived || repo.disabled || repo.fork)) {
      skippedNonPlugin += 1;
      return null;
    }

    const branch = repo.default_branch || 'main';
    const fullSlug = repo.full_name || cand.slug;
    const shouldFetchReadme = cand.isSeed || candIdx < maxReadmeSnapshotEntries;
    const [pluginJsonRawRoot, packageJsonRaw, mcpConfigRaw, readmeEnRaw, readmeZhRaw, rootDirRes] = await Promise.all([
      gh.getRawFile(fullSlug, branch, 'plugin.json'),
      gh.getRawFile(fullSlug, branch, 'package.json'),
      gh.getRawFile(fullSlug, branch, 'mcp_config.json'),
      shouldFetchReadme ? gh.getRawFile(fullSlug, branch, 'README.md') : Promise.resolve(null),
      shouldFetchReadme
        ? gh.getRawFile(fullSlug, branch, 'README.zh.md').then((t) => t || gh.getRawFile(fullSlug, branch, 'README.zh-CN.md'))
        : Promise.resolve(null),
      canSpendOptionalApi
        ? gh.getJson(`https://api.github.com/repos/${fullSlug}/contents`)
        : Promise.resolve({ ok: false, data: null }),
    ]);

    let pluginJsonRaw = pluginJsonRawRoot;
    let pluginDir = '';
    if (!pluginJsonRaw && repo.name && (cand.isSeed || candIdx < 200 || (repo.stargazers_count ?? 0) >= 3)) {
      const subName = String(repo.name).trim();
      const [subRaw, dotRaw] = await Promise.all([
        gh.getRawFile(fullSlug, branch, `${subName}/plugin.json`),
        gh.getRawFile(fullSlug, branch, '.antigravity/plugin.json'),
      ]);
      if (subRaw) {
        pluginJsonRaw = subRaw;
        pluginDir = subName;
      } else if (dotRaw) {
        pluginJsonRaw = dotRaw;
        pluginDir = '.antigravity';
      }
    }

    const pluginJson = pluginJsonRaw ? parseJsonc(pluginJsonRaw) : null;
    const packageJson = packageJsonRaw ? parseJsonc(packageJsonRaw) : null;
    const mcpConfig = mcpConfigRaw ? parseJsonc(mcpConfigRaw) : null;
    const rootEntries = rootDirRes.ok && Array.isArray(rootDirRes.data) ? rootDirRes.data : [];
    const rootNames = rootEntries.map((e) => e.name);

    if (
      !cand.isSeed &&
      !isLikelyAntigravityPlugin({
        repo,
        pluginJson,
        packageJson,
        mcpConfig,
        rootNames,
        hasReadme: Boolean(readmeEnRaw || readmeZhRaw),
      })
    ) {
      skippedNonPlugin += 1;
      return null;
    }

    // Build normalized CatalogPlugin record
    const rawName =
      curated?.name ||
      seedOverride?.name ||
      (typeof pluginJson?.name === 'string' && PLUGIN_NAME_RE.test(pluginJson.name.trim())
        ? pluginJson.name.trim().toLowerCase()
        : null) ||
      String(repo.name || cand.slug.split('/')[1])
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-');

    const displayName =
      curated?.displayName ||
      seedOverride?.displayName ||
      (typeof pluginJson?.displayName === 'string' && pluginJson.displayName.trim()) ||
      (typeof pluginJson?.title === 'string' && pluginJson.title.trim()) ||
      rawName;

    const owner = repo.owner?.login || cand.slug.split('/')[0];
    const githubSlug = repo.full_name || cand.slug;
    const repoUrl = repo.html_url || `https://github.com/${githubSlug}`;
    const homepage =
      curated?.homepage ||
      seedOverride?.homepage ||
      (typeof repo.homepage === 'string' && /^https?:\/\//i.test(repo.homepage.trim())
        ? repo.homepage.trim()
        : undefined);

    const rawDesc =
      (typeof pluginJson?.description === 'string' && pluginJson.description.trim()) ||
      (typeof repo.description === 'string' && repo.description.trim()) ||
      (typeof packageJson?.description === 'string' && packageJson.description.trim()) ||
      displayName;

    const description = {
      zh:
        curated?.description?.zh ||
        seedOverride?.description?.zh ||
        previous?.description?.zh ||
        rawDesc,
      en:
        curated?.description?.en ||
        seedOverride?.description?.en ||
        previous?.description?.en ||
        rawDesc,
    };

    const keywords = dedupeStrings([
      ...(curated?.keywords ?? []),
      ...(seedOverride?.keywords ?? []),
      ...(Array.isArray(repo.topics) ? repo.topics : []),
      ...(Array.isArray(packageJson?.keywords) ? packageJson.keywords : []),
    ]);

    const rawCategories =
      curated?.categories ??
      seedOverride?.categories ??
      previous?.categories ??
      guessCategories(keywords, `${description.en} ${description.zh}`, validCategoryIds);
    const normalizedCategories = dedupeStrings(rawCategories)
      .map((c) => c.toLowerCase())
      .filter((c) => validCategoryIds.has(c));
    const finalCategories = normalizedCategories.length > 0 ? normalizedCategories : ['utility'];

    // Determine npm package & live stats (prioritize seeds, top starred, and previously known npm packages)
    const shouldCheckNpm = enableNpm && (cand.isSeed || candIdx < maxEnrichApiRepos || Boolean(previous?.npm));
    let npmName = curated?.npm ?? seedOverride?.npm ?? previous?.npm ?? null;
    let npmVersion = null;
    if (!npmName && shouldCheckNpm && packageJson && packageJson.private !== true && typeof packageJson.name === 'string') {
      const candidateNpm = packageJson.name.trim();
      if (NPM_NAME_RE.test(candidateNpm)) {
        const verified = await verifyNpmPackageExists(fetchImpl, candidateNpm);
        if (verified) {
          npmName = verified.name;
          npmVersion = verified.version;
        }
      }
    }

    let downloads = curated?.downloads ?? previous?.downloads ?? null;
    if (npmName && shouldCheckNpm) {
      const dl = await fetchNpmDownloads(fetchImpl, npmName);
      if (typeof dl === 'number') downloads = dl;
    }

    // Latest version & release notes: plugin.json -> package.json -> npm -> GitHub release -> previous -> curated
    let version =
      normalizeVersion(pluginJson?.version) ||
      normalizeVersion(packageJson?.version) ||
      normalizeVersion(npmVersion) ||
      null;
    let latestRelease = null;
    if (canSpendOptionalApi) {
      const rel = await gh.getJson(`https://api.github.com/repos/${githubSlug}/releases/latest`);
      if (rel.ok && typeof rel.data?.tag_name === 'string') {
        if (!version) version = normalizeVersion(rel.data.tag_name);
        latestRelease = {
          tag: rel.data.tag_name,
          name: (rel.data.name || rel.data.tag_name || '').trim(),
          publishedAt: rel.data.published_at ?? null,
          url: rel.data.html_url ?? `https://github.com/${githubSlug}/releases`,
          body: String(rel.data.body ?? '').trim().slice(0, 6_000),
        };
      }
    }
    version = version || previous?.version || curated?.version || null;

    // Extract README screenshots & record README/updates snapshots (keep snapshot lean for top plugins)
    const extractedShots = dedupeStrings([
      ...(curated?.screenshots ?? []),
      ...(seedOverride?.screenshots ?? []),
      ...extractScreenshotsFromMarkdown(readmeZhRaw || '', githubSlug, branch, 6),
      ...extractScreenshotsFromMarkdown(readmeEnRaw || '', githubSlug, branch, 6),
    ]).slice(0, 6);

    if (
      (cand.isSeed || candIdx < maxReadmeSnapshotEntries) &&
      (readmeEnRaw || readmeZhRaw || extractedShots.length > 0)
    ) {
      readmesMap[rawName] = {
        ...(readmeZhRaw ? { zh: readmeZhRaw.trim().slice(0, 16_000) } : {}),
        ...(readmeEnRaw ? { en: readmeEnRaw.trim().slice(0, 16_000) } : {}),
        screenshots: extractedShots,
        branch,
        fetchedAt: now.toISOString(),
      };
    }
    if (latestRelease) {
      updatesMap[githubSlug] = {
        release: latestRelease,
        fetchedAt: now.toISOString(),
      };
      updatesMap[rawName] = updatesMap[githubSlug];
    }

    const icon = resolvePluginIcon({
      pluginJson,
      pluginDir,
      githubSlug,
      branch,
      rootNames,
      repo,
      curated,
      seedOverride,
      previous,
    });

    const capabilities = inferCapabilities({
      pluginJson,
      packageJson,
      mcpConfig,
      rootNames,
      existingCaps: curated?.capabilities ?? seedOverride?.capabilities ?? previous?.capabilities,
    });
    const hasMcpApp = Boolean(capabilities?.includes('mcp-app') || curated?.components?.hasMcpApp);
    const components = inferComponents({
      pluginJson,
      mcpConfig,
      rootEntries,
      existingComponents: curated?.components ?? previous?.components,
      hasMcpApp,
    });

    const stars =
      typeof repo.stargazers_count === 'number' && Number.isFinite(repo.stargazers_count)
        ? repo.stargazers_count
        : previous?.stars ?? curated?.stars ?? null;

    const addedAt =
      previous?.addedAt ||
      curated?.addedAt ||
      seedOverride?.addedAt ||
      (typeof repo.created_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(repo.created_at)
        ? today
        : today);

    verifiedCount += 1;

    return {
      id: curated?.id || rawName,
      name: rawName,
      displayName,
      owner,
      url: repoUrl,
      ...(homepage ? { homepage } : {}),
      categories: finalCategories,
      description,
      npm: npmName,
      github: githubSlug,
      ...(curated?.tarball ? { tarball: curated.tarball } : {}),
      version,
      stars,
      downloads,
      ...(icon ? { icon } : {}),
      ...(extractedShots.length > 0 ? { screenshots: extractedShots } : {}),
      ...(keywords.length > 0 ? { keywords } : {}),
      ...(components ? { components } : {}),
      ...(capabilities ? { capabilities } : {}),
      ...(curated?.capabilityRedLines ? { capabilityRedLines: curated.capabilityRedLines } : {}),
      ...(curated?.deprecated ? { deprecated: true } : {}),
      ...(curated?.replacement ? { replacement: curated.replacement } : {}),
      addedAt,
      source: curated
        ? curated.source
        : {
            id: 'github-sync',
            label: SYNCED_SOURCE_LABEL,
          },
    };
  });

  // 8. Deduplicate by name, github, and npm (builtin/curated wins on collision)
  const byName = new Map();
  const seenGithub = new Set();
  const seenNpm = new Set();

  const validEntries = processed.filter(Boolean);
  validEntries.sort((a, b) => {
    const aCurated = builtinByGithub.has(String(a.github || '').toLowerCase()) ? 1 : 0;
    const bCurated = builtinByGithub.has(String(b.github || '').toLowerCase()) ? 1 : 0;
    if (aCurated !== bCurated) return bCurated - aCurated;
    const starDiff = (b.stars ?? -1) - (a.stars ?? -1);
    if (starDiff !== 0) return starDiff;
    return a.name.localeCompare(b.name);
  });

  for (const entry of validEntries) {
    const ghKey = entry.github ? entry.github.toLowerCase() : null;
    if (ghKey && seenGithub.has(ghKey)) continue;

    // Disambiguate colliding community plugin names using repo slug instead of silently dropping valid repos
    let candidateName = entry.name;
    let nameKey = candidateName.toLowerCase();
    if (byName.has(nameKey) && entry.github) {
      const repoSlugName = entry.github
        .split('/')[1]
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-');
      if (repoSlugName && !byName.has(repoSlugName)) {
        candidateName = repoSlugName;
        nameKey = repoSlugName;
      } else {
        const ownerScoped = `${entry.owner}-${repoSlugName || candidateName}`
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, '-');
        if (!byName.has(ownerScoped)) {
          candidateName = ownerScoped;
          nameKey = ownerScoped;
        }
      }
    }
    if (byName.has(nameKey)) continue;

    const npmKey = entry.npm ? entry.npm.toLowerCase() : null;
    if (npmKey && seenNpm.has(npmKey)) {
      entry.npm = null;
    }

    if (candidateName !== entry.name) {
      entry.name = candidateName;
      entry.id = candidateName;
    }
    byName.set(nameKey, entry);
    if (ghKey) seenGithub.add(ghKey);
    if (entry.npm) seenNpm.add(entry.npm.toLowerCase());
  }

  // Ensure every builtin plugin is present even if offline
  for (const b of builtinCatalog) {
    const nameKey = b.name.toLowerCase();
    if (!byName.has(nameKey)) {
      byName.set(nameKey, structuredClone(b));
    }
  }

  const plugins = [...byName.values()];
  const snapshot = {
    schema: 'agy-market/catalog/v1',
    generatedAt: now.toISOString(),
    syncedFrom: 'github',
    syncStats: {
      candidates: candidateList.length,
      verified: verifiedCount,
      preservedFallback,
      skippedNonPlugin,
      discovery: discoveryCounts,
      apiRequests: gh.stats.apiRequests,
      rateLimited: gh.stats.rateLimited,
      authenticated: Boolean(token),
    },
    count: plugins.length,
    categories,
    plugins,
  };

  if (!dryRun) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    const outDir = path.dirname(outPath);
    if (Object.keys(readmesMap).length > 0) {
      fs.writeFileSync(
        path.join(outDir, 'readmes-snapshot.json'),
        `${JSON.stringify({ generatedAt: now.toISOString(), readmes: readmesMap }, null, 2)}\n`,
        'utf8',
      );
    }
    if (Object.keys(updatesMap).length > 0) {
      fs.writeFileSync(
        path.join(outDir, 'updates-snapshot.json'),
        `${JSON.stringify({ generatedAt: now.toISOString(), updates: updatesMap }, null, 2)}\n`,
        'utf8',
      );
    }
  }

  return { outPath, snapshot, readmes: readmesMap, updates: updatesMap, errors: gh.stats.errors };
}

const isEntrypoint =
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(path.resolve(__filename));

if (isEntrypoint) {
  const argv = process.argv.slice(2);
  const outArg = parseFlag(argv, '--out');
  const maxReposArg = parseFlag(argv, '--max-repos');
  const dryRun = argv.includes('--dry-run');
  const enableSearch = !argv.includes('--no-search');
  const enableNpm = !argv.includes('--no-npm');

  syncGithubPlugins({
    outPath: outArg,
    maxRepos: maxReposArg ? Number(maxReposArg) : undefined,
    dryRun,
    enableSearch,
    enableNpm,
  })
    .then(({ outPath, snapshot, errors }) => {
      console.log(
        `[agy-market] GitHub sync complete: ${snapshot.count} plugins ` +
          `(verified=${snapshot.syncStats.verified}, fallback=${snapshot.syncStats.preservedFallback}, ` +
          `skipped=${snapshot.syncStats.skippedNonPlugin}, apiCalls=${snapshot.syncStats.apiRequests}, ` +
          `auth=${snapshot.syncStats.authenticated ? 'token' : 'anonymous'})` +
          (dryRun ? ' [dry-run]' : ` -> ${outPath}`),
      );
      if (snapshot.syncStats.rateLimited) {
        console.warn('[agy-market] Warning: GitHub API rate limit reached; preserved existing entries where needed.');
      }
      if (errors.length > 0) {
        console.warn(`[agy-market] Non-fatal warnings (${errors.length}): ${errors.slice(0, 5).join('; ')}`);
      }
    })
    .catch((err) => {
      console.error('[agy-market] GitHub sync failed:', err);
      process.exit(1);
    });
}
