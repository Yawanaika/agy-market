import type {
  BackupRestorePreview,
  CapabilityKind,
  CatalogPlugin,
  ChangelogCommit,
  ChangelogRelease,
  DiagnosticReport,
  GiscusConfig,
  InstallSourceKind,
  InstalledPlugin,
  Locale,
  LocalizedText,
  MarketBackup,
  MarketBackupPluginEntry,
  MarketSettings,
  PluginChangelogResult,
  PluginCompatibilityReport,
  PluginPreset,
  PluginReadmeResult,
  PresetDiff,
  RegionProbeResult,
  SearchMatchResult,
  SelfUpdateInfo,
  SnapshotSummary,
  SourceStatus,
  UpdateChannel,
  UpdateCheckItem,
  UserCatalogConfig,
  WebdavSecretStatus,
} from '../types';

export type {
  BackupRestorePreview,
  CapabilityKind,
  CatalogPlugin,
  ChangelogCommit,
  ChangelogRelease,
  DiagnosticReport,
  GiscusConfig,
  InstallSourceKind,
  InstalledPlugin,
  Locale,
  LocalizedText,
  MarketBackup,
  MarketBackupPluginEntry,
  MarketSettings,
  PluginChangelogResult,
  PluginCompatibilityReport,
  PluginPreset,
  PluginReadmeResult,
  PresetDiff,
  RegionProbeResult,
  SearchMatchResult,
  SelfUpdateInfo,
  SnapshotSummary,
  SourceStatus,
  UpdateChannel,
  UpdateCheckItem,
  UserCatalogConfig,
  WebdavSecretStatus,
};

export interface QueueOperationItem {
  id: string;
  label: string;
  action: 'install' | 'update' | 'uninstall';
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  payload: Record<string, unknown>;
  error?: string;
  startedAt?: number;
  finishedAt?: number;
}

export type PanelTab = 'discover' | 'installed' | 'favorites' | 'backup' | 'diagnostics' | 'settings';

export interface AppServerState {
  version: string;
  pluginsDir: string;
  dataDir: string;
  installed: InstalledPlugin[];
  catalog: CatalogPlugin[];
  catalogTotal?: number;
  categories: Record<string, LocalizedText>;
  sources: SourceStatus[];
  favorites: string[];
  groups: Record<string, string[]>;
  groupOrder: string[];
  notes: Record<string, string>;
  userCatalogs: UserCatalogConfig[];
  settings: MarketSettings;
  updates: UpdateCheckItem[];
  diagnosticsSummary: {
    errors: number;
    warnings: number;
    info: number;
    orphanCount: number;
  };
  lastUpdateCheck?: string;
  lastRegionProbe?: RegionProbeResult;
  giscus: GiscusConfig;
  snapshots: SnapshotSummary[];
  presets: PluginPreset[];
  webdavStatus: WebdavSecretStatus;
  effectiveChannel: UpdateChannel;
  selfUpdate?: SelfUpdateInfo;
  initial?: {
    tab?: PanelTab;
    query?: string;
    category?: string;
  };
}

export interface AppRpcResult<T = unknown> {
  ok: boolean;
  code?: string;
  error?: string;
  data?: T;
}

declare global {
  const __APP_VERSION__: string | undefined;
}
