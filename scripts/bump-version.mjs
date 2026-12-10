#!/usr/bin/env node
/**
 * Release version bumper & consistency validator for agy-market.
 *
 * Keeps package.json, plugin.json, and package-lock.json strictly in sync,
 * and validates that a release git tag matches all version manifests in CI.
 *
 * Usage:
 *   node scripts/bump-version.mjs --check [--tag v1.0.0]
 *   node scripts/bump-version.mjs <1.1.0|patch|minor|major|prerelease|prepatch|preminor|premajor> [--preid beta] [--dry-run] [--changelog]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

export const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

const PREID_RE = /^[0-9a-zA-Z-]+$/;

export function normalizeVersion(input) {
  const cleaned = String(input ?? '').trim().replace(/^v/i, '');
  if (!SEMVER_RE.test(cleaned)) {
    throw new Error(`Invalid semver version: "${input}"`);
  }
  return cleaned;
}

export function computeNextVersion(currentVersion, target, preid = 'beta') {
  const current = normalizeVersion(currentVersion);
  const match = SEMVER_RE.exec(current);
  if (!match) {
    throw new Error(`Invalid current version: "${currentVersion}"`);
  }
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  const pre = match[4] ?? null;

  const spec = String(target ?? '').trim();
  if (!spec) {
    throw new Error('Missing target version or bump keyword (patch|minor|major|prerelease|<x.y.z>)');
  }

  const normalizedPreid = String(preid ?? 'beta').trim() || 'beta';
  if (!PREID_RE.test(normalizedPreid)) {
    throw new Error(`Invalid prerelease identifier: "${preid}"`);
  }

  switch (spec) {
    case 'patch':
      return `${major}.${minor}.${patch + 1}`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'major':
      return `${major + 1}.0.0`;
    case 'prepatch':
      return `${major}.${minor}.${patch + 1}-${normalizedPreid}.1`;
    case 'preminor':
      return `${major}.${minor + 1}.0-${normalizedPreid}.1`;
    case 'premajor':
      return `${major + 1}.0.0-${normalizedPreid}.1`;
    case 'prerelease': {
      if (pre) {
        const parts = pre.split('.');
        const last = parts[parts.length - 1];
        if (parts[0] === normalizedPreid && /^\d+$/.test(last)) {
          const nextNum = Number.parseInt(last, 10) + 1;
          return `${major}.${minor}.${patch}-${[...parts.slice(0, -1), String(nextNum)].join('.')}`;
        }
        return `${major}.${minor}.${patch}-${normalizedPreid}.1`;
      }
      return `${major}.${minor}.${patch + 1}-${normalizedPreid}.1`;
    }
    default:
      return normalizeVersion(spec);
  }
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

export function checkVersionConsistency({ rootDir = DEFAULT_ROOT, expectedTag = '' } = {}) {
  const errors = [];
  const pkgPath = path.join(rootDir, 'package.json');
  const pluginPath = path.join(rootDir, 'plugin.json');
  const lockPath = path.join(rootDir, 'package-lock.json');

  const files = {
    packageJson: null,
    pluginJson: null,
    packageLock: null,
    packageLockRoot: null,
  };

  if (!fs.existsSync(pkgPath)) {
    errors.push(`Missing package.json at ${pkgPath}`);
  } else {
    try {
      const pkg = readJson(pkgPath);
      files.packageJson = typeof pkg.version === 'string' ? pkg.version : null;
      if (!files.packageJson || !SEMVER_RE.test(files.packageJson)) {
        errors.push(`package.json has invalid version: ${JSON.stringify(pkg.version)}`);
      }
    } catch (err) {
      errors.push(`Failed to parse package.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!fs.existsSync(pluginPath)) {
    errors.push(`Missing plugin.json at ${pluginPath}`);
  } else {
    try {
      const plugin = readJson(pluginPath);
      files.pluginJson = typeof plugin.version === 'string' ? plugin.version : null;
      if (!files.pluginJson || !SEMVER_RE.test(files.pluginJson)) {
        errors.push(`plugin.json has invalid version: ${JSON.stringify(plugin.version)}`);
      }
    } catch (err) {
      errors.push(`Failed to parse plugin.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (files.packageJson && files.pluginJson && files.packageJson !== files.pluginJson) {
    errors.push(
      `Version mismatch between package.json (${files.packageJson}) and plugin.json (${files.pluginJson})`,
    );
  }

  if (fs.existsSync(lockPath)) {
    try {
      const lock = readJson(lockPath);
      files.packageLock = typeof lock.version === 'string' ? lock.version : null;
      files.packageLockRoot =
        lock.packages && lock.packages[''] && typeof lock.packages[''].version === 'string'
          ? lock.packages[''].version
          : null;
      if (files.packageJson && files.packageLock && files.packageLock !== files.packageJson) {
        errors.push(
          `Version mismatch between package.json (${files.packageJson}) and package-lock.json (${files.packageLock})`,
        );
      }
      if (files.packageJson && files.packageLockRoot && files.packageLockRoot !== files.packageJson) {
        errors.push(
          `Version mismatch between package.json (${files.packageJson}) and package-lock.json packages[""] (${files.packageLockRoot})`,
        );
      }
    } catch (err) {
      errors.push(`Failed to parse package-lock.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  let expectedVersion = null;
  if (expectedTag && String(expectedTag).trim()) {
    try {
      expectedVersion = normalizeVersion(expectedTag);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
    if (expectedVersion && files.packageJson && expectedVersion !== files.packageJson) {
      errors.push(
        `Release tag "${expectedTag}" (version ${expectedVersion}) does not match package.json (${files.packageJson})`,
      );
    }
    if (expectedVersion && files.pluginJson && expectedVersion !== files.pluginJson) {
      errors.push(
        `Release tag "${expectedTag}" (version ${expectedVersion}) does not match plugin.json (${files.pluginJson})`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    version: files.packageJson,
    expectedVersion,
    files,
    errors,
  };
}

export function bumpProjectVersion({
  rootDir = DEFAULT_ROOT,
  target,
  preid = 'beta',
  dryRun = false,
} = {}) {
  const pkgPath = path.join(rootDir, 'package.json');
  const pluginPath = path.join(rootDir, 'plugin.json');
  const lockPath = path.join(rootDir, 'package-lock.json');

  const pkg = readJson(pkgPath);
  const plugin = readJson(pluginPath);
  const previousVersion = normalizeVersion(pkg.version);
  const nextVersion = computeNextVersion(previousVersion, target, preid);

  const updatedFiles = ['package.json', 'plugin.json'];

  if (!dryRun) {
    pkg.version = nextVersion;
    writeJson(pkgPath, pkg);

    plugin.version = nextVersion;
    writeJson(pluginPath, plugin);

    if (fs.existsSync(lockPath)) {
      const lock = readJson(lockPath);
      let lockChanged = false;
      if (typeof lock.version === 'string' && lock.version !== nextVersion) {
        lock.version = nextVersion;
        lockChanged = true;
      }
      if (lock.packages && lock.packages[''] && typeof lock.packages[''].version === 'string') {
        if (lock.packages[''].version !== nextVersion) {
          lock.packages[''].version = nextVersion;
          lockChanged = true;
        }
      }
      if (lockChanged) {
        writeJson(lockPath, lock);
        updatedFiles.push('package-lock.json');
      }
    }
  } else if (fs.existsSync(lockPath)) {
    updatedFiles.push('package-lock.json');
  }

  return {
    previousVersion,
    nextVersion,
    tag: `v${nextVersion}`,
    updatedFiles,
    dryRun,
  };
}

function parseCliArgs(argv) {
  const opts = {
    check: false,
    tag: '',
    target: '',
    preid: 'beta',
    dryRun: false,
    changelog: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check') opts.check = true;
    else if (a === '--tag' && argv[i + 1]) opts.tag = argv[++i];
    else if (a.startsWith('--tag=')) opts.tag = a.slice(6);
    else if (a === '--preid' && argv[i + 1]) opts.preid = argv[++i];
    else if (a.startsWith('--preid=')) opts.preid = a.slice(8);
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--changelog') opts.changelog = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (!a.startsWith('-') && !opts.target) opts.target = a;
  }
  return opts;
}

function printHelp() {
  console.log(`Usage:
  node scripts/bump-version.mjs --check [--tag v1.0.0]
  node scripts/bump-version.mjs <version|patch|minor|major|prerelease|prepatch|preminor|premajor> [options]

Options:
  --check              Verify package.json, plugin.json, package-lock.json (and optional --tag) match
  --tag <vX.Y.Z>       Expected release tag when running --check
  --preid <id>         Prerelease identifier for prerelease/pre* bumps (default: beta)
  --changelog          Also update CHANGELOG.md for the bumped tag via generate-changelog.mjs
  --dry-run            Show planned version bump without modifying files
  -h, --help           Show this help
`);
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || (!opts.check && !opts.target)) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }

  if (opts.check) {
    const res = checkVersionConsistency({
      rootDir: DEFAULT_ROOT,
      expectedTag: opts.tag,
    });
    if (!res.ok) {
      console.error('[release:check] Version consistency check FAILED:');
      for (const err of res.errors) {
        console.error(`  - ${err}`);
      }
      process.exit(1);
    }
    const tagNote = res.expectedVersion ? ` == tag v${res.expectedVersion}` : '';
    console.log(
      `[release:check] OK: package.json == plugin.json${res.files.packageLock ? ' == package-lock.json' : ''}${tagNote} (${res.version})`,
    );
    return;
  }

  const result = bumpProjectVersion({
    rootDir: DEFAULT_ROOT,
    target: opts.target,
    preid: opts.preid,
    dryRun: opts.dryRun,
  });

  if (result.dryRun) {
    console.log(
      `[release:bump] (dry-run) ${result.previousVersion} -> ${result.nextVersion} (tag ${result.tag})`,
    );
    console.log(`  Files: ${result.updatedFiles.join(', ')}`);
    return;
  }

  console.log(
    `[release:bump] Updated ${result.previousVersion} -> ${result.nextVersion} (${result.updatedFiles.join(', ')})`,
  );

  if (opts.changelog) {
    const changelogScript = path.join(__dirname, 'generate-changelog.mjs');
    execFileSync(process.execPath, [changelogScript, '--tag', result.tag, '--update-changelog'], {
      cwd: DEFAULT_ROOT,
      stdio: 'inherit',
    });
  }

  console.log(`
Next steps:
  git add package.json plugin.json${result.updatedFiles.includes('package-lock.json') ? ' package-lock.json' : ''}${opts.changelog ? ' CHANGELOG.md' : ''}
  git commit -m "chore(release): ${result.tag}"
  git tag ${result.tag}
  git push origin main --follow-tags
`);
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(path.resolve(__filename));

if (isDirectRun) {
  main();
}
