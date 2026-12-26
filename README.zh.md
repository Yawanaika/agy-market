<div align="center">

<img src="assets/logo.svg" alt="AGY Market Logo" width="84" height="84" />

# AGY Market

**面向 Google Antigravity (AGY) 的可视化社区插件市场与管理器**

[English](README.md) · [简体中文](README.zh.md) · [在线 Web 商店](https://yawanaika.github.io/agy-market/zh/) · [目录源 (`plugins.json`)](https://yawanaika.github.io/agy-market/plugins.json) · [提交插件收录](https://github.com/Yawanaika/agy-market/issues/new?template=plugin_submission.yml)

[![Web Storefront](https://img.shields.io/badge/Web%20商店-在线访问-2563eb?logo=githubpages&logoColor=white)](https://yawanaika.github.io/agy-market/zh/)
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

**AGY Market** 采用原生 Antigravity 插件形态，集成 **MCP Server**、交互式 **SEP-1865 MCP App** 控制台、中英双语静态 **Web 展示端** 以及每日自动同步 GitHub 社区插件的目录引擎（架构参考 [dsh-market](https://github.com/dsh-market/dsh-market)）。

## 为什么选择 AGY Market？

| 痛点 | AGY Market 的解决方案 |
| :--- | :--- |
| 社区 AGY 插件分散难找 | 每日自动同步 GitHub + npm 插件、精选目录、中英智能搜索（`find_plugin`）与独立 Web 商店 |
| 担心第三方插件安全风险 | 装前纯静态能力与高危红线披露、默认 `--ignore-scripts`、防路径穿越、原子替换回滚、AI 操作强制一次性确认挑战 |
| 插件加载失败/冲突难排查 | 内置健康诊断自动检测同名冲突、MCP 服务冲突、缺失 `PATH` 命令、Node 版本不兼容与残留目录，支持生成 AI 修复词 |
| 多设备配置难以同步与恢复 | 内置与自定义 **插件预设方案**、本地 `0600` 历史快照一键回滚、JSON 合并备份、支持自定义 Header 与定时自动备份的 WebDAV、私有 GitHub Gist |

## 核心功能

- **多源目录发现与 GitHub 每日同步**：融合内置精选目录、每日自动同步的 GitHub 社区目录（`data/catalog-snapshot.json` / `plugins.json`）、npm 社区实时发现（`keywords: agy-plugin` / `antigravity-plugin`），以及自定义远程 HTTPS JSON / 本地 JSON 目录源。
- **中英智能找插件与猜你喜欢**：支持自然语言口语去噪、中文二元切词与同义词扩展（`find_plugin`），并基于已装和收藏的插件智能推荐互补插件。
- **插件详情预览与更新日志**：支持截图轮播与 Lightbox 大图、安全清洗后的 README 预览、内嵌 Release Notes 与最近 Commits 弹窗、后台周期自动检查更新（`0|6|12|72|168` 小时），以及基于 GitHub Discussions（giscus）的统一评论区。
- **装前静态能力披露与运行环境兼容性检测**：
  - 纯静态扫描 `mcp_config.json`、`hooks.json`、`package.json` 生命周期脚本以及 JS/TS/Shell/Python 源码（超大文件支持头尾抽样与证据行号输出），披露 `shell`、`network`、`fs-read`、`fs-write`、`env`、`credentials`、`dynamic-code`、`hooks`、`mcp-server`、`mcp-app` 等能力，并高亮高权限红线组合。
  - 自动检测 `engines.node`、系统平台与 `mcp_config.json` 所需命令（如 `node` / `python3` / `uvx`）是否已在 `PATH` 可用。
- **安全一键安装 / 更新 / 卸载与实时操作队列**：支持从目录、npm 包、GitHub 仓库（`owner/repo#ref`）、HTTPS 压缩包或本地目录（复制 / 软链接）安装；默认禁用 npm 构建脚本（`--ignore-scripts`）、严格校验 `tar -tvzf` 拦截软硬链/设备节点/tar 炸弹与跨平台路径穿越、跨进程文件锁、原子替换与失败回滚；模型侧拆分 `market_query`（只读）与 `market_manage`（写入）双工具并强制走 SHA-256 一次性确认挑战（含解压后新增红线二次确认）；批量操作全程接入全局实时操作队列抽屉，支持进度追踪与单项重试。
- **分组、收藏、个人备注与插件预设方案**：给已装插件写一行个人备注（直接在卡片展示）、自定义分组与书签收藏；内置并支持自定义 **Plugin Presets（插件预设组合）**，可一键保存当前组合、导入/导出 JSON、预览差异（醒目展示实际安装来源与 `installSpec` 防换包）并带自动快照安全应用。
- **本地历史快照、便携备份与云端同步**：
  - 支持带时间戳的本地 `0600` 历史快照、自定义保留上限与一键回滚。
  - 支持可读 JSON 导出与安全合并模式恢复（对完整规范化备份对象计算 SHA-256 绑定确认挑战）。
  - 支持仅限 HTTPS 且带完整 IPv4/IPv6 与逐跳重定向防 SSRF 校验的 **WebDAV 同步**，凭据基于 `agy-plugin-kit/vault` 以 **AES-256-GCM 静态加密**存储（透明兼容旧版明文并自动升级），提供 **自定义 HTTP Headers 认证**（支持 Bearer Token / Cloudflare Access 等请求头，跨源重定向自动剥离认证头并脱敏日志）与后台定时自动备份（`0|24|72|168` 小时）。
  - 支持直连 `api.github.com` 的私有 **GitHub Gist** 同步（支持超大截断文件经 `raw_url` 安全拉取）。
- **插件健康诊断与 AI 修复**：检测 Antigravity 加载器会静默丢弃的同名插件冲突、MCP 服务名冲突、缺失运行依赖命令、Node 版本不兼容、清单/logo 路径错误、缺失构建入口、失效软链接和残留临时目录；支持一键清理残留、生成/发送 AI 修复提示词及导出脱敏诊断日志。
- **自动测速选区与多频道自更新**：支持首次自动并发测速识别 `global` / `cn` 区域与中国大陆多线路 fallback（拒绝反代 HTML 伪 200 页，鉴权请求始终直连），并内置 `stable` / `beta` / `dev` 更新频道切换与自更新检查。

## 快速安装

### 推荐方式（npm / npx）

```bash
# 正式版（无需全局安装）
npx -y agy-market@latest install

# 测试版 / 开发版频道
npx -y agy-market@beta install
npx -y agy-market@dev install
```

或全局安装：

```bash
npm install -g agy-market
agy-market install
```

### 从 GitHub Release 预构建包直接安装（已包含 `dist/`）

```bash
npx -y https://github.com/Yawanaika/agy-market/releases/download/v1.1.0/agy-market-v1.1.0.tgz install
```

### 本地源码软链接开发

```bash
npm install
npm run build
node bin/cli.mjs install --link
```

随后在 Antigravity 的 **Customizations** 页面启用（或重启）**AGY Market**，即可从左侧边栏或侧边栏 `+` 菜单打开可视化市场控制台。

## Web 展示端（静态插件商店站点）

内置中英双语静态商店生成器，包含首页精选与最新收录、全部插件即时筛选（`/browse/`、`/zh/browse/`）、独立插件详情页（`/p/<slug>/`）、双语使用指南（`/guides/`：能力安全、故障排查、协作工作流）、生态统计报告（`/stats/`）、亮/暗主题切换与可订阅的 `plugins.json`：

```bash
npm run build:site        # 在 docs/ 生成完整静态站与 plugins.json
npm run check:site-health # 校验 /browse/、/zh/browse/、/guides/ 与详情页一致性
npm run serve:site        # 本地预览 http://127.0.0.1:4173/（中文页 /zh/）
# 或通过 CLI：
node bin/cli.mjs web --port 4173
```

## GitHub 社区插件每日自动同步

GitHub Actions（[`.github/workflows/sync-and-deploy.yml`](.github/workflows/sync-and-deploy.yml)）每天北京时间 `11:15`（`03:15 UTC`）自动从四路来源发现并校验 Antigravity 插件：

1. [`data/curated-seeds.json`](data/curated-seeds.json) 中的精选种子仓库与历史已收录社区插件；
2. GitHub Repository Search（`topic:antigravity-plugin`、`topic:agy-plugin`、`topic:google-antigravity` 等）；
3. GitHub Code Search（`filename:plugin.json "mcp_config" OR "antigravity"`，有 `GITHUB_TOKEN` 时自动启用）；
4. npm 社区反向发现（`keywords:agy-plugin`、`keywords:antigravity-plugin`）。

本地手动执行一次完整同步与站点构建：

```bash
GITHUB_TOKEN=<your_token> npm run sync:all
```

**如何让自己的插件自动收录？** 给 GitHub 仓库添加 `agy-plugin` 或 `antigravity-plugin` Topic（并包含规范的 `plugin.json`），次日同步会自动收录；或提交 PR 加入 [`data/curated-seeds.json`](data/curated-seeds.json)。

## 发布流程（Web 端与 AGY 插件独立发布）

- **Web 展示端**：由 [`.github/workflows/sync-and-deploy.yml`](.github/workflows/sync-and-deploy.yml) 自动构建并部署至 GitHub Pages（仓库 **Settings → Pages → Source** 需设为 **`GitHub Actions`**），并由 [`.github/workflows/catalog-health.yml`](.github/workflows/catalog-health.yml) 每日巡检线上站点健康。
- **AGY 插件本体（GitHub Release + npm）**：
  ```bash
  # 1. 一键同步更新 package.json、plugin.json、package-lock.json 与 CHANGELOG.md
  npm run release:bump -- minor --changelog   # 支持 patch / minor / major / preminor --preid beta

  # 2. 校验版本号与目标 Tag 一致
  npm run release:check -- --tag v1.1.0

  # 3. 提交并推送 Tag -> 自动触发 .github/workflows/release.yml
  git add package.json plugin.json package-lock.json CHANGELOG.md
  git commit -m "chore(release): v1.1.0"
  git tag v1.1.0
  git push origin main --follow-tags
  ```
  工作流将自动校验 Tag 与清单版本一致、执行全量构建与测试、根据 Conventional Commits 自动生成 Release Notes、打包并上传预构建的 `agy-market-<tag>.tgz` 与 `.sha256` 到 GitHub Release，并在配置 `NPM_TOKEN` 后自动发布至 npm（按 Tag 自动分流 `latest` / `beta` / `dev` 频道）。

## 开发与校验

```bash
npm run typecheck
npm run build
npm run build:site
npm run validate:catalog -- --file docs/plugins.json
npm run check:site-health
npm run release:check
npm test
```

## 社区与参与贡献

- **提交你的插件**：给仓库添加 `agy-plugin` 或 `antigravity-plugin` Topic 自动收录，或通过 [插件收录表单](https://github.com/Yawanaika/agy-market/issues/new?template=plugin_submission.yml) / PR 修改 [`data/curated-seeds.json`](data/curated-seeds.json)。
- **交流与反馈**：[GitHub Discussions](https://github.com/Yawanaika/agy-market/discussions)
- **贡献指南**：[CONTRIBUTING.md](CONTRIBUTING.md)
- **安全策略**：[SECURITY.md](SECURITY.md)

如果 **AGY Market** 提升了你的 Antigravity 使用体验，欢迎点亮一颗 ⭐ Star 支持项目发展，让更多社区插件被发现！

## 许可协议

本仓库采用 [MIT + No Capture License (MITNC-1.1)](LICENSE)（`SPDX-License-Identifier: LicenseRef-MITNC-1.1`），详情请见 [`LICENSE`](LICENSE)。
