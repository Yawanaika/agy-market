---
name: agy-market
description: Discover, smart-search, static-scan, install, update, organize, back up, and diagnose Google Antigravity (AGY) community plugins via the agy-market plugin (`market_manager` & `open_market_console`). Use when the user asks to find plugins, open the plugin market, check plugin updates, group/note/favorite plugins, back up or restore plugin setups, or diagnose broken/colliding Antigravity plugins.
---

# AGY Market Workflow

Use the `agy-market_market` MCP server tools (`market_manager` and `open_market_console`) to manage community Antigravity plugins safely.

## Core Operations

1. **Open visual marketplace**: Call `open_market_console` (optional `tab`: `discover` | `installed` | `favorites` | `backup` | `diagnostics` | `settings`, optional `query`, `category`).
2. **Find plugins with natural language**: Call `market_manager(action: "find_plugin", query: "...")` for bilingual synonym-aware matching, or `market_manager(action: "recommend")` for "Guess You Like" recommendations tailored to installed & bookmarked plugins.
3. **Inspect & install safely**:
   - Call `market_manager(action: "inspect", target: "<name>")` to inspect capabilities and metadata.
   - Call `market_manager(action: "install", source_kind: "catalog"|"npm"|"github"|"tarball"|"local", spec: "...")`.
   - When `NEEDS_CONFIRMATION` is returned, show the summary and capability/red-line risks to the user and only retry with `challenge_id` after explicit approval.
   - After installation, provide `[<name>](customization://<dir>)` so the user can verify or toggle the plugin in Antigravity Customizations.
4. **Check updates & organize**:
   - `check_updates` checks npm and GitHub releases across installed plugins.
   - `manage_groups`, `manage_favorites`, and `set_note` organize installed plugins locally in `${PLUGIN_DATA}`.
5. **Diagnostics & backup**:
   - `diagnose` detects duplicate plugin names (which Antigravity silently drops), MCP server collisions, malformed manifests, invalid logo paths, missing build entrypoints, broken symlinks, and leftover staging directories — and produces an AI repair prompt.
   - `backup_export` and `backup_restore` support portable JSON merge restores; WebDAV (HTTPS-only, SSRF-protected) and private GitHub Gist sync are available in the visual console.
