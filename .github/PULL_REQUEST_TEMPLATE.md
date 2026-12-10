## Summary / 变更概述

<!-- Briefly describe what this PR does and why. / 简要说明本 PR 的改动内容与动机。 -->

Closes #

## Change Type / 变更类型

- [ ] `feat`: New feature / 新功能
- [ ] `fix`: Bug fix / 缺陷修复
- [ ] `security`: Security or guardrail enhancement / 安全与护栏增强
- [ ] `perf`: Performance improvement / 性能优化
- [ ] `refactor`: Refactoring without behavior change / 重构
- [ ] `docs`: Documentation or Web Storefront guides / 文档与指南
- [ ] `test`: Tests / 测试补充
- [ ] `chore` / `ci`: Build, scripts, workflows, or dependencies / 工程与 CI

## Key Changes / 主要改动

- 
- 

## Screenshots or Output / 截图或效果演示

<!-- For MCP App UI or Web Storefront changes, attach before/after screenshots if applicable. -->

## Verification / 验证步骤

- [ ] `npm run typecheck` passes
- [ ] `npm run build` passes
- [ ] `npm run build:site` & `npm run check:site-health` pass (if storefront/catalog touched)
- [ ] `npm test` passes (and new unit tests cover the change)

## Guardrails & Release Checklist / 规范与发布核对

- [ ] Does **not** hand-edit `~/.gemini/config/config.json` (uses `customization://<dir>` links instead)
- [ ] Mutating MCP actions enforce `NEEDS_CONFIRMATION` and keep npm `--ignore-scripts` off by default
- [ ] Secrets (tokens, WebDAV passwords, custom auth headers) are redacted from logs/errors and excluded from exported backups
- [ ] PR title / commits follow [Conventional Commits](https://www.conventionalcommits.org/) for automatic Release Changelog generation
