# Contributing to AGY Market / 参与贡献

Thank you for your interest in **AGY Market**! Contributions of all kinds — community plugin submissions, bug fixes, translations, docs, and new features — are warmly welcome.

---

## 1. Submit an Antigravity Plugin / 提交社区插件

There are three easy ways to list your Google Antigravity plugin on **AGY Market** and the **Web Storefront**:

1. **Automatic Discovery (Zero PR needed)**
   - Ensure your repository has a valid `plugin.json` (and optional `mcp_config.json`, `skills/`, `rules/`).
   - Add the GitHub repository topic **`agy-plugin`** or **`antigravity-plugin`**.
   - The daily GitHub Actions sync (`03:15 UTC`) will automatically discover, validate, and publish your plugin.
2. **Submit via Issue Form**
   - Open a [Plugin Submission issue](https://github.com/Yawanaika/agy-market/issues/new?template=plugin_submission.yml).
3. **Curated PR**
   - Add your repository to [`data/curated-seeds.json`](data/curated-seeds.json) and open a pull request.

---

## 2. Local Development / 本地开发

Prerequisites: **Node.js >= 22.5.0** and **npm**.

```bash
git clone https://github.com/Yawanaika/agy-market.git
cd agy-market
npm install
npm run build
node bin/cli.mjs install --link
```

### Verification Checklist

Before opening a PR, please run:

```bash
npm run typecheck
npm run build
npm run build:site
npm run validate:catalog -- --file docs/plugins.json
npm run check:site-health
npm run release:check
npm test
```

---

## 3. Commit Conventions / 提交规范

This repository uses [Conventional Commits](https://www.conventionalcommits.org/) so release changelogs are generated automatically:

- `feat(scope): ...` — New feature
- `fix(scope): ...` — Bug fix
- `security(scope): ...` — Security hardening
- `docs(scope): ...` — Documentation / README / guides
- `refactor(scope): ...` — Refactoring without behavior change
- `test(scope): ...` — Adding or updating tests
- `chore(scope): ...` — Maintenance / tooling

---

## 4. Security & Privacy Guidelines

- Never hand-edit `~/.gemini/config/config.json`.
- Keep npm lifecycle scripts disabled by default (`--ignore-scripts`).
- Preserve `NEEDS_CONFIRMATION` one-time SHA-256 confirmation challenges for destructive/mutating agent actions.
- Never write tokens, passwords, or custom HTTP header values into `state.json`, exported backups, logs, or error messages.
