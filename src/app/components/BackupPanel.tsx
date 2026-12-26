import React, { useState } from 'react';
import {
  Camera,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  FileJson,
  Github,
  History,
  KeyRound,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { bridge } from '../bridge';
import { pickLocalized, t } from '../i18n';
import type {
  AppServerState,
  BackupRestorePreview,
  Locale,
  MarketBackup,
  MarketBackupPluginEntry,
  MarketSettings,
  PluginPreset,
  PresetDiff,
  QueueOperationItem,
  SnapshotSummary,
} from '../types';

interface Props {
  state: AppServerState;
  locale: Locale;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onEnqueueOps?: (
    items: Array<{ label: string; action: QueueOperationItem['action']; payload: Record<string, unknown> }>,
    openDrawer?: boolean,
  ) => void;
}

function resolvePluginSourceLabel(p: MarketBackupPluginEntry): {
  sourceKind: string;
  spec: string;
  isNonCatalog: boolean;
} {
  const sourceKind = p.installSource ?? (p.npm ? 'npm' : p.github ? 'github' : 'catalog');
  const spec = p.installSpec ?? p.npm ?? p.github ?? p.name;
  return { sourceKind, spec, isNonCatalog: sourceKind !== 'catalog' };
}

function buildInstallQueueItem(p: MarketBackupPluginEntry): {
  label: string;
  action: 'install';
  payload: Record<string, unknown>;
} {
  const { sourceKind, spec } = resolvePluginSourceLabel(p);
  return {
    label: `${p.name} (${sourceKind}: ${spec})`,
    action: 'install',
    payload: {
      op: 'install',
      sourceKind,
      spec,
      targetDir: p.dir,
    },
  };
}

export const BackupPanel: React.FC<Props> = ({ state, locale, onRefresh, onToast, onEnqueueOps }) => {
  const [importText, setImportText] = useState('');
  const [preview, setPreview] = useState<BackupRestorePreview | null>(null);
  const [parsedBackup, setParsedBackup] = useState<MarketBackup | null>(null);

  const [webdavUrl, setWebdavUrl] = useState(state.webdavStatus?.url ?? '');
  const [webdavUser, setWebdavUser] = useState(state.webdavStatus?.username ?? '');
  const [webdavPass, setWebdavPass] = useState('');
  const [webdavHeaderRows, setWebdavHeaderRows] = useState<Array<{ key: string; value: string }>>([]);
  const [rememberWebdav, setRememberWebdav] = useState(Boolean(state.webdavStatus?.remembered));
  const [webdavAutoInterval, setWebdavAutoInterval] = useState<NonNullable<MarketSettings['webdavAutoBackupIntervalHours']>>(
    state.webdavStatus?.autoBackupIntervalHours ?? 0,
  );

  const collectCustomHeaders = (): Record<string, string> | undefined => {
    const out: Record<string, string> = {};
    for (const row of webdavHeaderRows) {
      const k = row.key.trim();
      const v = row.value.trim();
      if (k && v) out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const [gistToken, setGistToken] = useState('');
  const [gistId, setGistId] = useState('');

  // Snapshots state
  const [snapshotReason, setSnapshotReason] = useState('');
  const [rollbackMissing, setRollbackMissing] = useState<MarketBackupPluginEntry[]>([]);

  // Presets state
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [presetImportOpen, setPresetImportOpen] = useState(false);
  const [presetImportText, setPresetImportText] = useState('');
  const [presetPreviewDiff, setPresetPreviewDiff] = useState<PresetDiff | null>(null);

  const [busy, setBusy] = useState(false);

  const enqueueMissingPlugins = (plugins: MarketBackupPluginEntry[]) => {
    if (!onEnqueueOps || plugins.length === 0) return;
    onEnqueueOps(plugins.map(buildInstallQueueItem), true);
  };

  const doExport = async (download: boolean) => {
    setBusy(true);
    try {
      const res = await bridge.callTool<{ backup: MarketBackup }>('app_backup', { op: 'export' });
      if (!res.ok || !res.data?.backup) {
        onToast(res.error ?? 'Export failed');
        return;
      }
      const text = JSON.stringify(res.data.backup, null, 2);
      if (download) {
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `agy-market-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        onToast(locale === 'zh' ? '已下载备份文件' : 'Backup JSON downloaded');
      } else {
        try {
          await navigator.clipboard.writeText(text);
          onToast(locale === 'zh' ? '已复制备份 JSON 到剪贴板' : 'Copied backup JSON to clipboard');
        } catch {
          onToast(locale === 'zh' ? '剪贴板不可用，请使用下载按钮导出' : 'Clipboard unavailable; use Download instead');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const doPreview = async (rawObj?: unknown) => {
    let doc: unknown = rawObj;
    if (!doc) {
      try {
        doc = JSON.parse(importText);
      } catch {
        onToast(locale === 'zh' ? 'JSON 格式无效' : 'Invalid JSON syntax');
        return;
      }
    }
    const res = await bridge.callTool<{ preview: BackupRestorePreview }>('app_backup', {
      op: 'preview',
      backup: doc,
    });
    if (res.ok && res.data?.preview) {
      setPreview(res.data.preview);
      setParsedBackup(res.data.preview.valid ? (doc as MarketBackup) : null);
    } else {
      onToast(res.error ?? 'Preview failed');
    }
  };

  const doApply = async () => {
    if (!parsedBackup) return;
    setBusy(true);
    try {
      const res = await bridge.callTool<{
        merged: { newFavorites: number; newGroups: number; newNotes: number; newCatalogs: number };
        missingPlugins: MarketBackupPluginEntry[];
      }>('app_backup', { op: 'apply', backup: parsedBackup });
      if (res.ok && res.data) {
        const m = res.data.merged;
        onToast(
          locale === 'zh'
            ? `已自动保存快照并合并恢复：+${m.newFavorites} 收藏，+${m.newGroups} 分组，+${m.newNotes} 备注`
            : `Auto-snapshot saved & merged: +${m.newFavorites} favorites, +${m.newGroups} groups, +${m.newNotes} notes`,
        );
        await onRefresh();
      } else {
        onToast(res.error ?? 'Restore failed');
      }
    } finally {
      setBusy(false);
    }
  };

  const takeSnapshot = async () => {
    setBusy(true);
    try {
      const res = await bridge.callTool<{ snapshot: SnapshotSummary }>('app_backup', {
        op: 'snapshot_create',
        reason: snapshotReason.trim() || 'manual',
      });
      if (res.ok && res.data?.snapshot) {
        setSnapshotReason('');
        onToast(
          locale === 'zh'
            ? `已创建快照 ${res.data.snapshot.id}`
            : `Created snapshot ${res.data.snapshot.id}`,
        );
        await onRefresh();
      } else {
        onToast(res.error ?? 'Snapshot failed');
      }
    } finally {
      setBusy(false);
    }
  };

  const rollbackSnapshot = async (id: string) => {
    setBusy(true);
    try {
      const res = await bridge.callTool<{
        snapshotId: string;
        safetySnapshotId: string;
        missingPlugins: MarketBackupPluginEntry[];
      }>('app_backup', { op: 'snapshot_rollback', id });
      if (res.ok && res.data) {
        setRollbackMissing(res.data.missingPlugins ?? []);
        onToast(
          locale === 'zh'
            ? `已回滚至 ${id}（已保留防误操作快照 ${res.data.safetySnapshotId}）`
            : `Rolled back to ${id} (safety snapshot ${res.data.safetySnapshotId})`,
        );
        await onRefresh();
      } else {
        onToast(res.error ?? 'Rollback failed');
      }
    } finally {
      setBusy(false);
    }
  };

  const deleteSnap = async (id: string) => {
    setBusy(true);
    try {
      const res = await bridge.callTool('app_backup', { op: 'snapshot_delete', id });
      if (res.ok) {
        onToast(locale === 'zh' ? '已删除快照' : 'Snapshot deleted');
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const savePreset = async () => {
    if (!presetName.trim()) return;
    setBusy(true);
    try {
      const res = await bridge.callTool<{ preset: PluginPreset }>('app_backup', {
        op: 'preset_save',
        name: presetName.trim(),
        description: presetDesc.trim() || undefined,
      });
      if (res.ok && res.data?.preset) {
        setPresetName('');
        setPresetDesc('');
        onToast(
          locale === 'zh'
            ? `已保存预设「${res.data.preset.name}」`
            : `Saved preset "${res.data.preset.name}"`,
        );
        await onRefresh();
      } else {
        onToast(res.error ?? 'Failed to save preset');
      }
    } finally {
      setBusy(false);
    }
  };

  const importPresetJson = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(presetImportText);
    } catch {
      onToast(locale === 'zh' ? '预设 JSON 语法无效' : 'Invalid preset JSON');
      return;
    }
    setBusy(true);
    try {
      const res = await bridge.callTool<{ preset: PluginPreset }>('app_backup', {
        op: 'preset_import',
        preset: parsed,
      });
      if (res.ok && res.data?.preset) {
        setPresetImportText('');
        setPresetImportOpen(false);
        onToast(
          locale === 'zh'
            ? `已导入预设「${res.data.preset.name}」`
            : `Imported preset "${res.data.preset.name}"`,
        );
        await onRefresh();
      } else {
        onToast(res.error ?? 'Preset import failed');
      }
    } finally {
      setBusy(false);
    }
  };

  const previewPreset = async (id: string) => {
    const res = await bridge.callTool<{ diff: PresetDiff }>('app_backup', {
      op: 'preset_preview',
      id,
    });
    if (res.ok && res.data?.diff) {
      setPresetPreviewDiff(res.data.diff);
    } else {
      onToast(res.error ?? 'Preset preview failed');
    }
  };

  const applyPreset = async (id: string) => {
    setBusy(true);
    try {
      const res = await bridge.callTool<{
        preset: PluginPreset;
        diff: PresetDiff;
        snapshot: SnapshotSummary;
      }>('app_backup', { op: 'preset_prepare_apply', id });
      if (res.ok && res.data) {
        setPresetPreviewDiff(res.data.diff);
        await onRefresh();
        if (res.data.diff.toInstall.length === 0) {
          onToast(
            locale === 'zh'
              ? `预设「${res.data.preset.name}」中的所有插件均已安装`
              : `All plugins in "${res.data.preset.name}" are already installed`,
          );
        } else {
          onToast(
            locale === 'zh'
              ? `已自动保存快照 ${res.data.snapshot.id}，开始排队安装 ${res.data.diff.toInstall.length} 个插件`
              : `Snapshot ${res.data.snapshot.id} saved; queuing ${res.data.diff.toInstall.length} plugin(s)`,
          );
          enqueueMissingPlugins(res.data.diff.toInstall);
        }
      } else {
        onToast(res.error ?? 'Apply preset failed');
      }
    } finally {
      setBusy(false);
    }
  };

  const saveWebdavAutoSchedule = async (hours: NonNullable<MarketSettings['webdavAutoBackupIntervalHours']>) => {
    setWebdavAutoInterval(hours);
    const res = await bridge.callTool('app_state', {
      op: 'patch_settings',
      patch: { webdavAutoBackupIntervalHours: hours },
    });
    if (res.ok) {
      onToast(
        locale === 'zh'
          ? hours === 0
            ? '已关闭 WebDAV 定时备份'
            : `已启用 WebDAV 定时备份（每 ${hours} 小时）`
          : hours === 0
            ? 'Disabled WebDAV auto-backup'
            : `Enabled WebDAV auto-backup (every ${hours}h)`,
      );
      await onRefresh();
    }
  };

  const webdavRemembered = Boolean(state.webdavStatus?.remembered);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Row 1: Portable JSON Export & Import */}
      <div className="split-2">
        <div className="panel-box">
          <h3>
            <FileJson size={14} /> {t(locale, 'backupExportTitle')}
          </h3>
          <p className="muted" style={{ marginTop: 0 }}>
            {t(locale, 'backupExportDesc')}
          </p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" disabled={busy} onClick={() => void doExport(false)}>
              <Copy size={13} /> {t(locale, 'exportCopy')}
            </button>
            <button className="btn" disabled={busy} onClick={() => void doExport(true)}>
              <Download size={13} /> {t(locale, 'exportDownload')}
            </button>
          </div>
        </div>

        <div className="panel-box">
          <h3>
            <Upload size={14} /> {t(locale, 'backupImportTitle')}
          </h3>
          <p className="muted" style={{ marginTop: 0 }}>
            {t(locale, 'backupImportDesc')}
          </p>
          <textarea
            className="textarea"
            rows={4}
            value={importText}
            placeholder='{"format":"agy-market-backup","version":1,...}'
            onChange={(e) => setImportText(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <button className="btn" disabled={!importText.trim()} onClick={() => void doPreview()}>
              {t(locale, 'previewRestore')}
            </button>
            {preview?.valid && (
              <button className="btn btn-primary" disabled={busy} onClick={() => void doApply()}>
                {t(locale, 'applyRestore')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Restore Preview Box */}
      {preview && (
        <div className={`alert ${preview.valid ? 'alert-info' : 'alert-danger'}`}>
          {preview.valid ? (
            <div style={{ width: '100%' }}>
              <strong>{locale === 'zh' ? '备份校验通过' : 'Backup Valid'}</strong> ({preview.createdAt})
              <div>
                {locale === 'zh'
                  ? `插件清单 ${preview.totalPluginsInBackup} 个（已安装 ${preview.alreadyInstalled.length}，待安装 ${preview.missingPlugins.length}）；新增收藏 +${preview.newFavorites}，分组 +${preview.newGroups}，备注 +${preview.newNotes}，目录源 +${preview.newCatalogs}`
                  : `Plugins: ${preview.totalPluginsInBackup} (${preview.alreadyInstalled.length} installed, ${preview.missingPlugins.length} missing); +${preview.newFavorites} favorites, +${preview.newGroups} groups, +${preview.newNotes} notes, +${preview.newCatalogs} catalogs`}
              </div>
              {preview.missingPlugins.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                    <strong>{locale === 'zh' ? '待安装插件（请核对实际安装来源）：' : 'Missing plugins (verify actual install sources):'}</strong>
                    {onEnqueueOps && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => enqueueMissingPlugins(preview.missingPlugins)}
                      >
                        <Play size={11} />{' '}
                        {locale === 'zh'
                          ? `队列一键补装 (${preview.missingPlugins.length})`
                          : `Install Missing (${preview.missingPlugins.length})`}
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {preview.missingPlugins.map((p) => {
                      const origin = resolvePluginSourceLabel(p);
                      return (
                        <div key={`${p.dir}-${origin.sourceKind}-${origin.spec}`} style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{p.name}</strong>
                          <span className={`badge ${origin.isNonCatalog ? 'badge-warn' : 'badge-info'}`}>
                            {origin.sourceKind}
                          </span>
                          <code style={{ fontSize: 11, wordBreak: 'break-all' }}>{origin.spec}</code>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div>{preview.error}</div>
          )}
        </div>
      )}

      {/* Row 2: Plugin Presets (P3) & Local History Snapshots (P2-8) */}
      <div className="split-2">
        {/* Plugin Presets */}
        <div className="panel-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <h3 style={{ margin: 0 }}>
              <Layers size={14} /> {locale === 'zh' ? '插件组合预设（Presets）' : 'Plugin Presets'}
            </h3>
            <button className="btn btn-sm" onClick={() => setPresetImportOpen((v) => !v)}>
              <Upload size={11} /> {locale === 'zh' ? '导入 JSON' : 'Import'}
            </button>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            {locale === 'zh'
              ? '将当前已装插件存为命名组合，一键对比差异并批量安装（应用前自动留存快照）。'
              : 'Save installed plugins as named bundles, preview diffs, and install missing plugins via queue.'}
          </p>

          <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 120 }}
              value={presetName}
              placeholder={locale === 'zh' ? '新预设名称（如 全栈开发）' : 'Preset name (e.g. Full-Stack)'}
              onChange={(e) => setPresetName(e.target.value)}
            />
            <input
              className="input"
              style={{ flex: 1, minWidth: 120 }}
              value={presetDesc}
              placeholder={locale === 'zh' ? '可选说明' : 'Optional description'}
              onChange={(e) => setPresetDesc(e.target.value)}
            />
            <button className="btn btn-primary btn-sm" disabled={!presetName.trim() || busy} onClick={() => void savePreset()}>
              <Plus size={12} /> {locale === 'zh' ? '保存当前组合' : 'Save Current'}
            </button>
          </div>

          {presetImportOpen && (
            <div style={{ marginBottom: 8 }}>
              <textarea
                className="textarea"
                rows={3}
                value={presetImportText}
                placeholder='{"name":"Team Ops","plugins":[{"name":"agy-dbtool"}]}'
                onChange={(e) => setPresetImportText(e.target.value)}
              />
              <button
                className="btn btn-sm btn-primary"
                style={{ marginTop: 4 }}
                disabled={!presetImportText.trim() || busy}
                onClick={() => void importPresetJson()}
              >
                {locale === 'zh' ? '确认导入预设' : 'Import Preset'}
              </button>
            </div>
          )}

          {presetPreviewDiff && (
            <div className="alert alert-info" style={{ marginBottom: 8 }}>
              <div>
                <strong>{presetPreviewDiff.presetName}</strong>:{' '}
                {locale === 'zh'
                  ? `已装 ${presetPreviewDiff.alreadyInstalled.length} 个，待安装 ${presetPreviewDiff.toInstall.length} 个`
                  : `${presetPreviewDiff.alreadyInstalled.length} installed, ${presetPreviewDiff.toInstall.length} to install`}
                {presetPreviewDiff.toInstall.length > 0 && (
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {presetPreviewDiff.toInstall.map((p) => {
                      const origin = resolvePluginSourceLabel(p);
                      return (
                        <div key={`${p.dir}-${origin.sourceKind}-${origin.spec}`} style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{p.name}</strong>
                          <span className={`badge ${origin.isNonCatalog ? 'badge-warn' : 'badge-info'}`}>
                            {origin.sourceKind}
                          </span>
                          <code style={{ fontSize: 11, wordBreak: 'break-all' }}>{origin.spec}</code>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
            {(state.presets ?? []).map((preset) => (
              <div key={preset.id} className="list-item-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                    {preset.name}{' '}
                    <span className="badge">{preset.plugins.length}</span>{' '}
                    {preset.builtin && (
                      <span className="badge badge-info">{locale === 'zh' ? '内置' : 'Built-in'}</span>
                    )}
                  </div>
                  {preset.description && (
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      {pickLocalized(preset.description, locale)}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  <button
                    className="btn btn-sm"
                    title={locale === 'zh' ? '对比差异' : 'Preview diff'}
                    onClick={() => void previewPreset(preset.id)}
                  >
                    {locale === 'zh' ? '预览' : 'Diff'}
                  </button>
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={busy}
                    onClick={() => void applyPreset(preset.id)}
                  >
                    <Play size={11} /> {locale === 'zh' ? '应用' : 'Apply'}
                  </button>
                  <button
                    className="btn btn-sm btn-icon"
                    title={locale === 'zh' ? '复制预设 JSON' : 'Copy preset JSON'}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(JSON.stringify(preset, null, 2));
                        onToast(locale === 'zh' ? '已复制预设 JSON' : 'Copied preset JSON');
                      } catch {
                        // ignore
                      }
                    }}
                  >
                    <Copy size={11} />
                  </button>
                  {!preset.builtin && (
                    <button
                      className="btn btn-sm btn-danger btn-icon"
                      disabled={busy}
                      onClick={async () => {
                        await bridge.callTool('app_backup', { op: 'preset_delete', id: preset.id });
                        await onRefresh();
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Local History Snapshots & Rollback */}
        <div className="panel-box">
          <h3>
            <History size={14} /> {locale === 'zh' ? '本地历史快照与一键回滚' : 'Local Snapshots & Rollback'}
          </h3>
          <p className="muted" style={{ marginTop: 0 }}>
            {locale === 'zh'
              ? '恢复备份或应用预设前自动保存；随时可一键回滚收藏、分组、备注、目录源与预设（保留防误操作快照）。'
              : 'Auto-saved before restores or presets. Roll back workspace state in one click with an automatic safety snapshot.'}
          </p>

          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              value={snapshotReason}
              placeholder={locale === 'zh' ? '快照说明（可选，默认 manual）' : 'Snapshot reason (optional)'}
              onChange={(e) => setSnapshotReason(e.target.value)}
            />
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void takeSnapshot()}>
              <Camera size={12} /> {locale === 'zh' ? '立即创建快照' : 'Take Snapshot'}
            </button>
          </div>

          {rollbackMissing.length > 0 && (
            <div className="alert alert-info" style={{ marginBottom: 8 }}>
              <div style={{ width: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <strong>
                    {locale === 'zh'
                      ? `快照中还有 ${rollbackMissing.length} 个未安装插件（请核对来源）：`
                      : `${rollbackMissing.length} snapshot plugin(s) not installed (verify sources):`}
                  </strong>
                  {onEnqueueOps && (
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        enqueueMissingPlugins(rollbackMissing);
                        setRollbackMissing([]);
                      }}
                    >
                      <Play size={11} /> {locale === 'zh' ? '队列补装' : 'Install via Queue'}
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {rollbackMissing.map((p) => {
                    const origin = resolvePluginSourceLabel(p);
                    return (
                      <div key={`${p.dir}-${origin.sourceKind}-${origin.spec}`} style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong>{p.name}</strong>
                        <span className={`badge ${origin.isNonCatalog ? 'badge-warn' : 'badge-info'}`}>
                          {origin.sourceKind}
                        </span>
                        <code style={{ fontSize: 11, wordBreak: 'break-all' }}>{origin.spec}</code>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {(state.snapshots ?? []).length === 0 ? (
            <div className="muted" style={{ padding: '14px 0', textAlign: 'center' }}>
              {locale === 'zh' ? '暂无本地快照，点击上方按钮或执行恢复操作时将自动创建。' : 'No local snapshots yet.'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
              {(state.snapshots ?? []).map((snap) => (
                <div key={snap.id} className="list-item-row">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 12 }}>
                      {snap.reason}{' '}
                      <span className="badge">{snap.pluginCount} {locale === 'zh' ? '插件' : 'plugins'}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {new Date(snap.createdAt).toLocaleString()} ·{' '}
                      {locale === 'zh'
                        ? `收藏 ${snap.favoriteCount} · 分组 ${snap.groupCount} · 备注 ${snap.noteCount}`
                        : `${snap.favoriteCount} favs · ${snap.groupCount} groups · ${snap.noteCount} notes`}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => void rollbackSnapshot(snap.id)}
                    >
                      <RotateCcw size={11} /> {locale === 'zh' ? '回滚' : 'Rollback'}
                    </button>
                    <button
                      className="btn btn-sm btn-danger btn-icon"
                      disabled={busy}
                      onClick={() => void deleteSnap(snap.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Cloud Sync (WebDAV with Remembered Secret + Scheduled Auto-Backup, and GitHub Gist) */}
      <div className="split-2">
        <div className="panel-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <h3 style={{ margin: 0 }}>
              <CloudUpload size={14} /> {t(locale, 'webdavTitle')}
            </h3>
            {webdavRemembered && (
              <span className="badge badge-success">
                <KeyRound size={10} /> {locale === 'zh' ? '已安全记忆凭据' : 'Secret Remembered'}
              </span>
            )}
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            {t(locale, 'webdavHint')}
          </p>
          <div className="field-row">
            <label>WebDAV HTTPS File URL</label>
            <input
              className="input"
              value={webdavUrl}
              placeholder="https://dav.example.com/agy-market-backup.json"
              onChange={(e) => setWebdavUrl(e.target.value)}
            />
          </div>
          <div className="split-2">
            <div className="field-row">
              <label>Username</label>
              <input className="input" value={webdavUser} onChange={(e) => setWebdavUser(e.target.value)} />
            </div>
            <div className="field-row">
              <label>Password / App Token</label>
              <input
                className="input"
                type="password"
                value={webdavPass}
                placeholder={
                  webdavRemembered
                    ? locale === 'zh'
                      ? '留空使用已记住的密码'
                      : 'Leave blank to use saved password'
                    : ''
                }
                onChange={(e) => setWebdavPass(e.target.value)}
              />
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={rememberWebdav}
              onChange={(e) => setRememberWebdav(e.target.checked)}
            />
            {locale === 'zh'
              ? '记住密码与自定义 Header（独立 0600 文件，仅绑定当前 URL + 用户名，永不随备份导出）'
              : 'Remember password & custom headers (separate 0600 file bound to URL + username; never exported)'}
          </label>

          {/* Custom WebDAV Headers */}
          <div className="field-row" style={{ marginTop: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <label style={{ margin: 0 }}>
                {locale === 'zh' ? '自定义 HTTP Headers（可选，如 CF-Access / Bearer）' : 'Custom HTTP Headers (optional)'}
              </label>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setWebdavHeaderRows((rows) => [...rows, { key: '', value: '' }])}
              >
                <Plus size={11} /> {locale === 'zh' ? '添加 Header' : 'Add Header'}
              </button>
            </div>
            {state.webdavStatus?.headerNames && state.webdavStatus.headerNames.length > 0 && (
              <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                {locale === 'zh' ? '已安全记忆 Header（留空自动复用）：' : 'Saved headers (reused if omitted): '}
                {state.webdavStatus.headerNames.map((name) => (
                  <code key={name} style={{ marginRight: 5 }}>
                    {name}
                  </code>
                ))}
              </div>
            )}
            {webdavHeaderRows.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4 }}>
                {webdavHeaderRows.map((row, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 110 }}
                      value={row.key}
                      placeholder="Header-Name (e.g. Authorization)"
                      onChange={(e) => {
                        const val = e.target.value;
                        setWebdavHeaderRows((prev) => prev.map((r, i) => (i === idx ? { ...r, key: val } : r)));
                      }}
                    />
                    <input
                      className="input"
                      style={{ flex: 1.3, minWidth: 120 }}
                      type="password"
                      value={row.value}
                      placeholder="Header Value"
                      onChange={(e) => {
                        const val = e.target.value;
                        setWebdavHeaderRows((prev) => prev.map((r, i) => (i === idx ? { ...r, value: val } : r)));
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-danger btn-icon"
                      onClick={() => setWebdavHeaderRows((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="field-row" style={{ marginTop: 6 }}>
            <label>{locale === 'zh' ? '定时自动推送 WebDAV 备份' : 'Scheduled WebDAV Auto-Backup'}</label>
            <select
              className="select"
              value={String(webdavAutoInterval)}
              disabled={!webdavRemembered}
              onChange={(e) =>
                void saveWebdavAutoSchedule(
                  Number(e.target.value) as NonNullable<MarketSettings['webdavAutoBackupIntervalHours']>,
                )
              }
            >
              <option value="0">{locale === 'zh' ? '关闭（仅手动推送）' : 'Off (manual push only)'}</option>
              <option value="24">{locale === 'zh' ? '每 24 小时自动备份' : 'Every 24 hours'}</option>
              <option value="72">{locale === 'zh' ? '每 3 天自动备份' : 'Every 3 days'}</option>
              <option value="168">{locale === 'zh' ? '每 7 天自动备份' : 'Every 7 days'}</option>
            </select>
            {!webdavRemembered && (
              <div className="muted" style={{ fontSize: 11 }}>
                {locale === 'zh'
                  ? '请先勾选「记住密码」并成功推送一次，即可开启定时自动备份。'
                  : 'Push once with "Remember password" enabled to activate scheduled auto-backup.'}
              </div>
            )}
            {state.webdavStatus?.lastAutoBackupAt && (
              <div className="muted" style={{ fontSize: 11 }}>
                {locale === 'zh' ? '最近同步：' : 'Last sync: '}
                {new Date(state.webdavStatus.lastAutoBackupAt).toLocaleString()}
              </div>
            )}
            {state.webdavStatus?.lastAutoBackupError && (
              <div style={{ color: 'var(--text-danger)', fontSize: 11 }}>
                {state.webdavStatus.lastAutoBackupError}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            <button
              className="btn btn-primary"
              disabled={!webdavUrl.trim() || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await bridge.callTool('app_backup', {
                    op: 'webdav_push',
                    url: webdavUrl.trim(),
                    username: webdavUser || undefined,
                    password: webdavPass || undefined,
                    headers: collectCustomHeaders(),
                    remember: rememberWebdav,
                  });
                  if (res.ok) {
                    setWebdavPass('');
                    if (rememberWebdav) setWebdavHeaderRows([]);
                    onToast(locale === 'zh' ? 'WebDAV 上传成功' : 'Uploaded to WebDAV');
                    await onRefresh();
                  } else {
                    onToast(res.error ?? 'Failed');
                  }
                } finally {
                  setBusy(false);
                }
              }}
            >
              <CloudUpload size={13} /> {t(locale, 'pushBackup')}
            </button>
            <button
              className="btn"
              disabled={!webdavUrl.trim() || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await bridge.callTool<{ backup: MarketBackup; preview: BackupRestorePreview }>('app_backup', {
                    op: 'webdav_pull',
                    url: webdavUrl.trim(),
                    username: webdavUser || undefined,
                    password: webdavPass || undefined,
                    headers: collectCustomHeaders(),
                    remember: rememberWebdav,
                  });
                  if (res.ok && res.data) {
                    setImportText(JSON.stringify(res.data.backup, null, 2));
                    setPreview(res.data.preview);
                    setParsedBackup(res.data.backup);
                    setWebdavPass('');
                    if (rememberWebdav) setWebdavHeaderRows([]);
                    onToast(locale === 'zh' ? '已拉取 WebDAV 备份' : 'Pulled backup from WebDAV');
                    await onRefresh();
                  } else {
                    onToast(res.error ?? 'WebDAV pull failed');
                  }
                } finally {
                  setBusy(false);
                }
              }}
            >
              <CloudDownload size={13} /> {t(locale, 'pullBackup')}
            </button>
            {webdavRemembered && (
              <button
                className="btn btn-danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await bridge.callTool('app_backup', { op: 'webdav_secret_clear' });
                    if (res.ok) {
                      setRememberWebdav(false);
                      setWebdavPass('');
                      setWebdavHeaderRows([]);
                      onToast(locale === 'zh' ? '已清除保存的 WebDAV 凭据' : 'Cleared saved WebDAV secret');
                      await onRefresh();
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Trash2 size={12} /> {locale === 'zh' ? '忘记密码' : 'Forget'}
              </button>
            )}
          </div>
        </div>

        <div className="panel-box">
          <h3>
            <Github size={14} /> {t(locale, 'gistTitle')}
          </h3>
          <p className="muted" style={{ marginTop: 0 }}>
            {t(locale, 'gistHint')}
          </p>
          <div className="field-row">
            <label>GitHub Personal Access Token (gist scope)</label>
            <input
              className="input"
              type="password"
              value={gistToken}
              placeholder="ghp_..."
              onChange={(e) => setGistToken(e.target.value)}
            />
          </div>
          <div className="field-row">
            <label>Gist ID (leave empty on first upload to create private Gist)</label>
            <input
              className="input"
              value={gistId}
              placeholder="optional on upload, required on pull"
              onChange={(e) => setGistId(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-primary"
              disabled={!gistToken.trim() || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await bridge.callTool<{ gistId: string }>('app_backup', {
                    op: 'gist_push',
                    token: gistToken.trim(),
                    gistId: gistId.trim() || undefined,
                  });
                  if (res.ok && res.data) {
                    setGistId(res.data.gistId);
                    onToast(`Gist synced: ${res.data.gistId}`);
                  } else {
                    onToast(res.error ?? 'Gist upload failed');
                  }
                } finally {
                  setBusy(false);
                }
              }}
            >
              <CloudUpload size={13} /> {t(locale, 'pushBackup')}
            </button>
            <button
              className="btn"
              disabled={!gistToken.trim() || !gistId.trim() || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await bridge.callTool<{ backup: MarketBackup; preview: BackupRestorePreview }>('app_backup', {
                    op: 'gist_pull',
                    token: gistToken.trim(),
                    gistId: gistId.trim(),
                  });
                  if (res.ok && res.data) {
                    setImportText(JSON.stringify(res.data.backup, null, 2));
                    setPreview(res.data.preview);
                    setParsedBackup(res.data.backup);
                    onToast(locale === 'zh' ? '已拉取私有 Gist 备份' : 'Pulled backup from private Gist');
                  } else {
                    onToast(res.error ?? 'Gist pull failed');
                  }
                } finally {
                  setBusy(false);
                }
              }}
            >
              <CloudDownload size={13} /> {t(locale, 'pullBackup')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
