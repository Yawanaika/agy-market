---
name: agy-market
description: Discover, smart-search, static-scan, install, update, organize, back up, and diagnose Google Antigravity (AGY) community plugins via the agy-market plugin (`market_query`, `market_manage`, & `open_market_console`). Use when the user asks to find plugins, open the plugin market, check plugin updates, group/note/favorite plugins, back up or restore plugin setups, or diagnose broken/colliding Antigravity plugins.
---

# AGY Market Workflow

Use the `agy-market_market` MCP server tools (`market_query` for read-only operations, `market_manage` for mutations, and `open_market_console` for the interactive MCP App UI) to manage community Antigravity plugins safely.

## Core Operations

1. **Open visual marketplace**: Call `open_market_console` (optional `tab`: `discover` | `installed` | `favorites` | `backup` | `diagnostics` | `settings`, optional `query`, `category`).
2. **Discover & search (read-only via `market_query`)**:
   - `market_query(action: "find_plugin", query: "...")` for bilingual synonym-aware matching.
   - `market_query(action: "search", query?, category?, source_id?, sort?, limit <= 50)` for filtered catalog browsing.
   - `market_query(action: "recommend")` for "Guess You Like" recommendations tailored to installed & bookmarked plugins.
   - `market_query(action: "list_installed")`, `market_query(action: "inspect", target: "<name>")`, `market_query(action: "compatibility", target: "<name>")`.
3. **Install, update, and uninstall safely (via `market_manage`)**:
   - First inspect via `market_query(action: "inspect", target: "<name>")` to disclose capabilities and metadata.
   - Call `market_manage(action: "install", source_kind: "catalog"|"npm"|"github"|"tarball"|"local", spec: "...")`.
   - When `NEEDS_CONFIRMATION` is returned (including a secondary confirmation if post-extraction static scanning detects previously undisclosed capability red-lines), show the summary, install source, and capability/red-line risks to the user and only retry with `challenge_id` after explicit approval.
   - After installation, provide `[<name>](customization://<dir>)` so the user can verify or toggle the plugin in Antigravity Customizations.
4. **Check updates & organize**:
   - `market_query(action: "check_updates")` checks npm and GitHub releases across installed plugins (skipping private or local/github/tarball packages from public npm matching).
   - `market_query(action: "list_groups" | "list_favorites" | "list_catalogs" | "list_snapshots" | "list_presets")` reads organization state.
   - `market_manage(action: "manage_groups" | "manage_favorites" | "set_note" | "catalogs" | "snapshots" | "presets" | "self_update")` mutates workspace state inside `${PLUGIN_DATA}`.
5. **Diagnostics & backup**:
   - `market_query(action: "diagnose")` detects duplicate plugin names (which Antigravity silently drops), MCP server collisions, malformed manifests, invalid/symlink logo paths, missing build entrypoints, broken symlinks, and leftover staging directories — and produces an AI repair prompt.
   - `market_manage(action: "clean_orphans")` removes stale (>10 minutes) orphan staging directories after confirmation.
   - `market_query(action: "backup_export")` and `market_query(action: "preview_backup_restore", backup_json)` export/preview portable JSON backups; `market_manage(action: "backup_restore", backup_json, challenge_id)` applies merge-mode restore (SHA-256 bound to the canonical backup payload). AES-256-GCM encrypted WebDAV (HTTPS-only, SSRF-protected) and private GitHub Gist sync are available in the visual console.
