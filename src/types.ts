export type Locale = 'zh' | 'en';

export type CapabilityKind =
  | 'shell'
  | 'network'
  | 'fs-read'
  | 'fs-write'
  | 'env'
  | 'credentials'
  | 'dynamic-code'
  | 'hooks'
  | 'mcp-server'
  | 'mcp-app';

export interface LocalizedText {
  zh: string;
  en: string;
  [lang: string]: string | undefined;
}

export interface PluginComponents {
  skills: string[];
  rules: string[];
  agents: string[];
  hooks: boolean;
  mcpServers: string[];
  hasLogo: boolean;
  hasMcpApp: boolean;
}

export interface CatalogPlugin {
  /** Stable unique identifier (usually plugin manifest name or catalog slug). */
  id: string;
  /** Plugin manifest `name` (lowercase kebab-case). */
  name: string;
  displayName?: string;
  owner: string;
  url: string;
  homepage?: string;
  categories: string[];
  description: LocalizedText;
  npm?: string | null;
  github?: string | null;
  tarball?: string | null;
  version?: string | null;
  stars?: number | null;
  downloads?: number | null;
  icon?: string | null;
  screenshots?: string[];
  keywords?: string[];
  components?: Partial<PluginComponents>;
  capabilities?: CapabilityKind[];
  capabilityRedLines?: string[];
  deprecated?: boolean;
  replacement?: string;
  addedAt?: string;
  source: {
    id: string;
    label: LocalizedText;
  };
}

export type InstallSourceKind = 'catalog' | 'npm' | 'github' | 'tarball' | 'local';

export interface ManagedPluginMeta {
  dir: string;
  pluginName: string;
  installSource: InstallSourceKind;
  installSpec: string;
  npm?: string;
  github?: string;
  tarball?: string;
  installedAt: string;
  updatedAt: string;
  version?: string;
  catalogId?: string;
}

export interface InstalledPlugin {
  /** Directory name under ~/.gemini/config/plugins/<dir> — used for customization://<dir>. */
  dir: string;
  /** Manifest name from plugin.json (defaults to dir if absent). */
  name: string;
  displayName: string;
  version?: string;
  description: string;
  icon?: string | null;
  path: string;
  isSymlink: boolean;
  symlinkTarget?: string;
  brokenSymlink?: boolean;
  managedByMarket: boolean;
  isSelf: boolean;
  installSource?: InstallSourceKind;
  installSpec?: string;
  npm?: string;
  github?: string;
  homepage?: string;
  repository?: string;
  author?: string;
  installedAt?: string;
  updatedAt?: string;
  components: PluginComponents;
  capabilities: CapabilityKind[];
  capabilityRedLines: string[];
  note?: string;
  group?: string;
  catalogMatchId?: string;
  latestVersion?: string;
  updateAvailable?: boolean;
  changelogUrl?: string;
  dismissedUpdateVersion?: string;
  compatibility?: PluginCompatibilityReport;
  issues: string[];
}

export interface UserCatalogConfig {
  id: string;
  label?: LocalizedText;
  url?: string;
  file?: string;
  enabled: boolean;
}

export type SourceErrorCode = 'network' | 'timeout' | 'http' | 'invalid' | 'empty' | 'file' | 'policy';

export interface SourceStatus {
  id: string;
  kind: 'builtin' | 'github-sync' | 'npm-live' | 'remote' | 'file';
  label: LocalizedText;
  where: string;
  status: 'ok' | 'failed' | 'off';
  count: number;
  skipped: number;
  error?: {
    code: SourceErrorCode;
    detail: string;
  };
  checkedAt?: string;
}

export interface RegionProbeResult {
  region: 'global' | 'cn';
  winnerUrl: string;
  elapsedMs: number;
  probedAt: string;
  fallback: boolean;
}

export interface GiscusConfig {
  repo: string;
  repoId: string;
  category: string;
  categoryId: string;
  embeddedEnabled: boolean;
}

export interface PluginReadmeResult {
  markdown: string;
  screenshots: string[];
  locale: Locale;
  source: 'snapshot' | 'github' | 'none';
  sourceUrl?: string;
  fetchedAt: string;
}

export interface ChangelogRelease {
  tag: string;
  name: string;
  publishedAt: string | null;
  url: string | null;
  body: string;
}

export interface ChangelogCommit {
  sha: string;
  message: string;
  date: string | null;
  url: string;
}

export interface PluginChangelogResult {
  source: 'snapshot' | 'github-release' | 'github-commits' | 'npm' | 'none';
  releases: ChangelogRelease[];
  commits: ChangelogCommit[];
  url?: string;
  fetchedAt: string;
}

export type UpdateChannel = 'stable' | 'beta' | 'dev';

export interface CompatibilityRuntimeCheck {
  name: string;
  available: boolean;
  resolvedPath?: string;
}

export interface CompatibilityIssue {
  code: 'node-version-mismatch' | 'missing-runtime-binary' | 'os-mismatch' | 'cpu-mismatch';
  severity: 'error' | 'warning';
  message: LocalizedText;
  detail?: string;
}

export interface PluginCompatibilityReport {
  status: 'compatible' | 'warning' | 'incompatible';
  nodeVersion: string;
  requiredNode?: string;
  missingRuntimes: string[];
  checkedRuntimes: CompatibilityRuntimeCheck[];
  issues: CompatibilityIssue[];
}

export interface PluginPreset {
  id: string;
  name: string;
  description?: LocalizedText;
  builtin?: boolean;
  plugins: MarketBackupPluginEntry[];
  createdAt: string;
  updatedAt?: string;
}

export interface PresetDiff {
  presetId: string;
  presetName: string;
  alreadyInstalled: string[];
  toInstall: MarketBackupPluginEntry[];
  extraInstalled: string[];
  noop: boolean;
}

export interface SnapshotSummary {
  id: string;
  createdAt: string;
  reason: string;
  pluginCount: number;
  favoriteCount: number;
  groupCount: number;
  noteCount: number;
  catalogCount: number;
  presetCount: number;
}

export interface MarketSnapshotDoc {
  format: 'agy-market/snapshot';
  version: 1;
  id: string;
  createdAt: string;
  reason: string;
  plugins: MarketBackupPluginEntry[];
  state: MarketBackup['state'] & {
    presets?: PluginPreset[];
  };
}

export interface WebdavSecretStatus {
  remembered: boolean;
  url?: string;
  username?: string;
  /** Names (never values) of remembered custom WebDAV headers. */
  headerNames?: string[];
  autoBackupIntervalHours: 0 | 24 | 72 | 168;
  lastAutoBackupAt?: string;
  lastAutoBackupError?: string;
}

export interface SelfUpdateInfo {
  channel: UpdateChannel;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  source: 'npm' | 'github' | 'none';
  distTag: string;
  isSymlink: boolean;
  installCommand: string;
  releaseUrl?: string;
  releaseNotes?: string;
  checkedAt: string;
}

export interface MarketSettings {
  locale: Locale;
  region: 'global' | 'cn';
  regionDecided?: boolean;
  githubProxy: string;
  npmRegistry: string;
  enableNpmDiscovery: boolean;
  allowLifecycleScripts: boolean;
  autoCheckIntervalHours: 0 | 6 | 12 | 72 | 168;
  /** Optional so undefined means "derive from running version" (stable/beta/dev). */
  updateChannel?: UpdateChannel;
  maxSnapshots?: number;
  webdavAutoBackupIntervalHours?: 0 | 24 | 72 | 168;
}

export interface MarketStateData {
  version: 1;
  favorites: string[];
  groups: Record<string, string[]>;
  groupOrder: string[];
  notes: Record<string, string>;
  userCatalogs: UserCatalogConfig[];
  presets?: PluginPreset[];
  managed: Record<string, ManagedPluginMeta>;
  dismissedUpdates: Record<string, string>;
  settings: MarketSettings;
  lastUpdateCheck?: string;
  lastRegionProbe?: RegionProbeResult;
  lastWebdavBackupAt?: string;
  lastWebdavBackupError?: string;
}

export interface AuditEntry {
  ts: string;
  action: string;
  target?: string;
  ok: boolean;
  detail?: string;
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface DiagnosticFinding {
  code:
    | 'duplicate-plugin-name'
    | 'mcp-server-collision'
    | 'invalid-manifest'
    | 'invalid-logo-path'
    | 'unknown-manifest-fields'
    | 'missing-mcp-entrypoint'
    | 'broken-symlink'
    | 'missing-node-modules'
    | 'missing-runtime-binary'
    | 'incompatible-node-version'
    | 'capability-redline'
    | 'orphan-staging-dir';
  severity: DiagnosticSeverity;
  pluginDir?: string;
  pluginName?: string;
  message: LocalizedText;
  detail?: string;
  fixable?: boolean;
}

export interface DiagnosticReport {
  schema: 'agy-market/diagnostics/v1';
  scannedAt: string;
  pluginsDir: string;
  pluginCount: number;
  orphanDirs: string[];
  findings: DiagnosticFinding[];
  summary: {
    errors: number;
    warnings: number;
    info: number;
  };
  repairPrompt: string;
}

export interface UpdateCheckItem {
  dir: string;
  name: string;
  currentVersion: string;
  latestVersion: string;
  source: 'npm' | 'github';
  updateAvailable: boolean;
  dismissed: boolean;
  changelogUrl?: string;
  installSpec: string;
}

export interface MarketBackupPluginEntry {
  dir: string;
  name: string;
  version?: string;
  installSource?: InstallSourceKind;
  installSpec?: string;
  npm?: string;
  github?: string;
}

export interface MarketBackup {
  format: 'agy-market-backup';
  version: 1;
  createdAt: string;
  plugins: MarketBackupPluginEntry[];
  state: {
    favorites: string[];
    groups: Record<string, string[]>;
    groupOrder: string[];
    notes: Record<string, string>;
    userCatalogs: UserCatalogConfig[];
  };
}

export interface BackupRestorePreview {
  valid: boolean;
  error?: string;
  createdAt?: string;
  totalPluginsInBackup: number;
  alreadyInstalled: string[];
  missingPlugins: MarketBackupPluginEntry[];
  newFavorites: number;
  newGroups: number;
  newNotes: number;
  newCatalogs: number;
}

export interface SearchMatchResult {
  plugin: CatalogPlugin;
  score: number;
  matchedTerms: string[];
  reason: LocalizedText;
}

export interface CapabilityEvidence {
  capability: CapabilityKind;
  file: string;
  line: number;
}

export interface CapabilityScanResult {
  capabilities: CapabilityKind[];
  redLines: string[];
  filesScanned: number;
  truncated?: boolean;
  skippedFiles?: number;
  evidence?: CapabilityEvidence[];
}

export interface ConfirmationChallenge {
  challengeId: string;
  action: string;
  target: string;
  summary: string;
  risks: string[];
  expiresAt: string;
}
