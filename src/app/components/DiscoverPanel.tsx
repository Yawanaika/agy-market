import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  MessageSquare,
  PackagePlus,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { bridge } from '../bridge';
import { capabilityMeta, pickLocalized, t } from '../i18n';
import type {
  AppServerState,
  CatalogPlugin,
  InstallSourceKind,
  Locale,
  PluginCompatibilityReport,
  PluginReadmeResult,
  SearchMatchResult,
} from '../types';
import { CommentsModal } from './CommentsModal';
import { PluginAvatar } from './PluginAvatar';
import { SafeMarkdown, ScreenshotCarousel } from './PluginMedia';

interface Props {
  state: AppServerState;
  locale: Locale;
  initialQuery?: string;
  initialCategory?: string;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

const DISCOVER_PAGE_SIZE = 48;

export const DiscoverPanel: React.FC<Props> = ({
  state,
  locale,
  initialQuery = '',
  initialCategory = 'all',
  onRefresh,
  onToast,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [smartMode, setSmartMode] = useState(false);
  const [smartResults, setSmartResults] = useState<SearchMatchResult[] | null>(null);
  const [smartBusy, setSmartBusy] = useState(false);

  const [category, setCategory] = useState(initialCategory);
  const [sourceId, setSourceId] = useState('all');
  const [sort, setSort] = useState<'stars' | 'downloads' | 'newest' | 'name'>('stars');
  const [visibleCount, setVisibleCount] = useState(DISCOVER_PAGE_SIZE);

  // Sync secondary open_market_console calls passing updated initialQuery / initialCategory
  useEffect(() => {
    setQuery(initialQuery);
    setDebouncedQuery(initialQuery);
    setSmartResults(null);
  }, [initialQuery]);

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  // Debounce local search filtering (200ms) for smooth typing across 1,300+ cards
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 200);
    return () => clearTimeout(timer);
  }, [query]);

  const [recs, setRecs] = useState<SearchMatchResult[] | null>(null);
  const [recsBusy, setRecsBusy] = useState(false);

  const [detailPlugin, setDetailPlugin] = useState<CatalogPlugin | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'readme'>('overview');
  const [readmeData, setReadmeData] = useState<PluginReadmeResult | null>(null);
  const [readmeLoading, setReadmeLoading] = useState(false);
  const [compatReport, setCompatReport] = useState<PluginCompatibilityReport | null>(null);
  const [commentsTarget, setCommentsTarget] = useState<CatalogPlugin | null>(null);
  const [allowScripts, setAllowScripts] = useState(state.settings.allowLifecycleScripts);
  const [customDir, setCustomDir] = useState('');
  const [installingId, setInstallingId] = useState<string | null>(null);

  // Reset per-plugin install flags whenever switching the inspected plugin modal
  useEffect(() => {
    setAllowScripts(state.settings.allowLifecycleScripts);
    setCustomDir('');
  }, [detailPlugin?.id, state.settings.allowLifecycleScripts]);

  useEffect(() => {
    if (!detailPlugin) {
      setReadmeData(null);
      setCompatReport(null);
      setDetailTab('overview');
      return;
    }
    let active = true;
    setDetailTab('overview');
    setReadmeLoading(true);
    setReadmeData(null);
    setCompatReport(null);
    bridge
      .callTool<PluginReadmeResult>('app_discover', {
        op: 'readme',
        pluginId: detailPlugin.id,
        locale,
      })
      .then((res) => {
        if (!active) return;
        if (res.ok && res.data) {
          setReadmeData(res.data);
        }
      })
      .finally(() => {
        if (active) setReadmeLoading(false);
      });
    bridge
      .callTool<PluginCompatibilityReport>('app_manage', {
        op: 'check_compatibility',
        target: detailPlugin.id,
      })
      .then((res) => {
        if (!active) return;
        if (res.ok && res.data) setCompatReport(res.data);
      })
      .catch(() => {
        // non-fatal
      });
    return () => {
      active = false;
    };
  }, [detailPlugin, locale]);

  const [directOpen, setDirectOpen] = useState(false);
  const [directKind, setDirectKind] = useState<InstallSourceKind>('npm');
  const [directSpec, setDirectSpec] = useState('');
  const [directTargetDir, setDirectTargetDir] = useState('');
  const [directLinkLocal, setDirectLinkLocal] = useState(false);
  const [directAllowScripts, setDirectAllowScripts] = useState(false);

  const installedByName = useMemo(() => {
    const map = new Map(state.installed.map((p) => [p.name.toLowerCase(), p]));
    return map;
  }, [state.installed]);

  const favSet = useMemo(() => new Set(state.favorites), [state.favorites]);

  const runSmartSearch = async (text: string) => {
    const clean = text.trim();
    if (!clean) {
      setSmartResults(null);
      return;
    }
    setSmartBusy(true);
    try {
      const res = await bridge.callTool<{ matches?: SearchMatchResult[] }>('app_discover', {
        op: 'find',
        query: clean,
        category: category === 'all' ? undefined : category,
        sourceId: sourceId === 'all' ? undefined : sourceId,
        limit: 30,
      });
      if (res.ok && res.data?.matches) {
        setSmartResults(res.data.matches);
      } else if (!res.ok) {
        onToast(res.error ?? 'Smart search failed');
      }
    } finally {
      setSmartBusy(false);
    }
  };

  const loadRecommendations = async () => {
    setRecsBusy(true);
    try {
      const res = await bridge.callTool<{ recommendations: SearchMatchResult[] }>('app_discover', {
        op: 'recommend',
        limit: 4,
      });
      if (res.ok && res.data?.recommendations) {
        setRecs(res.data.recommendations);
      }
    } finally {
      setRecsBusy(false);
    }
  };

  const filteredPlugins = useMemo(() => {
    if (smartMode && smartResults !== null && query.trim() !== '') {
      return smartResults.map((r) => ({ plugin: r.plugin, reason: r.reason }));
    }
    let list = [...state.catalog];
    if (category !== 'all') {
      list = list.filter((p) => p.categories.includes(category));
    }
    if (sourceId !== 'all') {
      list = list.filter((p) => p.source.id === sourceId);
    }
    const q = debouncedQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => {
        const hay = `${p.name} ${p.displayName ?? ''} ${p.owner} ${p.npm ?? ''} ${p.description.zh} ${p.description.en} ${(p.keywords ?? []).join(' ')} ${p.categories.join(' ')}`.toLowerCase();
        return hay.includes(q);
      });
    }
    list.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'downloads') return (b.downloads ?? -1) - (a.downloads ?? -1);
      if (sort === 'newest') return (b.addedAt ?? '').localeCompare(a.addedAt ?? '');
      return (b.stars ?? -1) - (a.stars ?? -1) || (b.downloads ?? -1) - (a.downloads ?? -1);
    });
    return list.map((plugin) => ({ plugin, reason: undefined as SearchMatchResult['reason'] | undefined }));
  }, [state.catalog, category, sourceId, debouncedQuery, query, sort, smartMode, smartResults]);

  useEffect(() => {
    setVisibleCount(DISCOVER_PAGE_SIZE);
  }, [debouncedQuery, category, sourceId, sort, smartMode, smartResults]);

  const visiblePlugins = useMemo(
    () => filteredPlugins.slice(0, visibleCount),
    [filteredPlugins, visibleCount],
  );

  const toggleFavorite = async (pluginId: string) => {
    const res = await bridge.callTool('app_organize', { op: 'toggle_favorite', pluginId });
    if (res.ok) await onRefresh();
  };

  const handleInstallCatalog = async (plugin: CatalogPlugin) => {
    setInstallingId(plugin.id);
    try {
      const res = await bridge.callTool<{ dir: string; name: string }>('app_manage', {
        op: 'install',
        sourceKind: 'catalog',
        spec: plugin.id,
        targetDir: customDir.trim() || undefined,
        allowLifecycleScripts: allowScripts,
      });
      if (res.ok) {
        onToast(`${locale === 'zh' ? '已安装' : 'Installed'} ${plugin.displayName || plugin.name}`);
        setDetailPlugin(null);
        setCustomDir('');
        await onRefresh();
      } else {
        onToast(res.error ?? 'Install failed');
      }
    } finally {
      setInstallingId(null);
    }
  };

  const handleDirectInstall = async () => {
    if (!directSpec.trim()) return;
    setInstallingId('__direct__');
    try {
      const res = await bridge.callTool<{ dir: string; name: string }>('app_manage', {
        op: 'install',
        sourceKind: directKind,
        spec: directSpec.trim(),
        targetDir: directTargetDir.trim() || undefined,
        linkLocal: directKind === 'local' ? directLinkLocal : false,
        allowLifecycleScripts: directAllowScripts,
      });
      if (res.ok && res.data) {
        onToast(`${locale === 'zh' ? '已安装' : 'Installed'} ${res.data.name} (${res.data.dir})`);
        setDirectOpen(false);
        setDirectSpec('');
        setDirectTargetDir('');
        await onRefresh();
      } else {
        onToast(res.error ?? 'Direct install failed');
      }
    } finally {
      setInstallingId(null);
    }
  };

  const categoryEntries = useMemo(() => {
    const used = new Set<string>();
    for (const p of state.catalog) for (const c of p.categories) used.add(c);
    return [...used].sort();
  }, [state.catalog]);

  return (
    <div>
      {/* Search & Controls */}
      <div className="section-bar">
        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input
            className="input"
            value={query}
            placeholder={smartMode ? t(locale, 'smartSearchHint') : t(locale, 'searchPlaceholder')}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!smartMode) setSmartResults(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && smartMode) void runSmartSearch(query);
            }}
          />
        </div>

        <button
          className={`btn ${smartMode ? 'btn-primary' : ''}`}
          title={t(locale, 'smartSearchHint')}
          onClick={() => {
            const next = !smartMode;
            setSmartMode(next);
            if (next && query.trim()) void runSmartSearch(query);
            if (!next) setSmartResults(null);
          }}
        >
          <Sparkles size={13} />
          {t(locale, 'smartSearch')}
        </button>

        {smartMode && (
          <button className="btn btn-sm" disabled={smartBusy || !query.trim()} onClick={() => void runSmartSearch(query)}>
            {smartBusy ? '…' : 'Go'}
          </button>
        )}

        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="stars">{t(locale, 'sortStars')}</option>
          <option value="downloads">{t(locale, 'sortDownloads')}</option>
          <option value="newest">{t(locale, 'sortNewest')}</option>
          <option value="name">{t(locale, 'sortName')}</option>
        </select>

        {state.sources.length > 1 && (
          <select className="select" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            <option value="all">{t(locale, 'allSources')}</option>
            {state.sources
              .filter((s) => s.status === 'ok')
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {pickLocalized(s.label, locale)} ({s.count})
                </option>
              ))}
          </select>
        )}

        <button className="btn" onClick={() => setDirectOpen(true)}>
          <PackagePlus size={13} />
          {t(locale, 'directInstall')}
        </button>
      </div>

      {/* Category Pills */}
      <div className="pill-row">
        <button className={`pill ${category === 'all' ? 'active' : ''}`} onClick={() => setCategory('all')}>
          {t(locale, 'allCategories')} ({state.catalog.length})
        </button>
        {categoryEntries.map((cat) => (
          <button
            key={cat}
            className={`pill ${category === cat ? 'active' : ''}`}
            onClick={() => setCategory(cat)}
          >
            {pickLocalized(state.categories[cat], locale, cat)}
          </button>
        ))}
        <button
          className="pill"
          style={{ marginLeft: 'auto' }}
          disabled={recsBusy}
          onClick={() => void loadRecommendations()}
        >
          <Sparkles size={12} />
          {t(locale, 'guessYouLike')}
        </button>
      </div>

      {/* Guess You Like Recommendation Strip */}
      {recs && recs.length > 0 && (
        <div className="panel-box">
          <div className="section-bar" style={{ marginBottom: 8, justifyContent: 'space-between' }}>
            <div>
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Sparkles size={13} /> {t(locale, 'guessYouLike')}
              </strong>
              <span className="muted" style={{ marginLeft: 8 }}>
                {t(locale, 'guessYouLikeSub')}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={() => void loadRecommendations()}>
                {t(locale, 'refreshRecs')}
              </button>
              <button className="btn btn-sm btn-icon" onClick={() => setRecs(null)}>
                <X size={13} />
              </button>
            </div>
          </div>
          <div className="card-grid">
            {recs.map((rec) => (
              <div key={rec.plugin.id} className="card" style={{ background: 'var(--bg-primary)' }}>
                <div className="card-head">
                  <div className="card-title-wrap">
                    <PluginAvatar
                      name={rec.plugin.name}
                      displayName={rec.plugin.displayName}
                      icon={rec.plugin.icon}
                      region={state.settings.region}
                      customProxy={state.settings.githubProxy}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div className="card-title">{rec.plugin.displayName || rec.plugin.name}</div>
                      <div className="card-meta">{pickLocalized(rec.reason, locale)}</div>
                    </div>
                  </div>
                  <button className="btn btn-sm btn-primary" onClick={() => setDetailPlugin(rec.plugin)}>
                    {t(locale, 'install')}
                  </button>
                </div>
                <div className="card-desc">{pickLocalized(rec.plugin.description, locale)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Catalog Grid */}
      {filteredPlugins.length === 0 ? (
        <div className="empty-state">{t(locale, 'noResults')}</div>
      ) : (
        <>
          <div className="card-grid">
            {visiblePlugins.map(({ plugin, reason }) => {
            const inst = installedByName.get(plugin.name.toLowerCase());
            const isFav = favSet.has(plugin.id);
            return (
              <div key={plugin.id} className="card">
                <div className="card-head">
                  <div className="card-title-wrap">
                    <PluginAvatar
                      name={plugin.name}
                      displayName={plugin.displayName}
                      icon={plugin.icon}
                      region={state.settings.region}
                      customProxy={state.settings.githubProxy}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div className="card-title">{plugin.displayName || plugin.name}</div>
                      <div className="card-meta">
                        <span>@{plugin.owner}</span>
                        {plugin.version && <span>v{plugin.version}</span>}
                        {typeof plugin.stars === 'number' && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                            <Star size={10} /> {plugin.stars}
                          </span>
                        )}
                        {typeof plugin.downloads === 'number' && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                            <Download size={10} /> {plugin.downloads}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    className={`btn btn-sm btn-icon ${isFav ? 'btn-primary' : ''}`}
                    title={t(locale, 'tabFavorites')}
                    onClick={() => void toggleFavorite(plugin.id)}
                  >
                    <Bookmark size={13} />
                  </button>
                </div>

                {reason && <div className="badge badge-info">{pickLocalized(reason, locale)}</div>}

                <div className="card-desc">{pickLocalized(plugin.description, locale)}</div>

                <div className="card-tags">
                  {plugin.components?.hasMcpApp && <span className="badge badge-info">MCP App</span>}
                  {plugin.components?.mcpServers && plugin.components.mcpServers.length > 0 && (
                    <span className="badge">MCP</span>
                  )}
                  {plugin.components?.hooks && <span className="badge">Hooks</span>}
                  {plugin.categories.map((c) => (
                    <span key={c} className="badge">
                      {pickLocalized(state.categories[c], locale, c)}
                    </span>
                  ))}
                  {plugin.capabilityRedLines && plugin.capabilityRedLines.length > 0 && (
                    <span className="badge badge-warn" title={plugin.capabilityRedLines[0]}>
                      <ShieldAlert size={10} /> {locale === 'zh' ? '含高权限' : 'Privileged'}
                    </span>
                  )}
                </div>

                <div className="card-footer">
                  <span className="muted">{pickLocalized(plugin.source.label, locale)}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="btn btn-sm btn-icon"
                      title={t(locale, 'comments')}
                      onClick={() => setCommentsTarget(plugin)}
                    >
                      <MessageSquare size={12} />
                    </button>
                    <button className="btn btn-sm" onClick={() => setDetailPlugin(plugin)}>
                      {t(locale, 'inspect')}
                    </button>
                    {inst ? (
                      <span className="badge badge-success" style={{ padding: '4px 8px' }}>
                        <Check size={11} /> {t(locale, 'installedBadge')}
                      </span>
                    ) : (
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={installingId === plugin.id}
                        onClick={() => setDetailPlugin(plugin)}
                      >
                        {installingId === plugin.id ? t(locale, 'installing') : t(locale, 'install')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          {visiblePlugins.length < filteredPlugins.length && (
            <div
              className="section-bar"
              style={{ justifyContent: 'center', marginTop: 14, gap: 10 }}
            >
              <span className="muted">
                {locale === 'zh'
                  ? `已显示 ${visiblePlugins.length} / ${filteredPlugins.length} 个插件`
                  : `Showing ${visiblePlugins.length} of ${filteredPlugins.length} plugins`}
              </span>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => setVisibleCount((c) => c + DISCOVER_PAGE_SIZE)}
              >
                {locale === 'zh'
                  ? `加载更多 (+${Math.min(DISCOVER_PAGE_SIZE, filteredPlugins.length - visiblePlugins.length)})`
                  : `Load More (+${Math.min(DISCOVER_PAGE_SIZE, filteredPlugins.length - visiblePlugins.length)})`}
              </button>
              <button
                className="btn btn-sm"
                onClick={() => setVisibleCount(filteredPlugins.length)}
              >
                {locale === 'zh' ? '显示全部' : 'Show All'}
              </button>
            </div>
          )}
        </>
      )}

      {/* Plugin Detail & Pre-Install Capability Disclosure Modal */}
      {detailPlugin && (
        <div className="modal-backdrop" onClick={() => setDetailPlugin(null)}>
          <div className="modal-dialog modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="card-title-wrap">
                <PluginAvatar
                  name={detailPlugin.name}
                  displayName={detailPlugin.displayName}
                  icon={detailPlugin.icon}
                  region={state.settings.region}
                  customProxy={state.settings.githubProxy}
                  size="lg"
                />
                <h2>
                  {detailPlugin.displayName || detailPlugin.name}{' '}
                  {detailPlugin.version && <span className="brand-version">v{detailPlugin.version}</span>}
                </h2>
              </div>
              <button className="btn btn-sm btn-icon" onClick={() => setDetailPlugin(null)}>
                <X size={14} />
              </button>
            </div>

            <p style={{ marginTop: 0 }}>{pickLocalized(detailPlugin.description, locale)}</p>

            <div className="card-tags" style={{ marginBottom: 10 }}>
              <span className="badge">@{detailPlugin.owner}</span>
              {detailPlugin.npm && <span className="badge badge-info">npm: {detailPlugin.npm}</span>}
              {detailPlugin.github && <span className="badge">GitHub: {detailPlugin.github}</span>}
              <span className="badge">{pickLocalized(detailPlugin.source.label, locale)}</span>
            </div>

            {/* App Store style screenshot carousel (curated or auto-extracted from README) */}
            {((readmeData?.screenshots?.length ?? 0) > 0 || (detailPlugin.screenshots?.length ?? 0) > 0) && (
              <ScreenshotCarousel
                screenshots={
                  readmeData?.screenshots?.length
                    ? readmeData.screenshots
                    : (detailPlugin.screenshots ?? [])
                }
                altPrefix={detailPlugin.displayName || detailPlugin.name}
                region={state.settings.region}
                customProxy={state.settings.githubProxy}
              />
            )}

            <div className="pill-row" style={{ marginBottom: 10 }}>
              <button
                className={`pill ${detailTab === 'overview' ? 'active' : ''}`}
                onClick={() => setDetailTab('overview')}
              >
                <ShieldAlert size={11} /> {locale === 'zh' ? '安全披露与安装' : 'Security & Install'}
              </button>
              <button
                className={`pill ${detailTab === 'readme' ? 'active' : ''}`}
                onClick={() => setDetailTab('readme')}
              >
                <FileText size={11} /> README {readmeLoading ? '…' : ''}
              </button>
              <button
                className="pill"
                onClick={() => setCommentsTarget(detailPlugin)}
              >
                <MessageSquare size={11} /> {t(locale, 'comments')}
              </button>
            </div>

            {detailTab === 'readme' ? (
              <div className="panel-box" style={{ maxHeight: '46vh', overflowY: 'auto' }}>
                {readmeLoading ? (
                  <div className="muted" style={{ padding: '16px 0' }}>
                    {locale === 'zh' ? '正在从 GitHub 获取 README 与截图…' : 'Fetching README & screenshots from GitHub…'}
                  </div>
                ) : readmeData?.markdown ? (
                  <SafeMarkdown markdown={readmeData.markdown} github={detailPlugin.github} />
                ) : (
                  <div className="muted" style={{ padding: '16px 0' }}>
                    {locale === 'zh'
                      ? '未能拉取该插件的 README（可点击下方「查看仓库」直接访问）。'
                      : 'README unavailable — click Repository below to view on GitHub.'}
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Static Capability Disclosure */}
                <div className="panel-box" style={{ background: 'var(--bg-secondary)' }}>
                  <h3>
                    <ShieldAlert size={14} /> {t(locale, 'capabilitiesTitle')}
                  </h3>
                  {detailPlugin.capabilities === undefined ? (
                    <div className="muted">{t(locale, 'capabilitiesUnknown')}</div>
                  ) : detailPlugin.capabilities.length === 0 ? (
                    <div className="badge badge-success">{t(locale, 'capabilitiesNone')}</div>
                  ) : (
                    <div className="card-tags">
                      {detailPlugin.capabilities.map((cap) => {
                        const meta = capabilityMeta(cap, locale);
                        return (
                          <span
                            key={cap}
                            className={`badge ${meta.tone === 'warn' ? 'badge-warn' : meta.tone === 'info' ? 'badge-info' : ''}`}
                          >
                            {meta.label}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {detailPlugin.capabilityRedLines && detailPlugin.capabilityRedLines.length > 0 && (
                    <div className="alert alert-warn" style={{ marginTop: 8, marginBottom: 0 }}>
                      <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                      <div>
                        <strong>{t(locale, 'redlineTitle')}:</strong>
                        {detailPlugin.capabilityRedLines.map((line, i) => (
                          <div key={i}>{line}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Pre-install Runtime Compatibility Check */}
                {compatReport && (
                  <div
                    className={`alert ${
                      compatReport.status === 'incompatible'
                        ? 'alert-danger'
                        : compatReport.status === 'warning'
                          ? 'alert-warn'
                          : 'alert-info'
                    }`}
                    style={{ marginTop: 8 }}
                  >
                    <Cpu size={14} style={{ flexShrink: 0 }} />
                    <div>
                      <strong>
                        {locale === 'zh' ? '运行环境兼容性检查：' : 'Runtime Compatibility: '}
                        {compatReport.status === 'compatible'
                          ? locale === 'zh'
                            ? '就绪'
                            : 'Ready'
                          : compatReport.status === 'warning'
                            ? locale === 'zh'
                              ? '存在提醒'
                              : 'Warning'
                            : locale === 'zh'
                              ? '缺少必要运行时'
                              : 'Missing Runtime'}
                      </strong>
                      <div className="muted">
                        Node {compatReport.nodeVersion}
                        {compatReport.requiredNode ? ` (requires ${compatReport.requiredNode})` : ''}
                        {compatReport.checkedRuntimes.length > 0
                          ? ` · ${compatReport.checkedRuntimes.map((r) => `${r.name}:${r.available ? '✓' : '✕'}`).join(', ')}`
                          : ''}
                      </div>
                      {compatReport.issues.map((issue, idx) => (
                        <div key={idx} style={{ marginTop: 2 }}>
                          {pickLocalized(issue.message, locale)}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="field-row">
                  <label>{t(locale, 'customDirLabel')}</label>
                  <input
                    className="input"
                    value={customDir}
                    placeholder={detailPlugin.name}
                    onChange={(e) => setCustomDir(e.target.value)}
                  />
                </div>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={allowScripts}
                    onChange={(e) => setAllowScripts(e.target.checked)}
                  />
                  {t(locale, 'allowScriptsLabel')}
                </label>

                <div className="alert alert-info" style={{ marginTop: 8 }}>
                  {t(locale, 'postInstallHint')}
                </div>
              </>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn" onClick={() => void bridge.openExternalUrl(detailPlugin.url)}>
                  <ExternalLink size={13} /> {t(locale, 'openRepo')}
                </button>
                <button className="btn" onClick={() => setCommentsTarget(detailPlugin)}>
                  <MessageSquare size={13} /> {t(locale, 'comments')}
                </button>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn" onClick={() => setDetailPlugin(null)}>
                  {t(locale, 'cancel')}
                </button>
                <button
                  className="btn btn-primary"
                  disabled={installingId === detailPlugin.id}
                  onClick={() => void handleInstallCatalog(detailPlugin)}
                >
                  {installingId === detailPlugin.id
                    ? t(locale, 'installing')
                    : installedByName.has(detailPlugin.name.toLowerCase())
                      ? t(locale, 'reinstall')
                      : t(locale, 'install')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Direct Install Modal */}
      {directOpen && (
        <div className="modal-backdrop" onClick={() => setDirectOpen(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t(locale, 'directInstallTitle')}</h2>
              <button className="btn btn-sm btn-icon" onClick={() => setDirectOpen(false)}>
                <X size={14} />
              </button>
            </div>

            <div className="pill-row">
              {(['npm', 'github', 'tarball', 'local'] as InstallSourceKind[]).map((k) => (
                <button
                  key={k}
                  className={`pill ${directKind === k ? 'active' : ''}`}
                  onClick={() => setDirectKind(k)}
                >
                  {k === 'npm'
                    ? t(locale, 'sourceNpm')
                    : k === 'github'
                      ? t(locale, 'sourceGithub')
                      : k === 'tarball'
                        ? t(locale, 'sourceTarball')
                        : t(locale, 'sourceLocal')}
                </button>
              ))}
            </div>

            <div className="field-row">
              <label>
                {directKind === 'npm'
                  ? 'npm package (e.g. agy-dbtool or agy-dbtool@1.0.2)'
                  : directKind === 'github'
                    ? 'GitHub repo (e.g. Yawanaika/agy-dbtool or owner/repo#main)'
                    : directKind === 'tarball'
                      ? 'HTTPS .tgz URL'
                      : 'Absolute local directory or .tgz file path'}
              </label>
              <input
                className="input"
                value={directSpec}
                onChange={(e) => setDirectSpec(e.target.value)}
                placeholder={
                  directKind === 'npm'
                    ? 'agy-dbtool'
                    : directKind === 'github'
                      ? 'owner/repo'
                      : directKind === 'tarball'
                        ? 'https://github.com/.../release.tgz'
                        : '/Users/.../my-plugin'
                }
              />
            </div>

            <div className="field-row">
              <label>{t(locale, 'customDirLabel')}</label>
              <input
                className="input"
                value={directTargetDir}
                onChange={(e) => setDirectTargetDir(e.target.value)}
                placeholder="auto"
              />
            </div>

            {directKind === 'local' && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={directLinkLocal}
                  onChange={(e) => setDirectLinkLocal(e.target.checked)}
                />
                {t(locale, 'linkLocalLabel')}
              </label>
            )}

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={directAllowScripts}
                onChange={(e) => setDirectAllowScripts(e.target.checked)}
              />
              {t(locale, 'allowScriptsLabel')}
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 12 }}>
              <button className="btn" onClick={() => setDirectOpen(false)}>
                {t(locale, 'cancel')}
              </button>
              <button
                className="btn btn-primary"
                disabled={!directSpec.trim() || installingId === '__direct__'}
                onClick={() => void handleDirectInstall()}
              >
                {installingId === '__direct__' ? t(locale, 'installing') : t(locale, 'install')}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Unified GitHub Discussions / Giscus Comments Modal */}
      {commentsTarget && (
        <CommentsModal
          slug={commentsTarget.id || commentsTarget.name}
          displayName={commentsTarget.displayName || commentsTarget.name}
          locale={locale}
          giscus={state.giscus}
          onClose={() => setCommentsTarget(null)}
        />
      )}
    </div>
  );
};
