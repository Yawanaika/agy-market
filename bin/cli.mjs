#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, '..');
const PKG_JSON = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));

const DEFAULT_PLUGIN_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-market');
const DEFAULT_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-market');

const BUNDLE_ENTRIES = [
  'plugin.json',
  'mcp_config.json',
  'package.json',
  'README.md',
  'README.zh.md',
  'LICENSE',
  'assets',
  'rules',
  'skills',
  'dist',
  'bin',
  'data',
];

function printHelp() {
  console.log(`agy-market v${PKG_JSON.version} — Visual Community Plugin Marketplace & Manager for Google Antigravity (AGY)

Usage:
  agy-market install [options]     Install AGY plugin bundle to ~/.gemini/config/plugins/agy-market
  agy-market uninstall [options]   Remove installed AGY plugin bundle (preserves user data)
  agy-market status [options]      Show installation status and data directory
  agy-market serve [args...]       Start the MCP stdio server directly (e.g. --data-dir=...)
  agy-market web [--port 4173]     Build (if needed) and preview the bilingual Web Storefront locally
  agy-market sync [--dry-run]      Sync Antigravity plugins from GitHub into data/catalog-snapshot.json

Options:
  --target <dir>                   Override plugin install directory
  --link                           Symlink current package directory instead of copying (for local dev)
  --no-deps                        Skip installing runtime dependencies when copying
  -v, --version                    Print version
  -h, --help                       Show this help
`);
}

function parseOption(args, flag) {
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === flag && args[i + 1]) return args[i + 1];
    if (args[i].startsWith(`${flag}=`)) return args[i].slice(flag.length + 1);
  }
  return undefined;
}

function removeExisting(target) {
  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch {
    return;
  }
  if (stat.isSymbolicLink() || stat.isFile()) {
    fs.unlinkSync(target);
  } else {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

function cmdInstall(args) {
  const target = path.resolve(parseOption(args, '--target') ?? DEFAULT_PLUGIN_DIR);
  const useLink = args.includes('--link');
  const skipDeps = args.includes('--no-deps');

  const serverEntry = path.join(PKG_ROOT, 'dist', 'mcp', 'server.js');
  const appHtml = path.join(PKG_ROOT, 'dist', 'app', 'index.html');
  if (!fs.existsSync(serverEntry) || !fs.existsSync(appHtml)) {
    console.error('[agy-market] Built artifacts not found in dist/. Run `npm run build` first.');
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });

  if (useLink) {
    if (path.resolve(target) === PKG_ROOT) {
      console.log(`[agy-market] Target is already the package directory: ${target}`);
      return;
    }
    removeExisting(target);
    fs.symlinkSync(PKG_ROOT, target, process.platform === 'win32' ? 'junction' : 'dir');
    console.log(`[agy-market] Linked plugin: ${target} -> ${PKG_ROOT}`);
  } else {
    if (path.resolve(target) === PKG_ROOT) {
      console.error('[agy-market] Refusing to overwrite the source package directory itself.');
      process.exit(1);
    }
    removeExisting(target);
    fs.mkdirSync(target, { recursive: true });
    for (const entry of BUNDLE_ENTRIES) {
      const src = path.join(PKG_ROOT, entry);
      if (!fs.existsSync(src)) continue;
      fs.cpSync(src, path.join(target, entry), { recursive: true });
    }
    console.log(`[agy-market] Copied plugin bundle v${PKG_JSON.version} to ${target}`);

    if (!skipDeps) {
      console.log('[agy-market] Installing runtime dependencies...');
      const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      const res = spawnSync(
        npmCmd,
        ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
        { cwd: target, stdio: 'inherit' },
      );
      if (res.status !== 0) {
        console.error('[agy-market] Failed to install runtime dependencies.');
        process.exit(res.status ?? 1);
      }
    }
  }

  console.log(`
[agy-market] Installation complete!
  Plugin directory : ${target}
  Plugin data dir  : ${DEFAULT_DATA_DIR}

Next step:
  Open Antigravity Customizations (or refresh MCP servers) to enable "AGY Market".
`);
}

function cmdUninstall(args) {
  const target = path.resolve(parseOption(args, '--target') ?? DEFAULT_PLUGIN_DIR);
  try {
    fs.lstatSync(target);
  } catch {
    console.log(`[agy-market] Not installed at ${target}`);
    return;
  }
  removeExisting(target);
  console.log(`[agy-market] Removed plugin at ${target}`);
  console.log(`[agy-market] User data preserved at ${DEFAULT_DATA_DIR}`);
}

function cmdStatus(args) {
  const target = path.resolve(parseOption(args, '--target') ?? DEFAULT_PLUGIN_DIR);
  let state = 'not installed';
  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) {
      state = `symlink -> ${fs.readlinkSync(target)}`;
    } else if (stat.isDirectory()) {
      const installedPkg = path.join(target, 'package.json');
      if (fs.existsSync(installedPkg)) {
        const meta = JSON.parse(fs.readFileSync(installedPkg, 'utf8'));
        state = `installed (v${meta.version ?? 'unknown'})`;
      } else {
        state = 'installed (directory)';
      }
    }
  } catch {
    state = 'not installed';
  }
  console.log(`agy-market v${PKG_JSON.version}`);
  console.log(`  Plugin path : ${target}`);
  console.log(`  Status      : ${state}`);
  console.log(`  Data dir    : ${DEFAULT_DATA_DIR}`);
}

function cmdServe(args) {
  const serverEntry = path.join(PKG_ROOT, 'dist', 'mcp', 'server.js');
  if (!fs.existsSync(serverEntry)) {
    console.error('[agy-market] Server bundle not found. Run `npm run build` first.');
    process.exit(1);
  }
  const child = spawn(process.execPath, [serverEntry, ...args], {
    stdio: 'inherit',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      if (!child.killed) child.kill(sig);
    });
  }
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
  });
}

function cmdWeb(args) {
  const serveScript = path.join(PKG_ROOT, 'scripts', 'serve-site.mjs');
  if (!fs.existsSync(serveScript)) {
    console.error('[agy-market] Web storefront script not found at scripts/serve-site.mjs.');
    process.exit(1);
  }
  const child = spawn(process.execPath, [serveScript, ...args], {
    stdio: 'inherit',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      if (!child.killed) child.kill(sig);
    });
  }
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
  });
}

function cmdSync(args) {
  const syncScript = path.join(PKG_ROOT, 'scripts', 'sync-github-plugins.mjs');
  if (!fs.existsSync(syncScript)) {
    console.error('[agy-market] GitHub sync script not found at scripts/sync-github-plugins.mjs.');
    process.exit(1);
  }
  const child = spawn(process.execPath, [syncScript, ...args], {
    stdio: 'inherit',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      if (!child.killed) child.kill(sig);
    });
  }
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
  });
}

const argv = process.argv.slice(2);
const cmd = argv[0];
const rest = argv.slice(1);

if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
  printHelp();
} else if (cmd === '-v' || cmd === '--version' || cmd === 'version') {
  console.log(PKG_JSON.version);
} else if (cmd === 'install') {
  cmdInstall(rest);
} else if (cmd === 'uninstall') {
  cmdUninstall(rest);
} else if (cmd === 'status') {
  cmdStatus(rest);
} else if (cmd === 'serve') {
  cmdServe(rest);
} else if (cmd === 'web') {
  cmdWeb(rest);
} else if (cmd === 'sync') {
  cmdSync(rest);
} else {
  console.error(`[agy-market] Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}
