# Changelog Template / 变更日志模板

AGY Market follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Conventional Commits](https://www.conventionalcommits.org/).
Release notes are generated automatically from Git commit history via `scripts/generate-changelog.mjs` and `.github/workflows/release.yml`.

## Commit Prefix → Section Mapping / 提交前缀映射

| Conventional Commit Prefix | Release Notes Section |
| :--- | :--- |
| `BREAKING CHANGE` / `<type>!:` | `### Breaking Changes / 破坏性变更` |
| `feat:` | `### Features / 新增功能` |
| `fix:` | `### Bug Fixes / 问题修复` |
| `security:` / `sec:` | `### Security / 安全加固` |
| `perf:` | `### Performance / 性能优化` |
| `refactor:` | `### Refactoring / 代码重构` |
| `docs:` | `### Documentation / 文档与指南` |
| `test:` / `ci:` / `build:` / `chore:` | `### Maintenance & Tests / 工程与测试` |

> Automated bot commits (such as `chore(catalog): daily GitHub plugin sync ... [skip ci]`) are excluded from release notes by default.

---

## Manual / Release Section Template / 版本段落模板

```markdown
## [vX.Y.Z] - YYYY-MM-DD

### Breaking Changes / 破坏性变更
- **scope**: Description of breaking change and migration steps. (#PR)

### Features / 新增功能
- **scope**: Concise summary of the new feature. (#PR)

### Bug Fixes / 问题修复
- **scope**: Concise summary of the fix. (#PR)

### Security / 安全加固
- **scope**: Concise summary of security hardening. (#PR)

### Performance / 性能优化
- **scope**: Concise summary of performance improvement. (#PR)

### Documentation / 文档与指南
- **scope**: Concise summary of docs or guide updates. (#PR)

### Maintenance & Tests / 工程与测试
- **scope**: Concise summary of CI, tooling, or test updates. (#PR)
```

---

## Local CLI Usage / 本地生成命令

```bash
# Preview release notes since the last tag
npm run changelog -- --tag v1.1.0

# Write release notes to a file and prepend into CHANGELOG.md
npm run changelog -- --tag v1.1.0 --out release-notes.md --update-changelog
```
