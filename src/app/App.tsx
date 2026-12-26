import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  Bookmark,
  Compass,
  Globe,
  ListChecks,
  Loader2,
  Package,
  RefreshCw,
  Settings,
  Store,
} from 'lucide-react';
import { bridge } from './bridge';
import { t } from './i18n';
import type { AppServerState, Locale, PanelTab, QueueOperationItem } from './types';
import { BackupPanel } from './components/BackupPanel';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { DiscoverPanel } from './components/DiscoverPanel';
import { FavoritesPanel } from './components/FavoritesPanel';
import { InstalledPanel } from './components/InstalledPanel';
import { OperationsDrawer } from './components/OperationsDrawer';
import { SettingsPanel } from './components/SettingsPanel';

export const AppRoot: React.FC = () => {
  const [connected, setConnected] = useState(false);
  const [canUpdateContext, setCanUpdateContext] = useState(false);
  const [canSendMessage, setCanSendMessage] = useState(false);
  const [state, setState] = useState<AppServerState | null>(null);
  const [activeTab, setActiveTab] = useState<PanelTab>('discover');
  const [locale, setLocale] = useState<Locale>('zh');
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState('');
  const [ops, setOps] = useState<QueueOperationItem[]>([]);
  const [opsOpen, setOpsOpen] = useState(false);
  const queueRunningRef = useRef(false);
  const opsRef = useRef<QueueOperationItem[]>([]);
  const hasInitialStateRef = useRef(false);
  const userLocaleChosenRef = useRef(false);
  const serverLocaleRef = useRef<Locale | undefined>(undefined);
  const catalogPageGenRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3400);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadRemainingCatalogPages = useCallback(async (initialCount: number, total: number, gen: number) => {
    let offset = initialCount;
    const accumulated: AppServerState['catalog'] = [];
    while (offset < total) {
      if (catalogPageGenRef.current !== gen) return;
      const pageRes = await bridge.callTool<{
        items: AppServerState['catalog'];
        total: number;
        hasMore: boolean;
      }>('app_discover', { op: 'catalog_page', offset, limit: 350 });
      if (catalogPageGenRef.current !== gen) return;
      if (!pageRes.ok || !pageRes.data || !Array.isArray(pageRes.data.items) || pageRes.data.items.length === 0) {
        break;
      }
      accumulated.push(...pageRes.data.items);
      offset += pageRes.data.items.length;
      if (!pageRes.data.hasMore) break;
    }
    if (catalogPageGenRef.current !== gen) return;
    if (accumulated.length > 0) {
      setState((prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.catalog.map((c) => c.id));
        const extra = accumulated.filter((c) => !seen.has(c.id));
        if (extra.length === 0) return prev;
        return { ...prev, catalog: [...prev.catalog, ...extra] };
      });
    }
  }, []);

  const applyIncoming = useCallback(
    (st: AppServerState) => {
      hasInitialStateRef.current = true;
      setState(st);
      if (st.settings?.locale === 'en' || st.settings?.locale === 'zh') {
        serverLocaleRef.current = st.settings.locale;
        if (!userLocaleChosenRef.current) {
          setLocale(st.settings.locale);
        }
      }
      if (st.initial?.tab) {
        setActiveTab(st.initial.tab);
      }
      if (typeof st.catalogTotal === 'number' && st.catalogTotal > st.catalog.length) {
        const gen = ++catalogPageGenRef.current;
        void loadRemainingCatalogPages(st.catalog.length, st.catalogTotal, gen);
      }
    },
    [loadRemainingCatalogPages],
  );

  const fetchState = useCallback(
    async (forceCatalog = false) => {
      setRefreshing(true);
      try {
        const res = await bridge.callTool<AppServerState>('app_state', {
          op: forceCatalog ? 'refresh_catalog' : 'get',
        });
        if (res.ok && res.data) {
          hasInitialStateRef.current = true;
          setState(res.data);
          if (res.data.settings?.locale === 'en' || res.data.settings?.locale === 'zh') {
            serverLocaleRef.current = res.data.settings.locale;
            if (!userLocaleChosenRef.current) {
              setLocale(res.data.settings.locale);
            }
          }
          if (typeof res.data.catalogTotal === 'number' && res.data.catalogTotal > res.data.catalog.length) {
            const gen = ++catalogPageGenRef.current;
            void loadRemainingCatalogPages(res.data.catalog.length, res.data.catalogTotal, gen);
          }
        }
      } finally {
        setRefreshing(false);
      }
    },
    [loadRemainingCatalogPages],
  );

  useEffect(() => {
    bridge.setListeners({
      onToolResult: (st) => applyIncoming(st),
      onHostContext: (ctx) => {
        // Respect user's manual toggle and persisted settings locale (avoid stale closure overwrite)
        if (ctx.locale && !userLocaleChosenRef.current && !serverLocaleRef.current) {
          setLocale(ctx.locale.toLowerCase().startsWith('zh') ? 'zh' : 'en');
        }
      },
    });
    void (async () => {
      const info = await bridge.connect();
      setConnected(true);
      setCanUpdateContext(info.canUpdateContext);
      setCanSendMessage(info.canSendMessage);
      if (info.hostContext?.locale && !userLocaleChosenRef.current && !serverLocaleRef.current) {
        setLocale(info.hostContext.locale.toLowerCase().startsWith('zh') ? 'zh' : 'en');
      }
      // Avoid redundant double startup RPC when open_market_console already pushed the initial snapshot
      if (!hasInitialStateRef.current) {
        await fetchState(false);
      }
    })();
  }, [applyIncoming, fetchState]);

  const toggleLocale = () => {
    const next: Locale = locale === 'zh' ? 'en' : 'zh';
    userLocaleChosenRef.current = true;
    serverLocaleRef.current = next;
    setLocale(next);
    void bridge.callTool('app_state', { op: 'patch_settings', patch: { locale: next } });
  };

  const updateOps = useCallback((updater: (prev: QueueOperationItem[]) => QueueOperationItem[]) => {
    const next = updater(opsRef.current);
    opsRef.current = next;
    setOps(next);
  }, []);

  const drainQueue = useCallback(async () => {
    if (queueRunningRef.current) return;
    queueRunningRef.current = true;
    let ranAny = false;
    try {
      while (true) {
        const nextItem = opsRef.current.find((i) => i.status === 'queued');
        if (!nextItem) break;
        ranAny = true;
        const startedAt = Date.now();
        updateOps((prev) =>
          prev.map((x) => (x.id === nextItem.id ? { ...x, status: 'running', startedAt, error: undefined } : x)),
        );
        try {
          const res = await bridge.callTool('app_manage', nextItem.payload);
          const finishedAt = Date.now();
          updateOps((prev) =>
            prev.map((x) =>
              x.id === nextItem.id
                ? {
                    ...x,
                    status: res.ok ? 'succeeded' : 'failed',
                    error: res.ok ? undefined : res.error ?? 'Operation failed',
                    finishedAt,
                  }
                : x,
            ),
          );
        } catch (err) {
          const finishedAt = Date.now();
          updateOps((prev) =>
            prev.map((x) =>
              x.id === nextItem.id
                ? {
                    ...x,
                    status: 'failed',
                    error: err instanceof Error ? err.message : String(err),
                    finishedAt,
                  }
                : x,
            ),
          );
        }
      }
    } finally {
      queueRunningRef.current = false;
      if (ranAny) {
        await fetchState(false);
      }
    }
  }, [fetchState, updateOps]);

  const enqueueOperations = useCallback(
    (
      newItems: Array<{ label: string; action: QueueOperationItem['action']; payload: Record<string, unknown> }>,
      openDrawer = true,
    ) => {
      if (newItems.length === 0) return;
      const stamp = Date.now();
      const created: QueueOperationItem[] = newItems.map((item, idx) => ({
        id: `op-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        label: item.label,
        action: item.action,
        status: 'queued',
        payload: item.payload,
      }));
      updateOps((prev) => [...prev, ...created]);
      if (openDrawer) setOpsOpen(true);
      void drainQueue();
    },
    [drainQueue, updateOps],
  );

  const retryOperation = useCallback(
    (id: string) => {
      updateOps((prev) =>
        prev.map((x) =>
          x.id === id ? { ...x, status: 'queued', error: undefined, finishedAt: undefined } : x,
        ),
      );
      void drainQueue();
    },
    [drainQueue, updateOps],
  );

  const clearSettledOperations = useCallback(() => {
    updateOps((prev) => prev.filter((x) => x.status === 'queued' || x.status === 'running'));
  }, [updateOps]);

  const activeOpsCount = ops.filter((o) => o.status === 'queued' || o.status === 'running').length;
  const failedOpsCount = ops.filter((o) => o.status === 'failed').length;
  const doneOpsCount = ops.filter((o) => o.status === 'succeeded' || o.status === 'failed').length;

  const pendingUpdateCount = state
    ? state.updates.filter((u) => u.updateAvailable && !u.dismissed).length
    : 0;
  const diagIssueCount = state
    ? state.diagnosticsSummary.errors + state.diagnosticsSummary.warnings
    : 0;

  return (
    <div className="app-shell notranslate" translate="no">
      <header className="app-header">
        <div className="brand">
          <Store size={16} />
          <span>{t(locale, 'brand')}</span>
          {state?.version && <span className="brand-version">v{state.version}</span>}
        </div>

        <nav className="nav-tabs">
          <button
            className={`nav-tab ${activeTab === 'discover' ? 'active' : ''}`}
            onClick={() => setActiveTab('discover')}
          >
            <Compass size={13} />
            {t(locale, 'tabDiscover')}
          </button>
          <button
            className={`nav-tab ${activeTab === 'installed' ? 'active' : ''}`}
            onClick={() => setActiveTab('installed')}
          >
            <Package size={13} />
            {t(locale, 'tabInstalled')}
            {state && <span className="badge">{state.installed.length}</span>}
            {pendingUpdateCount > 0 && <span className="badge badge-info">{pendingUpdateCount}</span>}
          </button>
          <button
            className={`nav-tab ${activeTab === 'favorites' ? 'active' : ''}`}
            onClick={() => setActiveTab('favorites')}
          >
            <Bookmark size={13} />
            {t(locale, 'tabFavorites')}
            {state && state.favorites.length > 0 && <span className="badge">{state.favorites.length}</span>}
          </button>
          <button
            className={`nav-tab ${activeTab === 'backup' ? 'active' : ''}`}
            onClick={() => setActiveTab('backup')}
          >
            <Archive size={13} />
            {t(locale, 'tabBackup')}
          </button>
          <button
            className={`nav-tab ${activeTab === 'diagnostics' ? 'active' : ''}`}
            onClick={() => setActiveTab('diagnostics')}
          >
            <Activity size={13} />
            {t(locale, 'tabDiagnostics')}
            {diagIssueCount > 0 && (
              <span className={`badge ${state?.diagnosticsSummary.errors ? 'badge-danger' : 'badge-warn'}`}>
                {diagIssueCount}
              </span>
            )}
          </button>
          <button
            className={`nav-tab ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={13} />
            {t(locale, 'tabSettings')}
          </button>
        </nav>

        <div className="header-actions">
          {ops.length > 0 && (
            <button
              className={`btn btn-sm ${failedOpsCount > 0 ? 'btn-danger' : activeOpsCount > 0 ? 'btn-primary' : ''}`}
              onClick={() => setOpsOpen(true)}
              title={locale === 'zh' ? '查看批量操作队列' : 'View operations queue'}
            >
              {activeOpsCount > 0 ? <Loader2 size={12} className="spin" /> : <ListChecks size={12} />}
              {doneOpsCount}/{ops.length}
            </button>
          )}
          <button
            className="btn btn-sm"
            disabled={refreshing}
            onClick={() => void fetchState(true)}
            title={t(locale, 'refresh')}
          >
            <RefreshCw size={12} />
          </button>
          <button className="btn btn-sm" onClick={toggleLocale}>
            <Globe size={12} />
            {locale === 'zh' ? 'EN' : '中文'}
          </button>
        </div>
      </header>

      <main className="main-scroll">
        {!connected || !state ? (
          <div className="empty-state">
            {locale === 'zh' ? '正在连接 AGY Market 服务…' : 'Connecting to AGY Market server…'}
          </div>
        ) : activeTab === 'discover' ? (
          <DiscoverPanel
            state={state}
            locale={locale}
            initialQuery={state.initial?.query}
            initialCategory={state.initial?.category}
            onRefresh={() => fetchState(false)}
            onToast={showToast}
          />
        ) : activeTab === 'installed' ? (
          <InstalledPanel
            state={state}
            locale={locale}
            canUpdateContext={canUpdateContext}
            onRefresh={() => fetchState(false)}
            onToast={showToast}
            onEnqueueOps={enqueueOperations}
          />
        ) : activeTab === 'favorites' ? (
          <FavoritesPanel
            state={state}
            locale={locale}
            onRefresh={() => fetchState(false)}
            onToast={showToast}
          />
        ) : activeTab === 'backup' ? (
          <BackupPanel
            state={state}
            locale={locale}
            onRefresh={() => fetchState(false)}
            onToast={showToast}
            onEnqueueOps={enqueueOperations}
          />
        ) : activeTab === 'diagnostics' ? (
          <DiagnosticsPanel
            locale={locale}
            canSendMessage={canSendMessage}
            onRefresh={() => fetchState(false)}
            onToast={showToast}
          />
        ) : (
          <SettingsPanel
            state={state}
            locale={locale}
            onRefresh={(force) => fetchState(Boolean(force))}
            onToast={showToast}
          />
        )}
      </main>

      <OperationsDrawer
        open={opsOpen}
        locale={locale}
        items={ops}
        onClose={() => setOpsOpen(false)}
        onRetry={retryOperation}
        onClearSettled={clearSettledOperations}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
