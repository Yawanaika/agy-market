import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  CatalogPlugin,
  CompatibilityIssue,
  CompatibilityRuntimeCheck,
  PluginCompatibilityReport,
} from '../types.js';
import { parseJsonc } from './inventory.js';

interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
}

const RUNTIME_CACHE_TTL_MS = 60_000;
const runtimeCache = new Map<string, { available: boolean; resolvedPath?: string; expiresAt: number }>();

export function clearRuntimeCheckCache(): void {
  runtimeCache.clear();
}

export function parseSemverTuple(raw: string): ParsedVersion | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(cleaned);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: m[2] !== undefined ? Number(m[2]) : 0,
    patch: m[3] !== undefined ? Number(m[3]) : 0,
  };
}

export function compareSemverTuple(a: ParsedVersion, b: ParsedVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

function satisfiesComparator(ver: ParsedVersion, token: string): boolean | null {
  const t = token.trim();
  if (!t || t === '*' || t === 'x' || t === 'X') return true;
  const m =
    /^(>=|<=|>|<|\^|~|=)?\s*v?(\d+(?:\.(?:\d+|x|X|\*)){0,2})(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(t);
  if (!m) return null;
  const op = m[1] || '=';
  const rawParts = m[2]!.split('.');
  const numericParts: number[] = [];
  for (const p of rawParts) {
    if (p === 'x' || p === 'X' || p === '*') break;
    numericParts.push(Number(p));
  }
  if (numericParts.length === 0) return true;
  const target: ParsedVersion = {
    major: numericParts[0] ?? 0,
    minor: numericParts[1] ?? 0,
    patch: numericParts[2] ?? 0,
  };
  const cmp = compareSemverTuple(ver, target);
  switch (op) {
    case '>=':
      return cmp >= 0;
    case '>':
      if (numericParts.length === 1) return ver.major > target.major;
      if (numericParts.length === 2) {
        return ver.major > target.major || (ver.major === target.major && ver.minor > target.minor);
      }
      return cmp > 0;
    case '<=':
      if (numericParts.length === 1) return ver.major <= target.major;
      if (numericParts.length === 2) {
        return ver.major < target.major || (ver.major === target.major && ver.minor <= target.minor);
      }
      return cmp <= 0;
    case '<':
      return cmp < 0;
    case '=':
      if (numericParts.length === 1) return ver.major === target.major;
      if (numericParts.length === 2) return ver.major === target.major && ver.minor === target.minor;
      return cmp === 0;
    case '^': {
      if (cmp < 0) return false;
      if (target.major > 0) return ver.major === target.major;
      if (target.minor > 0) return ver.major === 0 && ver.minor === target.minor;
      return ver.major === 0 && ver.minor === 0 && ver.patch === target.patch;
    }
    case '~': {
      if (cmp < 0) return false;
      if (numericParts.length === 1) return ver.major === target.major;
      return ver.major === target.major && ver.minor === target.minor;
    }
    default:
      return null;
  }
}

/**
 * Evaluate a Node `engines.node` semver range (supports `||`, space-separated AND comparators,
 * spaces between operator and version like `>= 18.0.0`, `.x` wildcards like `20.x`,
 * `>=`, `>`, `<=`, `<`, `^`, `~`, exact, and partial versions like `>=18` or `^20.10`).
 * Returns `null` if the range syntax is unparseable so callers avoid false positives.
 */
export function satisfiesNodeRange(nodeVersion: string, range: string): boolean | null {
  const current = parseSemverTuple(nodeVersion);
  if (!current) return null;
  const trimmed = range.trim();
  if (!trimmed || trimmed === '*') return true;

  const alternatives = trimmed.split('||').map((s) => s.trim()).filter(Boolean);
  if (alternatives.length === 0) return null;

  let anyParsed = false;
  for (const alt of alternatives) {
    // Normalize whitespace between operator and version token (e.g. `>= 18` -> `>=18`)
    const normalizedAlt = alt.replace(/(>=|<=|>|<|\^|~|=)\s+/g, '$1');
    const tokens = normalizedAlt.split(/\s+/).filter(Boolean);
    let altValid = true;
    let altMatched = true;
    for (const tok of tokens) {
      const res = satisfiesComparator(current, tok);
      if (res === null) {
        altValid = false;
        break;
      }
      if (!res) altMatched = false;
    }
    if (altValid) {
      anyParsed = true;
      if (altMatched) return true;
    }
  }
  return anyParsed ? false : null;
}

/**
 * Check whether an executable command exists on `PATH` (or as an absolute file path).
 */
export function resolveBinaryOnPath(
  command: string,
  envPath: string = process.env['PATH'] ?? '',
  platform: NodeJS.Platform = process.platform,
): { available: boolean; resolvedPath?: string } {
  const cmd = command.trim();
  if (!cmd) return { available: false };

  // Absolute or relative path to a binary
  if (path.isAbsolute(cmd) || cmd.includes('/') || (platform === 'win32' && cmd.includes('\\'))) {
    try {
      const st = fs.statSync(cmd);
      if (st.isFile()) return { available: true, resolvedPath: cmd };
    } catch {
      // fall through
    }
    return { available: false };
  }

  const cacheKey = `${platform}::${envPath}::${cmd}`;
  const now = Date.now();
  const cached = runtimeCache.get(cacheKey);
  if (cached && now < cached.expiresAt) {
    return { available: cached.available, ...(cached.resolvedPath ? { resolvedPath: cached.resolvedPath } : {}) };
  }

  const dirs = envPath.split(path.delimiter).filter(Boolean);
  const exts =
    platform === 'win32'
      ? (process.env['PATHEXT'] ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, ext && !cmd.toLowerCase().endsWith(ext.toLowerCase()) ? `${cmd}${ext}` : cmd);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile()) {
          if (platform !== 'win32') {
            try {
              fs.accessSync(candidate, fs.constants.X_OK);
            } catch {
              continue;
            }
          }
          const result = { available: true, resolvedPath: candidate };
          runtimeCache.set(cacheKey, { ...result, expiresAt: now + RUNTIME_CACHE_TTL_MS });
          return result;
        }
      } catch {
        // continue searching PATH
      }
    }
  }

  const miss = { available: false };
  runtimeCache.set(cacheKey, { ...miss, expiresAt: now + RUNTIME_CACHE_TTL_MS });
  return miss;
}

function checkPlatformList(list: unknown, current: string): boolean {
  if (!Array.isArray(list) || list.length === 0) return true;
  const entries = list.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim());
  if (entries.length === 0) return true;
  const negatives = entries.filter((e) => e.startsWith('!')).map((e) => e.slice(1));
  const positives = entries.filter((e) => !e.startsWith('!'));
  if (negatives.includes(current)) return false;
  if (positives.length > 0 && !positives.includes(current)) return false;
  return true;
}

export function checkPluginDirectoryCompatibility(
  pluginDir: string,
  opts?: {
    nodeVersion?: string;
    platform?: NodeJS.Platform;
    arch?: string;
    resolveBinary?: (cmd: string) => { available: boolean; resolvedPath?: string };
  },
): PluginCompatibilityReport {
  const nodeVersion = opts?.nodeVersion ?? process.version;
  const platform = opts?.platform ?? process.platform;
  const arch = opts?.arch ?? process.arch;
  const resolveBin = opts?.resolveBinary ?? ((cmd: string) => resolveBinaryOnPath(cmd, process.env['PATH'] ?? '', platform));

  const issues: CompatibilityIssue[] = [];
  const checkedRuntimes: CompatibilityRuntimeCheck[] = [];
  const seenCommands = new Set<string>();
  let requiredNode: string | undefined;

  // 1. Inspect package.json (`engines.node`, `os`, `cpu`)
  const pkgPath = path.join(pluginDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        engines?: { node?: unknown };
        os?: unknown;
        cpu?: unknown;
      };
      if (typeof pkg.engines?.node === 'string' && pkg.engines.node.trim()) {
        requiredNode = pkg.engines.node.trim();
        const ok = satisfiesNodeRange(nodeVersion, requiredNode);
        if (ok === false) {
          issues.push({
            code: 'node-version-mismatch',
            severity: 'warning',
            message: {
              zh: `插件要求 Node.js ${requiredNode}，当前环境为 ${nodeVersion}。`,
              en: `Plugin requires Node.js ${requiredNode}, current runtime is ${nodeVersion}.`,
            },
            detail: `engines.node=${requiredNode}, current=${nodeVersion}`,
          });
        }
      }
      if (!checkPlatformList(pkg.os, platform)) {
        issues.push({
          code: 'os-mismatch',
          severity: 'error',
          message: {
            zh: `插件声明不支持当前操作系统 (${platform})。`,
            en: `Plugin does not declare support for current OS (${platform}).`,
          },
          detail: `os=${JSON.stringify(pkg.os)}, current=${platform}`,
        });
      }
      if (!checkPlatformList(pkg.cpu, arch)) {
        issues.push({
          code: 'cpu-mismatch',
          severity: 'error',
          message: {
            zh: `插件声明不支持当前 CPU 架构 (${arch})。`,
            en: `Plugin does not declare support for current CPU arch (${arch}).`,
          },
          detail: `cpu=${JSON.stringify(pkg.cpu)}, current=${arch}`,
        });
      }
    } catch {
      // Malformed package.json is handled by diagnostics
    }
  }

  // 2. Inspect mcp_config.json command binaries
  const mcpPath = path.join(pluginDir, 'mcp_config.json');
  if (fs.existsSync(mcpPath)) {
    try {
      const mcp = parseJsonc(fs.readFileSync(mcpPath, 'utf8')) as {
        mcpServers?: Record<string, { command?: unknown; url?: unknown; serverUrl?: unknown }>;
      };
      const servers = mcp?.mcpServers ?? {};
      for (const [srvName, cfg] of Object.entries(servers)) {
        if (!cfg || typeof cfg !== 'object') continue;
        if (typeof cfg.command !== 'string' || !cfg.command.trim()) continue;
        const rawCmd = cfg.command.trim().replace(/\$\{PLUGIN_ROOT\}/g, pluginDir);
        if (seenCommands.has(rawCmd)) continue;
        seenCommands.add(rawCmd);
        const res = resolveBin(rawCmd);
        checkedRuntimes.push({
          name: rawCmd,
          available: res.available,
          ...(res.resolvedPath ? { resolvedPath: res.resolvedPath } : {}),
        });
        if (!res.available) {
          issues.push({
            code: 'missing-runtime-binary',
            severity: 'error',
            message: {
              zh: `MCP 服务 "${srvName}" 需要命令 "${rawCmd}"，但未在系统 PATH 中找到。`,
              en: `MCP server "${srvName}" requires binary "${rawCmd}", which was not found on PATH.`,
            },
            detail: `server=${srvName}, command=${rawCmd}`,
          });
        }
      }
    } catch {
      // Malformed mcp_config.json handled by diagnostics
    }
  }

  const missingRuntimes = checkedRuntimes.filter((r) => !r.available).map((r) => r.name);
  const hasError = issues.some((i) => i.severity === 'error');
  const hasWarning = issues.some((i) => i.severity === 'warning');

  return {
    status: hasError ? 'incompatible' : hasWarning ? 'warning' : 'compatible',
    nodeVersion,
    ...(requiredNode ? { requiredNode } : {}),
    missingRuntimes,
    checkedRuntimes,
    issues,
  };
}

/**
 * Lightweight pre-install compatibility check for a catalog plugin before downloading.
 */
export function checkCatalogPluginCompatibility(
  plugin: CatalogPlugin,
  opts?: {
    nodeVersion?: string;
    platform?: NodeJS.Platform;
    resolveBinary?: (cmd: string) => { available: boolean; resolvedPath?: string };
  },
): PluginCompatibilityReport {
  const nodeVersion = opts?.nodeVersion ?? process.version;
  const platform = opts?.platform ?? process.platform;
  const resolveBin = opts?.resolveBinary ?? ((cmd: string) => resolveBinaryOnPath(cmd, process.env['PATH'] ?? '', platform));

  const checkedRuntimes: CompatibilityRuntimeCheck[] = [];
  const issues: CompatibilityIssue[] = [];
  const candidates = new Set<string>();

  if (plugin.npm || (plugin.components?.mcpServers && plugin.components.mcpServers.length > 0)) {
    candidates.add('node');
  }
  const kwText = `${(plugin.keywords ?? []).join(' ')} ${plugin.description?.en ?? ''} ${plugin.name}`.toLowerCase();
  if (/\b(uvx|uv)\b/.test(kwText)) candidates.add('uvx');
  if (/\b(python3|python|pypi)\b/.test(kwText) && (plugin.components?.mcpServers?.length ?? 0) > 0) {
    candidates.add('python3');
  }

  for (const bin of candidates) {
    const res = resolveBin(bin);
    checkedRuntimes.push({
      name: bin,
      available: res.available,
      ...(res.resolvedPath ? { resolvedPath: res.resolvedPath } : {}),
    });
    if (!res.available) {
      issues.push({
        code: 'missing-runtime-binary',
        severity: bin === 'node' ? 'error' : 'warning',
        message: {
          zh: `该插件可能需要 "${bin}" 运行时，但未在系统 PATH 中检测到。`,
          en: `This plugin may require "${bin}", which was not detected on PATH.`,
        },
        detail: `inferred-runtime=${bin}`,
      });
    }
  }

  const missingRuntimes = checkedRuntimes.filter((r) => !r.available).map((r) => r.name);
  const hasError = issues.some((i) => i.severity === 'error');
  const hasWarning = issues.some((i) => i.severity === 'warning');

  return {
    status: hasError ? 'incompatible' : hasWarning ? 'warning' : 'compatible',
    nodeVersion,
    missingRuntimes,
    checkedRuntimes,
    issues,
  };
}
