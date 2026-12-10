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

/**
 * Strip single-line `//`, block `/* ... *\/` comments, and trailing commas from JSONC
 * while preserving strings accurately. Matches Antigravity's JSONC plugin.json loader.
 */
export function parseJsonc(raw: string): unknown {
  let out = '';
  let i = 0;
  let inString = false;
  let escaped = false;

  while (i < raw.length) {
    const ch = raw[i]!;
    const next = raw[i + 1];
    if (inString) {
      out += ch;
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
      out += ch;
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
    out += ch;
    i += 1;
  }

  // Strip trailing commas before } or ]
  const cleaned = out.replace(/,\s*([}\]])/g, '$1');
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

    const components: PluginComponents = {
      skills: brokenSymlink ? [] : listSubdirsWithFile(path.join(fullPath, 'skills'), 'SKILL.md'),
      rules: brokenSymlink ? [] : listMarkdownFiles(path.join(fullPath, 'rules')),
      agents: brokenSymlink ? [] : listMarkdownFiles(path.join(fullPath, 'agents')),
      hooks: !brokenSymlink && fs.existsSync(path.join(fullPath, 'hooks.json')),
      mcpServers,
      hasLogo:
        !brokenSymlink &&
        typeof manifest?.logo === 'string' &&
        !manifest.logo.startsWith('/') &&
        !/^https?:\/\//i.test(manifest.logo) &&
        fs.existsSync(path.join(fullPath, manifest.logo)),
      hasMcpApp: scan.capabilities.includes('mcp-app'),
    };

    const managed = state.managed[entry.name];
    const pkgName = typeof pkg?.name === 'string' ? pkg.name.trim() : undefined;
    const catalogMatch =
      catalogByName.get(name.toLowerCase()) ??
      (pkgName ? catalogByNpm.get(pkgName.toLowerCase()) : undefined);

    const repository = normalizeRepoUrl(manifest?.repository ?? pkg?.repository) ?? catalogMatch?.url;
    const githubMatch = repository?.match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);

    results.push({
      dir: entry.name,
      name,
      displayName,
      version,
      description,
      path: fullPath,
      isSymlink,
      symlinkTarget,
      brokenSymlink: brokenSymlink || undefined,
      managedByMarket: Boolean(managed),
      isSelf: name === 'agy-market' || entry.name === 'agy-market',
      installSource: managed?.installSource,
      installSpec: managed?.installSpec,
      npm: managed?.npm ?? catalogMatch?.npm ?? (pkgName && !pkgName.startsWith('@internal/') ? pkgName : undefined),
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
