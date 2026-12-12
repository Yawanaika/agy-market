# Changelog

All notable changes to **AGY Market (`agy-market`)** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and uses [Conventional Commits](https://www.conventionalcommits.org/) for automatic release note generation (see [.github/CHANGELOG_TEMPLATE.md](.github/CHANGELOG_TEMPLATE.md)).

## [Unreleased]

## [v1.0.3] - 2026-12-12

### Security & Quality / 安全与质量改进
- **mcp**: declare all four MCP tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) on all 8 tools and inline `market_manager` description.
- **deps**: upgrade `zod` to `^4.6.7` to resolve `GHSA-mrhx-c7xc-m3w5` (`npm audit`: 0 vulnerabilities).
- **tests**: add end-to-end MCP contract & invocation tests covering all 8 exposed tools (100% tool coverage).

**Full Changelog**: https://github.com/Yawanaika/agy-market/compare/v1.0.2...v1.0.3


## [v1.0.2] - 2026-12-10

### Bug Fixes / 问题修复
- **mcp,ui**: declare MCP App CSP resourceDomains for plugin logos/screenshots and paginate large catalogs ([`6d29eb3`](https://github.com/Yawanaika/agy-market/commit/6d29eb362be549aeec5b251203fe134c8ff9312c))

**Full Changelog**: https://github.com/Yawanaika/agy-market/compare/v1.0.1...v1.0.2


## [v1.0.1] - 2026-12-10

### Features / 新增功能
- **sync**: prioritize antigravity-plugin/agy-plugin topic repos ahead of broad name searches ([`2eaad8a`](https://github.com/Yawanaika/agy-market/commit/2eaad8ac96354ebb3bf3ac88cab5947f7d2a6d04))

### Bug Fixes / 问题修复
- **catalog,ui**: resolve plugin logos, fix GFM README rendering, and expand GitHub sync to full paginated discovery ([`32685c7`](https://github.com/Yawanaika/agy-market/commit/32685c71190fa630348658e29b721443d4488a13))

**Full Changelog**: https://github.com/Yawanaika/agy-market/compare/v1.0.0...v1.0.1


## [v1.0.0] - 2026-12-10

### Features / 新增功能
- **core**: Native Google Antigravity plugin & SEP-1865 interactive MCP App console (`market_manager`, `open_market_console`, CLI, rules & skill).
- **discover**: Bilingual catalog discovery, natural-language synonym search, "Guess You Like" recommendations, screenshot carousel with Lightbox zoom, live README preview, and unified GitHub Discussions (giscus).
- **updates**: Inline Release Notes / Commit changelog preview, background periodic update checker (`6h / 12h / 3d / 7d`), and first-past-the-post automatic download region probe (`global` / `cn`).
- **sync**: Daily scheduled GitHub plugin crawler (`sync-github-plugins.mjs`), strict catalog schema validator (`validate-catalog.mjs`), and bilingual static Web Storefront with topical guides & end-to-end health check (`check-site-health.mjs`).
- **backup**: Portable JSON export/import, local timestamped history snapshots with one-click rollback, private GitHub Gist sync, and HTTPS WebDAV sync with remembered `0600` credentials, custom HTTP headers, and scheduled auto-backup.
- **operations**: Live batch Operations Queue (per-item progress, failure detail, single-item retry) and pre-install/installed runtime & Node.js compatibility checks.
- **presets & channels**: Built-in and custom plugin combination presets, plus market self-update channels (`stable` / `beta` / `dev`).

### Security / 安全加固
- **guardrails**: Default `--ignore-scripts`, static capability & red-line combination scanning, one-time SHA-256 `NEEDS_CONFIRMATION` challenges, SSRF-protected HTTPS WebDAV with secret redaction, and strict prohibition against editing `~/.gemini/config/config.json`.
