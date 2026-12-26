# Changelog

All notable changes to **AGY Market (`agy-market`)** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and uses [Conventional Commits](https://www.conventionalcommits.org/) for automatic release note generation (see [.github/CHANGELOG_TEMPLATE.md](.github/CHANGELOG_TEMPLATE.md)).

## [Unreleased]

## [v1.1.0] - 2026-12-26

### Shared Core & Architecture / 共享底座与架构升级
- **kit**: migrate CLI (`bin/cli.mjs`), WebDAV credential vault (`FileSecretVault` AES-256-GCM with transparent legacy plaintext migration), store (`writeJsonAtomic`, `readJson`, `RotatingAuditLog`, `redactText`), confirmation guard (`ChallengeStore` with `timingSafeEqual` and bounded capacity), MCP server helpers (`createAppHtmlReader`, `setupGracefulShutdown`), and MCP App bridge (`AgyAppBridge`) onto `agy-plugin-kit`.
- **cli**: bundle `scripts/`, `site/`, `CHANGELOG.md`, and `package-lock.json` on `agy-market install` so `agy-market web` / `sync` work from installed copies; fix Windows Node 22 `npm.cmd` `EINVAL` and atomic staging swap.
- **mcp**: split monolithic 22-action `market_manager` into read-only `market_query` and write `market_manage` tools with `zod` argument validation, base64 icon stripping, compact JSON + `truncateUtf8` context budgeting, `hideFloatingComposer: true` on `aux_pane`, and Giscus CSP (`resourceDomains` + `frameDomains`).
- **license**: switch license to MITNC-1.1 (`SEE LICENSE IN LICENSE`).

### Security Fixes / 安全加固
- **installer,inventory,diagnostics (P0)**: eliminate Tarball Symlink -> Local Logo LFI chain — switch `extractTarballSafely` to async `spawn`, reject symlinks/hardlinks/devices/FIFOs via `tar -tvzf`, block Windows `..\` & drive prefixes, enforce file-count (4000) & extracted-size (100 MiB) anti-tar-bomb limits, verify `lstatSync` + `realpathSync` post-extraction, and enforce strict `lstatSync` + `realpathSync` + traversal guards in `readLocalLogoDataUri`, `hasLogo`, and diagnostics.
- **ssrf (P1)**: harden `assertSafeRemoteHttpsUrl` & `isPrivateIp` for bracketed IPv6 (`[::1]`), `fe80::/10` (`fe90`–`febf`), `64:ff9b::/96`, `ff00::/8`, and reserved IPv4 CIDRs (`192.0.0.0/24`, `198.18.0.0/15`, `224.0.0.0/4`, `240.0.0.0/4`); switch `fetchWithTimeout` to manual redirect following (max 5 hops) with per-hop SSRF validation and cross-origin auth header stripping; apply SSRF & streaming byte caps to custom catalogs, npm/remote tarballs, WebDAV, and truncated GitHub Gists (`raw_url`).
- **supply-chain (P1)**: bind `restoreBackup` and `prepareApplyPreset` challenges to canonical SHA-256 digests; add post-extraction secondary confirmation when static scanning discovers undisclosed capability red-lines; prevent dependency confusion by blocking public npm matching for `private: true` and `local`/`github`/`tarball` installs; preserve GitHub tags/refs & `catalogId` on updates and encode branch segments with `/`; lock target plugin directories with `withFileLock`, handle broken symlinks via `lstatSync`, reject invalid `sourceKind`, and restrict orphan cleanup to directories older than 10 minutes.
- **scanner (P1)**: parse `hooks.json`, `mcp_config.json`, and `package.json` lifecycle scripts; expand static scanner to `.bash`/`.zsh`/`.ps1`/`.bat`/`.cmd`/`.py` and additional JS APIs; head+tail sample >256 KB files with `truncated`/`skippedFiles`/`evidence` reporting; tighten `credentials` rules to reduce false positives.

### Bug Fixes & Frontend UX / 问题修复与前端体验
- **markdown (P0)**: fix 100% infinite loop in `SafeMarkdown` and `renderSafeMarkdownHtml` on non-heading `#` lines (`#hashtag`, `#42`, `#######`, `#`) with strict `/^#{1,6}\s+\S/` alignment and forward-progress fallback; enforce `https?://` on generated `<a href>` links in `build-site.mjs`.
- **catalog (P0)**: tag cache entries with `offlineOnly` so `skipNetwork: true` snapshots never poison subsequent live fetches, deduplicate concurrent `inFlight` requests, and invalidate cache on `restoreBackup`, `rollbackSnapshot`, and `githubProxy` settings changes.
- **search,jsonc,semver**: remove destructive single-char CJK stopwords (`能`/`找`/`搜`/`个`) so compound queries like `性能` stay intact; add Latin prefix matching & precompiled regexes; protect string literals in JSONC trailing-comma cleanup; unify SemVer 2.0.0 numeric prerelease comparison (`alpha.10 > alpha.2`) and support spaced/wildcard `.x` ranges in `compatibility.ts`; cap update check concurrency at 6 with `GITHUB_TOKEN`/`GH_TOKEN` support; add LRU limits to README/changelog caches and TTL to runtime binary cache.
- **ui**: add 48-card incremental pagination & 200ms search debounce to `DiscoverPanel`, react to secondary `open_market_console` queries/categories, reset `allowScripts` on plugin switch; show explicit `installSource`/`installSpec` in backup/preset/rollback diffs; guard clipboard writes in `BackupPanel` & `DiagnosticsPanel`; eliminate double startup RPC, locale closure overwrites, and queue ref races in `AppRoot`; reset `GithubRoutedImg` retry state on prop changes.

**Full Changelog**: https://github.com/Yawanaika/agy-market/compare/v1.0.3...v1.1.0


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
