import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CapabilityKind, CapabilityScanResult } from '../types.js';

const SKIP_DIRS = new Set(['node_modules', '.git', '.idea', 'coverage', '.cache']);
const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.sh', '.py']);
const MAX_SCAN_FILES = 160;
const MAX_FILE_BYTES = 256 * 1024;

interface RulePattern {
  capability: CapabilityKind;
  regex: RegExp;
}

const CODE_RULES: RulePattern[] = [
  { capability: 'shell', regex: /\b(node:)?child_process\b|\bexecSync\s*\(|\bspawnSync\s*\(|\bspawn\s*\(|\bexecFile\s*\(/ },
  {
    capability: 'network',
    regex: /\b(node:)?(https?|net|tls|dgram)\b|\bfetch\s*\(|\bWebSocket\b|\bssh2\b|\bundici\b|\baxios\b/,
  },
  {
    capability: 'fs-write',
    regex: /\b(writeFile|writeFileSync|appendFile|appendFileSync|rmSync|unlinkSync|unlink|mkdirSync|renameSync|cpSync)\s*\(/,
  },
  {
    capability: 'fs-read',
    regex: /\b(readFile|readFileSync|readdirSync|readdir|createReadStream)\s*\(/,
  },
  { capability: 'env', regex: /\bprocess\.env\b/ },
  {
    capability: 'credentials',
    regex: /\b(keytar|keychain|credential|ssh_auth_sock|\.ssh\/id_|password|api[_-]?key|bearer\s+|secret[_-]?key)\b/i,
  },
  {
    capability: 'dynamic-code',
    regex: /\beval\s*\(|\bnew\s+Function\s*\(|\bnode:vm\b|\bvm\.runIn/,
  },
  {
    capability: 'mcp-app',
    regex: /text\/html;profile=mcp-app|ui:\/\/[a-z0-9._-]+\/|@modelcontextprotocol\/ext-apps/i,
  },
];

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
 * Inspects manifest files (mcp_config.json, hooks.json, package.json) and JS/TS/shell sources.
 * Pure static inspection — never executes any code inside the target directory.
 */
export function scanPluginDirectory(pluginDir: string): CapabilityScanResult {
  const found = new Set<CapabilityKind>();
  let filesScanned = 0;

  if (!fs.existsSync(pluginDir)) {
    return { capabilities: [], redLines: [], filesScanned: 0 };
  }

  if (fs.existsSync(path.join(pluginDir, 'mcp_config.json'))) {
    found.add('mcp-server');
  }
  if (fs.existsSync(path.join(pluginDir, 'hooks.json'))) {
    found.add('hooks');
  }

  const stack: string[] = [pluginDir];
  while (stack.length > 0 && filesScanned < MAX_SCAN_FILES) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (filesScanned >= MAX_SCAN_FILES) break;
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

      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > MAX_FILE_BYTES) continue;
        const text = fs.readFileSync(fullPath, 'utf8');
        filesScanned += 1;
        for (const rule of CODE_RULES) {
          if (found.has(rule.capability)) continue;
          if (rule.regex.test(text)) {
            found.add(rule.capability);
          }
        }
      } catch {
        // skip unreadable file
      }
    }
  }

  const capabilities = [...found].sort() as CapabilityKind[];
  const redLines = computeRedLines(found);
  return { capabilities, redLines, filesScanned };
}
