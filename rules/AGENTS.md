# AGY Market Rules

When managing Antigravity community plugins through `agy-market` (`agy-market_market` MCP server):

1. **Use read-only vs. write tools cleanly**:
   - Use `market_query` (read-only) for `search`, `find_plugin`, `recommend`, `list_installed`, `inspect`, `check_updates`, `diagnose`, `compatibility`, `backup_export`, `export_logs`, `list_groups`, `list_favorites`, `list_catalogs`, `list_snapshots`, `list_presets`, `preview_backup_restore`, and `preview_preset`.
   - Use `market_manage` (write) for `install`, `update`, `uninstall`, `clean_orphans`, `manage_groups`, `manage_favorites`, `set_note`, `catalogs`, `backup_restore`, `snapshots`, `presets`, and `self_update`.
2. **Never bypass `NEEDS_CONFIRMATION`**: When `market_manage` returns `code: "NEEDS_CONFIRMATION"` with a `challengeId` (including secondary post-extraction confirmation when static scanning discovers undisclosed capability red-lines, or for `install`, `update`, `uninstall`, `backup_restore`, `snapshots(rollback)`, `presets(apply)`, or `clean_orphans`), stop, show the user the exact action, actual install source/spec, static capability disclosure, and risk warnings, and ONLY retry with that `challenge_id` after explicit user approval.
3. **Never hand-edit `~/.gemini/config/config.json`**: AGY Market installs and manages plugin bundles inside `~/.gemini/config/plugins/`. To enable, disable, or review a plugin in Antigravity, give the user a clickable `[<name>](customization://<dir>)` link keyed on the install directory name `<dir>` (never `plugin://`).
4. **Disclose capabilities before installing**: Always inspect and surface static capability disclosures (`shell`, `network`, `fs-write`, `credentials`, `dynamic-code`, `hooks`) and red-line combinations before recommending or installing a third-party plugin. Keep npm lifecycle scripts disabled (`allow_scripts: false`) by default.
5. **Visual console on demand**: When the user wants to browse the community catalog, compare plugins, organize groups/notes/favorites, sync backups (JSON/WebDAV/Gist), or inspect diagnostics interactively, call `open_market_console` to open the side-pane or full-page UI.
