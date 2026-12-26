#!/usr/bin/env node
/**
 * agy-market Native Antigravity MCP Server + MCP App (SEP-1865)
 *
 * Exposes:
 *  - Model tools:
 *      1. `market_query` (read-only): search, find_plugin, recommend, list_installed, inspect,
 *         check_updates, diagnose, compatibility, backup_export, export_logs, list_groups,
 *         list_favorites, list_catalogs, list_snapshots, list_presets, preview_backup_restore, preview_preset
 *      2. `market_manage` (write): install, update, uninstall, clean_orphans, manage_groups,
 *         manage_favorites, set_note, catalogs, backup_restore, snapshots, presets, self_update
 *      3. `open_market_console`: opens interactive AGY Market MCP App (aux_pane + global entrypoints)
 *  - App-only tools (`_meta.ui.visibility = ["app"]`, hidden from model):
 *      `app_state`, `app_discover`, `app_manage`, `app_organize`, `app_backup`, `app_diagnostics`
 *  - UI Resource:
 *      `ui://agy-market/app.html` (`text/html;profile=mcp-app`)
 */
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
import {
  createAppHtmlReader,
  isDirectEntrypoint,
  parseCliFlag,
  setupGracefulShutdown,
  truncateUtf8,
} from 'agy-plugin-kit/mcp';
import { z } from 'zod';
import { asChannel } from '../channels/index.js';
import { MARKET_VERSION, MarketActionError, MarketService } from '../manager.js';
import type { InstallSourceKind, MarketSettings } from '../types.js';

export const APP_RESOURCE_URI = 'ui://agy-market/app.html';
export const APP_MIME_TYPE = 'text/html;profile=mcp-app';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_HTML_PATH = path.resolve(__dirname, '../app/index.html');
const MAX_MODEL_TEXT_BYTES = 64 * 1024; // 64 KiB cap for model-facing tool outputs

const readAppHtml = createAppHtmlReader(DEFAULT_APP_HTML_PATH, 'AGY_MARKET_APP_HTML', 'AGY Market');

const APP_ONLY_META = { ui: { visibility: ['app'] } };

const MARKET_QUERY_ACTIONS = [
  'search',
  'find_plugin',
  'recommend',
  'list_installed',
  'inspect',
  'check_updates',
  'diagnose',
  'compatibility',
  'backup_export',
  'export_logs',
  'list_groups',
  'list_favorites',
  'list_catalogs',
  'list_snapshots',
  'list_presets',
  'preview_backup_restore',
  'preview_preset',
] as const;

const MARKET_MANAGE_ACTIONS = [
  'install',
  'update',
  'uninstall',
  'clean_orphans',
  'manage_groups',
  'manage_favorites',
  'set_note',
  'catalogs',
  'backup_restore',
  'snapshots',
  'presets',
  'self_update',
] as const;

const MarketQueryArgsSchema = z.object({
  action: z.enum(MARKET_QUERY_ACTIONS),
  query: z.string().optional(),
  category: z.string().optional(),
  source_id: z.string().optional(),
  sort: z.enum(['stars', 'downloads', 'newest', 'name']).optional(),
  limit: z.number().finite().int().positive().optional(),
  target: z.string().optional(),
  backup_json: z.record(z.string(), z.unknown()).optional(),
  preset_id: z.string().optional(),
  preset_name: z.string().optional(),
});

const MarketManageArgsSchema = z.object({
  action: z.enum(MARKET_MANAGE_ACTIONS),
  target: z.string().optional(),
  source_kind: z.enum(['catalog', 'npm', 'github', 'tarball', 'local']).optional(),
  spec: z.string().optional(),
  target_dir: z.string().optional(),
  link_local: z.boolean().optional(),
  allow_scripts: z.boolean().optional(),
  note: z.string().optional(),
  group_op: z.enum(['list', 'create', 'rename', 'delete', 'assign', 'set_members']).optional(),
  group_name: z.string().optional(),
  new_group_name: z.string().optional(),
  members: z.array(z.string()).optional(),
  catalog_op: z.enum(['list', 'add', 'remove', 'toggle', 'refresh']).optional(),
  catalog_id: z.string().optional(),
  catalog_url: z.string().optional(),
  catalog_file: z.string().optional(),
  enabled: z.boolean().optional(),
  backup_json: z.record(z.string(), z.unknown()).optional(),
  apply: z.boolean().optional(),
  snapshot_op: z.enum(['list', 'create', 'rollback', 'delete']).optional(),
  snapshot_id: z.string().optional(),
  reason: z.string().optional(),
  preset_op: z.enum(['list', 'save', 'preview', 'apply', 'delete']).optional(),
  preset_id: z.string().optional(),
  preset_name: z.string().optional(),
  description: z.string().optional(),
  channel: z.enum(['stable', 'beta', 'dev']).optional(),
  challenge_id: z.string().optional(),
});

const OpenConsoleArgsSchema = z.object({
  tab: z.enum(['discover', 'installed', 'favorites', 'backup', 'diagnostics', 'settings']).optional(),
  query: z.string().optional(),
  category: z.string().optional(),
});

const TOOLS: Tool[] = [
  {
    name: 'market_query',
    description: `AGY Market Query (Read-Only) — discover, search, inspect, check updates, run diagnostics, and preview backups/presets for Google Antigravity (AGY) plugins.

Read-only actions (never modifies disk state):
- search: browse/filter catalog (query?, category?, source_id?, sort?, limit <= 50).
- find_plugin: bilingual natural-language synonym-aware plugin finder (query, limit <= 30).
- recommend: personalized "Guess You Like" recommendations (limit?).
- list_installed: list installed plugins in ~/.gemini/config/plugins with components, notes, groups, and static capability scans.
- inspect: inspect a catalog or installed plugin by name/dir (target).
- check_updates: check npm & GitHub releases for available updates across installed plugins.
- diagnose: run health & conflict diagnostics (duplicate names, MCP collisions, invalid manifests/logos, missing entrypoints, orphan dirs) + AI repair prompt.
- compatibility: check Node.js engines & MCP runtime binaries (node/uvx/python3) for a plugin (target).
- backup_export: export portable JSON backup of plugins + workspace state.
- export_logs: export redacted diagnostic audit logs.
- list_groups / list_favorites / list_catalogs / list_snapshots / list_presets: inspect workspace organization & history.
- preview_backup_restore: validate & diff a backup JSON without applying (backup_json).
- preview_preset: diff a built-in or user preset against installed plugins (preset_id or preset_name).`,
    annotations: {
      title: 'AGY Market Query (Read-Only)',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [...MARKET_QUERY_ACTIONS],
          description: 'Read-only query action to perform.',
        },
        query: { type: 'string', description: 'Search keywords or natural-language description.' },
        category: { type: 'string', description: 'Category slug filter.' },
        source_id: { type: 'string', description: 'Catalog source ID filter.' },
        sort: { type: 'string', enum: ['stars', 'downloads', 'newest', 'name'] },
        limit: { type: 'number', description: 'Maximum results to return (capped at 50 for search).' },
        target: { type: 'string', description: 'Plugin name or install directory name.' },
        backup_json: { type: 'object', description: 'Backup JSON object for preview_backup_restore.' },
        preset_id: { type: 'string', description: 'Preset ID for preview_preset.' },
        preset_name: { type: 'string', description: 'Preset name for preview_preset.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'market_manage',
    description: `AGY Market Manage (Write) — install, update, uninstall, organize, restore backups, manage snapshots/presets, and switch release channels for Google Antigravity (AGY) plugins.

Security & Guardrails:
- NEVER hand-edit ~/.gemini/config/config.json. Present [<name>](customization://<dir>) to enable/disable plugins in Antigravity Customizations.
- High-impact mutations (install, update, uninstall, backup_restore, clean_orphans, snapshots rollback, presets apply) return NEEDS_CONFIRMATION with a one-time SHA-256 challengeId (5-min TTL). Present the summary, source, and static capability/red-line risks to the user and ONLY retry with challenge_id after explicit user approval!
- npm lifecycle scripts stay disabled (--ignore-scripts) by default (allow_scripts: false).

Write actions:
- install: install a plugin from catalog, npm, github, tarball, or local path (source_kind, spec, target_dir?, link_local?, allow_scripts?, challenge_id?).
- update: update an installed plugin atomically (target, challenge_id?).
- uninstall: remove an installed plugin directory (target, challenge_id?).
- clean_orphans: delete stale (>10m) .agy-market-tmp-* / .agy-market-bak-* directories (challenge_id?).
- manage_groups: create/rename/delete groups or assign plugins (group_op, group_name, new_group_name?, target?, members?).
- manage_favorites: toggle favorite bookmark (target).
- set_note: set or clear personal note on an installed plugin (target, note).
- catalogs: add/remove/toggle/refresh custom catalog sources (catalog_op, catalog_id?, catalog_url?, catalog_file?, enabled?).
- backup_restore: apply merge-mode backup restore with auto-snapshot (backup_json, apply?, challenge_id?).
- snapshots: create/rollback/delete local workspace snapshots (snapshot_op, snapshot_id?, reason?, challenge_id?).
- presets: save/apply/delete named plugin combination presets (preset_op, preset_id?, preset_name?, description?, members?, challenge_id?).
- self_update: check or switch AGY Market release channel (stable/beta/dev) (channel?, apply?).`,
    annotations: {
      title: 'AGY Market Manage (Write)',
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
          enum: [...MARKET_MANAGE_ACTIONS],
          description: 'Write operation to perform.',
        },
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
        backup_json: { type: 'object', description: 'Backup JSON object for backup_restore.' },
        apply: { type: 'boolean', description: 'When false on backup_restore previews only; when true on self_update switches channel.' },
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
          { type: 'aux_pane', title: 'AGY Market', hideFloatingComposer: true },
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

/**
 * Strip large inline base64 Data URI `icon` fields from model-facing responses so LLM context stays lean.
 */
function stripDataUriIcons(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDataUriIcons);
  }
  if (value && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src)) {
      if (k === 'icon' && typeof v === 'string' && v.startsWith('data:')) {
        continue;
      }
      out[k] = stripDataUriIcons(v);
    }
    return out;
  }
  return value;
}

function okAppJson(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, data }) }],
    structuredContent: { ok: true, data },
  };
}

function okModelJson(data: unknown) {
  const slim = stripDataUriIcons(data);
  const payload = { ok: true, data: slim };
  const compact = JSON.stringify(payload);
  const trunc = truncateUtf8(compact, MAX_MODEL_TEXT_BYTES);
  const text = trunc.truncated
    ? `${trunc.text}\n...[truncated: ${trunc.keptBytes}/${trunc.originalBytes} bytes; narrow query or lower limit]`
    : trunc.text;
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: payload,
  };
}

function errJson(code: string, error: string, extra?: Record<string, unknown>) {
  const payload = { ok: false, code, error, ...(extra ?? {}) };
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function formatZodError(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ');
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
      csp: { resourceDomains: string[]; frameDomains: string[] };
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
      'https://giscus.app',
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
          frameDomains: ['https://giscus.app'],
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
        const parsed = OpenConsoleArgsSchema.safeParse(args);
        if (!parsed.success) {
          return errJson('INVALID_ARGUMENT', formatZodError(parsed.error));
        }
        const snapshot = await service.getSnapshot({ skipNetwork: true });
        const initial = {
          tab: parsed.data.tab ?? 'discover',
          query: parsed.data.query ?? '',
          category: parsed.data.category ?? 'all',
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

      // --- 2. market_query (Read-Only Model Tool) ---
      if (toolName === 'market_query') {
        const parsed = MarketQueryArgsSchema.safeParse(args);
        if (!parsed.success) {
          return errJson('INVALID_ARGUMENT', formatZodError(parsed.error));
        }
        const a = parsed.data;
        switch (a.action) {
          case 'search': {
            const clampedLimit = Math.min(50, Math.max(1, a.limit ?? 20));
            const res = await service.searchCatalog({
              query: a.query,
              category: a.category,
              sourceId: a.source_id,
              sort: a.sort,
              limit: clampedLimit,
            });
            return okModelJson({ items: res.items, total: res.total });
          }
          case 'find_plugin': {
            const clampedLimit = Math.min(30, Math.max(1, a.limit ?? 10));
            const res = await service.searchCatalog({
              query: a.query ?? '',
              natural: true,
              limit: clampedLimit,
            });
            // Avoid duplicating full plugin objects across both `items` and `matches`
            return okModelJson({ matches: res.matches ?? [], total: res.total });
          }
          case 'recommend': {
            const clampedLimit = Math.min(20, Math.max(1, a.limit ?? 6));
            const recs = await service.getRecommendations(clampedLimit);
            return okModelJson({ recommendations: recs });
          }
          case 'list_installed': {
            const cat = await service.loadCatalog({ skipNetwork: true });
            const installed = service.getInstalled(cat.plugins);
            return okModelJson({
              pluginsDir: service.store.pluginsDir,
              count: installed.length,
              plugins: installed.map((p) => ({
                ...p,
                customizationLink: `[${p.name}](customization://${p.dir})`,
              })),
            });
          }
          case 'inspect': {
            const target = (a.target ?? '').trim().toLowerCase();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            const cat = await service.loadCatalog({ skipNetwork: false });
            const installed = service.getInstalled(cat.plugins);
            const inst = installed.find((p) => p.dir.toLowerCase() === target || p.name.toLowerCase() === target);
            const catEntry = cat.plugins.find((p) => p.id.toLowerCase() === target || p.name.toLowerCase() === target);
            if (!inst && !catEntry) return errJson('NOT_FOUND', `Plugin "${a.target}" not found`);
            return okModelJson({
              installed: inst ? { ...inst, customizationLink: `[${inst.name}](customization://${inst.dir})` } : null,
              catalog: catEntry ?? null,
            });
          }
          case 'check_updates': {
            const updates = await service.checkUpdates(false);
            return okModelJson({
              totalChecked: updates.length,
              updatesAvailable: updates.filter((u) => u.updateAvailable && !u.dismissed).length,
              updates,
            });
          }
          case 'diagnose': {
            const report = await service.runDiagnose(true);
            return okModelJson(report);
          }
          case 'compatibility': {
            const target = (a.target ?? '').trim();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            return okModelJson(await service.checkCompatibility(target));
          }
          case 'backup_export': {
            return okModelJson(service.exportBackup());
          }
          case 'export_logs': {
            const locale = service.store.getState().settings.locale;
            return okModelJson({ log: service.store.exportRedactedLog(MARKET_VERSION, locale) });
          }
          case 'list_groups': {
            const st = service.store.getState();
            return okModelJson({ groups: st.groups, groupOrder: st.groupOrder });
          }
          case 'list_favorites': {
            return okModelJson({ favorites: service.store.getState().favorites });
          }
          case 'list_catalogs': {
            const cat = await service.loadCatalog({ skipNetwork: true });
            return okModelJson({ sources: cat.sources, userCatalogs: service.store.getState().userCatalogs });
          }
          case 'list_snapshots': {
            return okModelJson({ snapshots: service.listSnapshots() });
          }
          case 'list_presets': {
            return okModelJson({ presets: service.listPresets() });
          }
          case 'preview_backup_restore': {
            if (!a.backup_json) return errJson('INVALID_ARGUMENT', 'backup_json is required');
            return okModelJson(service.previewBackupRestore(a.backup_json));
          }
          case 'preview_preset': {
            const idOrName = (a.preset_id ?? a.preset_name ?? '').trim();
            if (!idOrName) return errJson('INVALID_ARGUMENT', 'preset_id or preset_name is required');
            return okModelJson(service.previewPreset(idOrName));
          }
        }
      }

      // --- 3. market_manage (Write Model Tool) ---
      if (toolName === 'market_manage') {
        const parsed = MarketManageArgsSchema.safeParse(args);
        if (!parsed.success) {
          return errJson('INVALID_ARGUMENT', formatZodError(parsed.error));
        }
        const a = parsed.data;
        switch (a.action) {
          case 'install': {
            const sourceKind: InstallSourceKind = a.source_kind ?? 'catalog';
            const spec = (a.spec ?? a.target ?? '').trim();
            if (!spec) return errJson('INVALID_ARGUMENT', 'spec (or target) is required');
            const out = await service.install({
              sourceKind,
              spec,
              targetDir: a.target_dir,
              linkLocal: a.link_local === true,
              allowLifecycleScripts: a.allow_scripts,
              requireConfirm: true,
              challengeId: a.challenge_id,
            });
            return okModelJson(out);
          }
          case 'update': {
            const target = (a.target ?? '').trim();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            const out = await service.updatePlugin(target, {
              requireConfirm: true,
              challengeId: a.challenge_id,
            });
            return okModelJson(out);
          }
          case 'uninstall': {
            const target = (a.target ?? '').trim();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            const out = service.uninstall(target, {
              requireConfirm: true,
              challengeId: a.challenge_id,
            });
            return okModelJson(out);
          }
          case 'clean_orphans': {
            const out = service.cleanOrphans(true, a.challenge_id);
            return okModelJson(out);
          }
          case 'manage_groups': {
            const op = a.group_op ?? 'list';
            if (op === 'list') {
              const st = service.store.getState();
              return okModelJson({ groups: st.groups, groupOrder: st.groupOrder });
            }
            if (op === 'create') return okModelJson(service.store.createGroup(a.group_name ?? ''));
            if (op === 'rename') {
              return okModelJson(service.store.renameGroup(a.group_name ?? '', a.new_group_name ?? ''));
            }
            if (op === 'delete') return okModelJson(service.store.deleteGroup(a.group_name ?? ''));
            if (op === 'assign') {
              const g = a.group_name && a.group_name.trim() ? a.group_name.trim() : null;
              return okModelJson(service.store.assignPluginToGroup(a.target ?? '', g));
            }
            if (op === 'set_members') {
              return okModelJson(service.store.setGroupMembers(a.group_name ?? '', a.members ?? []));
            }
            return errJson('INVALID_ARGUMENT', `Unknown group_op: ${String(op)}`);
          }
          case 'manage_favorites': {
            const target = (a.target ?? '').trim();
            if (!target) return okModelJson({ favorites: service.store.getState().favorites });
            return okModelJson(service.store.toggleFavorite(target));
          }
          case 'set_note': {
            const target = (a.target ?? '').trim();
            if (!target) return errJson('INVALID_ARGUMENT', 'target is required');
            const notes = service.store.setNote(target, a.note ?? '');
            return okModelJson({ notes });
          }
          case 'catalogs': {
            const op = a.catalog_op ?? 'list';
            if (op === 'list') {
              const cat = await service.loadCatalog({ skipNetwork: true });
              return okModelJson({ sources: cat.sources, userCatalogs: service.store.getState().userCatalogs });
            }
            if (op === 'refresh') {
              const cat = await service.loadCatalog({ forceRefresh: true, skipNetwork: false });
              return okModelJson({ sources: cat.sources, totalPlugins: cat.plugins.length });
            }
            if (op === 'add') {
              const res = service.store.addUserCatalog({
                id: a.catalog_id,
                url: a.catalog_url,
                file: a.catalog_file,
              });
              service.catalog.invalidate();
              return res.ok ? okModelJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed to add catalog');
            }
            if (op === 'remove') {
              const res = service.store.removeUserCatalog(a.catalog_id ?? '');
              service.catalog.invalidate();
              return res.ok ? okModelJson(res) : errJson('NOT_FOUND', res.error ?? 'Catalog not found');
            }
            if (op === 'toggle') {
              const res = service.store.toggleUserCatalog(a.catalog_id ?? '', a.enabled !== false);
              service.catalog.invalidate();
              return res.ok ? okModelJson(res) : errJson('NOT_FOUND', res.error ?? 'Catalog not found');
            }
            return errJson('INVALID_ARGUMENT', `Unknown catalog_op: ${String(op)}`);
          }
          case 'backup_restore': {
            if (!a.backup_json) return errJson('INVALID_ARGUMENT', 'backup_json is required');
            if (a.apply === false) {
              return okModelJson(service.previewBackupRestore(a.backup_json));
            }
            const res = service.restoreBackup(a.backup_json, {
              requireConfirm: true,
              challengeId: a.challenge_id,
            });
            return okModelJson(res);
          }
          case 'snapshots': {
            const op = a.snapshot_op ?? 'list';
            if (op === 'list') {
              return okModelJson({ snapshots: service.listSnapshots() });
            }
            if (op === 'create') {
              const snap = service.createSnapshot(a.reason ?? 'manual');
              return okModelJson({ snapshot: snap });
            }
            if (op === 'delete') {
              const id = (a.snapshot_id ?? '').trim();
              if (!id) return errJson('INVALID_ARGUMENT', 'snapshot_id is required');
              return okModelJson({ deleted: service.deleteSnapshot(id) });
            }
            if (op === 'rollback') {
              const id = (a.snapshot_id ?? '').trim();
              if (!id) return errJson('INVALID_ARGUMENT', 'snapshot_id is required');
              return okModelJson(
                service.rollbackSnapshot(id, {
                  requireConfirm: true,
                  challengeId: a.challenge_id,
                }),
              );
            }
            return errJson('INVALID_ARGUMENT', `Unknown snapshot_op: ${String(op)}`);
          }
          case 'presets': {
            const op = a.preset_op ?? 'list';
            if (op === 'list') {
              return okModelJson({ presets: service.listPresets() });
            }
            if (op === 'save') {
              const name = (a.preset_name ?? '').trim();
              if (!name) return errJson('INVALID_ARGUMENT', 'preset_name is required');
              return okModelJson({
                preset: service.savePreset({
                  name,
                  description: a.description,
                  selectedDirs: a.members,
                }),
              });
            }
            if (op === 'preview') {
              const idOrName = (a.preset_id ?? a.preset_name ?? '').trim();
              if (!idOrName) return errJson('INVALID_ARGUMENT', 'preset_id or preset_name is required');
              return okModelJson(service.previewPreset(idOrName));
            }
            if (op === 'apply') {
              const idOrName = (a.preset_id ?? a.preset_name ?? '').trim();
              if (!idOrName) return errJson('INVALID_ARGUMENT', 'preset_id or preset_name is required');
              return okModelJson(
                service.prepareApplyPreset(idOrName, {
                  requireConfirm: true,
                  challengeId: a.challenge_id,
                }),
              );
            }
            if (op === 'delete') {
              const idOrName = (a.preset_id ?? a.preset_name ?? '').trim();
              if (!idOrName) return errJson('INVALID_ARGUMENT', 'preset_id or preset_name is required');
              return okModelJson({ deleted: service.deletePreset(idOrName) });
            }
            return errJson('INVALID_ARGUMENT', `Unknown preset_op: ${String(op)}`);
          }
          case 'self_update': {
            const ch = asChannel(a.channel) ?? undefined;
            if (ch && a.apply === true) {
              service.store.patchSettings({ updateChannel: ch });
            }
            return okModelJson(await service.checkSelfUpdate({ channelOverride: ch }));
          }
        }
      }

      // --- 4. App-Only Tools ---
      if (toolName === 'app_state') {
        const op = String(args.op ?? 'get');
        if (op === 'get') {
          return okAppJson(sliceSnapshotForApp(await service.getSnapshot({ skipNetwork: false })));
        }
        if (op === 'refresh_catalog') {
          return okAppJson(
            sliceSnapshotForApp(await service.getSnapshot({ forceRefreshCatalog: true, skipNetwork: false })),
          );
        }
        if (op === 'patch_settings') {
          const patch = (args.patch ?? {}) as Partial<MarketSettings>;
          const prev = service.store.getState().settings;
          const next = service.store.patchSettings(patch);
          if (
            prev.githubProxy !== next.githubProxy ||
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
          return okAppJson({ settings: next, effectiveChannel: service.getEffectiveChannel() });
        }
        if (op === 'probe_region') {
          return okAppJson(await service.probeRegion({ apply: true }));
        }
        if (op === 'check_self_update') {
          const ch = asChannel(args.channel) ?? undefined;
          return okAppJson(await service.checkSelfUpdate({ channelOverride: ch }));
        }
        if (op === 'export_logs') {
          const locale = service.store.getState().settings.locale;
          return okAppJson({ log: service.store.exportRedactedLog(MARKET_VERSION, locale) });
        }
        if (op === 'audit_tail') {
          return okAppJson({ entries: service.store.readAuditTail(typeof args.limit === 'number' ? args.limit : 50) });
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
          return okAppJson(res);
        }
        if (op === 'catalog_page') {
          const cat = await service.loadCatalog({ skipNetwork: true });
          const offset = Math.max(0, typeof args.offset === 'number' ? Math.floor(args.offset) : 0);
          const limit = Math.min(
            500,
            Math.max(1, typeof args.limit === 'number' ? Math.floor(args.limit) : APP_CATALOG_PAGE_SIZE),
          );
          const items = cat.plugins.slice(offset, offset + limit);
          return okAppJson({
            items,
            offset,
            total: cat.plugins.length,
            hasMore: offset + items.length < cat.plugins.length,
          });
        }
        if (op === 'recommend') {
          const recs = await service.getRecommendations(typeof args.limit === 'number' ? args.limit : 6);
          return okAppJson({ recommendations: recs });
        }
        if (op === 'readme') {
          const pluginId = String(args.pluginId ?? '');
          const loc = args.locale === 'en' ? 'en' : args.locale === 'zh' ? 'zh' : undefined;
          return okAppJson(await service.getPluginReadme(pluginId, { locale: loc }));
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
            allowLifecycleScripts:
              typeof args.allowLifecycleScripts === 'boolean' ? args.allowLifecycleScripts : undefined,
            requireConfirm: false,
          });
          return okAppJson(out);
        }
        if (op === 'update') {
          const out = await service.updatePlugin(String(args.dir ?? ''), { requireConfirm: false });
          return okAppJson(out);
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
          return okAppJson({ results });
        }
        if (op === 'uninstall') {
          return okAppJson(service.uninstall(String(args.dir ?? ''), { requireConfirm: false }));
        }
        if (op === 'check_updates') {
          const updates = await service.checkUpdates(false);
          return okAppJson({ updates });
        }
        if (op === 'dismiss_update') {
          service.store.dismissUpdate(String(args.dir ?? ''), String(args.version ?? ''));
          return okAppJson({ dismissed: true });
        }
        if (op === 'changelog') {
          return okAppJson(await service.getPluginChangelog(String(args.dir ?? '')));
        }
        if (op === 'check_compatibility') {
          return okAppJson(await service.checkCompatibility(String(args.target ?? args.dir ?? '')));
        }
      }

      if (toolName === 'app_organize') {
        const op = String(args.op ?? '');
        if (op === 'toggle_favorite') {
          return okAppJson(service.store.toggleFavorite(String(args.pluginId ?? '')));
        }
        if (op === 'prune_favorites') {
          const cat = await service.loadCatalog({ skipNetwork: true });
          const valid = new Set(cat.plugins.map((p) => p.id));
          return okAppJson({ removed: service.store.pruneFavorites(valid) });
        }
        if (op === 'set_note') {
          return okAppJson({ notes: service.store.setNote(String(args.dir ?? ''), String(args.note ?? '')) });
        }
        if (op === 'create_group') {
          const res = service.store.createGroup(String(args.name ?? ''));
          return res.ok ? okAppJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'rename_group') {
          const res = service.store.renameGroup(String(args.name ?? ''), String(args.newName ?? ''));
          return res.ok ? okAppJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'delete_group') {
          const res = service.store.deleteGroup(String(args.name ?? ''));
          return res.ok ? okAppJson(res) : errJson('NOT_FOUND', res.error ?? 'Failed');
        }
        if (op === 'assign_group') {
          const g = typeof args.groupName === 'string' && args.groupName.trim() ? args.groupName.trim() : null;
          const res = service.store.assignPluginToGroup(String(args.dir ?? ''), g);
          return res.ok ? okAppJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'set_group_members') {
          const members = Array.isArray(args.members) ? args.members.map(String) : [];
          const res = service.store.setGroupMembers(String(args.name ?? ''), members);
          return res.ok ? okAppJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'add_catalog') {
          const res = service.store.addUserCatalog({
            id: typeof args.id === 'string' ? args.id : undefined,
            url: typeof args.url === 'string' ? args.url : undefined,
            file: typeof args.file === 'string' ? args.file : undefined,
          });
          service.catalog.invalidate();
          return res.ok ? okAppJson(res) : errJson('INVALID_ARGUMENT', res.error ?? 'Failed');
        }
        if (op === 'remove_catalog') {
          const res = service.store.removeUserCatalog(String(args.id ?? ''));
          service.catalog.invalidate();
          return res.ok ? okAppJson(res) : errJson('NOT_FOUND', res.error ?? 'Failed');
        }
        if (op === 'toggle_catalog') {
          const res = service.store.toggleUserCatalog(String(args.id ?? ''), args.enabled !== false);
          service.catalog.invalidate();
          return res.ok ? okAppJson(res) : errJson('NOT_FOUND', res.error ?? 'Failed');
        }
      }

      if (toolName === 'app_backup') {
        const op = String(args.op ?? '');
        if (op === 'export') {
          const dirs = Array.isArray(args.selectedDirs) ? args.selectedDirs.map(String) : undefined;
          return okAppJson({ backup: service.exportBackup(dirs) });
        }
        if (op === 'preview') {
          return okAppJson({ preview: service.previewBackupRestore(args.backup) });
        }
        if (op === 'apply') {
          return okAppJson(service.restoreBackup(args.backup, { requireConfirm: false }));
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
          return okAppJson({ ...res, webdavStatus: service.getWebdavStatus() });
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
          return okAppJson({ ...res, webdavStatus: service.getWebdavStatus() });
        }
        if (op === 'webdav_secret_clear') {
          return okAppJson({ webdavStatus: service.clearWebdavSecret() });
        }
        if (op === 'snapshot_list') {
          return okAppJson({ snapshots: service.listSnapshots() });
        }
        if (op === 'snapshot_create') {
          return okAppJson({
            snapshot: service.createSnapshot(typeof args.reason === 'string' ? args.reason : 'manual'),
            snapshots: service.listSnapshots(),
          });
        }
        if (op === 'snapshot_rollback') {
          const res = service.rollbackSnapshot(String(args.id ?? ''), { requireConfirm: false });
          return okAppJson({ ...res, snapshots: service.listSnapshots() });
        }
        if (op === 'snapshot_delete') {
          const deleted = service.deleteSnapshot(String(args.id ?? ''));
          return okAppJson({ deleted, snapshots: service.listSnapshots() });
        }
        if (op === 'preset_list') {
          return okAppJson({ presets: service.listPresets() });
        }
        if (op === 'preset_save') {
          const preset = service.savePreset({
            name: String(args.name ?? ''),
            description: typeof args.description === 'string' ? args.description : undefined,
            selectedDirs: Array.isArray(args.selectedDirs) ? args.selectedDirs.map(String) : undefined,
          });
          return okAppJson({ preset, presets: service.listPresets() });
        }
        if (op === 'preset_import') {
          const preset = service.importPreset(args.preset);
          return okAppJson({ preset, presets: service.listPresets() });
        }
        if (op === 'preset_delete') {
          const deleted = service.deletePreset(String(args.id ?? args.name ?? ''));
          return okAppJson({ deleted, presets: service.listPresets() });
        }
        if (op === 'preset_preview') {
          return okAppJson({ diff: service.previewPreset(String(args.id ?? args.name ?? '')) });
        }
        if (op === 'preset_prepare_apply') {
          return okAppJson(service.prepareApplyPreset(String(args.id ?? args.name ?? ''), { requireConfirm: false }));
        }
        if (op === 'gist_push') {
          return okAppJson(
            await service.gistPush({
              token: String(args.token ?? ''),
              gistId: typeof args.gistId === 'string' ? args.gistId : undefined,
              selectedDirs: Array.isArray(args.selectedDirs) ? args.selectedDirs.map(String) : undefined,
            }),
          );
        }
        if (op === 'gist_pull') {
          return okAppJson(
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
          return okAppJson(await service.runDiagnose(true));
        }
        if (op === 'clean_orphans') {
          return okAppJson(service.cleanOrphans(false));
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

  const server = createMarketMcpServer(service);
  setupGracefulShutdown(async () => {
    service.stopAutoUpdateScheduler();
    service.stopWebdavAutoBackupScheduler();
    service.guard.dispose();
    await server.close();
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (isDirectEntrypoint(process.argv[1], import.meta.url)) {
  main().catch((err) => {
    console.error('[agy-market] Fatal MCP server error:', err);
    process.exit(1);
  });
}
