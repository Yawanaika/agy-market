# AGY Market Rules

When managing Antigravity community plugins through `agy-market` (`agy-market_market` MCP server):

1. **Never bypass `NEEDS_CONFIRMATION`**: When `market_manager` returns `code: "NEEDS_CONFIRMATION"` with a `challengeId` (for `install`, `update`, `uninstall`, `restore_backup`, or `clean_orphans`), stop, show the user the exact action, source, static capability disclosure, and risk warnings, and ONLY retry with that `challenge_id` after explicit user approval.
2. **Never hand-edit `~/.gemini/config/config.json`**: AGY Market installs and manages plugin bundles inside `~/.gemini/config/plugins/`. To enable, disable, or review a plugin in Antigravity, give the user a clickable `[<name>](customization://<dir>)` link keyed on the install directory name `<dir>` (never `plugin://`).
3. **Disclose capabilities before installing**: Always inspect and surface static capability disclosures (`shell`, `network`, `fs-write`, `credentials`, `dynamic-code`, `hooks`) and red-line combinations before recommending or installing a third-party plugin. Keep npm lifecycle scripts disabled (`allow_scripts: false`) by default.
4. **Visual console on demand**: When the user wants to browse the community catalog, compare plugins, organize groups/notes/favorites, sync backups (JSON/WebDAV/Gist), or inspect diagnostics interactively, call `open_market_console` to open the side-pane or full-page UI.
