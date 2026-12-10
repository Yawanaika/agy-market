import React, { useState } from 'react';
import { Clock, Copy, GitBranch, Globe, Plus, Radar, RefreshCw, Save, Server, Trash2 } from 'lucide-react';
import { bridge } from '../bridge';
import { pickLocalized, t } from '../i18n';
import type {
  AppServerState,
  Locale,
  MarketSettings,
  RegionProbeResult,
  SelfUpdateInfo,
  UpdateChannel,
} from '../types';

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
  const [autoCheckIntervalHours, setAutoCheckIntervalHours] = useState<MarketSettings['autoCheckIntervalHours']>(
    state.settings.autoCheckIntervalHours,
  );
  const [updateChannel, setUpdateChannel] = useState<UpdateChannel>(
    state.settings.updateChannel ?? state.effectiveChannel ?? 'stable',
  );
  const [maxSnapshots, setMaxSnapshots] = useState<number>(state.settings.maxSnapshots ?? 20);
  const [checkingSelf, setCheckingSelf] = useState(false);
  const [selfUpdate, setSelfUpdate] = useState<SelfUpdateInfo | undefined>(state.selfUpdate);
  const [probing, setProbing] = useState(false);
  const [lastProbe, setLastProbe] = useState<RegionProbeResult | undefined>(state.lastRegionProbe);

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
          autoCheckIntervalHours,
          updateChannel,
          maxSnapshots,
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

  const runRegionProbe = async () => {
    setProbing(true);
    try {
      const res = await bridge.callTool<{ probe: RegionProbeResult; settings: MarketSettings }>('app_state', {
        op: 'probe_region',
      });
      if (res.ok && res.data?.probe) {
        setLastProbe(res.data.probe);
        setRegion(res.data.probe.region);
        onToast(
          locale === 'zh'
            ? `测速完成：已自动选定 ${res.data.probe.region === 'cn' ? '中国大陆加速 (CN)' : '全球直连 (Global)'}（${res.data.probe.elapsedMs}ms）`
            : `Probe complete: selected ${res.data.probe.region} (${res.data.probe.elapsedMs}ms)`,
        );
        await onRefresh(true);
      } else {
        onToast(res.error ?? 'Region probe failed');
      }
    } finally {
      setProbing(false);
    }
  };

  const checkMarketSelfUpdate = async (channelOverride?: UpdateChannel) => {
    setCheckingSelf(true);
    try {
      const res = await bridge.callTool<SelfUpdateInfo>('app_state', {
        op: 'check_self_update',
        channel: channelOverride ?? updateChannel,
      });
      if (res.ok && res.data) {
        setSelfUpdate(res.data);
        onToast(
          res.data.updateAvailable && res.data.latestVersion
            ? locale === 'zh'
              ? `发现 AGY Market 新版本 v${res.data.latestVersion} (${res.data.channel})`
              : `AGY Market v${res.data.latestVersion} available (${res.data.channel})`
            : locale === 'zh'
              ? `当前已是 ${res.data.channel} 通道最新版本 (v${res.data.currentVersion})`
              : `AGY Market is up to date on ${res.data.channel} (v${res.data.currentVersion})`,
        );
      } else {
        onToast(res.error ?? 'Self-update check failed');
      }
    } finally {
      setCheckingSelf(false);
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
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              className="select"
              style={{ flex: 1, minWidth: 180 }}
              value={region}
              onChange={(e) => setRegion(e.target.value as MarketSettings['region'])}
            >
              <option value="global">{t(locale, 'regionGlobal')}</option>
              <option value="cn">{t(locale, 'regionCn')}</option>
            </select>
            <button className="btn" disabled={probing} onClick={() => void runRegionProbe()}>
              <Radar size={13} />{' '}
              {probing
                ? locale === 'zh'
                  ? '测速中…'
                  : 'Probing…'
                : locale === 'zh'
                  ? '自动测速选区'
                  : 'Auto-Detect Region'}
            </button>
          </div>
          {lastProbe && (
            <div className="muted" style={{ marginTop: 4 }}>
              {locale === 'zh'
                ? `最近测速：${lastProbe.region.toUpperCase()}（${lastProbe.elapsedMs}ms · ${lastProbe.winnerUrl}${lastProbe.fallback ? ' · 离线回退' : ''}）`
                : `Last probe: ${lastProbe.region.toUpperCase()} (${lastProbe.elapsedMs}ms · ${lastProbe.winnerUrl}${lastProbe.fallback ? ' · fallback' : ''})`}
            </div>
          )}
        </div>

        <div className="field-row">
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Clock size={12} /> {t(locale, 'autoCheckLabel')}
          </label>
          <select
            className="select"
            value={String(autoCheckIntervalHours)}
            onChange={(e) =>
              setAutoCheckIntervalHours(Number(e.target.value) as MarketSettings['autoCheckIntervalHours'])
            }
          >
            <option value="0">{locale === 'zh' ? '关闭（仅手动检查）' : 'Off (manual check only)'}</option>
            <option value="6">{locale === 'zh' ? '每 6 小时' : 'Every 6 hours'}</option>
            <option value="12">{locale === 'zh' ? '每 12 小时' : 'Every 12 hours'}</option>
            <option value="72">{locale === 'zh' ? '每 3 天' : 'Every 3 days'}</option>
            <option value="168">{locale === 'zh' ? '每 7 天' : 'Every 7 days'}</option>
          </select>
          <div className="muted" style={{ marginTop: 4 }}>
            {locale === 'zh'
              ? '后台检查仅提示有新版本，绝不会自动安装或重启。'
              : 'Background checks only surface available updates and never auto-install or restart.'}
          </div>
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

        {/* P2-8 Snapshot Retention Cap */}
        <div className="field-row" style={{ marginTop: 8 }}>
          <label>{locale === 'zh' ? '本地历史快照保留上限（份）' : 'Local Snapshot Retention Cap'}</label>
          <input
            className="input"
            type="number"
            min={1}
            max={100}
            value={maxSnapshots}
            onChange={(e) => setMaxSnapshots(Math.max(1, Math.min(100, Number(e.target.value) || 20)))}
          />
        </div>

        {/* P3 Market Self-Update Channel */}
        <div className="field-row" style={{ marginTop: 8 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <GitBranch size={12} />{' '}
            {locale === 'zh' ? 'AGY Market 自身更新通道（仅影响市场自身）' : 'AGY Market Release Channel (self only)'}
          </label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <select
              className="select"
              style={{ flex: 1, minWidth: 160 }}
              value={updateChannel}
              onChange={(e) => setUpdateChannel(e.target.value as UpdateChannel)}
            >
              <option value="stable">{locale === 'zh' ? 'Stable 稳定版 (latest)' : 'Stable (latest)'}</option>
              <option value="beta">{locale === 'zh' ? 'Beta 测试版 (beta)' : 'Beta (prerelease)'}</option>
              <option value="dev">{locale === 'zh' ? 'Dev 开发版 (dev)' : 'Dev (nightly)'}</option>
            </select>
            <button
              className="btn"
              disabled={checkingSelf}
              onClick={() => void checkMarketSelfUpdate(updateChannel)}
            >
              <RefreshCw size={12} />{' '}
              {checkingSelf
                ? locale === 'zh'
                  ? '检查中…'
                  : 'Checking…'
                : locale === 'zh'
                  ? '检查市场更新'
                  : 'Check Self Update'}
            </button>
          </div>
          {selfUpdate && (
            <div
              className={`alert ${selfUpdate.updateAvailable ? 'alert-info' : ''}`}
              style={{ marginTop: 6, marginBottom: 0, flexDirection: 'column', alignItems: 'stretch', gap: 4 }}
            >
              <div>
                <strong>
                  v{selfUpdate.currentVersion} → {selfUpdate.latestVersion ? `v${selfUpdate.latestVersion}` : '—'}
                </strong>{' '}
                <span className="badge">{selfUpdate.channel}</span>
                {selfUpdate.isSymlink && (
                  <span className="badge badge-info" style={{ marginLeft: 4 }}>
                    {locale === 'zh' ? '本地软链开发版' : 'Local Symlink'}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <code style={{ fontSize: 11 }}>{selfUpdate.installCommand}</code>
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(selfUpdate.installCommand);
                      onToast(locale === 'zh' ? '已复制升级命令' : 'Upgrade command copied');
                    } catch {
                      // ignore
                    }
                  }}
                >
                  <Copy size={11} /> {locale === 'zh' ? '复制命令' : 'Copy'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div style={{ marginTop: 10 }}>
          <button className="btn btn-primary" disabled={busy} onClick={() => void saveSettings()}>
            <Save size={13} /> {t(locale, 'saveSettings')}
          </button>
        </div>
      </div>
    </div>
  );
};
