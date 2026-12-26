import * as fs from 'node:fs';
import * as path from 'node:path';
import { scanPluginDirectory } from '../scanner/capabilities.js';
import { checkPluginDirectoryCompatibility } from './compatibility.js';
import type { CatalogPlugin, InstalledPlugin, MarketStateData, PluginComponents } from '../types.js';

export const ALLOWED_PLUGIN_MANIFEST_FIELDS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
]);

export const ICON_MIME_BY_EXT: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
};

const MAX_LOCAL_ICON_BYTES = 64 * 1024;

export type SafeLogoResult =
  | { ok: true; filePath: string; ext: string; mime: string }
  | { ok: false; reason: 'invalid' | 'traversal' | 'symlink' | 'missing' | 'not-file' };

/**
 * Strictly validate and resolve a plugin-relative logo path:
 * - Rejects URLs, absolute paths, Windows drive letters, NUL bytes, and `..` traversal segments.
 * - Rejects symlinks on any path segment inside `pluginDir` via `lstatSync`.
 * - Verifies `realpathSync` falls strictly inside `realpathSync(pluginDir)`.
 */
export function resolveSafePluginLogoPath(pluginDir: string, logoRel: unknown): SafeLogoResult {
  if (typeof logoRel !== 'string') return { ok: false, reason: 'invalid' };
  const cleaned = logoRel.trim();
  if (!cleaned || cleaned.includes('\0')) return { ok: false, reason: 'invalid' };
  if (
    cleaned.startsWith('/') ||
    cleaned.startsWith('\\') ||
    /^[a-zA-Z]:/.test(cleaned) ||
    /^https?:\/\//i.test(cleaned)
  ) {
    return { ok: false, reason: 'invalid' };
  }
  if (/(^|[\\/])\.\.([\\/]|$)/.test(cleaned)) {
    return { ok: false, reason: 'traversal' };
  }

  const resolvedRoot = path.resolve(pluginDir);
  const target = path.resolve(resolvedRoot, cleaned);
  if (!target.startsWith(`${resolvedRoot}${path.sep}`)) {
    return { ok: false, reason: 'traversal' };
  }

  const ext = path.extname(target).toLowerCase();
  const mime = ICON_MIME_BY_EXT[ext];
  if (!mime) return { ok: false, reason: 'invalid' };

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(resolvedRoot);
  } catch {
    return { ok: false, reason: 'missing' };
  }

  // Walk every relative segment inside pluginDir and reject symlinks before reading
  const relFromRoot = path.relative(resolvedRoot, target);
  const segments = relFromRoot.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  for (let idx = 0; idx < segments.length; idx += 1) {
    cursor = path.join(cursor, segments[idx]!);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(cursor);
    } catch {
      return { ok: false, reason: 'missing' };
    }
    if (st.isSymbolicLink()) {
      return { ok: false, reason: 'symlink' };
    }
    if (idx === segments.length - 1 && !st.isFile()) {
      return { ok: false, reason: 'not-file' };
    }
  }

  try {
    const realTarget = fs.realpathSync(target);
    if (!realTarget.startsWith(`${realRoot}${path.sep}`)) {
      return { ok: false, reason: 'symlink' };
    }
    return { ok: true, filePath: realTarget, ext, mime };
  } catch {
    return { ok: false, reason: 'missing' };
  }
}

export function readLocalLogoDataUri(pluginDir: string, logoRel: unknown): string | null {
  const checked = resolveSafePluginLogoPath(pluginDir, logoRel);
  if (!checked.ok) return null;
  try {
    const stat = fs.lstatSync(checked.filePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size === 0 || stat.size > MAX_LOCAL_ICON_BYTES) {
      return null;
    }
    const buf = fs.readFileSync(checked.filePath);
    return `data:${checked.mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * Strip single-line `//`, block `/* ... *\/` comments, and trailing commas from JSONC
 * while preserving strings accurately (including `", ]"` inside string values).
 * Matches Antigravity's JSONC plugin.json loader.
 */
export function parseJsonc(raw: string): unknown {
  let noComments = '';
  let i = 0;
  let inString = false;
  let escaped = false;

  while (i < raw.length) {
    const ch = raw[i]!;
    const next = raw[i + 1];
    if (inString) {
      noComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      noComments += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    noComments += ch;
    i += 1;
  }

  // Strip trailing commas before } or ] ONLY outside string literals
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < noComments.length; j += 1) {
    const ch = noComments[j]!;
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < noComments.length && /\s/.test(noComments[k]!)) k += 1;
      const after = noComments[k];
      if (after === '}' || after === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return JSON.parse(cleaned);
}

function readJsonFileSafe(filePath: string): Record<string, unknown> | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = parseJsonc(fs.readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function listSubdirsWithFile(parentDir: string, filename: string): string[] {
  if (!fs.existsSync(parentDir)) return [];
  try {
    return fs
      .readdirSync(parentDir, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && fs.existsSync(path.join(parentDir, e.name, filename)))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

function listMarkdownFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md'))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

function normalizeRepoUrl(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw.replace(/^git\+/, '').replace(/\.git$/, '');
  if (raw && typeof raw === 'object' && typeof (raw as { url?: unknown }).url === 'string') {
    return ((raw as { url: string }).url).replace(/^git\+/, '').replace(/\.git$/, '');
  }
  return undefined;
}

function normalizeAuthor(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string') {
    return ((raw as { name: string }).name).trim();
  }
  return undefined;
}

function findGroupForPlugin(state: MarketStateData, dir: string): string | undefined {
  for (const g of state.groupOrder) {
    if (state.groups[g]?.includes(dir)) return g;
  }
  return undefined;
}

export function isStagingOrBackupDirName(name: string): boolean {
  return name.startsWith('.agy-market-tmp-') || name.startsWith('.agy-market-bak-');
}

export function scanInstalledPlugins(
  pluginsDir: string,
  state: MarketStateData,
  catalog: CatalogPlugin[] = [],
): InstalledPlugin[] {
  if (!fs.existsSync(pluginsDir)) return [];

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const catalogByName = new Map<string, CatalogPlugin>();
  const catalogByNpm = new Map<string, CatalogPlugin>();
  for (const c of catalog) {
    catalogByName.set(c.name.toLowerCase(), c);
    if (c.npm) catalogByNpm.set(c.npm.toLowerCase(), c);
  }

  const results: InstalledPlugin[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(pluginsDir, entry.name);
    let lstat: fs.Stats;
    try {
      lstat = fs.lstatSync(fullPath);
    } catch {
      continue;
    }

    const isSymlink = lstat.isSymbolicLink();
    let symlinkTarget: string | undefined;
    let brokenSymlink = false;
    let isDir = lstat.isDirectory();

    if (isSymlink) {
      try {
        symlinkTarget = fs.readlinkSync(fullPath);
        const targetStat = fs.statSync(fullPath);
        isDir = targetStat.isDirectory();
      } catch {
        brokenSymlink = true;
        isDir = true;
      }
    }
    if (!isDir) continue;

    const issues: string[] = [];
    const manifestPath = path.join(fullPath, 'plugin.json');
    const pkgPath = path.join(fullPath, 'package.json');
    const mcpPath = path.join(fullPath, 'mcp_config.json');

    let manifest: Record<string, unknown> | null = null;
    if (brokenSymlink) {
      issues.push('Broken symlink target');
    } else if (!fs.existsSync(manifestPath)) {
      issues.push('Missing plugin.json');
    } else {
      manifest = readJsonFileSafe(manifestPath);
      if (!manifest) issues.push('Malformed plugin.json');
    }

    const pkg = brokenSymlink ? null : readJsonFileSafe(pkgPath);
    const mcpCfg = brokenSymlink ? null : readJsonFileSafe(mcpPath);

    const name =
      typeof manifest?.name === 'string' && manifest.name.trim() ? manifest.name.trim() : entry.name;
    const displayName =
      typeof manifest?.displayName === 'string' && manifest.displayName.trim()
        ? manifest.displayName.trim()
        : name;
    const version =
      typeof manifest?.version === 'string' && manifest.version.trim()
        ? manifest.version.trim()
        : typeof pkg?.version === 'string' && pkg.version.trim()
          ? pkg.version.trim()
          : undefined;
    const description =
      typeof manifest?.description === 'string' && manifest.description.trim()
        ? manifest.description.trim()
        : typeof pkg?.description === 'string' && pkg.description.trim()
          ? pkg.description.trim()
          : '';

    const mcpServersObj =
      mcpCfg?.mcpServers && typeof mcpCfg.mcpServers === 'object' && !Array.isArray(mcpCfg.mcpServers)
        ? (mcpCfg.mcpServers as Record<string, unknown>)
        : {};
    const mcpServers = Object.keys(mcpServersObj).sort();

    const scan = brokenSymlink
      ? { capabilities: [], redLines: [], filesScanned: 0 }
      : scanPluginDirectory(fullPath);

    const compatibility = brokenSymlink ? undefined : checkPluginDirectoryCompatibility(fullPath);

    const logoCheck = brokenSymlink ? { ok: false as const, reason: 'missing' as const } : resolveSafePluginLogoPath(fullPath, manifest?.logo);
    const localIcon = logoCheck.ok ? readLocalLogoDataUri(fullPath, manifest?.logo) : null;

    const components: PluginComponents = {
      skills: brokenSymlink ? [] : listSubdirsWithFile(path.join(fullPath, 'skills'), 'SKILL.md'),
      rules: brokenSymlink ? [] : listMarkdownFiles(path.join(fullPath, 'rules')),
      agents: brokenSymlink ? [] : listMarkdownFiles(path.join(fullPath, 'agents')),
      hooks: !brokenSymlink && fs.existsSync(path.join(fullPath, 'hooks.json')),
      mcpServers,
      hasLogo: logoCheck.ok,
      hasMcpApp: scan.capabilities.includes('mcp-app'),
    };

    const managed = state.managed[entry.name];
    const pkgName = typeof pkg?.name === 'string' ? pkg.name.trim() : undefined;
    const isPrivatePkg = pkg?.private === true;
    const isNonNpmInstall =
      managed?.installSource === 'local' ||
      managed?.installSource === 'github' ||
      managed?.installSource === 'tarball';
    // Prevent dependency confusion: private packages and local/github/tarball installs must never auto-match public npm
    const allowPublicNpm = !isPrivatePkg && !isNonNpmInstall;

    const catalogMatch =
      catalogByName.get(name.toLowerCase()) ??
      (allowPublicNpm && pkgName ? catalogByNpm.get(pkgName.toLowerCase()) : undefined);

    const repository = normalizeRepoUrl(manifest?.repository ?? pkg?.repository) ?? catalogMatch?.url;
    const githubMatch = repository?.match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);

    results.push({
      dir: entry.name,
      name,
      displayName,
      version,
      description,
      icon: localIcon ?? catalogMatch?.icon ?? null,
      path: fullPath,
      isSymlink,
      symlinkTarget,
      brokenSymlink: brokenSymlink || undefined,
      managedByMarket: Boolean(managed),
      isSelf: name === 'agy-market' || entry.name === 'agy-market',
      installSource: managed?.installSource,
      installSpec: managed?.installSpec,
      npm: allowPublicNpm
        ? (managed?.npm ?? catalogMatch?.npm ?? (pkgName && !pkgName.startsWith('@internal/') ? pkgName : undefined))
        : undefined,
      github: managed?.github ?? catalogMatch?.github ?? githubMatch?.[1],
      homepage:
        (typeof manifest?.homepage === 'string' ? manifest.homepage : undefined) ??
        (typeof pkg?.homepage === 'string' ? pkg.homepage : undefined) ??
        catalogMatch?.homepage,
      repository,
      author: normalizeAuthor(manifest?.author ?? pkg?.author) ?? catalogMatch?.owner,
      installedAt: managed?.installedAt,
      updatedAt: managed?.updatedAt,
      components,
      capabilities: scan.capabilities,
      capabilityRedLines: scan.redLines,
      note: state.notes[entry.name],
      group: findGroupForPlugin(state, entry.name),
      catalogMatchId: catalogMatch?.id,
      dismissedUpdateVersion: state.dismissedUpdates[entry.name],
      ...(compatibility ? { compatibility } : {}),
      issues,
    });
  }

  results.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return results;
}
