# Security Policy / 安全策略

## Security Design Principles

`agy-market` is designed with defense-in-depth for managing local Antigravity plugins:

- **Static Capability Disclosure**: Third-party plugins are statically scanned before installation for `shell`, `network`, `fs-read`, `fs-write`, `env`, `credentials`, `dynamic-code`, `hooks`, `mcp-server`, and `mcp-app`, highlighting high-privilege combinations.
- **No Arbitrary Install Scripts**: Package installs default to `--ignore-scripts` (`allowLifecycleScripts: false`).
- **Safe Archive Extraction**: Rejects path traversal (`..`), absolute paths, and unsafe symlinks, using atomic swap + rollback on failure.
- **Human-in-the-Loop Guard**: Mutating agent tool actions (`install`, `update`, `uninstall`, `restore_backup`, `clean_orphans`, `rollback_snapshot`, `apply_preset`) require a one-time SHA-256 `NEEDS_CONFIRMATION` challenge.
- **Credential Isolation & Redaction**:
  - WebDAV passwords and custom HTTP headers are stored strictly in `0600` `webdav-secret.json` bound to exact `(url, username)`, never exported in backup JSON, and redacted from audit logs and errors.
  - WebDAV endpoints must be `https://` and pass anti-SSRF private-IP checks.
  - Authenticated GitHub / Gist requests always connect directly (never through public proxy mirrors).

## Reporting a Vulnerability / 报告安全漏洞

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately via:
- **GitHub Security Advisories**: https://github.com/Yawanaika/agy-market/security/advisories/new

Please include:
1. Affected version (`agy-market -v` or commit SHA)
2. Reproduction steps or proof of concept
3. Expected security impact and any suggested mitigation

We aim to acknowledge reports within 72 hours and ship a fix as quickly as possible.
