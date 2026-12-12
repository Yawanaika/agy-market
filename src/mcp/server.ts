#!/usr/bin/env node
/**
 * agy-market Native Antigravity MCP Server + MCP App (SEP-1865)
 *
 * Exposes:
 *  - Model tools:
 *      1. `market_manager`: discover, smart-search, recommend, inspect, diagnose, install/update/uninstall, organize, backup
 *      2. `open_market_console`: opens interactive AGY Market MCP App (aux_pane + global entrypoints)
 *  - App-only tools (`_meta.ui.visibility = ["app"]`, hidden from model):
 *      `app_state`, `app_discover`, `app_manage`, `app_organize`, `app_backup`, `app_diagnostics`
 *  - UI Resource:
 *      `ui://agy-market/app.html` (`text/html;profile=mcp-app`)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { MARKET_VERSION, MarketActionError, MarketService } from '../manager.js';
import { asChannel } from '../channels/index.js';
import type { InstallSourceKind, MarketSettings } from '../types.js';

export const APP_RESOURCE_URI = 'ui://agy-market/app.html';
export const APP_MIME_TYPE = 'text/html;profile=mcp-app';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_HTML_PATH = path.resolve(__dirname, '../app/index.html');

function parseCliFlag(argv: string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    let raw: string | undefined;
    if (arg.startsWith(`${flag}=`)) {
      raw = arg.slice(flag.length + 1);
    } else if (arg === flag && argv[i + 1]) {
      raw = argv[i + 1]!;
    }
    if (raw !== undefined) {
      const val = raw.trim();
      if (val !== '' && !/^\$\{[A-Z0-9_]+\}$/.test(val)) return val;
    }
  }
  return undefined;
}

function readAppHtml(): string {
  const overridePath = process.env['AGY_MARKET_APP_HTML'];
  const filePath = overridePath && overridePath.trim() !== '' ? overridePath.trim() : DEFAULT_APP_HTML_PATH;
  if (!fs.existsSync(filePath)) {
    return `<!doctype html><html><body style="font-family:system-ui;padding:24px;">
      <h2>AGY Market UI not built</h2>
      <p>Expected bundle at <code>${filePath}</code>. Run <code>npm run build</code> inside the plugin directory.</p>
    </body></html>`;
  }
  return fs.readFileSync(filePath, 'utf8');
}

const APP_ONLY_META = { ui: { visibility: ['app'] } };

const TOOLS: Tool[] = [
  {
    name: 'market_manager',
    description: `AGY Market (agy-market) — visual community plugin marketplace & manager for Google Antigravity (AGY).

Security & Guardrails:
- NEVER hand-edit ~/.gemini/config/config.json. To enable/disable plugins in Antigravity, present the user with [<name>](customization://<dir>).
- Mutating actions (install, update, uninstall, restore_backup, clean_orphans) return NEEDS_CONFIRMATION with a one-time challengeId (SHA-256 bound, 5-min TTL). Present the capability disclosure & risks to the user and ONLY retry with challenge_id after explicit user confirmation!
- Static capability scanning reports shell, network, fs-write, credentials, dynamic-code, hooks, mcp-server, and mcp-app usage.

Actions:
- search: browse/filter catalog (query?, category?, source_id?, sort?, limit?).
- find_plugin: bilingual natural-language synonym-aware plugin finder (query, limit?).
- recommend: "Guess You Like" personalized recommendations based on installed & favorited plugins (limit?).
- list_installed: list installed plugins in ~/.gemini/config/plugins with components, notes, groups, and capability scan.
- inspect: inspect a specific catalog or installed plugin by name/dir (target).
- check_updates: check npm & GitHub releases for available updates across installed plugins.
- diagnose: run health & conflict diagnostics (duplicate plugin names, MCP collisions, invalid manifests, missing entrypoints, orphan staging dirs) + generate AI repair prompt.
- install: install a plugin from catalog, npm, github, tarball, or local path (source_kind, spec, target_dir?, link_local?, allow_scripts?, challenge_id?).
- update: update an installed plugin (target, challenge_id?).
- uninstall: remove an installed plugin directory (target, challenge_id?).
- clean_orphans: delete leftover .agy-market-tmp-* / .agy-market-bak-* directories (challenge_id?).
- manage_groups: create/rename/delete groups or assign plugins (group_op, group_name, new_group_name?, target?, members?).
- manage_favorites: toggle favorite bookmark or list favorites (target?).
- set_note: set or clear personal note on an installed plugin (target, note).
- catalogs: list/add/remove/toggle custom catalog sources (catalog_op, catalog_id?, catalog_url?, catalog_file?, enabled?).
- backup_export: export portable JSON backup of plugins + groups/favorites/notes/catalogs.
- backup_restore: preview or apply merge-mode backup restore (backup_json, apply?, challenge_id?).
- compatibility: check Node.js engines & MCP runtime binaries (node/uvx/python3) for an installed or catalog plugin (target).
- snapshots: list/create/rollback/delete local timestamped workspace snapshots (snapshot_op, snapshot_id?, reason?, challenge_id?).
- presets: list/save/preview/apply/delete named plugin combination presets (preset_op, preset_id?, preset_name?, description?, members?, challenge_id?).
- self_update: check or switch AGY Market's own release channel (stable/beta/dev) (channel?, apply?).
- export_logs: export redacted diagnostic log text.`,
    annotations: {
      title: 'AGY Market Manager',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'search',
            'find_plugin',
            'recommend',
            'list_installed',
            'inspect',
            'check_updates',
            'diagnose',
            'install',
            'update',
            'uninstall',
            'clean_orphans',
            'manage_groups',
            'manage_favorites',
            'set_note',
            'catalogs',
            'backup_export',
            'backup_restore',
            'compatibility',
            'snapshots',
            'presets',
            'self_update',
            'export_logs',
          ],
          description: 'Operation to perform.',
        },
        query: { type: 'string', description: 'Search keywords or natural-language description.' },
        category: { type: 'string', description: 'Category slug filter.' },
        source_id: { type: 'string', description: 'Catalog source ID filter.' },
        sort: { type: 'string', enum: ['stars', 'downloads', 'newest', 'name'] },
        limit: { type: 'number', description: 'Maximum results to return.' },
        target: { type: 'string', description: 'Plugin name or install directory name.' },
        source_kind: { type: 'string', enum: ['catalog', 'npm', 'github', 'tarball', 'local'] },
        spec: { type: 'string', description: 'Install specifier (catalog id, npm pkg, owner/repo, HTTPS tarball, or local path).' },
        target_dir: { type: 'string', description: 'Optional custom directory name under plugins dir.' },
        link_local: { type: 'boolean', description: 'Symlink local directory instead of copying.' },
        allow_scripts: { type: 'boolean', description: 'Allow npm lifecycle scripts during install (default false).' },
        note: { type: 'string', description: 'Personal note text (empty string clears note).' },
        group_op: { type: 'string', enum: ['list', 'create', 'rename', 'delete', 'assign', 'set_members'] },
        group_name: { type: 'string' },
        new_group_name: { type: 'string' },
        members: { type: 'array', items: { type: 'string' } },
        catalog_op: { type: 'string', enum: ['list', 'add', 'remove', 'toggle', 'refresh'] },
        catalog_id: { type: 'string' },
        catalog_url: { type: 'string' },
        catalog_file: { type: 'string' },
        enabled: { type: 'boolean' },
        backup_json: { type: 'object', description: 'Backup JSON object for restore preview/apply.' },
        apply: { type: 'boolean', description: 'When true on backup_restore or self_update, applies the change.' },
        snapshot_op: { type: 'string', enum: ['list', 'create', 'rollback', 'delete'] },
        snapshot_id: { type: 'string' },
        reason: { type: 'string' },
        preset_op: { type: 'string', enum: ['list', 'save', 'preview', 'apply', 'delete'] },
        preset_id: { type: 'string' },
        preset_name: { type: 'string' },
        description: { type: 'string' },
        channel: { type: 'string', enum: ['stable', 'beta', 'dev'] },
        challenge_id: { type: 'string', description: 'One-time confirmation challengeId after explicit user approval.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'open_market_console',
    description:
      'Open the interactive AGY Market visual console in the side pane (or global sidebar): discover & smart-search community plugins, view static capability scans, one-click install/update/uninstall, organize with groups/favorites/notes, back up & sync via JSON/WebDAV/Gist, and run health diagnostics.',
    annotations: {
      title: 'Open AGY Market Console',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        tab: {
          type: 'string',
          enum: ['discover', 'installed', 'favorites', 'backup', 'diagnostics', 'settings'],
          description: 'Optional initial console tab.',
        },
        query: { type: 'string', description: 'Optional pre-filled search query.' },
        category: { type: 'string', description: 'Optional initial category filter.' },
      },
    },
    _meta: {
      ui: { resourceUri: APP_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'AGY Market' },
          { type: 'global', title: 'AGY Market' },
        ],
      },
    },
  },
  // --- App-Only Tools (hidden from model) ---
  {
    name: 'app_state',
    description: 'App-only: get full market snapshot, patch settings, probe download region, check market self-update, or export redacted logs.',
    annotations: {
      title: 'Market App State & Settings',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['get', 'refresh_catalog', 'patch_settings', 'probe_region', 'check_self_update', 'export_logs', 'audit_tail'] },
        patch: { type: 'object' },
        channel: { type: 'string', enum: ['stable', 'beta', 'dev'] },
        limit: { type: 'number' },
      },
      required: ['op'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_discover',
    description: 'App-only: search catalog, natural find_plugin, paginated catalog loading, recommendations, and live README/screenshots.',
    annotations: {
      title: 'Discover & Search Plugins',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['search', 'find', 'catalog_page', 'recommend', 'readme'] },
        query: { type: 'string' },
        pluginId: { type: 'string' },
        locale: { type: 'string' },
        category: { type: 'string' },
        sourceId: { type: 'string' },
        sort: { type: 'string' },
        natural: { type: 'boolean' },
        offset: { type: 'number' },
        limit: { type: 'number' },
      },
      required: ['op'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_manage',
    description: 'App-only: install, update, update_all, uninstall, check_updates, dismiss_update, changelog, check_compatibility.',
    annotations: {
      title: 'Install & Manage Plugins',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['install', 'update', 'update_all', 'uninstall', 'check_updates', 'dismiss_update', 'changelog', 'check_compatibility'] },
        sourceKind: { type: 'string' },
        spec: { type: 'string' },
        dir: { type: 'string' },
        target: { type: 'string' },
        targetDir: { type: 'string' },
        linkLocal: { type: 'boolean' },
        allowLifecycleScripts: { type: 'boolean' },
        version: { type: 'string' },
      },
      required: ['op'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_organize',
    description: 'App-only: manage favorites, groups, notes, and custom catalogs.',
    annotations: {
      title: 'Organize Plugins & Catalogs',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        op: {
          type: 'string',
          enum: [
            'toggle_favorite',
            'prune_favorites',
            'set_note',
            'create_group',
            'rename_group',
            'delete_group',
            'assign_group',
            'set_group_members',
            'add_catalog',
            'remove_catalog',
            'toggle_catalog',
          ],
        },
        pluginId: { type: 'string' },
        dir: { type: 'string' },
        note: { type: 'string' },
        name: { type: 'string' },
        newName: { type: 'string' },
        groupName: { type: ['string', 'null'] },
        members: { type: 'array', items: { type: 'string' } },
        id: { type: 'string' },
        url: { type: 'string' },
        file: { type: 'string' },
        enabled: { type: 'boolean' },
      },
      required: ['op'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_backup',
    description: 'App-only: export/preview/apply backups, local snapshots, presets, and WebDAV / GitHub Gist sync.',
    annotations: {
      title: 'Backup, Snapshots & Sync',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        op: {
          type: 'string',
          enum: [
            'export',
            'preview',
            'apply',
            'webdav_push',
            'webdav_pull',
            'webdav_secret_clear',
            'gist_push',
            'gist_pull',
            'snapshot_list',
            'snapshot_create',
            'snapshot_rollback',
            'snapshot_delete',
            'preset_list',
            'preset_save',
            'preset_import',
            'preset_delete',
            'preset_preview',
            'preset_prepare_apply',
          ],
        },
        selectedDirs: { type: 'array', items: { type: 'string' } },
        backup: { type: 'object' },
        preset: { type: 'object' },
        id: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        reason: { type: 'string' },
        url: { type: 'string' },
        username: { type: 'string' },
        password: { type: 'string' },
        headers: { type: 'object', additionalProperties: { type: 'string' } },
        remember: { type: 'boolean' },
        token: { type: 'string' },
        gistId: { type: 'string' },
      },
      required: ['op'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'app_diagnostics',
    description: 'App-only: run diagnostics and clean orphan staging directories.',
    annotations: {
      title: 'Plugin Diagnostics & Cleanup',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['scan', 'clean_orphans'] },
      },
      required: ['op'],
    },
    _meta: APP_ONLY_META,
  },
];

function okJson(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, data }, null, 2) }],
    structuredContent: { ok: true, data },
  };
}

function errJson(code: string, error: string, extra?: Record<string, unknown>) {
  const payload = { ok: false, code, error, ...(extra ?? {}) };
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

export function createMarketMcpServer(service: MarketService): Server {
  const server = new Server(
    { name: 'agy-market', version: MARKET_VERSION },
    { capabilities: { tools: {}, resources: {} } },
  );

  const APP_CATALOG_PAGE_SIZE = 350;

  function buildUiMeta(): {
    ui: {
      prefersBorder: boolean;
      csp: { resourceDomains: string[] };
    };
  } {
    const domains = new Set<string>([
      'https://raw.githubusercontent.com',
      'https://avatars.githubusercontent.com',
      'https://user-images.githubusercontent.com',
      'https://private-user-images.githubusercontent.com',
      'https://*.githubusercontent.com',
      'https://github.com',
      'https://ghfast.top',
      'https://gh-proxy.com',
      'https://yawanaika.github.io',
    ]);
    const customProxy = service.store.getState().settings.githubProxy?.trim();
    if (customProxy) {
      try {
        const u = new URL(customProxy);
        if (u.protocol === 'https:') domains.add(u.origin);
      } catch {
        // ignore invalid proxy URL
      }
    }
    return {
      ui: {
        prefersBorder: false,
        csp: {
          resourceDomains: [...domains],
        },
      },
    };
  }

  function sliceSnapshotForApp<T extends { catalog: unknown[] }>(
    snapshot: T,
    limit = APP_CATALOG_PAGE_SIZE,
  ): T & { catalogTotal: number } {
    return {
      ...snapshot,
      catalogTotal: snapshot.catalog.length,
      catalog: snapshot.catalog.slice(0, limit),
    };
  }

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: APP_RESOURCE_URI,
        name: 'AGY Market Console',
        description: 'Interactive Antigravity Plugin Marketplace & Manager UI',
        mimeType: APP_MIME_TYPE,
        _meta: buildUiMeta(),
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    if (req.params.uri !== APP_RESOURCE_URI) {
      throw new Error(`Unknown resource URI: ${req.params.uri}`);
    }
    return {
      contents: [
        {
          uri: APP_RESOURCE_URI,
          mimeType: APP_MIME_TYPE,
          text: readAppHtml(),
          _meta: buildUiMeta(),
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const toolName = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;

    try {
      // --- 1. open_market_console ---
      if (toolName === 'open_market_console') {
        const snapshot = await service.getSnapshot({ skipNetwork: true });
        const initial = {
          tab: typeof args.tab === 'string' ? args.tab : 'discover',
          query: typeof args.query === 'string' ? args.query : '',
          category: typeof args.category === 'string' ? args.category : 'all',
        };
        const structured = { ...sliceSnapshotForApp(snapshot), initial };
        return {
          content: [
            {
              type: 'text' as const,
              text: `Opened AGY Market console (v${MARKET_VERSION}) — ${snapshot.installed.length} installed plugin(s), ${snapshot.catalog.length} catalog item(s).`,
            },
          ],
          structuredContent: structured,
        };
      }

      // --- 2. market_manager (Model Tool) ---
      if (toolName === 'market_manager') {
        const action = String(args.action ?? '');
        switch (action) {
          case 'search': {
            const res = await service.searchCatalog({
              query: typeof args.query === 'string' ? args.query : undefined,
              category: typeof args.category === 'string' ? args.category : undefined,
              sourceId: typeof args.source_id === 'string' ? args.source_id : undefined,
              sort: typeof args.sort === 'string' ? (args.sort as 'stars' | 'downloads' | 'newest' | 'name') : undefined,
              limit: typeof args.limit === 'number' ? args.limit : 20,
            });
            return okJson(res);
          }
          case 'find_plugin': {
            const res = await service.searchCatalog({
              query: String(args.query ?? ''),
              natural: true,
              limit: typeof args.limit === 'number' ? args.limit : 10,
            });
            return okJson(res);
          }
          case 'recommend': {
            const recs = await service.getRecommendations(typeof args.limit === 'number' ? args.limit : 6);
            return okJson({ recommendations: recs });
          }
          case 'list_installed': {
            const cat = await service.loadCatalog({ skipNetwork: true });
            const installed = service.getInstalled(cat.plugins);
            return okJson({
              pluginsDir: service.store.pluginsDir,
              count: installed.length,
              plugins: installed.map((p) => ({
                ...p,
                customizationLink: `[${p.name}](customization://${p.dir})`,
              })),
            });
          }
          case 'inspect': {
            const target = String(args.target ?? '').trim().toLowerCase();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            const cat = await service.loadCatalog({ skipNetwork: false });
            const installed = service.getInstalled(cat.plugins);
            const inst = installed.find((p) => p.dir.toLowerCase() === target || p.name.toLowerCase() === target);
            const catEntry = cat.plugins.find((p) => p.id.toLowerCase() === target || p.name.toLowerCase() === target);
            if (!inst && !catEntry) return errJson('NOT_FOUND', `Plugin "${args.target}" not found`);
            return okJson({
              installed: inst ? { ...inst, customizationLink: `[${inst.name}](customization://${inst.dir})` } : null,
              catalog: catEntry ?? null,
            });
          }
          case 'check_updates': {
            const updates = await service.checkUpdates(false);
            return okJson({
              totalChecked: updates.length,
              updatesAvailable: updates.filter((u) => u.updateAvailable && !u.dismissed).length,
              updates,
            });
          }
          case 'diagnose': {
            const report = await service.runDiagnose(true);
            return okJson(report);
          }
          case 'install': {
            const sourceKind = String(args.source_kind ?? 'catalog') as InstallSourceKind;
            const spec = String(args.spec ?? args.target ?? '').trim();
            if (!spec) return errJson('INVALID_ARGUMENT', 'spec (or target) is required');
            const out = await service.install({
              sourceKind,
              spec,
              targetDir: typeof args.target_dir === 'string' ? args.target_dir : undefined,
              linkLocal: args.link_local === true,
              allowLifecycleScripts: args.allow_scripts === true,
              requireConfirm: true,
              challengeId: typeof args.challenge_id === 'string' ? args.challenge_id : undefined,
            });
            return okJson(out);
          }
          case 'update': {
            const target = String(args.target ?? '').trim();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            const out = await service.updatePlugin(target, {
              requireConfirm: true,
              challengeId: typeof args.challenge_id === 'string' ? args.challenge_id : undefined,
            });
            return okJson(out);
          }
          case 'uninstall': {
            const target = String(args.target ?? '').trim();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            const out = service.uninstall(target, {
              requireConfirm: true,
              challengeId: typeof args.challenge_id === 'string' ? args.challenge_id : undefined,
            });
            return okJson(out);
          }
          case 'clean_orphans': {
            const out = service.cleanOrphans(true, typeof args.challenge_id === 'string' ? args.challenge_id : undefined);
            return okJson(out);
          }
          case 'manage_groups': {
            const op = String(args.group_op ?? 'list');
            if (op === 'list') {
              const st = service.store.getState();
              return okJson({ groups: st.groups, groupOrder: st.groupOrder });
            }
            if (op === 'create') return okJson(service.store.createGroup(String(args.group_name ?? '')));
            if (op === 'rename') {
              return okJson(service.store.renameGroup(String(args.group_name ?? ''), String(args.new_group_name ?? '')));
            }
            if (op === 'delete') return okJson(service.store.deleteGroup(String(args.group_name ?? '')));
            if (op === 'assign') {
              const g = typeof args.group_name === 'string' && args.group_name.trim() ? args.group_name.trim() : null;
              return okJson(service.store.assignPluginToGroup(String(args.target ?? ''), g));
            }
            if (op === 'set_members') {
              const members = Array.isArray(args.members) ? args.members.map(String) : [];
              return okJson(service.store.setGroupMembers(String(args.group_name ?? ''), members));
            }
            return errJson('INVALID_ARGUMENT', `Unknown group_op: ${op}`);
          }
          case 'manage_favorites': {
            const target = typeof args.target === 'string' ? args.target.trim() : '';
            if (!target) return okJson({ favorites: service.store.getState().favorites });
            return okJson(service.store.toggleFavorite(target));
          }
          case 'set_note': {
            const target = String(args.target ?? '').trim();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            const notes = service.store.setNote(target, typeof args.note === 'string' ? args.note : '');
            return okJson({ notes });
          }
          case 'catalogs': {
            const op = String(args.catalog_op ?? 'list');
            if (op === 'list') {
              const cat = await service.loadCatalog({ skipNetwork: true });
              return okJson({ sources: cat.sources, userCatalogs: service.store.getState().userCatalogs });
            }
            if (op === 'refresh') {
              const cat = await service.loadCatalog({ forceRefresh: true, skipNetwork: false });
              return okJson({ sources: cat.sources, totalPlugins: cat.plugins.length });
            }
            if (op === 'add') {
              const res = service.store.addUserCatalog({
                id: typeof args.catalog_id === 'string' ? args.catalog_id : undefined,
                url: typeof args.catalog_url === 'string' ? args.catalog_url : undefined,
                file: typeof args.catalog_file === 'string' ? args.catalog_file : undefined,
              });
              service.catalog.invalidate();
              return res.ok ? okJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed to add catalog');
            }
            if (op === 'remove') {
              const res = service.store.removeUserCatalog(String(args.catalog_id ?? ''));
              service.catalog.invalidate();
              return res.ok ? okJson(res) : errJson('NOT_FOUND', res.error ?? 'Catalog not found');
            }
            if (op === 'toggle') {
              const res = service.store.toggleUserCatalog(String(args.catalog_id ?? ''), args.enabled !== false);
              service.catalog.invalidate();
              return res.ok ? okJson(res) : errJson('NOT_FOUND', res.error ?? 'Catalog not found');
            }
            return errJson('INVALID_ARGUMENT', `Unknown catalog_op: ${op}`);
          }
          case 'backup_export': {
            return okJson(service.exportBackup());
          }
          case 'backup_restore': {
            if (!args.backup_json) return errJson('INVALID_ARGUMENT', 'backup_json is required');
            if (args.apply === true) {
              const res = service.restoreBackup(args.backup_json, {
                requireConfirm: true,
                challengeId: typeof args.challenge_id === 'string' ? args.challenge_id : undefined,
              });
              return okJson(res);
            }
            return okJson(service.previewBackupRestore(args.backup_json));
          }
          case 'compatibility': {
            const target = String(args.target ?? '').trim();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            return okJson(await service.checkCompatibility(target));
          }
          case 'snapshots': {
            const op = String(args.snapshot_op ?? 'list');
            if (op === 'list') {
              return okJson({ snapshots: service.listSnapshots() });
            }
            if (op === 'create') {
              const snap = service.createSnapshot(typeof args.reason === 'string' ? args.reason : 'manual');
              return okJson({ snapshot: snap });
            }
            if (op === 'delete') {
              const id = String(args.snapshot_id ?? '').trim();
              if (!id) return errJson('INVALID_ARGUMENT', 'snapshot_id is required');
              return okJson({ deleted: service.deleteSnapshot(id) });
            }
            if (op === 'rollback') {
              const id = String(args.snapshot_id ?? '').trim();
              if (!id) return errJson('INVALID_ARGUMENT', 'snapshot_id is required');
              return okJson(
                service.rollbackSnapshot(id, {
                  requireConfirm: true,
                  challengeId: typeof args.challenge_id === 'string' ? args.challenge_id : undefined,
                }),
              );
            }
            return errJson('INVALID_ARGUMENT', `Unknown snapshot_op: ${op}`);
          }
          case 'presets': {
            const op = String(args.preset_op ?? 'list');
            if (op === 'list') {
              return okJson({ presets: service.listPresets() });
            }
            if (op === 'save') {
              const name = String(args.preset_name ?? '').trim();
              if (!name) return errJson('INVALID_ARGUMENT', 'preset_name is required');
              const selectedDirs = Array.isArray(args.members) ? args.members.map(String) : undefined;
              return okJson({
                preset: service.savePreset({
                  name,
                  description: typeof args.description === 'string' ? args.description : undefined,
                  selectedDirs,
                }),
              });
            }
            if (op === 'preview') {
              const idOrName = String(args.preset_id ?? args.preset_name ?? '').trim();
              if (!idOrName) return errJson('INVALID_ARGUMENT', 'preset_id or preset_name is required');
              return okJson(service.previewPreset(idOrName));
            }
            if (op === 'apply') {
              const idOrName = String(args.preset_id ?? args.preset_name ?? '').trim();
              if (!idOrName) return errJson('INVALID_ARGUMENT', 'preset_id or preset_name is required');
              return okJson(
                service.prepareApplyPreset(idOrName, {
                  requireConfirm: true,
                  challengeId: typeof args.challenge_id === 'string' ? args.challenge_id : undefined,
                }),
              );
            }
            if (op === 'delete') {
              const idOrName = String(args.preset_id ?? args.preset_name ?? '').trim();
              if (!idOrName) return errJson('INVALID_ARGUMENT', 'preset_id or preset_name is required');
              return okJson({ deleted: service.deletePreset(idOrName) });
            }
            return errJson('INVALID_ARGUMENT', `Unknown preset_op: ${op}`);
          }
          case 'self_update': {
            const ch = asChannel(args.channel) ?? undefined;
            if (ch && args.apply === true) {
              service.store.patchSettings({ updateChannel: ch });
            }
            return okJson(await service.checkSelfUpdate({ channelOverride: ch }));
          }
          case 'export_logs': {
            const locale = service.store.getState().settings.locale;
            return okJson({ log: service.store.exportRedactedLog(MARKET_VERSION, locale) });
          }
          default:
            return errJson('INVALID_ACTION', `Unknown market_manager action: ${action}`);
        }
      }

      // --- 3. App-Only Tools ---
      if (toolName === 'app_state') {
        const op = String(args.op ?? 'get');
        if (op === 'get') {
          return okJson(sliceSnapshotForApp(await service.getSnapshot({ skipNetwork: false })));
        }
        if (op === 'refresh_catalog') {
          return okJson(sliceSnapshotForApp(await service.getSnapshot({ forceRefreshCatalog: true, skipNetwork: false })));
        }
        if (op === 'patch_settings') {
          const patch = (args.patch ?? {}) as Partial<MarketSettings>;
          const prev = service.store.getState().settings;
          const next = service.store.patchSettings(patch);
          if (
            prev.enableNpmDiscovery !== next.enableNpmDiscovery ||
            prev.npmRegistry !== next.npmRegistry ||
            prev.region !== next.region
          ) {
            service.catalog.invalidate();
          }
          if (prev.autoCheckIntervalHours !== next.autoCheckIntervalHours) {
            service.reconfigureAutoUpdateScheduler();
          }
          if (prev.webdavAutoBackupIntervalHours !== next.webdavAutoBackupIntervalHours) {
            service.reconfigureWebdavAutoBackupScheduler();
          }
          return okJson({ settings: next, effectiveChannel: service.getEffectiveChannel() });
        }
        if (op === 'probe_region') {
          return okJson(await service.probeRegion({ apply: true }));
        }
        if (op === 'check_self_update') {
          const ch = asChannel(args.channel) ?? undefined;
          return okJson(await service.checkSelfUpdate({ channelOverride: ch }));
        }
        if (op === 'export_logs') {
          const locale = service.store.getState().settings.locale;
          return okJson({ log: service.store.exportRedactedLog(MARKET_VERSION, locale) });
        }
        if (op === 'audit_tail') {
          return okJson({ entries: service.store.readAuditTail(typeof args.limit === 'number' ? args.limit : 50) });
        }
      }

      if (toolName === 'app_discover') {
        const op = String(args.op ?? 'search');
        if (op === 'search' || op === 'find') {
          const res = await service.searchCatalog({
            query: typeof args.query === 'string' ? args.query : undefined,
            category: typeof args.category === 'string' ? args.category : undefined,
            sourceId: typeof args.sourceId === 'string' ? args.sourceId : undefined,
            sort: typeof args.sort === 'string' ? (args.sort as 'stars' | 'downloads' | 'newest' | 'name') : undefined,
            natural: op === 'find' || args.natural === true,
            limit: typeof args.limit === 'number' ? args.limit : 100,
          });
          return okJson(res);
        }
        if (op === 'catalog_page') {
          const cat = await service.loadCatalog({ skipNetwork: true });
          const offset = Math.max(0, typeof args.offset === 'number' ? Math.floor(args.offset) : 0);
          const limit = Math.min(500, Math.max(1, typeof args.limit === 'number' ? Math.floor(args.limit) : APP_CATALOG_PAGE_SIZE));
          const items = cat.plugins.slice(offset, offset + limit);
          return okJson({
            items,
            offset,
            total: cat.plugins.length,
            hasMore: offset + items.length < cat.plugins.length,
          });
        }
        if (op === 'recommend') {
          const recs = await service.getRecommendations(typeof args.limit === 'number' ? args.limit : 6);
          return okJson({ recommendations: recs });
        }
        if (op === 'readme') {
          const pluginId = String(args.pluginId ?? '');
          const loc = args.locale === 'en' ? 'en' : args.locale === 'zh' ? 'zh' : undefined;
          return okJson(await service.getPluginReadme(pluginId, { locale: loc }));
        }
      }

      if (toolName === 'app_manage') {
        const op = String(args.op ?? '');
        if (op === 'install') {
          const out = await service.install({
            sourceKind: String(args.sourceKind ?? 'catalog') as InstallSourceKind,
            spec: String(args.spec ?? ''),
            targetDir: typeof args.targetDir === 'string' ? args.targetDir : undefined,
            linkLocal: args.linkLocal === true,
            allowLifecycleScripts: args.allowLifecycleScripts === true,
            requireConfirm: false,
          });
          return okJson(out);
        }
        if (op === 'update') {
          const out = await service.updatePlugin(String(args.dir ?? ''), { requireConfirm: false });
          return okJson(out);
        }
        if (op === 'update_all') {
          const updates = await service.checkUpdates(false);
          const pending = updates.filter((u) => u.updateAvailable && !u.dismissed);
          const results: Array<{ dir: string; ok: boolean; error?: string }> = [];
          for (const item of pending) {
            try {
              await service.updatePlugin(item.dir, { requireConfirm: false });
              results.push({ dir: item.dir, ok: true });
            } catch (e) {
              results.push({ dir: item.dir, ok: false, error: e instanceof Error ? e.message : String(e) });
            }
          }
          return okJson({ results });
        }
        if (op === 'uninstall') {
          return okJson(service.uninstall(String(args.dir ?? ''), { requireConfirm: false }));
        }
        if (op === 'check_updates') {
          const updates = await service.checkUpdates(false);
          return okJson({ updates });
        }
        if (op === 'dismiss_update') {
          service.store.dismissUpdate(String(args.dir ?? ''), String(args.version ?? ''));
          return okJson({ dismissed: true });
        }
        if (op === 'changelog') {
          return okJson(await service.getPluginChangelog(String(args.dir ?? '')));
        }
        if (op === 'check_compatibility') {
          return okJson(await service.checkCompatibility(String(args.target ?? args.dir ?? '')));
        }
      }

      if (toolName === 'app_organize') {
        const op = String(args.op ?? '');
        if (op === 'toggle_favorite') {
          return okJson(service.store.toggleFavorite(String(args.pluginId ?? '')));
        }
        if (op === 'prune_favorites') {
          const cat = await service.loadCatalog({ skipNetwork: true });
          const valid = new Set(cat.plugins.map((p) => p.id));
          return okJson({ removed: service.store.pruneFavorites(valid) });
        }
        if (op === 'set_note') {
          return okJson({ notes: service.store.setNote(String(args.dir ?? ''), String(args.note ?? '')) });
        }
        if (op === 'create_group') {
          const res = service.store.createGroup(String(args.name ?? ''));
          return res.ok ? okJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'rename_group') {
          const res = service.store.renameGroup(String(args.name ?? ''), String(args.newName ?? ''));
          return res.ok ? okJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'delete_group') {
          const res = service.store.deleteGroup(String(args.name ?? ''));
          return res.ok ? okJson(res) : errJson('NOT_FOUND', res.error ?? 'Failed');
        }
        if (op === 'assign_group') {
          const g = typeof args.groupName === 'string' && args.groupName.trim() ? args.groupName.trim() : null;
          const res = service.store.assignPluginToGroup(String(args.dir ?? ''), g);
          return res.ok ? okJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'set_group_members') {
          const members = Array.isArray(args.members) ? args.members.map(String) : [];
          const res = service.store.setGroupMembers(String(args.name ?? ''), members);
          return res.ok ? okJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'add_catalog') {
          const res = service.store.addUserCatalog({
            id: typeof args.id === 'string' ? args.id : undefined,
            url: typeof args.url === 'string' ? args.url : undefined,
            file: typeof args.file === 'string' ? args.file : undefined,
          });
          service.catalog.invalidate();
          return res.ok ? okJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'remove_catalog') {
          const res = service.store.removeUserCatalog(String(args.id ?? ''));
          service.catalog.invalidate();
          return res.ok ? okJson(res) : errJson('NOT_FOUND', res.error ?? 'Failed');
        }
        if (op === 'toggle_catalog') {
          const res = service.store.toggleUserCatalog(String(args.id ?? ''), args.enabled !== false);
          service.catalog.invalidate();
          return res.ok ? okJson(res) : errJson('NOT_FOUND', res.error ?? 'Failed');
        }
      }

      if (toolName === 'app_backup') {
        const op = String(args.op ?? '');
        if (op === 'export') {
          const dirs = Array.isArray(args.selectedDirs) ? args.selectedDirs.map(String) : undefined;
          return okJson({ backup: service.exportBackup(dirs) });
        }
        if (op === 'preview') {
          return okJson({ preview: service.previewBackupRestore(args.backup) });
        }
        if (op === 'apply') {
          return okJson(service.restoreBackup(args.backup, { requireConfirm: false }));
        }
        if (op === 'webdav_push') {
          const customHeaders =
            args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)
              ? (args.headers as Record<string, string>)
              : undefined;
          const res = await service.webdavPush({
            url: String(args.url ?? ''),
            username: typeof args.username === 'string' ? args.username : undefined,
            password: typeof args.password === 'string' ? args.password : undefined,
            headers: customHeaders,
            remember: args.remember === true,
            selectedDirs: Array.isArray(args.selectedDirs) ? args.selectedDirs.map(String) : undefined,
          });
          return okJson({ ...res, webdavStatus: service.getWebdavStatus() });
        }
        if (op === 'webdav_pull') {
          const customHeaders =
            args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)
              ? (args.headers as Record<string, string>)
              : undefined;
          const res = await service.webdavPull({
            url: String(args.url ?? ''),
            username: typeof args.username === 'string' ? args.username : undefined,
            password: typeof args.password === 'string' ? args.password : undefined,
            headers: customHeaders,
            remember: args.remember === true,
          });
          return okJson({ ...res, webdavStatus: service.getWebdavStatus() });
        }
        if (op === 'webdav_secret_clear') {
          return okJson({ webdavStatus: service.clearWebdavSecret() });
        }
        if (op === 'snapshot_list') {
          return okJson({ snapshots: service.listSnapshots() });
        }
        if (op === 'snapshot_create') {
          return okJson({
            snapshot: service.createSnapshot(typeof args.reason === 'string' ? args.reason : 'manual'),
            snapshots: service.listSnapshots(),
          });
        }
        if (op === 'snapshot_rollback') {
          const res = service.rollbackSnapshot(String(args.id ?? ''), { requireConfirm: false });
          return okJson({ ...res, snapshots: service.listSnapshots() });
        }
        if (op === 'snapshot_delete') {
          const deleted = service.deleteSnapshot(String(args.id ?? ''));
          return okJson({ deleted, snapshots: service.listSnapshots() });
        }
        if (op === 'preset_list') {
          return okJson({ presets: service.listPresets() });
        }
        if (op === 'preset_save') {
          const preset = service.savePreset({
            name: String(args.name ?? ''),
            description: typeof args.description === 'string' ? args.description : undefined,
            selectedDirs: Array.isArray(args.selectedDirs) ? args.selectedDirs.map(String) : undefined,
          });
          return okJson({ preset, presets: service.listPresets() });
        }
        if (op === 'preset_import') {
          const preset = service.importPreset(args.preset);
          return okJson({ preset, presets: service.listPresets() });
        }
        if (op === 'preset_delete') {
          const deleted = service.deletePreset(String(args.id ?? args.name ?? ''));
          return okJson({ deleted, presets: service.listPresets() });
        }
        if (op === 'preset_preview') {
          return okJson({ diff: service.previewPreset(String(args.id ?? args.name ?? '')) });
        }
        if (op === 'preset_prepare_apply') {
          return okJson(service.prepareApplyPreset(String(args.id ?? args.name ?? ''), { requireConfirm: false }));
        }
        if (op === 'gist_push') {
          return okJson(
            await service.gistPush({
              token: String(args.token ?? ''),
              gistId: typeof args.gistId === 'string' ? args.gistId : undefined,
              selectedDirs: Array.isArray(args.selectedDirs) ? args.selectedDirs.map(String) : undefined,
            }),
          );
        }
        if (op === 'gist_pull') {
          return okJson(
            await service.gistPull({
              token: String(args.token ?? ''),
              gistId: String(args.gistId ?? ''),
            }),
          );
        }
      }

      if (toolName === 'app_diagnostics') {
        const op = String(args.op ?? 'scan');
        if (op === 'scan') {
          return okJson(await service.runDiagnose(true));
        }
        if (op === 'clean_orphans') {
          return okJson(service.cleanOrphans(false));
        }
      }

      return errJson('UNKNOWN_TOOL', `Unknown tool or operation: ${toolName}`);
    } catch (err) {
      if (err instanceof MarketActionError) {
        return errJson(err.code, err.message, err.challenge ? { challenge: err.challenge } : undefined);
      }
      return errJson('INTERNAL_ERROR', err instanceof Error ? err.message : String(err));
    }
  });

  return server;
}

async function main() {
  const dataDir = parseCliFlag(process.argv.slice(2), '--data-dir') ?? process.env['AGY_MARKET_DATA_DIR'];
  const pluginsDir = parseCliFlag(process.argv.slice(2), '--plugins-dir') ?? process.env['AGY_MARKET_PLUGINS_DIR'];
  const service = new MarketService({ dataDir, pluginsDir });
  // Non-blocking first-run network region probe & background schedulers
  void service.ensureAutoRegionProbed();
  service.reconfigureAutoUpdateScheduler();
  service.reconfigureWebdavAutoBackupScheduler();
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.once(sig, () => {
      service.stopAutoUpdateScheduler();
      service.stopWebdavAutoBackupScheduler();
    });
  }
  const server = createMarketMcpServer(service);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function isDirectEntrypoint(argv1: string | undefined, metaUrl: string): boolean {
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  const resolvedArgv = path.resolve(argv1);
  if (resolvedArgv === selfPath) return true;
  try {
    return fs.realpathSync(resolvedArgv) === fs.realpathSync(selfPath);
  } catch {
    return false;
  }
}

if (isDirectEntrypoint(process.argv[1], import.meta.url)) {
  main().catch((err) => {
    console.error('[agy-market] Fatal MCP server error:', err);
    process.exit(1);
  });
}
