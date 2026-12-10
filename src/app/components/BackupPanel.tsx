import React, { useState } from 'react';
import { CloudDownload, CloudUpload, Copy, Download, FileJson, Github, Upload } from 'lucide-react';
import { bridge } from '../bridge';
import { t } from '../i18n';
import type { BackupRestorePreview, Locale, MarketBackup } from '../types';

interface Props {
  locale: Locale;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const BackupPanel: React.FC<Props> = ({ locale, onRefresh, onToast }) => {
  const [importText, setImportText] = useState('');
  const [preview, setPreview] = useState<BackupRestorePreview | null>(null);
  const [parsedBackup, setParsedBackup] = useState<MarketBackup | null>(null);

  const [webdavUrl, setWebdavUrl] = useState('');
  const [webdavUser, setWebdavUser] = useState('');
  const [webdavPass, setWebdavPass] = useState('');

  const [gistToken, setGistToken] = useState('');
  const [gistId, setGistId] = useState('');

  const [busy, setBusy] = useState(false);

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
        await navigator.clipboard.writeText(text);
        onToast(locale === 'zh' ? '已复制备份 JSON 到剪贴板' : 'Copied backup JSON to clipboard');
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
      }>('app_backup', { op: 'apply', backup: parsedBackup });
      if (res.ok && res.data) {
        const m = res.data.merged;
        onToast(
          locale === 'zh'
            ? `合并恢复完成：+${m.newFavorites} 收藏，+${m.newGroups} 分组，+${m.newNotes} 备注`
            : `Merged: +${m.newFavorites} favorites, +${m.newGroups} groups, +${m.newNotes} notes`,
        );
        await onRefresh();
      } else {
        onToast(res.error ?? 'Restore failed');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="split-2">
        {/* Portable JSON Export */}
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

        {/* Portable JSON Import */}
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
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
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
            <div>
              <strong>{locale === 'zh' ? '备份校验通过' : 'Backup Valid'}</strong> ({preview.createdAt})
              <div>
                {locale === 'zh'
                  ? `插件清单 ${preview.totalPluginsInBackup} 个（已安装 ${preview.alreadyInstalled.length}，待安装 ${preview.missingPlugins.length}）；新增收藏 +${preview.newFavorites}，分组 +${preview.newGroups}，备注 +${preview.newNotes}，目录源 +${preview.newCatalogs}`
                  : `Plugins: ${preview.totalPluginsInBackup} (${preview.alreadyInstalled.length} installed, ${preview.missingPlugins.length} missing); +${preview.newFavorites} favorites, +${preview.newGroups} groups, +${preview.newNotes} notes, +${preview.newCatalogs} catalogs`}
              </div>
              {preview.missingPlugins.length > 0 && (
                <div style={{ marginTop: 4 }}>
                  {locale === 'zh' ? '待安装插件：' : 'Missing plugins: '}
                  {preview.missingPlugins.map((p) => p.name).join(', ')}
                </div>
              )}
            </div>
          ) : (
            <div>{preview.error}</div>
          )}
        </div>
      )}

      {/* Cloud Sync: WebDAV & GitHub Gist */}
      <div className="split-2">
        <div className="panel-box">
          <h3>
            <CloudUpload size={14} /> {t(locale, 'webdavTitle')}
          </h3>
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
                onChange={(e) => setWebdavPass(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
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
                  });
                  onToast(res.ok ? (locale === 'zh' ? 'WebDAV 上传成功' : 'Uploaded to WebDAV') : (res.error ?? 'Failed'));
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
                  });
                  if (res.ok && res.data) {
                    setImportText(JSON.stringify(res.data.backup, null, 2));
                    setPreview(res.data.preview);
                    setParsedBackup(res.data.backup);
                    onToast(locale === 'zh' ? '已拉取 WebDAV 备份' : 'Pulled backup from WebDAV');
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
