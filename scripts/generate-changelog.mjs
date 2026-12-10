#!/usr/bin/env node
/**
 * Automatic Release Changelog generator for agy-market.
 *
 * Parses Git commits between the previous tag (or repository root) and HEAD
 * using Conventional Commits, filters noisy automated catalog sync commits,
 * renders bilingual Keep-a-Changelog release notes, and optionally updates CHANGELOG.md.
 *
 * Usage:
 *   node scripts/generate-changelog.mjs --tag v1.1.0 [--from v1.0.0] [--to HEAD] [--out release-notes.md] [--update-changelog]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_REPO = 'Yawanaika/agy-market';

const SECTIONS = [
  { key: 'breaking', title: '### Breaking Changes / 破坏性变更' },
  { key: 'feat', title: '### Features / 新增功能' },
  { key: 'fix', title: '### Bug Fixes / 问题修复' },
  { key: 'security', title: '### Security / 安全加固' },
  { key: 'perf', title: '### Performance / 性能优化' },
  { key: 'refactor', title: '### Refactoring / 代码重构' },
  { key: 'docs', title: '### Documentation / 文档与指南' },
  { key: 'other', title: '### Maintenance & Tests / 工程与测试' },
];

const TYPE_TO_SECTION = {
  feat: 'feat',
  feature: 'feat',
  fix: 'fix',
  bugfix: 'fix',
  security: 'security',
  sec: 'security',
  perf: 'perf',
  refactor: 'refactor',
  docs: 'docs',
  doc: 'docs',
  test: 'other',
  tests: 'other',
  ci: 'other',
  build: 'other',
  chore: 'other',
  style: 'other',
  revert: 'fix',
};

const CONVENTIONAL_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq !== -1) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
      continue;
    }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = 'true';
    }
  }
  return out;
}

export function isIgnoredBotCommit(subject, body = '') {
  const text = `${subject}\n${body}`;
  if (/\[skip changelog\]/i.test(text)) return true;
  if (/^chore\(catalog\):\s*daily github plugin sync/i.test(subject)) return true;
  if (/^chore\(release\):\s*update changelog/i.test(subject)) return true;
  return false;
}

export function parseConventionalCommit(commit) {
  const subject = String(commit.subject ?? '').trim();
  const body = String(commit.body ?? '').trim();
  const sha = String(commit.sha ?? '').trim();
  const shortSha = sha.slice(0, 7);

  const m = CONVENTIONAL_RE.exec(subject);
  const rawType = m?.[1]?.toLowerCase() ?? '';
  const scope = m?.[2]?.trim() || '';
  const bang = Boolean(m?.[3]);
  const description = (m?.[4] ?? subject).trim();
  const hasBreakingBody = /^BREAKING[ -]CHANGE:/m.test(body);
  const breaking = bang || hasBreakingBody;

  const section = breaking ? 'breaking' : (TYPE_TO_SECTION[rawType] ?? 'other');
  return {
    sha,
    shortSha,
    type: rawType || 'other',
    scope,
    description,
    breaking,
    section,
    author: commit.author ? String(commit.author).trim() : '',
  };
}

function linkifyPrs(text, repo) {
  return text.replace(/(^|[\s(])#(\d+)\b/g, `$1[#$2](https://github.com/${repo}/pull/$2)`);
}

function formatCommitBullet(parsed, repo) {
  const scopePrefix = parsed.scope ? `**${parsed.scope}**: ` : '';
  const desc = linkifyPrs(parsed.description, repo);
  const shaLink = parsed.shortSha
    ? ` ([\`${parsed.shortSha}\`](https://github.com/${repo}/commit/${parsed.sha}))`
    : '';
  return `- ${scopePrefix}${desc}${shaLink}`;
}

export function generateReleaseNotes({
  tag,
  fromTag = null,
  commits = [],
  repo = DEFAULT_REPO,
  date = new Date().toISOString().slice(0, 10),
  includeBot = false,
}) {
  const buckets = new Map(SECTIONS.map((s) => [s.key, []]));

  for (const c of commits) {
    if (!c.subject || /^Merge\s+(pull request|branch)\b/i.test(c.subject)) continue;
    if (!includeBot && isIgnoredBotCommit(c.subject, c.body)) continue;
    const parsed = parseConventionalCommit(c);
    buckets.get(parsed.section)?.push(parsed);
  }

  const normalizedTag = tag.startsWith('v') ? tag : `v${tag}`;
  const lines = [`## [${normalizedTag}] - ${date}`, ''];

  let totalIncluded = 0;
  for (const sec of SECTIONS) {
    const items = buckets.get(sec.key) ?? [];
    if (items.length === 0) continue;
    totalIncluded += items.length;
    lines.push(sec.title);
    for (const item of items) {
      lines.push(formatCommitBullet(item, repo));
    }
    lines.push('');
  }

  if (totalIncluded === 0) {
    lines.push('### Maintenance & Tests / 工程与测试');
    lines.push('- Routine maintenance release with no user-facing commit entries.');
    lines.push('');
  }

  if (fromTag) {
    lines.push(
      `**Full Changelog**: https://github.com/${repo}/compare/${encodeURIComponent(fromTag)}...${encodeURIComponent(normalizedTag)}`,
    );
    lines.push('');
  }

  return {
    tag: normalizedTag,
    count: totalIncluded,
    markdown: `${lines.join('\n').trim()}\n`,
  };
}

/**
 * Insert or replace the section for `tag` inside CHANGELOG.md right under `## [Unreleased]`.
 */
export function upsertChangelog(existingMarkdown, releaseSectionMarkdown, tag) {
  const normalizedTag = tag.startsWith('v') ? tag : `v${tag}`;
  const escapedTag = normalizedTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sectionBody = releaseSectionMarkdown.trim();

  // If this tag already exists in CHANGELOG.md, replace that section idempotently
  const existingSectionRe = new RegExp(
    `^## \\[${escapedTag}\\][^\\n]*\\n[\\s\\S]*?(?=^## \\[|\\Z)`,
    'm',
  );
  if (existingSectionRe.test(existingMarkdown)) {
    return existingMarkdown.replace(existingSectionRe, `${sectionBody}\n\n`);
  }

  // Otherwise insert right after `## [Unreleased]`
  const unreleasedRe = /^(## \[Unreleased\][^\n]*\n?)/m;
  if (unreleasedRe.test(existingMarkdown)) {
    return existingMarkdown.replace(unreleasedRe, `$1\n${sectionBody}\n\n`);
  }

  return `# Changelog\n\n## [Unreleased]\n\n${sectionBody}\n\n${existingMarkdown.trimStart()}`;
}

function git(args, cwd = ROOT) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function detectPreviousTag(toRef, excludeTag, cwd = ROOT) {
  try {
    const raw = git(['tag', '--merged', toRef, '--sort=-v:refname'], cwd);
    const tags = raw
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean);
    for (const t of tags) {
      if (t !== excludeTag && t !== `v${excludeTag}`) return t;
    }
  } catch {
    // Repository has no tags yet
  }
  return null;
}

function readGitCommits(fromRef, toRef, cwd = ROOT) {
  const range = fromRef ? `${fromRef}..${toRef}` : toRef;
  const REC_SEP = '\x1e';
  const FIELD_SEP = '\x1f';
  try {
    const raw = git(
      ['log', range, `--pretty=format:%H${FIELD_SEP}%s${FIELD_SEP}%b${FIELD_SEP}%an${REC_SEP}`],
      cwd,
    );
    if (!raw) return [];
    return raw
      .split(REC_SEP)
      .map((rec) => rec.trim())
      .filter(Boolean)
      .map((rec) => {
        const [sha = '', subject = '', body = '', author = ''] = rec.split(FIELD_SEP);
        return { sha: sha.trim(), subject: subject.trim(), body: body.trim(), author: author.trim() };
      });
  } catch {
    return [];
  }
}

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return pkg.version ? `v${pkg.version}` : 'v1.0.0';
  } catch {
    return 'v1.0.0';
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const tag = args.tag || process.env['GITHUB_REF_NAME'] || readPackageVersion();
  const toRef = args.to || 'HEAD';
  const fromTag = args.from || detectPreviousTag(toRef, tag);
  const repo = args.repo || process.env['GITHUB_REPOSITORY'] || DEFAULT_REPO;
  const includeBot = args['include-bot'] === 'true';

  const commits = readGitCommits(fromTag, toRef);
  const result = generateReleaseNotes({
    tag,
    fromTag,
    commits,
    repo,
    includeBot,
  });

  if (args.out) {
    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, result.markdown, 'utf8');
    console.log(
      `[changelog] Generated ${result.tag} release notes (${result.count} commit(s), base=${fromTag ?? 'root'}) -> ${outPath}`,
    );
  } else {
    process.stdout.write(result.markdown);
  }

  if (args['update-changelog'] === 'true') {
    const changelogPath = path.resolve(args.changelog || path.join(ROOT, 'CHANGELOG.md'));
    const existing = fs.existsSync(changelogPath)
      ? fs.readFileSync(changelogPath, 'utf8')
      : '# Changelog\n\n## [Unreleased]\n';
    const updated = upsertChangelog(existing, result.markdown, result.tag);
    fs.writeFileSync(changelogPath, updated, 'utf8');
    console.log(`[changelog] Updated ${changelogPath} with ${result.tag}`);
  }
}

const isEntrypoint =
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(path.resolve(__filename));

if (isEntrypoint) {
  main();
}
