import * as fs from 'node:fs';
import * as path from 'node:path';
import { fetchWithTimeout } from '../net/http.js';
import type { MarketSettings, SelfUpdateInfo, UpdateChannel } from '../types.js';

function resolveNpmRegistryUrl(settings: MarketSettings): string {
  const custom = settings.npmRegistry?.trim();
  if (custom) return custom.replace(/\/+$/, '');
  return settings.region === 'cn' ? 'https://registry.npmmirror.com' : 'https://registry.npmjs.org';
}

export const CHANNELS: readonly UpdateChannel[] = ['stable', 'beta', 'dev'];

export const DIST_TAG: Record<UpdateChannel, string> = {
  stable: 'latest',
  beta: 'beta',
  dev: 'dev',
};

const MARKET_PACKAGE_NAME = 'agy-market';
const MARKET_GITHUB_REPO = 'Yawanaika/agy-market';

export function asChannel(value: unknown): UpdateChannel | null {
  return value === 'stable' || value === 'beta' || value === 'dev' ? value : null;
}

/**
 * Derive the effective channel:
 * - An explicit user choice always wins (including switching back to `stable` while running a beta).
 * - Only when no explicit choice is stored (`undefined`), infer from the running version string.
 */
export function resolveChannel(setting: UpdateChannel | undefined, runningVersion: string): UpdateChannel {
  if (setting !== undefined) return setting;
  if (/^[^-]*-dev(?:[.+]|$)/u.test(runningVersion)) return 'dev';
  return runningVersion.includes('-') ? 'beta' : 'stable';
}

function parseVersionParts(v: string): { core: number[]; pre: string | null } {
  const clean = v.trim().replace(/^v/i, '');
  const [coreRaw = '', preRaw] = clean.split('-', 2);
  const core = coreRaw.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return { core, pre: preRaw ?? null };
}

/**
 * Compare two semver strings (`> 0` if `a > b`).
 * Handles prerelease precedence (`1.2.0 > 1.2.0-beta.2 > 1.2.0-beta.1`).
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.core.length, pb.core.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa.core[i] ?? 0;
    const db = pb.core[i] ?? 0;
    if (da !== db) return da - db;
  }
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  return pa.pre.localeCompare(pb.pre, undefined, { numeric: true });
}

function isSelfSymlink(pluginsDir: string): boolean {
  try {
    const candidate = path.join(pluginsDir, MARKET_PACKAGE_NAME);
    return fs.lstatSync(candidate).isSymbolicLink();
  } catch {
    return false;
  }
}

interface NpmDistTagsDoc {
  'dist-tags'?: Record<string, string>;
}

interface GithubReleaseDoc {
  tag_name?: string;
  name?: string;
  prerelease?: boolean;
  draft?: boolean;
  html_url?: string;
  body?: string;
}

export async function checkSelfUpdate(opts: {
  currentVersion: string;
  settings: MarketSettings;
  pluginsDir: string;
  channelOverride?: UpdateChannel;
  fetchImpl?: typeof fetch;
}): Promise<SelfUpdateInfo> {
  const channel = opts.channelOverride ?? resolveChannel(opts.settings.updateChannel, opts.currentVersion);
  const distTag = DIST_TAG[channel];
  const symlinked = isSelfSymlink(opts.pluginsDir);
  const checkedAt = new Date().toISOString();

  const installCommand = symlinked
    ? 'git pull && npm install && npm run build'
    : `npx -y ${MARKET_PACKAGE_NAME}@${distTag} install`;

  let latestVersion: string | null = null;
  let source: 'npm' | 'github' | 'none' = 'none';
  let releaseUrl: string | undefined;
  let releaseNotes: string | undefined;

  const fetchJson = async <T>(url: string, headers?: Record<string, string>): Promise<T> => {
    const res = opts.fetchImpl
      ? await opts.fetchImpl(url, { headers })
      : await fetchWithTimeout(url, { timeoutMs: 8_000, headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  };

  // 1. Try npm dist-tags first
  try {
    const registry = resolveNpmRegistryUrl(opts.settings);
    const doc = await fetchJson<NpmDistTagsDoc>(`${registry}/${MARKET_PACKAGE_NAME}`, {
      Accept: 'application/vnd.npm.install-v1+json',
    });
    const tagged = doc['dist-tags']?.[distTag];
    if (typeof tagged === 'string' && tagged.trim()) {
      latestVersion = tagged.trim();
      source = 'npm';
      releaseUrl = `https://www.npmjs.com/package/${MARKET_PACKAGE_NAME}/v/${encodeURIComponent(latestVersion)}`;
    }
  } catch {
    // Fallback to GitHub Releases
  }

  // 2. Fallback / enrich with GitHub Releases
  if (!latestVersion) {
    try {
      const releases = await fetchJson<GithubReleaseDoc[]>(
        `https://api.github.com/repos/${MARKET_GITHUB_REPO}/releases?per_page=10`,
        { Accept: 'application/vnd.github+json' },
      );
      if (Array.isArray(releases)) {
        const eligible = releases.filter((r) => {
          if (r.draft || !r.tag_name) return false;
          if (channel === 'stable') return !r.prerelease && !r.tag_name.includes('-');
          if (channel === 'beta') return true;
          return true; // dev accepts all releases
        });
        const best = eligible[0];
        if (best?.tag_name) {
          latestVersion = best.tag_name.replace(/^v/i, '');
          source = 'github';
          releaseUrl = best.html_url;
          releaseNotes = typeof best.body === 'string' ? best.body.slice(0, 2000) : undefined;
        }
      }
    } catch {
      // Offline / unreachable
    }
  }

  const updateAvailable =
    latestVersion !== null &&
    (channel === 'stable'
      ? compareVersions(latestVersion, opts.currentVersion) > 0 || opts.currentVersion.includes('-')
      : compareVersions(latestVersion, opts.currentVersion) > 0);

  return {
    channel,
    currentVersion: opts.currentVersion,
    latestVersion,
    updateAvailable,
    source,
    distTag,
    isSymlink: symlinked,
    installCommand,
    ...(releaseUrl ? { releaseUrl } : {}),
    ...(releaseNotes ? { releaseNotes } : {}),
    checkedAt,
  };
}
