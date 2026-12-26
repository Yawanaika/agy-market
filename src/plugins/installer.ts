import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { withFileLock } from 'agy-plugin-kit/io';
import {
  assertSafeRemoteHttpsUrl,
  fetchGithubBuffer,
  fetchWithTimeout,
  readResponseBufferWithLimit,
} from '../net/http.js';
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

const MAX_TARBALL_DOWNLOAD_BYTES = 50 * 1024 * 1024; // 50 MiB compressed
const MAX_EXTRACT_FILES = 4000;
const MAX_EXTRACT_TOTAL_BYTES = 100 * 1024 * 1024; // 100 MiB uncompressed
const MAX_CMD_OUTPUT_BYTES = 10 * 1024 * 1024;
const UPDATE_CHECK_CONCURRENCY = 6;

const NUMERIC_ID_RE = /^\d+$/;

function parseSemver(v: string): { core: [number, number, number]; pre: string[] } {
  const withoutBuild = v.trim().replace(/^v/i, '').split('+', 1)[0] ?? '';
  const dashIdx = withoutBuild.indexOf('-');
  const coreStr = dashIdx === -1 ? withoutBuild : withoutBuild.slice(0, dashIdx);
  const preStr = dashIdx === -1 ? '' : withoutBuild.slice(dashIdx + 1);
  const nums = coreStr.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return {
    core: [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0],
    pre: preStr ? preStr.split('.').filter((s) => s.length > 0) : [],
  };
}

/**
 * SemVer 2.0.0 comparator: returns `1` if `a > b`, `-1` if `a < b`, `0` if equal.
 * Properly compares numeric prerelease identifiers (e.g. `1.0.0-alpha.10 > 1.0.0-alpha.2`).
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa.core[i]! !== pb.core[i]!) return pa.core[i]! > pb.core[i]! ? 1 : -1;
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;

  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i += 1) {
    const ia = pa.pre[i];
    const ib = pb.pre[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;
    const aNum = NUMERIC_ID_RE.test(ia);
    const bNum = NUMERIC_ID_RE.test(ib);
    if (aNum && bNum) {
      const na = Number(ia);
      const nb = Number(ib);
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (aNum && !bNum) {
      return -1;
    } else if (!aNum && bNum) {
      return 1;
    } else {
      return ia > ib ? 1 : -1;
    }
  }
  return 0;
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

function pathExistsOrSymlink(target: string): boolean {
  try {
    fs.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function removeExistingPath(target: string): void {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(target);
  } catch {
    return;
  }
  if (st.isSymbolicLink() || st.isFile()) {
    fs.unlinkSync(target);
  } else {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

async function runCmdAsync(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs = 120_000,
  opts?: { shell?: boolean },
): Promise<{ ok: boolean; stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;

    const child = spawn(cmd, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: opts?.shell ?? false,
    });

    const finish = (code: number, extraErr?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderrBase = Buffer.concat(stderrChunks).toString('utf8');
      const stderr = extraErr ? (stderrBase ? `${stderrBase}\n${extraErr}` : extraErr) : stderrBase;
      resolve({ ok: code === 0 && !extraErr && !timedOut, stdout, stderr, code });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 2_000);
      killTimer.unref?.();
      finish(124, `Command timed out after ${timeoutMs}ms`);
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes + chunk.byteLength <= MAX_CMD_OUTPUT_BYTES) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.byteLength;
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes + chunk.byteLength <= MAX_CMD_OUTPUT_BYTES) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.byteLength;
      }
    });

    child.on('error', (err) => {
      finish(1, err.message);
    });

    child.on('close', (code) => {
      finish(code ?? 1);
    });
  });
}

function parseTarVerboseSize(line: string): number {
  // GNU tar: -rw-r--r-- user/group 1234 2026-12-26 12:00 path
  const gnu = /^\S+\s+\S+\s+(\d+)\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+/.exec(line);
  if (gnu) return Number.parseInt(gnu[1]!, 10) || 0;
  // BSD/macOS/Windows tar: -rw-r--r--  0 user group 1234 Dec 26 12:00 path
  const bsd = /^\S+\s+\d+\s+\S+\s+\S+\s+(\d+)\s+[A-Za-z]{3}\s+\d{1,2}\s+\S+\s+/.exec(line);
  if (bsd) return Number.parseInt(bsd[1]!, 10) || 0;
  return 0;
}

function isUnsafeArchiveEntryPath(entry: string): boolean {
  if (!entry || entry.includes('\0')) return true;
  if (entry.startsWith('/') || entry.startsWith('\\')) return true;
  if (/^[a-zA-Z]:/.test(entry)) return true;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(entry)) return true;
  return false;
}

function verifyExtractedTree(destDir: string): void {
  const realDest = fs.realpathSync(destDir);
  let fileCount = 0;
  let totalBytes = 0;
  const stack: string[] = [destDir];

  while (stack.length > 0) {
    const dir = stack.pop()!;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        throw new Error(`Blocked symlink inside extracted archive: ${path.relative(destDir, full)}`);
      }
      if (!st.isFile() && !st.isDirectory()) {
        throw new Error(`Blocked special file inside extracted archive: ${path.relative(destDir, full)}`);
      }
      const real = fs.realpathSync(full);
      if (real !== realDest && !real.startsWith(`${realDest}${path.sep}`)) {
        throw new Error(`Extracted archive entry escaped staging root: ${path.relative(destDir, full)}`);
      }
      fileCount += 1;
      if (fileCount > MAX_EXTRACT_FILES) {
        throw new Error(`Archive exceeds maximum allowed file count (${MAX_EXTRACT_FILES})`);
      }
      if (st.isFile()) {
        totalBytes += st.size;
        if (totalBytes > MAX_EXTRACT_TOTAL_BYTES) {
          throw new Error(`Archive exceeds maximum extracted size (${MAX_EXTRACT_TOTAL_BYTES} bytes)`);
        }
      } else if (st.isDirectory()) {
        stack.push(full);
      }
    }
  }
}

/**
 * Safely extract a `.tgz` / `.tar.gz` archive using async system `tar` after:
 * 1. Verbose inspection (`tar -tvzf`) rejecting symlinks (`l`), hardlinks (`h`), device nodes (`c`/`b`),
 *    FIFOs (`p`), sockets (`s`), and enforcing file-count & uncompressed byte ceilings (anti-tar-bomb).
 * 2. Path inspection (`tar -tzf`) rejecting POSIX/Windows traversal (`../`, `..\`), absolute paths, and drive prefixes (`C:`).
 * 3. Post-extraction `lstatSync` + `realpathSync` boundary verification inside `destDir`.
 */
export async function extractTarballSafely(tarballPath: string, destDir: string): Promise<string> {
  const cwd = path.dirname(tarballPath);
  const verbose = await runCmdAsync('tar', ['-tvzf', tarballPath], cwd, 30_000);
  if (!verbose.ok) {
    throw new Error(`Failed to inspect archive: ${verbose.stderr || 'invalid tar.gz'}`);
  }
  const verboseLines = verbose.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (verboseLines.length === 0) throw new Error('Archive is empty');
  if (verboseLines.length > MAX_EXTRACT_FILES) {
    throw new Error(`Archive exceeds maximum allowed file count (${MAX_EXTRACT_FILES})`);
  }

  let declaredTotalBytes = 0;
  for (const line of verboseLines) {
    const typeChar = line[0] ?? '';
    if (typeChar === 'l' || typeChar === 'h') {
      throw new Error(`Blocked symlink/hardlink entry in archive: ${line.slice(0, 120)}`);
    }
    if (typeChar === 'c' || typeChar === 'b' || typeChar === 'p' || typeChar === 's') {
      throw new Error(`Blocked special device/FIFO entry in archive: ${line.slice(0, 120)}`);
    }
    if (typeChar !== '-' && typeChar !== 'd') {
      throw new Error(`Blocked unsupported tar entry type "${typeChar}": ${line.slice(0, 120)}`);
    }
    if (typeChar === '-') {
      declaredTotalBytes += parseTarVerboseSize(line);
      if (declaredTotalBytes > MAX_EXTRACT_TOTAL_BYTES) {
        throw new Error(`Archive exceeds maximum extracted size (${MAX_EXTRACT_TOTAL_BYTES} bytes)`);
      }
    }
  }

  const list = await runCmdAsync('tar', ['-tzf', tarballPath], cwd, 30_000);
  if (!list.ok) {
    throw new Error(`Failed to list archive paths: ${list.stderr || 'invalid tar.gz'}`);
  }
  const entries = list.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error('Archive is empty');
  if (entries.length > MAX_EXTRACT_FILES) {
    throw new Error(`Archive exceeds maximum allowed file count (${MAX_EXTRACT_FILES})`);
  }
  for (const entry of entries) {
    if (isUnsafeArchiveEntryPath(entry)) {
      throw new Error(`Blocked unsafe archive entry (path traversal): ${entry}`);
    }
  }

  fs.mkdirSync(destDir, { recursive: true });
  const ext = await runCmdAsync('tar', ['-xzf', tarballPath, '-C', destDir], destDir, 60_000);
  if (!ext.ok) {
    throw new Error(`Failed to extract archive: ${ext.stderr}`);
  }

  // Defense-in-depth post-extraction boundary check
  verifyExtractedTree(destDir);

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
  /** Optional hook invoked after staging scan and strictly before modifying the target plugin directory. */
  onBeforeSwap?: (info: { dir: string; name: string; version?: string; scan: CapabilityScanResult }) => void;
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
  const safeMetaUrl = await assertSafeRemoteHttpsUrl(metaUrl);
  const res = await fetchWithTimeout(safeMetaUrl.toString(), { timeoutMs: 12_000, ssrfSafe: true });
  if (!res.ok) {
    throw new Error(`npm registry returned HTTP ${res.status} for ${pkgName}@${tagOrVersion}`);
  }
  const meta = (await res.json()) as { version?: string; dist?: { tarball?: string } };
  const tarballUrl = meta.dist?.tarball;
  if (!tarballUrl) {
    throw new Error(`npm metadata for ${pkgName}@${tagOrVersion} does not contain dist.tarball`);
  }
  // Validate dist.tarball against SSRF before downloading
  await assertSafeRemoteHttpsUrl(tarballUrl);
  return { tarballUrl, version: meta.version ?? tagOrVersion, pkgName };
}

function githubApiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  const token = (process.env['GITHUB_TOKEN'] || process.env['GH_TOKEN'] || '').trim();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export async function resolveGithubArchiveUrl(
  spec: string,
  settings: MarketSettings,
): Promise<{ archiveUrl: string; slug: string; ref: string }> {
  let clean = spec.trim();
  const urlMatch =
    /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?:\/tree\/([A-Za-z0-9._/-]+))?\/?$/i.exec(
      clean,
    );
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
    try {
      const res = await fetchWithTimeout(`https://api.github.com/repos/${slug}`, {
        timeoutMs: 8_000,
        headers: githubApiHeaders(),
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
  // Encode each path segment separately so branch names containing `/` (e.g. `release/v2`) remain valid
  const encodedRef = ref
    .split('/')
    .filter((s) => s.length > 0)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const archiveUrl = `https://codeload.github.com/${slug}/tar.gz/${encodedRef}`;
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
        preparedDir = await extractTarballSafely(localAbs, path.join(stagingRoot, 'extracted'));
      } else if (stat.isDirectory()) {
        const validated = validateExtractedPlugin(localAbs);
        const dirName = sanitizeDirName(req.targetDir || validated.name);
        finalTargetPath = path.join(pluginsDir, dirName);
        if (path.resolve(finalTargetPath) === localAbs) {
          throw new Error('Target directory is identical to source directory');
        }
        const scan = scanPluginDirectory(localAbs);

        if (req.linkLocal) {
          req.onBeforeSwap?.({ dir: dirName, name: validated.name, version: validated.version, scan });
          const lockPath = path.join(store.dataDir, '.locks', `${dirName}.lock`);
          return await withFileLock(lockPath, async () => {
            const replacedExisting = pathExistsOrSymlink(finalTargetPath);
            if (replacedExisting) {
              removeExistingPath(finalTargetPath);
            }
            fs.symlinkSync(localAbs, finalTargetPath, process.platform === 'win32' ? 'junction' : 'dir');
            const now = new Date().toISOString();
            const prev = store.getManagedMeta(dirName);
            store.setManagedMeta({
              dir: dirName,
              pluginName: validated.name,
              installSource: 'local',
              installSpec: localAbs,
              installedAt: prev?.installedAt ?? now,
              updatedAt: now,
              version: validated.version,
              catalogId: req.catalogPlugin?.id ?? prev?.catalogId,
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
          });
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
      const res = await fetchWithTimeout(resolved.tarballUrl, { timeoutMs: 45_000, ssrfSafe: true });
      if (!res.ok) throw new Error(`Failed to download npm tarball (HTTP ${res.status})`);
      const buf = await readResponseBufferWithLimit(res, MAX_TARBALL_DOWNLOAD_BYTES);
      fs.writeFileSync(tgzFile, buf);
      preparedDir = await extractTarballSafely(tgzFile, path.join(stagingRoot, 'extracted'));
    } else if (sourceKind === 'github') {
      const resolved = await resolveGithubArchiveUrl(spec, settings);
      githubSlug = resolved.slug;
      fs.mkdirSync(stagingRoot, { recursive: true });
      const tgzFile = path.join(stagingRoot, 'repo.tgz');
      const { buffer } = await fetchGithubBuffer(resolved.archiveUrl, {
        region: settings.region,
        customProxy: settings.githubProxy,
        maxBytes: MAX_TARBALL_DOWNLOAD_BYTES,
      });
      fs.writeFileSync(tgzFile, buffer);
      preparedDir = await extractTarballSafely(tgzFile, path.join(stagingRoot, 'extracted'));
    } else if (sourceKind === 'tarball') {
      const safeTarballUrl = await assertSafeRemoteHttpsUrl(spec);
      tarballUrl = safeTarballUrl.toString();
      fs.mkdirSync(stagingRoot, { recursive: true });
      const tgzFile = path.join(stagingRoot, 'remote.tgz');
      const isGh = /^https:\/\/(github\.com|codeload\.github\.com|objects\.githubusercontent\.com)\//i.test(tarballUrl);
      const buffer = isGh
        ? (
            await fetchGithubBuffer(tarballUrl, {
              region: settings.region,
              customProxy: settings.githubProxy,
              maxBytes: MAX_TARBALL_DOWNLOAD_BYTES,
            })
          ).buffer
        : await (async () => {
            const r = await fetchWithTimeout(tarballUrl, { timeoutMs: 45_000, ssrfSafe: true });
            if (!r.ok) throw new Error(`Tarball download failed with HTTP ${r.status}`);
            return readResponseBufferWithLimit(r, MAX_TARBALL_DOWNLOAD_BYTES);
          })();
      fs.writeFileSync(tgzFile, buffer);
      preparedDir = await extractTarballSafely(tgzFile, path.join(stagingRoot, 'extracted'));
    } else {
      throw new Error(`Unsupported install source kind: "${String(sourceKind)}"`);
    }

    const validated = validateExtractedPlugin(preparedDir);
    const dirName = sanitizeDirName(req.targetDir || validated.name);
    finalTargetPath = path.join(pluginsDir, dirName);

    // Scan BEFORE installing dependencies or swapping into pluginsDir so newly discovered red-lines abort early
    const scan = scanPluginDirectory(preparedDir);
    req.onBeforeSwap?.({
      dir: dirName,
      name: validated.name,
      version: validated.version ?? resolvedVersion,
      scan,
    });

    // Install runtime dependencies if package.json declares dependencies and node_modules isn't bundled
    if (validated.hasDependencies && !fs.existsSync(path.join(preparedDir, 'node_modules'))) {
      const isWin = process.platform === 'win32';
      const npmCmd = isWin ? 'npm.cmd' : 'npm';
      const npmArgs = ['install', '--omit=dev', '--no-audit', '--no-fund'];
      if (!allowScripts) npmArgs.push('--ignore-scripts');
      if (settings.npmRegistry) {
        npmArgs.push(`--registry=${settings.npmRegistry}`);
      } else if (settings.region === 'cn') {
        npmArgs.push('--registry=https://registry.npmmirror.com');
      }
      // On Windows Node >= 22 (CVE-2024-27980), spawning `.cmd` requires `shell: true`
      const installRes = await runCmdAsync(npmCmd, npmArgs, preparedDir, 180_000, { shell: isWin });
      if (!installRes.ok) {
        throw new Error(`npm install failed: ${redactText(installRes.stderr || installRes.stdout).slice(0, 400)}`);
      }
    }

    const lockPath = path.join(store.dataDir, '.locks', `${dirName}.lock`);
    const replacedExisting = await withFileLock(lockPath, async () => {
      // Use lstatSync check so broken symlinks at finalTargetPath are properly replaced
      const hadExisting = pathExistsOrSymlink(finalTargetPath);
      if (hadExisting) {
        backupPath = path.join(pluginsDir, `.agy-market-bak-${dirName}-${Date.now().toString(36)}`);
        fs.renameSync(finalTargetPath, backupPath);
      }

      try {
        fs.renameSync(preparedDir, finalTargetPath);
      } catch (swapErr) {
        if (backupPath && pathExistsOrSymlink(backupPath) && !pathExistsOrSymlink(finalTargetPath)) {
          fs.renameSync(backupPath, finalTargetPath);
        }
        throw swapErr;
      }

      if (backupPath && pathExistsOrSymlink(backupPath)) {
        removeExistingPath(backupPath);
        backupPath = null;
      }

      const now = new Date().toISOString();
      const prev = store.getManagedMeta(dirName);
      store.setManagedMeta({
        dir: dirName,
        pluginName: validated.name,
        installSource: sourceKind,
        installSpec: spec,
        npm: sourceKind === 'npm' ? npmName : undefined,
        github: githubSlug,
        tarball: tarballUrl,
        installedAt: prev?.installedAt ?? now,
        updatedAt: now,
        version: validated.version ?? resolvedVersion,
        catalogId: req.catalogPlugin?.id ?? prev?.catalogId,
      });
      store.clearDismissedUpdate(dirName);
      store.log('install', true, dirName, `${sourceKind}:${spec} v${validated.version ?? resolvedVersion ?? 'unknown'}`);
      return hadExisting;
    });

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
    if (pathExistsOrSymlink(stagingRoot)) {
      try {
        fs.rmSync(stagingRoot, { recursive: true, force: true });
      } catch {
        // leave for diagnostics cleanup
      }
    }
    if (backupPath && pathExistsOrSymlink(backupPath) && finalTargetPath && !pathExistsOrSymlink(finalTargetPath)) {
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
    throw new Error(
      'Refusing to uninstall agy-market from inside itself; use CLI `agy-market uninstall` or Antigravity Customizations.',
    );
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

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const maxWorkers = Math.max(1, Math.min(limit, items.length));
  let idx = 0;
  const runners: Promise<void>[] = [];
  for (let w = 0; w < maxWorkers; w += 1) {
    runners.push(
      (async () => {
        while (true) {
          const current = idx;
          idx += 1;
          if (current >= items.length) break;
          await worker(items[current]!);
        }
      })(),
    );
  }
  await Promise.all(runners);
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
  const ghHeaders = githubApiHeaders();

  const results: UpdateCheckItem[] = [];

  await runWithConcurrency(installed, UPDATE_CHECK_CONCURRENCY, async (plugin) => {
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
          headers: ghHeaders,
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
  });

  store.setLastUpdateCheck(new Date().toISOString());
  results.sort((a, b) => Number(b.updateAvailable) - Number(a.updateAvailable) || a.name.localeCompare(b.name));
  return results;
}
