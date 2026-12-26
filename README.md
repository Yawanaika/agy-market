<div align="center">

<img src="assets/logo.svg" alt="AGY Market Logo" width="84" height="84" />

# AGY Market

**Visual Community Plugin Marketplace & Manager for Google Antigravity (AGY)**

[English](README.md) · [简体中文](README.zh.md) · [Web Storefront](https://yawanaika.github.io/agy-market/) · [Catalog Feed (`plugins.json`)](https://yawanaika.github.io/agy-market/plugins.json) · [Submit a Plugin](https://github.com/Yawanaika/agy-market/issues/new?template=plugin_submission.yml)

[![Web Storefront](https://img.shields.io/badge/Storefront-Live-2563eb?logo=githubpages&logoColor=white)](https://yawanaika.github.io/agy-market/)
[![npm version](https://img.shields.io/npm/v/agy-market?color=cb3837&logo=npm)](https://www.npmjs.com/package/agy-market)
[![GitHub Release](https://img.shields.io/github/v/release/Yawanaika/agy-market?include_prereleases&logo=github)](https://github.com/Yawanaika/agy-market/releases)
[![CI](https://github.com/Yawanaika/agy-market/actions/workflows/ci.yml/badge.svg)](https://github.com/Yawanaika/agy-market/actions/workflows/ci.yml)
[![Daily GitHub Sync](https://github.com/Yawanaika/agy-market/actions/workflows/sync-and-deploy.yml/badge.svg)](https://github.com/Yawanaika/agy-market/actions/workflows/sync-and-deploy.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.5.0-339933?logo=node.js&logoColor=white)](package.json)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-blue.svg)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/Yawanaika/agy-market?style=social)](https://github.com/Yawanaika/agy-market/stargazers)
[![M8ven_Score](https://m8ven.ai/badge/mcp/yawanaika/agy-market)](https://m8ven.ai/mcp/yawanaika/agy-market?s=readme)

</div>

---

**AGY Market** is a native Google Antigravity (AGY) plugin combining an **MCP Server**, an interactive **SEP-1865 MCP App** console, a bilingual static **Web Storefront**, and automated daily GitHub plugin discovery (inspired by [dsh-market](https://github.com/dsh-market/dsh-market)).

## Why AGY Market?

| Pain Point | How AGY Market Solves It |
| :--- | :--- |
| Hard to discover community AGY plugins | Daily automated GitHub + npm discovery, curated seeds, bilingual smart search (`find_plugin`), and a public Web Storefront |
| Worried about installing untrusted plugins | Pre-install static capability & red-line disclosure, `--ignore-scripts` by default, path-traversal guards, atomic rollback, and `NEEDS_CONFIRMATION` challenges |
| Broken installs & silent plugin collisions | Built-in Diagnostics catches duplicate plugin names, MCP collisions, missing `PATH` binaries, Node incompatibilities, and orphan staging dirs |
| Syncing setups across machines | Reusable **Plugin Presets**, local `0600` Snapshots + rollback, JSON merge backup, HTTPS WebDAV (with custom HTTP Headers & auto-backup), and private GitHub Gist |

## Features

- **Multi-Source Discovery & Daily GitHub Sync**: Combines the built-in curated catalog, daily automated GitHub-synced community catalog (`data/catalog-snapshot.json` / `plugins.json`), live npm discovery (`keywords: agy-plugin` / `antigravity-plugin`), and user-added remote HTTPS or local JSON catalogs.
- **Smart Bilingual Search & Recommendations**: Natural-language filler stripping, CJK bigram + synonym expansion (`find_plugin`), and personalized "Recommended for You" based on installed and bookmarked plugins.
- **Rich Plugin Preview & Release Notes**: Screenshot carousel with Lightbox, sanitized Markdown README preview, inline Release Notes & recent commits modal, periodic background update checks (`0|6|12|72|168`h), and unified GitHub Discussions (giscus) comments.
- **Pre-Install Static Capability & Compatibility Checks**:
  - Pure static scan inspecting `mcp_config.json`, `hooks.json`, `package.json` lifecycle scripts, and JS/TS/shell/Python sources (with head+tail sampling for >256 KB bundles and evidence line numbers) to disclose `shell`, `network`, `fs-read`, `fs-write`, `env`, `credentials`, `dynamic-code`, `hooks`, `mcp-server`, and `mcp-app` capabilities with high-privilege red-line warnings.
  - Runtime compatibility checker validating `engines.node`, OS/CPU, and required `mcp_config.json` command binaries on `PATH`.
- **Safe Install / Update / Uninstall & Live Operations Queue**: Supports catalog entries, npm packages, GitHub repos (`owner/repo#ref`), HTTPS release tarballs, and local directories (copy or symlink). Enforces `--ignore-scripts` by default, strict `tar -tvzf` symlink/hardlink/device/tar-bomb & path-traversal rejection, cross-process file locks, atomic swaps with rollback, SHA-256 one-time `NEEDS_CONFIRMATION` challenges (including secondary post-extraction red-line checks) via split `market_query` (read-only) & `market_manage` (write) MCP tools, and a live batch Operations Queue drawer with per-item progress and retry.
- **Organize & Plugin Presets**: Bookmarks (Favorites), custom named Groups, per-plugin Personal Notes shown directly on cards, plus built-in and custom **Plugin Presets** (save, import/export, diff preview with explicit install source/spec disclosure, and one-click apply with automatic safety snapshot).
- **Local Snapshots, Portable Backup & Cloud Sync**:
  - Timestamped local workspace snapshots (`0600`) with configurable retention and one-click rollback.
  - Readable JSON export/import in safe merge mode (full canonical SHA-256 challenge binding).
  - HTTPS-only SSRF-protected **WebDAV sync** (with manual redirect validation & cross-origin auth header stripping), **AES-256-GCM encrypted** `0600` credential persistence via `agy-plugin-kit/vault` (transparently reading legacy plaintext secrets), **custom HTTP Headers authentication** (e.g. Bearer tokens / Cloudflare Access headers, redacted from logs & errors), and scheduled background auto-backup (`0|24|72|168`h).
  - Direct-to-`api.github.com` private **GitHub Gist** sync (supporting truncated large files via `raw_url` with SSRF & size checks).
- **Health & Conflict Diagnostics**: Detects duplicate plugin `name` collisions (silently dropped by Antigravity), MCP server collisions, missing runtime binaries, incompatible Node versions, invalid `plugin.json` / logo paths, missing build entrypoints, broken symlinks, and orphan staging directories — with one-click orphan cleanup, AI Repair Prompt generation, and redacted diagnostic logs.
- **Auto Region Probe & Release Channels**: First-past-the-post `global` / `cn` region probe with China Mainland multi-mirror fallback (rejecting HTML proxy error pages; authenticated calls always connect directly), plus `stable` / `beta` / `dev` self-update channels.

## Quick Install

### Recommended (npm / npx)

```bash
# Stable channel (no global install needed)
npx -y agy-market@latest install

# Beta / Dev prerelease channels
npx -y agy-market@beta install
npx -y agy-market@dev install
```

Or install globally:

```bash
npm install -g agy-market
agy-market install
```

### Direct from GitHub Release (prebuilt `.tgz` with `dist/`)

```bash
npx -y https://github.com/Yawanaika/agy-market/releases/download/v1.1.0/agy-market-v1.1.0.tgz install
```

### Local Development (symlink mode)

```bash
npm install
npm run build
node bin/cli.mjs install --link
```

Then open Antigravity **Customizations** to enable (or restart) **AGY Market**, and launch the visual console from the sidebar or side-pane `+` menu.

## Web Storefront (Static Showcase Site)

`agy-market` ships a bilingual (English + Chinese) static storefront generator with curated home, instant-filter browse (`/browse/`, `/zh/browse/`), per-plugin detail pages (`/p/<slug>/`), bilingual guides (`/guides/`: capability security, troubleshooting, workflows), ecosystem stats (`/stats/`), dark/light theme toggle, and `plugins.json`:

```bash
npm run build:site        # Generate static site + plugins.json in docs/
npm run check:site-health # Verify /browse/, /zh/browse/, /guides/, and detail pages
npm run serve:site        # Local preview at http://127.0.0.1:4173/ (and /zh/)
# Or via CLI:
node bin/cli.mjs web --port 4173
```

## Daily GitHub Plugin Sync

GitHub Actions ([`.github/workflows/sync-and-deploy.yml`](.github/workflows/sync-and-deploy.yml)) automatically runs every day at `03:15 UTC` (`11:15 CST`) to discover and refresh Antigravity plugins from:

1. Curated seeds in [`data/curated-seeds.json`](data/curated-seeds.json) and previously indexed community plugins;
2. GitHub Repository Search (`topic:antigravity-plugin`, `topic:agy-plugin`, `topic:google-antigravity`, etc.);
3. GitHub Code Search (`filename:plugin.json "mcp_config" OR "antigravity"`, when `GITHUB_TOKEN` is present);
4. npm discovery (`keywords:agy-plugin`, `keywords:antigravity-plugin`).

Run a full sync + validation + site build locally:

```bash
GITHUB_TOKEN=<your_token> npm run sync:all
```

**Want your plugin indexed?** Add the GitHub topic `agy-plugin` or `antigravity-plugin` to your repository (with a valid `plugin.json`), or open a PR adding it to [`data/curated-seeds.json`](data/curated-seeds.json).

## Publishing & Releases

Web Storefront deployment and AGY Plugin releases are fully decoupled:

- **Web Storefront**: Automatically deployed to GitHub Pages by [`.github/workflows/sync-and-deploy.yml`](.github/workflows/sync-and-deploy.yml) (requires repo **Settings → Pages → Source: `GitHub Actions`**) and verified daily by [`.github/workflows/catalog-health.yml`](.github/workflows/catalog-health.yml).
- **AGY Plugin (GitHub Release + npm)**:
  ```bash
  # 1. Bump package.json, plugin.json, package-lock.json & CHANGELOG.md in sync
  npm run release:bump -- minor --changelog   # or patch / major / preminor --preid beta

  # 2. Verify version alignment
  npm run release:check -- --tag v1.1.0

  # 3. Commit, tag, and push -> triggers .github/workflows/release.yml
  git add package.json plugin.json package-lock.json CHANGELOG.md
  git commit -m "chore(release): v1.1.0"
  git tag v1.1.0
  git push origin main --follow-tags
  ```
  The release workflow automatically verifies tag/manifest alignment, runs full CI checks, generates release notes from Conventional Commits, uploads a prebuilt `agy-market-<tag>.tgz` + `.sha256` to GitHub Releases, and publishes to npm (`latest` / `beta` / `dev` dist-tag with `--provenance` when `NPM_TOKEN` is configured).

## Development & Verification

```bash
npm run typecheck
npm run build
npm run build:site
npm run validate:catalog -- --file docs/plugins.json
npm run check:site-health
npm run release:check
npm test
```

## Community & Contributing

- **Submit a Plugin**: Add `agy-plugin` or `antigravity-plugin` to your repo topics, use the [Plugin Submission Form](https://github.com/Yawanaika/agy-market/issues/new?template=plugin_submission.yml), or PR [`data/curated-seeds.json`](data/curated-seeds.json).
- **Discussions & Feedback**: [GitHub Discussions](https://github.com/Yawanaika/agy-market/discussions)
- **Contributing Guide**: [CONTRIBUTING.md](CONTRIBUTING.md)
- **Security Policy**: [SECURITY.md](SECURITY.md)

If **AGY Market** helps your Antigravity workflow, consider giving it a ⭐ Star on GitHub so more developers can discover the ecosystem!

## License

[MIT + No Capture License (MITNC-1.1)](LICENSE) (`SPDX-License-Identifier: LicenseRef-MITNC-1.1`). See [`LICENSE`](LICENSE) for full terms.
