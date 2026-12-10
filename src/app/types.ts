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
  MarketSettings,
  PluginChangelogResult,
  PluginReadmeResult,
  RegionProbeResult,
  SearchMatchResult,
  SourceStatus,
  UpdateCheckItem,
  UserCatalogConfig,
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
  MarketSettings,
  PluginChangelogResult,
  PluginReadmeResult,
  RegionProbeResult,
  SearchMatchResult,
  SourceStatus,
  UpdateCheckItem,
  UserCatalogConfig,
};

export type PanelTab = 'discover' | 'installed' | 'favorites' | 'backup' | 'diagnostics' | 'settings';

export interface AppServerState {
  version: string;
  pluginsDir: string;
  dataDir: string;
  installed: InstalledPlugin[];
  catalog: CatalogPlugin[];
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
