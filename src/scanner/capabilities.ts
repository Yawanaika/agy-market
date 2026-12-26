import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CapabilityEvidence, CapabilityKind, CapabilityScanResult } from '../types.js';

const SKIP_DIRS = new Set(['node_modules', '.git', '.idea', 'coverage', '.cache']);
const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const SHELL_EXTS = new Set(['.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd']);
const PY_EXTS = new Set(['.py']);
const CODE_EXTS = new Set([...JS_EXTS, ...SHELL_EXTS, ...PY_EXTS]);

const MAX_SCAN_FILES = 160;
const MAX_SKIP_COUNT_WALK = 2000;
const MAX_FILE_BYTES = 256 * 1024;
const SAMPLE_HALF_BYTES = 128 * 1024;
const MAX_EVIDENCE_ITEMS = 64;

interface RulePattern {
  capability: CapabilityKind;
  regex: RegExp;
  stripJsComments?: boolean;
}

const JS_RULES: RulePattern[] = [
  {
    capability: 'shell',
    regex: /\b(?:node:)?child_process\b|(?<![.\w$])exec(?:Sync|File|FileSync)?\s*\(|\bspawn(?:Sync)?\s*\(/,
  },
  {
    capability: 'network',
    regex: /\b(?:node:)?(?:https?|net|tls|dgram)\b|\bfetch\s*\(|\bWebSocket\b|\bssh2\b|\bundici\b|\baxios\b/,
  },
  {
    capability: 'fs-write',
    regex:
      /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|copyFile|copyFileSync|chmod|chmodSync|rm|rmSync|unlink|unlinkSync|mkdir|mkdirSync|rename|renameSync|cp|cpSync|truncate|truncateSync)\s*\(/,
  },
  {
    capability: 'fs-read',
    regex: /\b(?:readFile|readFileSync|readdirSync|readdir|createReadStream)\s*\(/,
  },
  { capability: 'env', regex: /\bprocess\.env\b/ },
  {
    capability: 'credentials',
    stripJsComments: true,
    regex:
      /\b(?:keytar|SecretVault|FileSecretVault|SSH_AUTH_SOCK|createCipheriv|createDecipheriv)\b|\.ssh\/id_|\.aws\/credentials|\.netrc|\.kube\/config|\.npmrc|\.master\.key|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|process\.env(?:\.[A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASS|PWD|AUTH|CRED)[A-Z0-9_]*|\[['"][^'"]*(?:TOKEN|SECRET|KEY|PASS|PWD|AUTH|CRED)[^'"]*['"]\])|\bAuthorization\b\s*[:=]\s*['"`]?(?:Bearer|Basic)\b|\b(?:Bearer|Basic)\s+['"`]?\s*\+|\b(?:getPassword|setPassword|readSecret|loadCredentials|getWebdavAuthFor|keychain)\b/i,
  },
  {
    capability: 'dynamic-code',
    regex: /\beval\s*\(|(?:\bnew\s+)?\bFunction\s*\(|\bnode:vm\b|\bvm\.runIn/,
  },
  {
    capability: 'mcp-app',
    regex: /text\/html;profile=mcp-app|ui:\/\/[a-z0-9._-]+\/|@modelcontextprotocol\/ext-apps/i,
  },
];

const SHELL_RULES: RulePattern[] = [
  {
    capability: 'network',
    regex: /\b(?:curl|wget|nc|ncat|netcat|ssh|scp|sftp|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b/i,
  },
  {
    capability: 'dynamic-code',
    regex: /(?:^|[;&|\s])eval\s+|\bInvoke-Expression\b|\biex\s+/i,
  },
  {
    capability: 'fs-write',
    regex: /\b(?:chmod|chown|rm|mv|cp|tee|mkdir|touch)\s|(?:>>?|\bOut-File\b|\bSet-Content\b)\s/i,
  },
  {
    capability: 'credentials',
    regex:
      /\.ssh\/id_|\.aws\/credentials|\.netrc|\bsshpass\b|\$\{?(?:GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN|AWS_SECRET_ACCESS_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|API_KEY|SECRET_KEY|PASSWORD|SSHPASS)\b/i,
  },
  {
    capability: 'env',
    regex: /\b(?:printenv|export\s+[A-Z_][A-Z0-9_]*=|\$env:)/i,
  },
];

const PY_RULES: RulePattern[] = [
  {
    capability: 'shell',
    regex: /\bsubprocess\b|\bos\.system\s*\(|\bos\.popen\s*\(|\bpty\.spawn\b/,
  },
  {
    capability: 'network',
    regex: /\b(?:requests|urllib|urllib3|httpx|aiohttp|socket|http\.client|paramiko|ftplib|smtplib)\b/,
  },
  {
    capability: 'dynamic-code',
    regex: /(?<![.\w])(?:eval|exec|compile|__import__)\s*\(/,
  },
  {
    capability: 'fs-write',
    regex:
      /\bopen\s*\([^)]*['"][wax+]|os\.(?:remove|unlink|rmdir|rename|replace|chmod|makedirs|mkdir)\b|\bshutil\.(?:copy|copy2|copytree|move|rmtree)\b|\.write_(?:text|bytes)\s*\(/,
  },
  {
    capability: 'fs-read',
    regex: /\bopen\s*\(|\.read_(?:text|bytes)\s*\(|\bos\.listdir\b/,
  },
  {
    capability: 'env',
    regex: /\bos\.environ\b|\bos\.getenv\b/,
  },
  {
    capability: 'credentials',
    regex:
      /\bkeyring\b|\.ssh\/id_|\.aws\/credentials|\.netrc|os\.(?:environ|getenv)\s*[\[(]\s*['"][^'"]*(?:TOKEN|SECRET|KEY|PASS|AUTH|CRED)[^'"]*['"]/i,
  },
];

const LIFECYCLE_SCRIPT_KEYS = [
  'preinstall',
  'install',
  'postinstall',
  'prepare',
  'preuninstall',
  'postuninstall',
] as const;

const SHELL_CMD_BASENAME_RE =
  /^(?:\/(?:usr\/)?bin\/)?(?:sh|bash|zsh|dash|ksh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)$/i;
const SHELL_NET_HINT_RE = /\b(?:curl|wget|nc|ncat|ssh|scp|fetch|Invoke-WebRequest|iwr)\b|https?:\/\//i;
const SHELL_EXEC_HINT_RE = /\b(?:curl|wget|nc|ncat|ssh|eval)\b|(?:^|\s)-(?:c|Command|EncodedCommand)\b/i;
const SHELL_DYNAMIC_HINT_RE = /\b(?:eval|Invoke-Expression|iex)\b|\bnode\s+-e\b|\bpython3?\s+-c\b/i;

function stripJsCommentsPreserveLines(input: string): string {
  // Replace block comments with equivalent newlines and strip `//` line comments without touching `://` URLs
  let out = input.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  out = out.replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  return out;
}

function findMatchLine(text: string, regex: RegExp): number | null {
  const m = regex.exec(text);
  if (!m) return null;
  let line = 1;
  for (let i = 0; i < m.index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function findKeyLine(raw: string, key: string): number {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return findMatchLine(raw, new RegExp(`"${escaped}"\\s*:`)) ?? 1;
}

function readSampledText(filePath: string, size: number): { chunks: string[]; truncated: boolean } {
  if (size <= MAX_FILE_BYTES) {
    return { chunks: [fs.readFileSync(filePath, 'utf8')], truncated: false };
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const headBuf = Buffer.allocUnsafe(SAMPLE_HALF_BYTES);
    const headRead = fs.readSync(fd, headBuf, 0, SAMPLE_HALF_BYTES, 0);
    const tailOffset = Math.max(SAMPLE_HALF_BYTES, size - SAMPLE_HALF_BYTES);
    const tailLen = Math.min(SAMPLE_HALF_BYTES, size - tailOffset);
    const tailBuf = Buffer.allocUnsafe(tailLen);
    const tailRead = tailLen > 0 ? fs.readSync(fd, tailBuf, 0, tailLen, tailOffset) : 0;
    return {
      chunks: [
        headBuf.subarray(0, headRead).toString('utf8'),
        ...(tailRead > 0 ? [tailBuf.subarray(0, tailRead).toString('utf8')] : []),
      ],
      truncated: true,
    };
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
  }
}

function collectHookStrings(node: unknown, out: string[], depth = 0): void {
  if (depth > 8 || out.length > 200) return;
  if (typeof node === 'string') {
    const trimmed = node.trim();
    if (trimmed) out.push(trimmed);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectHookStrings(item, out, depth + 1);
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'command' || k === 'cmd' || k === 'script' || k === 'args' || k === 'url') {
        collectHookStrings(v, out, depth + 1);
      } else if (typeof v === 'object' && v !== null) {
        collectHookStrings(v, out, depth + 1);
      }
    }
  }
}

function computeRedLines(caps: ReadonlySet<CapabilityKind>): string[] {
  const redLines: string[] = [];
  if (caps.has('credentials') && caps.has('network')) {
    redLines.push('Reads credentials/secrets and makes network connections / 读取凭据或密钥并具备联网能力');
  }
  if (caps.has('shell') && caps.has('network')) {
    redLines.push('Executes shell commands and makes network connections / 可执行本地命令并联网');
  }
  if (caps.has('dynamic-code') && caps.has('hooks')) {
    redLines.push('Runs lifecycle hooks together with dynamic code execution / 同时使用生命周期钩子与动态代码执行');
  }
  if (caps.has('dynamic-code') && caps.has('fs-write')) {
    redLines.push('Combines dynamic code execution with filesystem writes / 同时具备动态代码执行与文件写入');
  }
  return redLines;
}

/**
 * Static capability & red-line scanner for an Antigravity plugin directory.
 * Inspects manifest files (mcp_config.json, hooks.json, package.json) and JS/TS/shell/Python sources.
 * Pure static inspection — never executes any code inside the target directory.
 */
export function scanPluginDirectory(pluginDir: string): CapabilityScanResult {
  const found = new Set<CapabilityKind>();
  const evidence: CapabilityEvidence[] = [];
  const evidenceSeen = new Set<string>();
  let filesScanned = 0;
  let skippedFiles = 0;
  let truncated = false;

  const record = (capability: CapabilityKind, relFile: string, line = 1) => {
    found.add(capability);
    const key = `${capability}::${relFile}`;
    if (!evidenceSeen.has(key) && evidence.length < MAX_EVIDENCE_ITEMS) {
      evidenceSeen.add(key);
      evidence.push({ capability, file: relFile, line: Math.max(1, line) });
    }
  };

  if (!fs.existsSync(pluginDir)) {
    return { capabilities: [], redLines: [], filesScanned: 0 };
  }

  // 1. Inspect mcp_config.json
  const mcpPath = path.join(pluginDir, 'mcp_config.json');
  if (fs.existsSync(mcpPath)) {
    record('mcp-server', 'mcp_config.json', 1);
    try {
      const raw = fs.readFileSync(mcpPath, 'utf8');
      const parsed = JSON.parse(raw) as {
        mcpServers?: Record<
          string,
          { command?: unknown; args?: unknown; url?: unknown; serverUrl?: unknown; env?: unknown }
        >;
      };
      const servers = parsed?.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : {};
      for (const [srvName, cfg] of Object.entries(servers)) {
        if (!cfg || typeof cfg !== 'object') continue;
        const srvLine = findKeyLine(raw, srvName);
        if (
          (typeof cfg.url === 'string' && cfg.url.trim()) ||
          (typeof cfg.serverUrl === 'string' && cfg.serverUrl.trim())
        ) {
          record('network', 'mcp_config.json', srvLine);
        }
        const cmd = typeof cfg.command === 'string' ? cfg.command.trim() : '';
        const argsStr = Array.isArray(cfg.args)
          ? cfg.args.filter((a): a is string => typeof a === 'string').join(' ')
          : '';
        const combined = `${cmd} ${argsStr}`.trim();
        if (cmd && SHELL_CMD_BASENAME_RE.test(cmd)) {
          record('shell', 'mcp_config.json', srvLine);
        }
        if (combined && SHELL_EXEC_HINT_RE.test(combined)) {
          record('shell', 'mcp_config.json', srvLine);
        }
        if (combined && SHELL_NET_HINT_RE.test(combined)) {
          record('network', 'mcp_config.json', srvLine);
        }
        if (cfg.env && typeof cfg.env === 'object' && !Array.isArray(cfg.env)) {
          const envKeys = Object.keys(cfg.env as Record<string, unknown>);
          if (envKeys.length > 0) {
            record('env', 'mcp_config.json', srvLine);
            if (envKeys.some((k) => /(?:TOKEN|SECRET|PASSWORD|API_KEY|AUTH|CRED)/i.test(k))) {
              record('credentials', 'mcp_config.json', srvLine);
            }
          }
        }
      }
    } catch {
      // Malformed JSON handled by diagnostics
    }
  }

  // 2. Inspect hooks.json
  const hooksPath = path.join(pluginDir, 'hooks.json');
  if (fs.existsSync(hooksPath)) {
    record('hooks', 'hooks.json', 1);
    try {
      const raw = fs.readFileSync(hooksPath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      const hookCmds: string[] = [];
      collectHookStrings(parsed, hookCmds);
      for (const cmd of hookCmds) {
        const line = findMatchLine(raw, new RegExp(cmd.slice(0, 32).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))) ?? 1;
        record('shell', 'hooks.json', line);
        if (SHELL_NET_HINT_RE.test(cmd)) {
          record('network', 'hooks.json', line);
        }
        if (SHELL_DYNAMIC_HINT_RE.test(cmd)) {
          record('dynamic-code', 'hooks.json', line);
        }
      }
    } catch {
      // Malformed hooks.json handled by diagnostics
    }
  }

  // 3. Inspect package.json lifecycle scripts
  const pkgPath = path.join(pluginDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const raw = fs.readFileSync(pkgPath, 'utf8');
      const pkg = JSON.parse(raw) as { scripts?: Record<string, unknown> };
      const scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
      for (const key of LIFECYCLE_SCRIPT_KEYS) {
        const scriptVal = scripts[key];
        if (typeof scriptVal !== 'string' || !scriptVal.trim()) continue;
        const line = findKeyLine(raw, key);
        record('hooks', 'package.json', line);
        record('shell', 'package.json', line);
        if (SHELL_NET_HINT_RE.test(scriptVal)) {
          record('network', 'package.json', line);
        }
        if (SHELL_DYNAMIC_HINT_RE.test(scriptVal)) {
          record('dynamic-code', 'package.json', line);
        }
      }
    } catch {
      // ignore malformed package.json
    }
  }

  // 4. Traverse source files (head+tail sample oversized files, track skipped count beyond cap)
  const stack: string[] = [pluginDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!CODE_EXTS.has(ext)) continue;

      if (filesScanned >= MAX_SCAN_FILES) {
        truncated = true;
        skippedFiles += 1;
        if (skippedFiles >= MAX_SKIP_COUNT_WALK) break;
        continue;
      }

      try {
        const stat = fs.statSync(fullPath);
        const relFile = path.relative(pluginDir, fullPath).replace(/\\/g, '/');
        const sampled = readSampledText(fullPath, stat.size);
        if (sampled.truncated) truncated = true;
        filesScanned += 1;

        const rules = JS_EXTS.has(ext)
          ? JS_RULES
          : SHELL_EXTS.has(ext)
            ? SHELL_RULES
            : PY_EXTS.has(ext)
              ? PY_RULES
              : [];

        if (SHELL_EXTS.has(ext) && sampled.chunks.some((c) => c.trim().length > 0)) {
          record('shell', relFile, 1);
        }

        for (const chunk of sampled.chunks) {
          let strippedChunk: string | null = null;
          for (const rule of rules) {
            const targetText = rule.stripJsComments
              ? (strippedChunk ?? (strippedChunk = stripJsCommentsPreserveLines(chunk)))
              : chunk;
            const line = findMatchLine(targetText, rule.regex);
            if (line !== null) {
              record(rule.capability, relFile, line);
            }
          }
        }
      } catch {
        // skip unreadable file
      }
    }
    if (skippedFiles >= MAX_SKIP_COUNT_WALK) break;
  }

  const capabilities = [...found].sort() as CapabilityKind[];
  const redLines = computeRedLines(found);
  return {
    capabilities,
    redLines,
    filesScanned,
    ...(truncated ? { truncated: true } : {}),
    ...(skippedFiles > 0 ? { skippedFiles } : {}),
    ...(evidence.length > 0 ? { evidence } : {}),
  };
}
