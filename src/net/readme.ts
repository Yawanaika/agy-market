import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchGithubText } from './http.js';
import type { Locale, MarketSettings, PluginReadmeResult } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, '..', '..');

const CACHE_TTL_MS = 30 * 60_000;
const MAX_README_CHARS = 32_000;
const MAX_SCREENSHOTS = 8;
const MAX_README_CACHE_ENTRIES = 128;

interface CachedReadme {
  expiresAt: number;
  data: PluginReadmeResult;
}

const readmeCache = new Map<string, CachedReadme>();

function getReadmeCached(key: string, now: number): PluginReadmeResult | null {
  const hit = readmeCache.get(key);
  if (!hit) return null;
  if (now >= hit.expiresAt) {
    readmeCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  readmeCache.delete(key);
  readmeCache.set(key, hit);
  return hit.data;
}

function setReadmeCached(key: string, entry: CachedReadme): void {
  if (readmeCache.has(key)) readmeCache.delete(key);
  readmeCache.set(key, entry);
  while (readmeCache.size > MAX_README_CACHE_ENTRIES) {
    const oldest = readmeCache.keys().next().value;
    if (oldest === undefined) break;
    readmeCache.delete(oldest);
  }
}

const BADGE_HOST_RE =
  /(?:img\.shields\.io|shields\.io|badgen\.net|badge\.fury\.io|codecov\.io|coveralls\.io|travis-ci\.org|circleci\.com|david-dm\.org|snyk\.io|komarev\.com|visitor-badge|api\.star-history\.com|github\.com\/[^/]+\/[^/]+\/actions\/workflows\/[^/]+\/badge\.svg)/i;

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)(?:[?#].*)?$/i;

function isBadgeOrIcon(url: string, alt = ''): boolean {
  if (BADGE_HOST_RE.test(url)) return true;
  if (/badge|shield|license|build\s*status|coverage|stars|downloads|npm\s*version/i.test(alt)) return true;
  // Tiny SVG badges (keep non-badge PNG/JPG/WebP/GIF screenshots, skip generic .svg unless explicitly demo/screenshot)
  if (/\.svg(?:[?#].*)?$/i.test(url) && !/(?:demo|screen|preview|console|ui|banner)/i.test(`${url} ${alt}`)) {
    return true;
  }
  return false;
}

/**
 * Resolve a Markdown/HTML image reference inside a GitHub README into an absolute HTTPS URL.
 */
export function resolveGithubImageUrl(rawSrc: string, githubSlug: string, branch = 'main'): string | null {
  const src = rawSrc.trim().replace(/^<|>$/g, '');
  if (!src || src.startsWith('data:') || src.startsWith('#')) return null;

  if (/^https:\/\//i.test(src)) {
    // Convert github.com/owner/repo/blob/<branch>/path into raw.githubusercontent.com
    const blobMatch = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([^/]+)\/(.+)$/i.exec(src);
    if (blobMatch) {
      return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}`;
    }
    return src;
  }
  if (/^http:\/\//i.test(src)) return null; // Reject insecure http images

  // Relative path inside repo
  const cleaned = src.replace(/^\.\//, '').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..')) return null;
  return `https://raw.githubusercontent.com/${githubSlug}/${encodeURIComponent(branch)}/${cleaned}`;
}

/**
 * Extract screenshot URLs from a GitHub README markdown document, filtering out CI/npm badges.
 */
export function extractReadmeScreenshots(
  markdown: string,
  githubSlug: string,
  branch = 'main',
  limit = MAX_SCREENSHOTS,
): string[] {
  const results: string[] = [];
  const seen = new Set<string>();

  const pushIfScreenshot = (rawSrc: string, alt = '') => {
    if (results.length >= limit) return;
    const resolved = resolveGithubImageUrl(rawSrc, githubSlug, branch);
    if (!resolved) return;
    if (isBadgeOrIcon(resolved, alt)) return;
    // Allow GitHub user-attachments/assets URLs (no file extension) or standard image extensions
    const isGithubAttachment = /^https:\/\/(?:github\.com\/user-attachments\/assets\/|user-images\.githubusercontent\.com\/|private-user-images\.githubusercontent\.com\/)/i.test(
      resolved,
    );
    if (!isGithubAttachment && !IMAGE_EXT_RE.test(resolved)) return;
    if (seen.has(resolved)) return;
    seen.add(resolved);
    results.push(resolved);
  };

  // Markdown images: ![alt](url "optional title")
  const mdImgRe = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdImgRe.exec(markdown)) !== null) {
    pushIfScreenshot(m[2] ?? '', m[1] ?? '');
  }

  // HTML <img src="..." alt="...">
  const htmlImgRe = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  while ((m = htmlImgRe.exec(markdown)) !== null) {
    const tag = m[0];
    const altMatch = /\balt=["']([^"']*)["']/i.exec(tag);
    // Skip tiny explicit icons (e.g. width="24" or logo.svg)
    const widthMatch = /\bwidth=["']?(\d+)/i.exec(tag);
    if (widthMatch && Number(widthMatch[1]) > 0 && Number(widthMatch[1]) < 160) continue;
    pushIfScreenshot(m[1] ?? '', altMatch?.[1] ?? '');
  }

  return results;
}

interface ReadmesSnapshot {
  readmes?: Record<string, { zh?: string; en?: string; screenshots?: string[]; branch?: string; fetchedAt?: string }>;
}

function loadLocalReadmeSnapshot(
  pluginName: string,
  locale: Locale,
  snapshotPath = path.join(PKG_ROOT, 'data', 'readmes-snapshot.json'),
): PluginReadmeResult | null {
  if (!fs.existsSync(snapshotPath)) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as ReadmesSnapshot;
    const entry = doc?.readmes?.[pluginName] ?? doc?.readmes?.[pluginName.toLowerCase()];
    if (!entry) return null;
    const md = (locale === 'zh' ? entry.zh || entry.en : entry.en || entry.zh) ?? '';
    if (!md && (!entry.screenshots || entry.screenshots.length === 0)) return null;
    return {
      markdown: md.slice(0, MAX_README_CHARS),
      screenshots: Array.isArray(entry.screenshots) ? entry.screenshots.slice(0, MAX_SCREENSHOTS) : [],
      locale: locale === 'zh' && entry.zh ? 'zh' : 'en',
      source: 'snapshot',
      fetchedAt: entry.fetchedAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function clearReadmeCache(): void {
  readmeCache.clear();
}

export async function fetchPluginReadme(opts: {
  pluginName: string;
  github?: string | null;
  curatedScreenshots?: string[];
  locale: Locale;
  settings: MarketSettings;
  snapshotPath?: string;
  skipNetwork?: boolean;
}): Promise<PluginReadmeResult> {
  const curated = Array.isArray(opts.curatedScreenshots) ? opts.curatedScreenshots : [];
  const cacheKey = `${opts.pluginName.toLowerCase()}:${opts.github ?? ''}:${opts.locale}`;
  const now = Date.now();
  const cached = getReadmeCached(cacheKey, now);
  if (cached) {
    return cached;
  }

  // 1. Check daily synced local readmes-snapshot.json first
  const fromSnap = loadLocalReadmeSnapshot(opts.pluginName, opts.locale, opts.snapshotPath);
  if (fromSnap && (fromSnap.markdown || opts.skipNetwork)) {
    const mergedShots = [...new Set([...curated, ...fromSnap.screenshots])].slice(0, MAX_SCREENSHOTS);
    const out: PluginReadmeResult = { ...fromSnap, screenshots: mergedShots };
    setReadmeCached(cacheKey, { expiresAt: now + CACHE_TTL_MS, data: out });
    return out;
  }

  if (opts.skipNetwork || !opts.github) {
    return {
      markdown: '',
      screenshots: curated,
      locale: opts.locale,
      source: 'none',
      fetchedAt: new Date().toISOString(),
    };
  }

  // 2. Fetch live README from GitHub (respecting CN proxy fallback via fetchGithubText)
  const fileCandidates =
    opts.locale === 'zh'
      ? [
          { file: 'README.zh.md', lang: 'zh' as const },
          { file: 'README.zh-CN.md', lang: 'zh' as const },
          { file: 'README.md', lang: 'en' as const },
        ]
      : [
          { file: 'README.md', lang: 'en' as const },
          { file: 'README.zh.md', lang: 'zh' as const },
        ];

  const branches = ['main', 'master'];
  for (const branch of branches) {
    for (const cand of fileCandidates) {
      const canonical = `https://raw.githubusercontent.com/${opts.github}/${branch}/${cand.file}`;
      try {
        const { text } = await fetchGithubText(canonical, {
          region: opts.settings.region,
          customProxy: opts.settings.githubProxy,
          timeoutMs: 8_000,
        });
        const trimmed = text.trim();
        if (!trimmed) continue;
        const extracted = extractReadmeScreenshots(trimmed, opts.github, branch);
        const mergedShots = [...new Set([...curated, ...extracted])].slice(0, MAX_SCREENSHOTS);
        const out: PluginReadmeResult = {
          markdown: trimmed.slice(0, MAX_README_CHARS),
          screenshots: mergedShots,
          locale: cand.lang,
          source: 'github',
          sourceUrl: `https://github.com/${opts.github}/blob/${branch}/${cand.file}`,
          fetchedAt: new Date().toISOString(),
        };
        setReadmeCached(cacheKey, { expiresAt: now + CACHE_TTL_MS, data: out });
        return out;
      } catch {
        // try next candidate
      }
    }
  }

  const empty: PluginReadmeResult = {
    markdown: '',
    screenshots: curated,
    locale: opts.locale,
    source: 'none',
    fetchedAt: new Date().toISOString(),
  };
  setReadmeCached(cacheKey, { expiresAt: now + 5 * 60_000, data: empty });
  return empty;
}
