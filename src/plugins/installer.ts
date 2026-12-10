import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fetchGithubBuffer, fetchWithTimeout } from '../net/http.js';
import { scanPluginDirectory } from '../scanner/capabilities.js';
import { MarketStore, redactText } from '../store/index.js';
import type {
  CapabilityScanResult,
  CatalogPlugin,
  InstallSourceKind,
  InstalledPlugin,
  MarketSettings,
  UpdateCheckItem,
} from '../types.js';
import { parseJsonc } from './inventory.js';

const DIR_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const NPM_SPEC_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(?:@[a-zA-Z0-9._-]+)?$/;
const GITHUB_SLUG_RE = /^(?:github:)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:#([A-Za-z0-9._/-]+))?$/;

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = v.trim().replace(/^v/i, '');
    const [core, pre] = clean.split('-', 2);
    const nums = (core ?? '0.0.0').split('.').map((n) => Number.parseInt(n, 10) || 0);
    return { major: nums[0] ?? 0, minor: nums[1] ?? 0, patch: nums[2] ?? 0, pre: pre ?? '' };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre > pb.pre ? 1 : -1;
}

function sanitizeDirName(raw: string): string {
  const base = raw
    .trim()
    .replace(/^@[^/]+\//, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!base || !DIR_NAME_RE.test(base) || base === '.' || base === '..') {
    throw new Error(`Invalid target plugin directory name: "${raw}"`);
  }
  return base;
}

function runCmd(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs = 120_000,
): { ok: boolean; stdout: string; stderr: string; code: number } {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 10 * 1024 * 1024,
  });
  return {
    ok: res.status === 0 && !res.error,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? (res.error ? res.error.message : ''),
    code: res.status ?? 1,
  };
}

/**
 * Safely extract a `.tgz` / `.tar.gz` archive using system `tar` after verifying no path traversal entries.
 */
function extractTarballSafely(tarballPath: string, destDir: string): string {
  const list = runCmd('tar', ['-tzf', tarballPath], path.dirname(tarballPath), 30_000);
  if (!list.ok) {
    throw new Error(`Failed to inspect archive: ${list.stderr || 'invalid tar.gz'}`);
  }
  const entries = list.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error('Archive is empty');
  for (const entry of entries) {
    if (entry.startsWith('/') || entry.startsWith('\\') || /(^|\/)\.\.(\/|$)/.test(entry)) {
      throw new Error(`Blocked unsafe archive entry (path traversal): ${entry}`);
    }
  }
  fs.mkdirSync(destDir, { recursive: true });
  const ext = runCmd('tar', ['-xzf', tarballPath, '-C', destDir], destDir, 60_000);
  if (!ext.ok) {
    throw new Error(`Failed to extract archive: ${ext.stderr}`);
  }

  // Locate the directory containing plugin.json (either destDir itself or a single top-level folder like package/ or repo-main/)
  if (fs.existsSync(path.join(destDir, 'plugin.json'))) {
    return destDir;
  }
  const top = fs.readdirSync(destDir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.'));
  if (top.length === 1) {
    const candidate = path.join(destDir, top[0]!.name);
    if (fs.existsSync(path.join(candidate, 'plugin.json'))) {
      return candidate;
    }
  }
  throw new Error('Archive does not contain a valid Antigravity plugin.json at its root');
}

function validateExtractedPlugin(dir: string): { name: string; version?: string; hasDependencies: boolean } {
  const manifestFile = path.join(dir, 'plugin.json');
  if (!fs.existsSync(manifestFile)) {
    throw new Error('Missing plugin.json in plugin bundle');
  }
  const manifest = parseJsonc(fs.readFileSync(manifestFile, 'utf8'));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('plugin.json must be a JSON object');
  }
  const m = manifest as Record<string, unknown>;
  const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : path.basename(dir);
  let version = typeof m.version === 'string' ? m.version.trim() : undefined;
  let hasDependencies = false;

  const pkgFile = path.join(dir, 'package.json');
  if (fs.existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as {
        version?: string;
        dependencies?: Record<string, string>;
      };
      if (!version && typeof pkg.version === 'string') version = pkg.version;
      hasDependencies = Boolean(pkg.dependencies && Object.keys(pkg.dependencies).length > 0);
    } catch {
      // non-fatal
    }
  }
  return { name, version, hasDependencies };
}

export interface InstallRequest {
  sourceKind: InstallSourceKind;
  spec: string;
  targetDir?: string;
  linkLocal?: boolean;
  allowLifecycleScripts?: boolean;
  catalogPlugin?: CatalogPlugin;
}

export interface InstallOutcome {
  dir: string;
  name: string;
  version?: string;
  targetPath: string;
  sourceKind: InstallSourceKind;
  spec: string;
  scan: CapabilityScanResult;
  replacedExisting: boolean;
  customizationLink: string;
}

async function resolveNpmTarballUrl(
  npmSpec: string,
  settings: MarketSettings,
): Promise<{ tarballUrl: string; version: string; pkgName: string }> {
  const clean = npmSpec.trim();
  if (!NPM_SPEC_RE.test(clean)) {
    throw new Error(`Invalid npm package specifier: "${npmSpec}"`);
  }
  // Split optional @version (skipping leading @scope/)
  const atIdx = clean.startsWith('@') ? clean.indexOf('@', 1) : clean.indexOf('@');
  const pkgName = atIdx === -1 ? clean : clean.slice(0, atIdx);
  const tagOrVersion = atIdx === -1 ? 'latest' : clean.slice(atIdx + 1) || 'latest';

  const registry = (
    settings.npmRegistry ||
    (settings.region === 'cn' ? 'https://registry.npmmirror.com' : 'https://registry.npmjs.org')
  ).replace(/\/+$/, '');

  const metaUrl = `${registry}/${encodeURIComponent(pkgName).replace('%2F', '/')}/${encodeURIComponent(tagOrVersion)}`;
  const res = await fetchWithTimeout(metaUrl, { timeoutMs: 12_000 });
  if (!res.ok) {
    throw new Error(`npm registry returned HTTP ${res.status} for ${pkgName}@${tagOrVersion}`);
  }
  const meta = (await res.json()) as { version?: string; dist?: { tarball?: string } };
  const tarballUrl = meta.dist?.tarball;
  if (!tarballUrl) {
    throw new Error(`npm metadata for ${pkgName}@${tagOrVersion} does not contain dist.tarball`);
  }
  return { tarballUrl, version: meta.version ?? tagOrVersion, pkgName };
}

async function resolveGithubArchiveUrl(
  spec: string,
  settings: MarketSettings,
): Promise<{ archiveUrl: string; slug: string; ref: string }> {
  let clean = spec.trim();
  const urlMatch = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?:\/tree\/([A-Za-z0-9._/-]+))?\/?$/i.exec(clean);
  if (urlMatch) {
    clean = urlMatch[2] ? `${urlMatch[1]}#${urlMatch[2]}` : urlMatch[1]!;
  }
  const m = GITHUB_SLUG_RE.exec(clean);
  if (!m) {
    throw new Error(`Invalid GitHub specifier: "${spec}". Expected owner/repo or owner/repo#ref`);
  }
  const slug = m[1]!;
  let ref = m[2];
  if (!ref) {
    // Check default branch via GitHub API (falls back to main)
    try {
      const res = await fetchWithTimeout(`https://api.github.com/repos/${slug}`, {
        timeoutMs: 8_000,
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (res.ok) {
        const repo = (await res.json()) as { default_branch?: string };
        ref = repo.default_branch || 'main';
      } else {
        ref = 'main';
      }
    } catch {
      ref = 'main';
    }
  }
  void settings;
  const archiveUrl = `https://codeload.github.com/${slug}/tar.gz/${encodeURIComponent(ref)}`;
  return { archiveUrl, slug, ref };
}

export async function installPlugin(
  store: MarketStore,
  req: InstallRequest,
): Promise<InstallOutcome> {
  const settings = store.getState().settings;
  const pluginsDir = store.pluginsDir;
  fs.mkdirSync(pluginsDir, { recursive: true });

  const allowScripts = req.allowLifecycleScripts ?? settings.allowLifecycleScripts;
  const stagingRoot = path.join(pluginsDir, `.agy-market-tmp-${process.pid}-${Date.now().toString(36)}`);
  let backupPath: string | null = null;
  let finalTargetPath = '';

  try {
    let sourceKind = req.sourceKind;
    let spec = req.spec.trim();
    let npmName = req.catalogPlugin?.npm ?? undefined;
    let githubSlug = req.catalogPlugin?.github ?? undefined;
    let tarballUrl = req.catalogPlugin?.tarball ?? undefined;

    if (sourceKind === 'catalog') {
      if (!req.catalogPlugin) throw new Error('Catalog plugin metadata missing');
      if (req.catalogPlugin.npm) {
        sourceKind = 'npm';
        spec = req.catalogPlugin.npm;
      } else if (req.catalogPlugin.tarball) {
        sourceKind = 'tarball';
        spec = req.catalogPlugin.tarball;
      } else if (req.catalogPlugin.github) {
        sourceKind = 'github';
        spec = req.catalogPlugin.github;
      } else {
        throw new Error(`Catalog entry "${req.catalogPlugin.name}" has no installable npm, tarball, or GitHub source`);
      }
    }

    let preparedDir = '';
    let resolvedVersion: string | undefined;

    if (sourceKind === 'local') {
      const localAbs = path.resolve(spec);
      if (!fs.existsSync(localAbs)) {
        throw new Error(`Local path does not exist: ${localAbs}`);
      }
      const stat = fs.statSync(localAbs);
      if (stat.isFile() && /\.(tgz|tar\.gz)$/i.test(localAbs)) {
        preparedDir = extractTarballSafely(localAbs, path.join(stagingRoot, 'extracted'));
      } else if (stat.isDirectory()) {
        const validated = validateExtractedPlugin(localAbs);
        const dirName = sanitizeDirName(req.targetDir || validated.name);
        finalTargetPath = path.join(pluginsDir, dirName);
        if (path.resolve(finalTargetPath) === localAbs) {
          throw new Error('Target directory is identical to source directory');
        }
        const scan = scanPluginDirectory(localAbs);
        const replacedExisting = fs.existsSync(finalTargetPath);

        if (req.linkLocal) {
          if (replacedExisting) {
            const st = fs.lstatSync(finalTargetPath);
            if (st.isSymbolicLink() || st.isFile()) fs.unlinkSync(finalTargetPath);
            else fs.rmSync(finalTargetPath, { recursive: true, force: true });
          }
          fs.symlinkSync(localAbs, finalTargetPath, process.platform === 'win32' ? 'junction' : 'dir');
          const now = new Date().toISOString();
          store.setManagedMeta({
            dir: dirName,
            pluginName: validated.name,
            installSource: 'local',
            installSpec: localAbs,
            installedAt: store.getManagedMeta(dirName)?.installedAt ?? now,
            updatedAt: now,
            version: validated.version,
          });
          store.log('install', true, dirName, `linked local ${localAbs}`);
          return {
            dir: dirName,
            name: validated.name,
            version: validated.version,
            targetPath: finalTargetPath,
            sourceKind: 'local',
            spec: localAbs,
            scan,
            replacedExisting,
            customizationLink: `[${validated.name}](customization://${dirName})`,
          };
        }

        // Copy local directory to staging
        fs.mkdirSync(stagingRoot, { recursive: true });
        preparedDir = path.join(stagingRoot, 'copy');
        fs.cpSync(localAbs, preparedDir, {
          recursive: true,
          filter: (src) => {
            const base = path.basename(src);
            return base !== '.git' && base !== '.idea' && base !== 'node_modules';
          },
        });
      } else {
        throw new Error('Local install path must be a directory or .tgz/.tar.gz archive');
      }
    } else if (sourceKind === 'npm') {
      const resolved = await resolveNpmTarballUrl(spec, settings);
      npmName = resolved.pkgName;
      resolvedVersion = resolved.version;
      fs.mkdirSync(stagingRoot, { recursive: true });
      const tgzFile = path.join(stagingRoot, 'pkg.tgz');
      const res = await fetchWithTimeout(resolved.tarballUrl, { timeoutMs: 45_000 });
      if (!res.ok) throw new Error(`Failed to download npm tarball (HTTP ${res.status})`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(tgzFile, buf);
      preparedDir = extractTarballSafely(tgzFile, path.join(stagingRoot, 'extracted'));
    } else if (sourceKind === 'github') {
      const resolved = await resolveGithubArchiveUrl(spec, settings);
      githubSlug = resolved.slug;
      fs.mkdirSync(stagingRoot, { recursive: true });
      const tgzFile = path.join(stagingRoot, 'repo.tgz');
      const { buffer } = await fetchGithubBuffer(resolved.archiveUrl, {
        region: settings.region,
        customProxy: settings.githubProxy,
      });
      fs.writeFileSync(tgzFile, buffer);
      preparedDir = extractTarballSafely(tgzFile, path.join(stagingRoot, 'extracted'));
    } else if (sourceKind === 'tarball') {
      if (!/^https:\/\//i.test(spec)) {
        throw new Error('Remote tarball URL must use HTTPS');
      }
      tarballUrl = spec;
      fs.mkdirSync(stagingRoot, { recursive: true });
      const tgzFile = path.join(stagingRoot, 'remote.tgz');
      const isGh = /^https:\/\/(github\.com|codeload\.github\.com|objects\.githubusercontent\.com)\//i.test(spec);
      const buffer = isGh
        ? (await fetchGithubBuffer(spec, { region: settings.region, customProxy: settings.githubProxy })).buffer
        : Buffer.from(
            await (async () => {
              const r = await fetchWithTimeout(spec, { timeoutMs: 45_000 });
              if (!r.ok) throw new Error(`Tarball download failed with HTTP ${r.status}`);
              return r.arrayBuffer();
            })(),
          );
      fs.writeFileSync(tgzFile, buffer);
      preparedDir = extractTarballSafely(tgzFile, path.join(stagingRoot, 'extracted'));
    }

    const validated = validateExtractedPlugin(preparedDir);
    const dirName = sanitizeDirName(req.targetDir || validated.name);
    finalTargetPath = path.join(pluginsDir, dirName);

    // Install runtime dependencies if package.json declares dependencies and node_modules isn't bundled
    if (validated.hasDependencies && !fs.existsSync(path.join(preparedDir, 'node_modules'))) {
      const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      const npmArgs = ['install', '--omit=dev', '--no-audit', '--no-fund'];
      if (!allowScripts) npmArgs.push('--ignore-scripts');
      if (settings.npmRegistry) {
        npmArgs.push(`--registry=${settings.npmRegistry}`);
      } else if (settings.region === 'cn') {
        npmArgs.push('--registry=https://registry.npmmirror.com');
      }
      const installRes = runCmd(npmCmd, npmArgs, preparedDir, 180_000);
      if (!installRes.ok) {
        throw new Error(`npm install failed: ${redactText(installRes.stderr || installRes.stdout).slice(0, 400)}`);
      }
    }

    const scan = scanPluginDirectory(preparedDir);

    // Atomic swap with rollback protection
    const replacedExisting = fs.existsSync(finalTargetPath);
    if (replacedExisting) {
      backupPath = path.join(pluginsDir, `.agy-market-bak-${dirName}-${Date.now().toString(36)}`);
      fs.renameSync(finalTargetPath, backupPath);
    }

    try {
      fs.renameSync(preparedDir, finalTargetPath);
    } catch (swapErr) {
      if (backupPath && fs.existsSync(backupPath) && !fs.existsSync(finalTargetPath)) {
        fs.renameSync(backupPath, finalTargetPath);
      }
      throw swapErr;
    }

    if (backupPath && fs.existsSync(backupPath)) {
      fs.rmSync(backupPath, { recursive: true, force: true });
      backupPath = null;
    }

    const now = new Date().toISOString();
    const prev = store.getManagedMeta(dirName);
    store.setManagedMeta({
      dir: dirName,
      pluginName: validated.name,
      installSource: sourceKind,
      installSpec: spec,
      npm: npmName,
      github: githubSlug,
      tarball: tarballUrl,
      installedAt: prev?.installedAt ?? now,
      updatedAt: now,
      version: validated.version ?? resolvedVersion,
      catalogId: req.catalogPlugin?.id,
    });
    store.clearDismissedUpdate(dirName);
    store.log('install', true, dirName, `${sourceKind}:${spec} v${validated.version ?? resolvedVersion ?? 'unknown'}`);

    return {
      dir: dirName,
      name: validated.name,
      version: validated.version ?? resolvedVersion,
      targetPath: finalTargetPath,
      sourceKind,
      spec,
      scan,
      replacedExisting,
      customizationLink: `[${validated.name}](customization://${dirName})`,
    };
  } catch (err) {
    store.log('install', false, req.targetDir ?? req.spec, err instanceof Error ? err.message : String(err));
    throw err;
  } finally {
    if (fs.existsSync(stagingRoot)) {
      try {
        fs.rmSync(stagingRoot, { recursive: true, force: true });
      } catch {
        // leave for diagnostics cleanup
      }
    }
    if (backupPath && fs.existsSync(backupPath) && finalTargetPath && !fs.existsSync(finalTargetPath)) {
      try {
        fs.renameSync(backupPath, finalTargetPath);
      } catch {
        // best effort rollback
      }
    }
  }
}

export function uninstallPlugin(store: MarketStore, dir: string): { dir: string; removedPath: string } {
  const cleanDir = sanitizeDirName(dir);
  if (cleanDir === 'agy-market') {
    throw new Error('Refusing to uninstall agy-market from inside itself; use CLI `agy-market uninstall` or Antigravity Customizations.');
  }
  const targetPath = path.join(store.pluginsDir, cleanDir);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(targetPath);
  } catch {
    throw new Error(`Plugin directory "${cleanDir}" is not installed`);
  }
  if (stat.isSymbolicLink() || stat.isFile()) {
    fs.unlinkSync(targetPath);
  } else {
    fs.rmSync(targetPath, { recursive: true, force: true });
  }
  store.removePluginMetadata(cleanDir);
  store.log('uninstall', true, cleanDir, 'removed plugin directory');
  return { dir: cleanDir, removedPath: targetPath };
}

export async function checkPluginUpdates(
  store: MarketStore,
  installed: InstalledPlugin[],
): Promise<UpdateCheckItem[]> {
  const state = store.getState();
  const settings = state.settings;
  const registry = (
    settings.npmRegistry ||
    (settings.region === 'cn' ? 'https://registry.npmmirror.com' : 'https://registry.npmjs.org')
  ).replace(/\/+$/, '');

  const results: UpdateCheckItem[] = [];

  await Promise.all(
    installed.map(async (plugin) => {
      if (!plugin.version) return;
      if (plugin.npm) {
        try {
          const url = `${registry}/${encodeURIComponent(plugin.npm).replace('%2F', '/')}/latest`;
          const res = await fetchWithTimeout(url, { timeoutMs: 8_000 });
          if (res.ok) {
            const meta = (await res.json()) as { version?: string };
            if (meta.version) {
              const updateAvailable = compareSemver(meta.version, plugin.version) > 0;
              results.push({
                dir: plugin.dir,
                name: plugin.name,
                currentVersion: plugin.version,
                latestVersion: meta.version,
                source: 'npm',
                updateAvailable,
                dismissed: state.dismissedUpdates[plugin.dir] === meta.version,
                changelogUrl: plugin.github
                  ? `https://github.com/${plugin.github}/releases`
                  : `https://www.npmjs.com/package/${plugin.npm}?activeTab=versions`,
                installSpec: plugin.npm,
              });
              return;
            }
          }
        } catch {
          // fallback to github below
        }
      }
      if (plugin.github) {
        try {
          const res = await fetchWithTimeout(`https://api.github.com/repos/${plugin.github}/releases/latest`, {
            timeoutMs: 8_000,
            headers: { Accept: 'application/vnd.github+json' },
          });
          if (res.ok) {
            const rel = (await res.json()) as { tag_name?: string; html_url?: string };
            if (rel.tag_name) {
              const latest = rel.tag_name.replace(/^v/i, '');
              const updateAvailable = compareSemver(latest, plugin.version) > 0;
              results.push({
                dir: plugin.dir,
                name: plugin.name,
                currentVersion: plugin.version,
                latestVersion: latest,
                source: 'github',
                updateAvailable,
                dismissed: state.dismissedUpdates[plugin.dir] === latest,
                changelogUrl: rel.html_url ?? `https://github.com/${plugin.github}/releases`,
                installSpec: `${plugin.github}#${rel.tag_name}`,
              });
            }
          }
        } catch {
          // ignore network failure per plugin
        }
      }
    }),
  );

  store.setLastUpdateCheck(new Date().toISOString());
  results.sort((a, b) => Number(b.updateAvailable) - Number(a.updateAvailable) || a.name.localeCompare(b.name));
  return results;
}
