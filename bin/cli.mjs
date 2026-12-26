#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPluginCli, spawnNodeScript } from 'agy-plugin-kit/cli';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, '..');

runPluginCli({
  pluginName: 'agy-market',
  displayName: 'AGY Market',
  tagline: 'Visual Community Plugin Marketplace & Manager for Google Antigravity (AGY)',
  pkgRoot: PKG_ROOT,
  bundleEntries: [
    'plugin.json',
    'mcp_config.json',
    'package.json',
    'package-lock.json',
    'README.md',
    'README.zh.md',
    'CHANGELOG.md',
    'LICENSE',
    'assets',
    'rules',
    'skills',
    'dist',
    'bin',
    'data',
    'scripts',
    'site',
  ],
  extraCommands: {
    web: {
      usage: 'web [--port 4173]',
      description: 'Build (if needed) and preview the bilingual Web Storefront locally',
      run(args, pkgRoot) {
        const serveScript = path.join(pkgRoot, 'scripts', 'serve-site.mjs');
        if (!fs.existsSync(serveScript)) {
          console.error('[agy-market] Web storefront script not found at scripts/serve-site.mjs.');
          process.exit(1);
        }
        spawnNodeScript(serveScript, args);
      },
    },
    sync: {
      usage: 'sync [--dry-run]',
      description: 'Sync Antigravity plugins from GitHub into data/catalog-snapshot.json',
      run(args, pkgRoot) {
        const syncScript = path.join(pkgRoot, 'scripts', 'sync-github-plugins.mjs');
        if (!fs.existsSync(syncScript)) {
          console.error('[agy-market] GitHub sync script not found at scripts/sync-github-plugins.mjs.');
          process.exit(1);
        }
        spawnNodeScript(syncScript, args);
      },
    },
  },
});
