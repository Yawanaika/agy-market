# agy-market

[English](README.md) | 中文

面向 **Google Antigravity (AGY)** 的可视化社区插件市场与管理器——原生 Antigravity 插件形态，内置 MCP Server 与交互式 **SEP-1865 MCP App** 控制台（架构参考 [dsh-market](https://github.com/dsh-market/dsh-market)）。

## 核心功能

- **多源目录发现**：内置精选 Antigravity 社区插件目录、npm 社区实时发现（`keywords: agy-plugin` / `antigravity-plugin`），并支持添加自定义远程 HTTPS JSON 或本地 JSON 目录源。
- **中英智能找插件与猜你喜欢**：支持自然语言口语去噪、中文二元切词与同义词扩展（`find_plugin`），并基于你已安装和收藏的插件智能推荐互补插件。
- **装前静态能力与安全披露**：纯静态扫描插件代码与清单，披露 `shell`、`network`、`fs-read`、`fs-write`、`env`、`credentials`、`dynamic-code`、`hooks`、`mcp-server`、`mcp-app` 等能力，并高亮高权限红线组合。
- **安全一键安装 / 更新 / 卸载**：支持目录一键安装，以及直接从 npm 包、GitHub 仓库（`owner/repo#ref`）、HTTPS 压缩包或本地目录（复制 / 软链接）安装；默认禁用 npm 构建脚本（`--ignore-scripts`）、拦截压缩包路径穿越、采用原子替换与失败自动回滚；AI 工具调用强制走 SHA-256 一次性确认挑战（`NEEDS_CONFIRMATION`）。
- **分组、收藏与个人备注**：像 `dsh-market` 一样给已装插件写一行自己的备注（直接在卡片展示），支持自定义分组和书签收藏。
- **便携备份与云端同步**：支持可读 JSON 导出与合并模式恢复（不覆盖已有项），支持仅限 HTTPS 且带防内网 SSRF 校验的 WebDAV 同步，以及直连 `api.github.com` 的私有 GitHub Gist 同步。
- **插件健康诊断与 AI 修复**：检测 Antigravity 加载器会静默丢弃的同名插件冲突、MCP 服务名冲突、清单/logo 路径错误、缺失构建入口文件、失效软链接和残留临时目录；支持一键清理残留、一键生成/发送 AI 修复提示词及导出脱敏诊断日志。
- **多线路容错与代理加速**：支持中国大陆多线路 fallback 与自定义 HTTPS GitHub 加速前缀，自动拒绝公共反代伪装成 HTTP 200 的 HTML 错误页；鉴权请求始终直连。

## 快速安装

```bash
npm install -g agy-market
agy-market install
```

本地源码软链接开发：

```bash
npm install
npm run build
node bin/cli.mjs install --link
```

随后在 Antigravity 的 **Customizations** 页面启用 **AGY Market**，即可从左侧边栏或侧边栏 `+` 菜单一键打开可视化市场控制台。

## Web 展示端（静态插件商店站点）

参考 `dshmarket.com`，`agy-market` 内置中英双语静态 Web 展示端生成器，支持首页精选与最新收录、全部插件即时筛选、独立插件详情页与装前能力披露、生态统计报告、亮/暗主题切换，并同步输出可被 AGY Market 直接订阅的 `plugins.json`：

```bash
npm run build:site      # 在 docs/ 生成完整静态站与 plugins.json
npm run serve:site      # 本地预览 http://127.0.0.1:4173/（中文页 /zh/）
# 或通过 CLI：
node bin/cli.mjs web --port 4173
```

## 开发与测试

```bash
npm run typecheck
npm run build
npm run build:site
npm test
```

## 开源协议

MIT
