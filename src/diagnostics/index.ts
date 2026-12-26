import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  ALLOWED_PLUGIN_MANIFEST_FIELDS,
  isStagingOrBackupDirName,
  parseJsonc,
  resolveSafePluginLogoPath,
} from '../plugins/inventory.js';
import { redactText } from '../store/index.js';
import type { DiagnosticFinding, DiagnosticReport, InstalledPlugin } from '../types.js';

function buildRepairPrompt(findings: DiagnosticFinding[], pluginsDir: string): string {
  const actionable = findings.filter((f) => f.severity === 'error' || f.severity === 'warning');
  if (actionable.length === 0) {
    return 'All installed Antigravity plugins passed health checks with no errors or warnings.';
  }
  const lines = [
    'Please help diagnose and fix the following Google Antigravity plugin issues found by AGY Market.',
    `Plugins directory: ${redactText(pluginsDir)}`,
    '',
    'Constraints:',
    '- NEVER hand-edit ~/.gemini/config/config.json (enable/disable plugins only via Antigravity Customizations UI).',
    '- Propose minimal, reversible fixes and explain each change before applying.',
    '',
    'Findings:',
    ...actionable.map((f, i) => {
      const target = f.pluginDir ? `[${f.pluginDir}]` : '[global]';
      return `${i + 1}. (${f.severity.toUpperCase()} / ${f.code}) ${target}: ${f.message.en}${f.detail ? ` — ${redactText(f.detail)}` : ''}`;
    }),
  ];
  return lines.join('\n');
}

export function runDiagnostics(pluginsDir: string, installed: InstalledPlugin[]): DiagnosticReport {
  const findings: DiagnosticFinding[] = [];
  const orphanDirs: string[] = [];

  // 1. Check for leftover staging/backup directories
  if (fs.existsSync(pluginsDir)) {
    try {
      for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
        if (isStagingOrBackupDirName(entry.name)) {
          orphanDirs.push(entry.name);
          findings.push({
            code: 'orphan-staging-dir',
            severity: 'info',
            pluginDir: entry.name,
            message: {
              zh: `检测到残留的临时安装或备份目录 "${entry.name}"，可以安全清理。`,
              en: `Leftover staging or backup directory "${entry.name}" found; safe to remove.`,
            },
            fixable: true,
          });
        }
      }
    } catch {
      // ignore read failure
    }
  }

  // 2. Duplicate plugin names (Antigravity silently drops collisions!)
  const nameToDirs = new Map<string, string[]>();
  const mcpServerToPlugins = new Map<string, string[]>();

  for (const p of installed) {
    const lowerName = p.name.toLowerCase();
    const list = nameToDirs.get(lowerName) ?? [];
    list.push(p.dir);
    nameToDirs.set(lowerName, list);

    if (p.brokenSymlink) {
      findings.push({
        code: 'broken-symlink',
        severity: 'error',
        pluginDir: p.dir,
        pluginName: p.name,
        message: {
          zh: `软链接 "${p.dir}" 指向不存在的目标路径。`,
          en: `Symlink "${p.dir}" points to a missing target.`,
        },
        detail: p.symlinkTarget,
      });
      continue;
    }

    // 3. Validate plugin.json
    const manifestPath = path.join(p.path, 'plugin.json');
    if (!fs.existsSync(manifestPath)) {
      findings.push({
        code: 'invalid-manifest',
        severity: 'error',
        pluginDir: p.dir,
        pluginName: p.name,
        message: {
          zh: `插件目录 "${p.dir}" 缺少 plugin.json，Antigravity 不会发现该插件。`,
          en: `Plugin directory "${p.dir}" is missing plugin.json and will not be discovered by Antigravity.`,
        },
      });
    } else {
      try {
        const parsed = parseJsonc(fs.readFileSync(manifestPath, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          findings.push({
            code: 'invalid-manifest',
            severity: 'error',
            pluginDir: p.dir,
            pluginName: p.name,
            message: {
              zh: `plugin.json 不是有效的 JSON 对象。`,
              en: `plugin.json is not a valid JSON object.`,
            },
          });
        } else {
          const obj = parsed as Record<string, unknown>;
          const unknownKeys = Object.keys(obj).filter((k) => !ALLOWED_PLUGIN_MANIFEST_FIELDS.has(k));
          if (unknownKeys.length > 0) {
            findings.push({
              code: 'unknown-manifest-fields',
              severity: 'info',
              pluginDir: p.dir,
              pluginName: p.name,
              message: {
                zh: `plugin.json 包含会被加载器忽略的顶层字段：${unknownKeys.join(', ')}。`,
                en: `plugin.json contains top-level fields silently ignored by the Antigravity loader: ${unknownKeys.join(', ')}.`,
              },
            });
          }
          if (typeof obj.logo === 'string' && obj.logo.trim() !== '') {
            const logo = obj.logo.trim();
            const logoCheck = resolveSafePluginLogoPath(p.path, logo);
            if (!logoCheck.ok) {
              if (logoCheck.reason === 'traversal' || logoCheck.reason === 'symlink') {
                findings.push({
                  code: 'invalid-logo-path',
                  severity: 'warning',
                  pluginDir: p.dir,
                  pluginName: p.name,
                  message: {
                    zh: `logo 路径 "${logo}" 存在路径穿越或符号链接逃逸风险，已拦截。`,
                    en: `Logo path "${logo}" rejected due to path traversal or symlink restriction.`,
                  },
                });
              } else if (logoCheck.reason === 'missing') {
                findings.push({
                  code: 'invalid-logo-path',
                  severity: 'warning',
                  pluginDir: p.dir,
                  pluginName: p.name,
                  message: {
                    zh: `logo 文件不存在：${logo}。`,
                    en: `Declared logo file does not exist: ${logo}.`,
                  },
                });
              } else {
                findings.push({
                  code: 'invalid-logo-path',
                  severity: 'warning',
                  pluginDir: p.dir,
                  pluginName: p.name,
                  message: {
                    zh: `logo 路径 "${logo}" 无效（必须是插件内的相对图片路径，URL 或绝对路径会被静默忽略）。`,
                    en: `Invalid logo path "${logo}" (must be a relative .svg/.png/.jpg/.webp path inside the plugin).`,
                  },
                });
              }
            }
          }
        }
      } catch (err) {
        findings.push({
          code: 'invalid-manifest',
          severity: 'error',
          pluginDir: p.dir,
          pluginName: p.name,
          message: {
            zh: `plugin.json 解析失败。`,
            en: `Failed to parse plugin.json.`,
          },
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 4. Validate mcp_config.json & entrypoints
    const mcpPath = path.join(p.path, 'mcp_config.json');
    if (fs.existsSync(mcpPath)) {
      try {
        const mcpRaw = parseJsonc(fs.readFileSync(mcpPath, 'utf8')) as {
          mcpServers?: Record<string, { command?: string; args?: unknown[] }>;
        };
        const servers = mcpRaw?.mcpServers ?? {};
        for (const [srvName, srvCfg] of Object.entries(servers)) {
          const namespaced = `${p.name}_${srvName}`.toLowerCase();
          const owners = mcpServerToPlugins.get(namespaced) ?? [];
          owners.push(p.dir);
          mcpServerToPlugins.set(namespaced, owners);

          const args = Array.isArray(srvCfg?.args) ? srvCfg.args : [];
          for (const arg of args) {
            if (typeof arg !== 'string') continue;
            if (arg.includes('${PLUGIN_ROOT}')) {
              const resolvedArg = arg.replace(/\$\{PLUGIN_ROOT\}/g, p.path);
              // Ignore flag values like --data-dir=...
              if (!resolvedArg.startsWith('-') && !fs.existsSync(resolvedArg)) {
                findings.push({
                  code: 'missing-mcp-entrypoint',
                  severity: 'error',
                  pluginDir: p.dir,
                  pluginName: p.name,
                  message: {
                    zh: `MCP 服务 "${srvName}" 指向的入口文件不存在（可能未运行 npm run build）。`,
                    en: `MCP server "${srvName}" references a missing entrypoint file (plugin may need \`npm run build\`).`,
                  },
                  detail: redactText(resolvedArg),
                });
              }
            }
          }
        }
      } catch (err) {
        findings.push({
          code: 'invalid-manifest',
          severity: 'error',
          pluginDir: p.dir,
          pluginName: p.name,
          message: {
            zh: `mcp_config.json 格式错误，MCP 服务将无法启动。`,
            en: `Malformed mcp_config.json; MCP server will fail to start.`,
          },
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 5. Missing node_modules when package.json declares runtime dependencies
    const pkgPath = path.join(p.path, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { dependencies?: Record<string, string> };
        if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0 && !fs.existsSync(path.join(p.path, 'node_modules'))) {
          findings.push({
            code: 'missing-node-modules',
            severity: 'warning',
            pluginDir: p.dir,
            pluginName: p.name,
            message: {
              zh: `package.json 声明了运行时依赖，但缺少 node_modules 目录。`,
              en: `package.json declares runtime dependencies, but node_modules is missing.`,
            },
          });
        }
      } catch {
        // ignore
      }
    }

    // 6. High-risk capability red-lines (informational/warning)
    if (p.capabilityRedLines.length > 0) {
      findings.push({
        code: 'capability-redline',
        severity: 'warning',
        pluginDir: p.dir,
        pluginName: p.name,
        message: {
          zh: `静态扫描提示高权限能力组合：${p.capabilityRedLines[0]}`,
          en: `Static capability disclosure: ${p.capabilityRedLines[0]}`,
        },
        detail: p.capabilities.join(', '),
      });
    }

    // 7. Runtime & Node.js compatibility findings
    if (p.compatibility && p.compatibility.issues.length > 0) {
      for (const issue of p.compatibility.issues) {
        findings.push({
          code:
            issue.code === 'missing-runtime-binary'
              ? 'missing-runtime-binary'
              : 'incompatible-node-version',
          severity: issue.severity,
          pluginDir: p.dir,
          pluginName: p.name,
          message: issue.message,
          ...(issue.detail ? { detail: issue.detail } : {}),
        });
      }
    }
  }

  for (const [name, dirs] of nameToDirs.entries()) {
    if (dirs.length > 1) {
      findings.push({
        code: 'duplicate-plugin-name',
        severity: 'error',
        pluginName: name,
        message: {
          zh: `多个插件目录声明了相同的 name "${name}"（${dirs.join('、')}），Antigravity 只会加载首个发现的插件，其余会被静默丢弃！`,
          en: `Multiple plugin directories claim the same name "${name}" (${dirs.join(', ')}); Antigravity silently drops colliding plugins!`,
        },
      });
    }
  }

  for (const [srv, dirs] of mcpServerToPlugins.entries()) {
    if (dirs.length > 1) {
      findings.push({
        code: 'mcp-server-collision',
        severity: 'error',
        message: {
          zh: `多个插件声明了冲突的 MCP 服务名 "${srv}"（${dirs.join('、')}）。`,
          en: `Multiple plugins declare colliding MCP server name "${srv}" (${dirs.join(', ')}).`,
        },
      });
    }
  }

  const order: Record<string, number> = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));

  return {
    schema: 'agy-market/diagnostics/v1',
    scannedAt: new Date().toISOString(),
    pluginsDir: redactText(pluginsDir),
    pluginCount: installed.length,
    orphanDirs,
    findings,
    summary: {
      errors: findings.filter((f) => f.severity === 'error').length,
      warnings: findings.filter((f) => f.severity === 'warning').length,
      info: findings.filter((f) => f.severity === 'info').length,
    },
    repairPrompt: buildRepairPrompt(findings, pluginsDir),
  };
}

export const ORPHAN_STAGING_MIN_AGE_MS = 10 * 60_000;

export function cleanOrphanStagingDirs(
  pluginsDir: string,
  opts?: { minAgeMs?: number },
): string[] {
  if (!fs.existsSync(pluginsDir)) return [];
  const minAgeMs = opts?.minAgeMs ?? ORPHAN_STAGING_MIN_AGE_MS;
  const now = Date.now();
  const removed: string[] = [];
  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (!isStagingOrBackupDirName(entry.name)) continue;
    const fullPath = path.join(pluginsDir, entry.name);
    try {
      const st = fs.lstatSync(fullPath);
      if (now - st.mtimeMs < minAgeMs) {
        // Protect recently created staging/backup directories from concurrent in-flight installs
        continue;
      }
      fs.rmSync(fullPath, { recursive: true, force: true });
      removed.push(entry.name);
    } catch {
      // skip locked dir
    }
  }
  return removed;
}
