import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareSemver } from '../plugins/installer.js';
import { fetchWithTimeout, USER_AGENT } from './http.js';
import type { ChangelogCommit, ChangelogRelease, MarketSettings, PluginChangelogResult } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, '..', '..');

const CACHE_TTL_MS = 30 * 60_000;
const MAX_BODY_CHARS = 8_000;
const MAX_CHANGELOG_CACHE_ENTRIES = 128;

const changelogCache = new Map<string, { expiresAt: number; data: PluginChangelogResult }>();

function getChangelogCached(key: string, now: number): PluginChangelogResult | null {
  const hit = changelogCache.get(key);
  if (!hit) return null;
  if (now >= hit.expiresAt) {
    changelogCache.delete(key);
    return null;
  }
  changelogCache.delete(key);
  changelogCache.set(key, hit);
  return hit.data;
}

function setChangelogCached(key: string, entry: { expiresAt: number; data: PluginChangelogResult }): void {
  if (changelogCache.has(key)) changelogCache.delete(key);
  changelogCache.set(key, entry);
  while (changelogCache.size > MAX_CHANGELOG_CACHE_ENTRIES) {
    const oldest = changelogCache.keys().next().value;
    if (oldest === undefined) break;
    changelogCache.delete(oldest);
  }
}

interface UpdatesSnapshotFile {
  updates?: Record<
    string,
    {
      release?: ChangelogRelease | null;
      commits?: ChangelogCommit[];
      fetchedAt?: string;
    }
  >;
}

function loadLocalUpdatesSnapshot(
  keyCandidates: string[],
  snapshotPath = path.join(PKG_ROOT, 'data', 'updates-snapshot.json'),
): { release?: ChangelogRelease | null; commits?: ChangelogCommit[]; fetchedAt?: string } | null {
  if (!fs.existsSync(snapshotPath)) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as UpdatesSnapshotFile;
    if (!doc?.updates) return null;
    for (const k of keyCandidates) {
      if (!k) continue;
      const found = doc.updates[k] ?? doc.updates[k.toLowerCase()];
      if (found) return found;
    }
  } catch {
    // ignore malformed snapshot
  }
  return null;
}

export function clearChangelogCache(): void {
  changelogCache.clear();
}

export async function fetchPluginChangelog(opts: {
  pluginName: string;
  github?: string | null;
  npm?: string | null;
  currentVersion?: string | null;
  latestVersion?: string | null;
  settings: MarketSettings;
  snapshotPath?: string;
  skipNetwork?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<PluginChangelogResult> {
  const cacheKey = `${opts.pluginName.toLowerCase()}:${opts.github ?? ''}:${opts.npm ?? ''}:${opts.currentVersion ?? ''}:${opts.latestVersion ?? ''}`;
  const now = Date.now();
  const cached = getChangelogCached(cacheKey, now);
  if (cached) {
    return cached;
  }

  const fallbackUrl = opts.github
    ? `https://github.com/${opts.github}/releases`
    : opts.npm
      ? `https://www.npmjs.com/package/${opts.npm}?activeTab=versions`
      : undefined;

  // 1. Check daily synced updates-snapshot.json (zero API quota cost)
  const snapEntry = loadLocalUpdatesSnapshot(
    [opts.github ?? '', opts.pluginName, opts.npm ?? ''],
    opts.snapshotPath,
  );
  if (snapEntry && (snapEntry.release || (snapEntry.commits && snapEntry.commits.length > 0))) {
    const releases = snapEntry.release ? [snapEntry.release] : [];
    const commits = Array.isArray(snapEntry.commits) ? snapEntry.commits : [];
    const result: PluginChangelogResult = {
      source: releases.length > 0 ? 'snapshot' : 'github-commits',
      releases,
      commits,
      url: snapEntry.release?.url ?? fallbackUrl,
      fetchedAt: snapEntry.fetchedAt ?? new Date().toISOString(),
    };
    if (opts.skipNetwork || releases.length > 0) {
      setChangelogCached(cacheKey, { expiresAt: now + CACHE_TTL_MS, data: result });
      return result;
    }
  }

  if (opts.skipNetwork) {
    return {
      source: 'none',
      releases: [],
      commits: [],
      url: fallbackUrl,
      fetchedAt: new Date().toISOString(),
    };
  }

  const doFetch = opts.fetchImpl ?? ((url: string, init?: RequestInit) => fetchWithTimeout(url, { ...init, timeoutMs: 8_000 }));
  const ghHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
  };
  const ghToken = process.env['GITHUB_TOKEN'] || process.env['GH_TOKEN'];
  if (ghToken) ghHeaders.Authorization = `Bearer ${ghToken}`;

  // 2. GitHub Releases API
  if (opts.github) {
    try {
      const res = await doFetch(`https://api.github.com/repos/${opts.github}/releases?per_page=10`, {
        headers: ghHeaders,
      });
      if (res.ok) {
        const raw = (await res.json()) as Array<{
          tag_name?: string;
          name?: string;
          body?: string;
          html_url?: string;
          published_at?: string;
          draft?: boolean;
        }>;
        if (Array.isArray(raw) && raw.length > 0) {
          const nonDraft = raw.filter((r) => !r.draft && r.tag_name);
          let selected = nonDraft;
          if (opts.currentVersion) {
            const newer = nonDraft.filter(
              (r) => r.tag_name && compareSemver(r.tag_name, opts.currentVersion!) > 0,
            );
            if (newer.length > 0) selected = newer;
            else selected = nonDraft.slice(0, 3);
          } else {
            selected = nonDraft.slice(0, 5);
          }
          const releases: ChangelogRelease[] = selected.slice(0, 5).map((r) => ({
            tag: r.tag_name ?? '',
            name: (r.name || r.tag_name || '').trim(),
            publishedAt: r.published_at ?? null,
            url: r.html_url ?? fallbackUrl ?? null,
            body: (r.body ?? '').trim().slice(0, MAX_BODY_CHARS),
          }));
          if (releases.length > 0) {
            const out: PluginChangelogResult = {
              source: 'github-release',
              releases,
              commits: [],
              url: releases[0]?.url ?? fallbackUrl,
              fetchedAt: new Date().toISOString(),
            };
            setChangelogCached(cacheKey, { expiresAt: now + CACHE_TTL_MS, data: out });
            return out;
          }
        }
      }
    } catch {
      // fall through to commits
    }

    // 3. Fallback: recent commits on default branch
    try {
      const res = await doFetch(`https://api.github.com/repos/${opts.github}/commits?per_page=12`, {
        headers: ghHeaders,
      });
      if (res.ok) {
        const raw = (await res.json()) as Array<{
          sha?: string;
          html_url?: string;
          commit?: { message?: string; author?: { date?: string } };
        }>;
        if (Array.isArray(raw) && raw.length > 0) {
          const commits: ChangelogCommit[] = raw
            .filter((c) => c.sha && c.commit?.message)
            .slice(0, 12)
            .map((c) => ({
              sha: c.sha!.slice(0, 7),
              message: c.commit!.message!.split('\n')[0]!.trim(),
              date: c.commit?.author?.date ?? null,
              url: c.html_url ?? `https://github.com/${opts.github}/commit/${c.sha}`,
            }));
          if (commits.length > 0) {
            const out: PluginChangelogResult = {
              source: 'github-commits',
              releases: [],
              commits,
              url: `https://github.com/${opts.github}/commits`,
              fetchedAt: new Date().toISOString(),
            };
            setChangelogCached(cacheKey, { expiresAt: now + CACHE_TTL_MS, data: out });
            return out;
          }
        }
      }
    } catch {
      // fall through to npm
    }
  }

  // 4. Fallback: npm publish timeline
  if (opts.npm) {
    try {
      const baseRegistry = (
        opts.settings.npmRegistry ||
        (opts.settings.region === 'cn' ? 'https://registry.npmmirror.com' : 'https://registry.npmjs.org')
      ).replace(/\/+$/, '');
      const res = await doFetch(`${baseRegistry}/${encodeURIComponent(opts.npm)}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = (await res.json()) as { time?: Record<string, string> };
        const times = data.time ?? {};
        const versions = Object.entries(times)
          .filter(([k]) => k !== 'created' && k !== 'modified')
          .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
          .slice(0, 8);
        if (versions.length > 0) {
          const releases: ChangelogRelease[] = versions.map(([ver, publishedAt]) => ({
            tag: `v${ver}`,
            name: `${opts.npm}@${ver}`,
            publishedAt,
            url: `https://www.npmjs.com/package/${opts.npm}/v/${ver}`,
            body: '',
          }));
          const out: PluginChangelogResult = {
            source: 'npm',
            releases,
            commits: [],
            url: `https://www.npmjs.com/package/${opts.npm}?activeTab=versions`,
            fetchedAt: new Date().toISOString(),
          };
          setChangelogCached(cacheKey, { expiresAt: now + CACHE_TTL_MS, data: out });
          return out;
        }
      }
    } catch {
      // ignore
    }
  }

  const none: PluginChangelogResult = {
    source: 'none',
    releases: [],
    commits: [],
    url: fallbackUrl,
    fetchedAt: new Date().toISOString(),
  };
  setChangelogCached(cacheKey, { expiresAt: now + 5 * 60_000, data: none });
  return none;
}
