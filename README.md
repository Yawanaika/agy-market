# agy-market

[English](README.md) | [中文](README.zh.md)

Visual community plugin marketplace & manager for **Google Antigravity (AGY)** — built as a native Antigravity Plugin with an MCP Server and interactive **SEP-1865 MCP App** console (inspired by [dsh-market](https://github.com/dsh-market/dsh-market)).

## Features

- **Discover & Multi-Source Catalogs**: Curated built-in Antigravity community catalog, live npm discovery (`keywords: agy-plugin` / `antigravity-plugin`), plus user-added remote HTTPS JSON and local JSON catalogs.
- **Smart Bilingual Search & Recommendations**: Natural-language filler stripping, CJK bigram + synonym expansion (`find_plugin`), and personalized "Recommended for You" based on installed and bookmarked plugins.
- **Pre-Install Static Capability Disclosure**: Scans plugin bundles statically for `shell`, `network`, `fs-read`, `fs-write`, `env`, `credentials`, `dynamic-code`, `hooks`, `mcp-server`, and `mcp-app`, highlighting high-privilege red-line combinations before install.
- **Safe One-Click Install / Update / Uninstall**: Supports catalog entries, npm packages, GitHub repos (`owner/repo#ref`), HTTPS release tarballs, and local directories (copy or symlink). Uses `--ignore-scripts` by default, path-traversal checks, atomic swaps with automatic rollback, and SHA-256 one-time confirmation challenges for agent tool calls.
- **Organize Plugins**: Bookmarks (Favorites), custom named Groups, and per-plugin Personal Notes that surface right on installed plugin cards.
- **Portable Backup & Cloud Sync**: Export/import JSON in safe merge mode, HTTPS-only SSRF-protected WebDAV sync, and direct-to-`api.github.com` private GitHub Gist sync.
- **Health & Conflict Diagnostics**: Detects duplicate plugin `name` collisions (silently dropped by Antigravity), MCP server collisions, invalid `plugin.json` / logo paths, missing build entrypoints, broken symlinks, and orphan staging directories — plus one-click orphan cleanup, AI Repair Prompt generation, and redacted diagnostic log export.
- **China Mainland Multi-Mirror Fallback**: Optional CN region mode and custom HTTPS GitHub proxy prefix (rejecting HTML proxy error pages; authenticated requests always connect directly).

## Quick Install

```bash
npm install -g agy-market
agy-market install
```

For local development (symlink mode):

```bash
npm install
npm run build
node bin/cli.mjs install --link
```

Then open Antigravity **Customizations** to enable **AGY Market**, or open the **AGY Market** entrypoint from the sidebar / side-pane `+` menu.

## Web Storefront (Static Showcase Site)

Inspired by `dshmarket.com`, `agy-market` includes a bilingual (English + Chinese) static web storefront generator with instant filtering, per-plugin detail pages, static capability disclosures, ecosystem stats report, dark/light theme toggle, and a machine-readable `plugins.json` catalog feed:

```bash
npm run build:site      # Generates static site + plugins.json in docs/
npm run serve:site      # Local preview at http://127.0.0.1:4173/ (and /zh/)
# Or via CLI:
node bin/cli.mjs web --port 4173
```

## Development

```bash
npm run typecheck
npm run build
npm run build:site
npm test
```

## License

MIT
