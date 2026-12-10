import React, { useState } from 'react';
import { Globe, Plus, Save, Server, Trash2 } from 'lucide-react';
import { bridge } from '../bridge';
import { pickLocalized, t } from '../i18n';
import type { AppServerState, Locale, MarketSettings } from '../types';

interface Props {
  state: AppServerState;
  locale: Locale;
  onRefresh: (forceCatalog?: boolean) => Promise<void>;
  onToast: (msg: string) => void;
}

export const SettingsPanel: React.FC<Props> = ({ state, locale, onRefresh, onToast }) => {
  const [region, setRegion] = useState<MarketSettings['region']>(state.settings.region);
  const [githubProxy, setGithubProxy] = useState(state.settings.githubProxy);
  const [npmRegistry, setNpmRegistry] = useState(state.settings.npmRegistry);
  const [enableNpmDiscovery, setEnableNpmDiscovery] = useState(state.settings.enableNpmDiscovery);
  const [allowLifecycleScripts, setAllowLifecycleScripts] = useState(state.settings.allowLifecycleScripts);

  const [catMode, setCatMode] = useState<'url' | 'file'>('url');
  const [catId, setCatId] = useState('');
  const [catValue, setCatValue] = useState('');
  const [busy, setBusy] = useState(false);

  const saveSettings = async () => {
    setBusy(true);
    try {
      const res = await bridge.callTool('app_state', {
        op: 'patch_settings',
        patch: {
          region,
          githubProxy: githubProxy.trim(),
          npmRegistry: npmRegistry.trim(),
          enableNpmDiscovery,
          allowLifecycleScripts,
        },
      });
      if (res.ok) {
        onToast(t(locale, 'settingsSaved'));
        await onRefresh(true);
      } else {
        onToast(res.error ?? 'Failed to save settings');
      }
    } finally {
      setBusy(false);
    }
  };

  const addCatalog = async () => {
    if (!catValue.trim()) return;
    setBusy(true);
    try {
      const res = await bridge.callTool('app_organize', {
        op: 'add_catalog',
        id: catId.trim() || undefined,
        ...(catMode === 'url' ? { url: catValue.trim() } : { file: catValue.trim() }),
      });
      if (res.ok) {
        setCatId('');
        setCatValue('');
        onToast(locale === 'zh' ? '已添加目录源' : 'Catalog added');
        await onRefresh(true);
      } else {
        onToast(res.error ?? 'Failed to add catalog');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="split-2">
      {/* Catalog Sources */}
      <div className="panel-box">
        <h3>
          <Server size={14} /> {t(locale, 'catalogSourcesTitle')}
        </h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
          {state.sources.map((src) => {
            const isUser = src.kind === 'remote' || src.kind === 'file';
            const userCfg = state.userCatalogs.find((c) => c.id === src.id);
            return (
              <div
                key={src.id}
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border-secondary)',
                  background: 'var(--bg-primary)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>
                    {pickLocalized(src.label, locale)}{' '}
                    <span
                      className={`badge ${
                        src.status === 'ok' ? 'badge-success' : src.status === 'failed' ? 'badge-danger' : ''
                      }`}
                    >
                      {src.status} ({src.count})
                    </span>
                  </div>
                  <div className="muted" style={{ wordBreak: 'break-all' }}>
                    {src.where}
                  </div>
                  {src.error && <div style={{ color: 'var(--text-danger)', fontSize: 11 }}>{src.error.detail}</div>}
                </div>
                {isUser && userCfg && (
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        await bridge.callTool('app_organize', {
                          op: 'toggle_catalog',
                          id: userCfg.id,
                          enabled: !userCfg.enabled,
                        });
                        await onRefresh(true);
                      }}
                    >
                      {userCfg.enabled ? (locale === 'zh' ? '停用' : 'Disable') : locale === 'zh' ? '启用' : 'Enable'}
                    </button>
                    <button
                      className="btn btn-sm btn-danger btn-icon"
                      onClick={async () => {
                        await bridge.callTool('app_organize', { op: 'remove_catalog', id: userCfg.id });
                        await onRefresh(true);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <h3 style={{ marginTop: 12 }}>{t(locale, 'addCatalogTitle')}</h3>
        <div className="pill-row">
          <button className={`pill ${catMode === 'url' ? 'active' : ''}`} onClick={() => setCatMode('url')}>
            HTTPS JSON URL
          </button>
          <button className={`pill ${catMode === 'file' ? 'active' : ''}`} onClick={() => setCatMode('file')}>
            Local JSON File
          </button>
        </div>
        <div className="field-row">
          <label>ID (optional)</label>
          <input className="input" value={catId} placeholder="team-catalog" onChange={(e) => setCatId(e.target.value)} />
        </div>
        <div className="field-row">
          <label>{catMode === 'url' ? 'HTTPS URL (plugins.json)' : 'Absolute File Path'}</label>
          <input
            className="input"
            value={catValue}
            placeholder={catMode === 'url' ? 'https://example.com/plugins.json' : '/Users/.../catalog.json'}
            onChange={(e) => setCatValue(e.target.value)}
          />
        </div>
        <button className="btn btn-primary" disabled={!catValue.trim() || busy} onClick={() => void addCatalog()}>
          <Plus size={13} /> {t(locale, 'addCatalogBtn')}
        </button>
      </div>

      {/* Network & Security Settings */}
      <div className="panel-box">
        <h3>
          <Globe size={14} /> {t(locale, 'networkTitle')}
        </h3>
        <div className="field-row">
          <label>{t(locale, 'regionLabel')}</label>
          <select
            className="select"
            value={region}
            onChange={(e) => setRegion(e.target.value as MarketSettings['region'])}
          >
            <option value="global">{t(locale, 'regionGlobal')}</option>
            <option value="cn">{t(locale, 'regionCn')}</option>
          </select>
        </div>

        <div className="field-row">
          <label>{t(locale, 'githubProxyLabel')}</label>
          <input
            className="input"
            value={githubProxy}
            placeholder="https://ghfast.top/"
            onChange={(e) => setGithubProxy(e.target.value)}
          />
        </div>

        <div className="field-row">
          <label>{t(locale, 'npmRegistryLabel')}</label>
          <input
            className="input"
            value={npmRegistry}
            placeholder="https://registry.npmmirror.com"
            onChange={(e) => setNpmRegistry(e.target.value)}
          />
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={enableNpmDiscovery}
            onChange={(e) => setEnableNpmDiscovery(e.target.checked)}
          />
          {t(locale, 'npmDiscoveryLabel')}
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={allowLifecycleScripts}
            onChange={(e) => setAllowLifecycleScripts(e.target.checked)}
          />
          {t(locale, 'allowScriptsLabel')}
        </label>

        <div style={{ marginTop: 10 }}>
          <button className="btn btn-primary" disabled={busy} onClick={() => void saveSettings()}>
            <Save size={13} /> {t(locale, 'saveSettings')}
          </button>
        </div>
      </div>
    </div>
  );
};
