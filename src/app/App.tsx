import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  Bookmark,
  Compass,
  Globe,
  Package,
  RefreshCw,
  Settings,
  Store,
} from 'lucide-react';
import { bridge } from './bridge';
import { t } from './i18n';
import type { AppServerState, Locale, PanelTab } from './types';
import { BackupPanel } from './components/BackupPanel';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { DiscoverPanel } from './components/DiscoverPanel';
import { FavoritesPanel } from './components/FavoritesPanel';
import { InstalledPanel } from './components/InstalledPanel';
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

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3400);
    return () => clearTimeout(timer);
  }, [toast]);

  const applyIncoming = useCallback((st: AppServerState) => {
    setState(st);
    if (st.settings?.locale === 'en' || st.settings?.locale === 'zh') {
      setLocale(st.settings.locale);
    }
    if (st.initial?.tab) {
      setActiveTab(st.initial.tab);
    }
  }, []);

  const fetchState = useCallback(async (forceCatalog = false) => {
    setRefreshing(true);
    try {
      const res = await bridge.callTool<AppServerState>('app_state', {
        op: forceCatalog ? 'refresh_catalog' : 'get',
      });
      if (res.ok && res.data) {
        setState(res.data);
        if (res.data.settings?.locale) setLocale(res.data.settings.locale);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    bridge.setListeners({
      onToolResult: (st) => applyIncoming(st),
      onHostContext: (ctx) => {
        if (ctx.locale && !state?.settings?.locale) {
          setLocale(ctx.locale.toLowerCase().startsWith('zh') ? 'zh' : 'en');
        }
      },
    });
    void (async () => {
      const info = await bridge.connect();
      setConnected(true);
      setCanUpdateContext(info.canUpdateContext);
      setCanSendMessage(info.canSendMessage);
      if (info.hostContext?.locale) {
        setLocale(info.hostContext.locale.toLowerCase().startsWith('zh') ? 'zh' : 'en');
      }
      await fetchState(false);
    })();
  }, [applyIncoming, fetchState]);

  const toggleLocale = () => {
    const next: Locale = locale === 'zh' ? 'en' : 'zh';
    setLocale(next);
    void bridge.callTool('app_state', { op: 'patch_settings', patch: { locale: next } });
  };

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
            locale={locale}
            onRefresh={() => fetchState(false)}
            onToast={showToast}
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

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
