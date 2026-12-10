import React, { useEffect, useState } from 'react';
import { ExternalLink, FileText, GitCommitHorizontal, X } from 'lucide-react';
import { bridge } from '../bridge';
import type { Locale, PluginChangelogResult } from '../types';
import { SafeMarkdown } from './PluginMedia';

export const ChangelogModal: React.FC<{
  dir: string;
  displayName: string;
  currentVersion?: string;
  latestVersion?: string;
  fallbackUrl?: string;
  locale: Locale;
  onClose: () => void;
}> = ({ dir, displayName, currentVersion, latestVersion, fallbackUrl, locale, onClose }) => {
  const [data, setData] = useState<PluginChangelogResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    bridge
      .callTool<PluginChangelogResult>('app_manage', { op: 'changelog', dir })
      .then((res) => {
        if (!active) return;
        if (res.ok && res.data) {
          setData(res.data);
        } else {
          setError(res.error ?? (locale === 'zh' ? '无法读取更新日志' : 'Failed to load release notes'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dir, locale]);

  const openUrl = data?.url ?? fallbackUrl;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>
            <FileText size={15} style={{ verticalAlign: -2, marginRight: 6 }} />
            {displayName} — {locale === 'zh' ? '更新内容' : 'Release Notes'}
            {currentVersion && latestVersion && currentVersion !== latestVersion && (
              <span className="brand-version" style={{ marginLeft: 8 }}>
                v{currentVersion} → v{latestVersion}
              </span>
            )}
          </h2>
          <button className="btn btn-sm btn-icon" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {loading && (
          <div className="empty-state" style={{ padding: '24px 0' }}>
            {locale === 'zh' ? '正在拉取 Release Notes 与提交记录…' : 'Fetching release notes & commit history…'}
          </div>
        )}

        {!loading && error && <div className="alert alert-warn">{error}</div>}

        {!loading && !error && data && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '60vh', overflowY: 'auto' }}>
            {data.releases.length > 0 ? (
              data.releases.map((rel) => (
                <div key={rel.tag + rel.name} className="panel-box" style={{ marginBottom: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <div>
                      <strong>{rel.name || rel.tag}</strong>{' '}
                      {rel.tag && rel.tag !== rel.name && <span className="badge badge-info">{rel.tag}</span>}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {rel.publishedAt && (
                        <span className="muted">{rel.publishedAt.slice(0, 10)}</span>
                      )}
                      {rel.url && (
                        <button className="btn btn-sm" onClick={() => void bridge.openExternalUrl(rel.url!)}>
                          <ExternalLink size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                  {rel.body ? (
                    <SafeMarkdown markdown={rel.body} maxLines={120} />
                  ) : (
                    <div className="muted">
                      {locale === 'zh' ? '该版本未填写详细更新说明。' : 'No release notes body provided for this version.'}
                    </div>
                  )}
                </div>
              ))
            ) : data.commits.length > 0 ? (
              <div className="panel-box" style={{ marginBottom: 0 }}>
                <h3 style={{ marginTop: 0 }}>
                  <GitCommitHorizontal size={14} /> {locale === 'zh' ? '近期提交记录' : 'Recent Commits'}
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {data.commits.map((c) => (
                    <div key={c.sha} className="commit-row">
                      <a
                        href={c.url}
                        onClick={(e) => {
                          e.preventDefault();
                          void bridge.openExternalUrl(c.url);
                        }}
                      >
                        <code>{c.sha}</code>
                      </a>
                      <span style={{ flex: 1 }}>{c.message}</span>
                      {c.date && <span className="muted">{c.date.slice(0, 10)}</span>}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="empty-state" style={{ padding: '20px 0' }}>
                {locale === 'zh'
                  ? '暂无可展示的更新说明（该插件可能未发布 GitHub Release）。'
                  : 'No release notes available for this plugin.'}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
          {openUrl ? (
            <button className="btn" onClick={() => void bridge.openExternalUrl(openUrl)}>
              <ExternalLink size={13} /> {locale === 'zh' ? '在浏览器查看完整记录' : 'Open Full Changelog'}
            </button>
          ) : (
            <span />
          )}
          <button className="btn btn-primary" onClick={onClose}>
            {locale === 'zh' ? '关闭' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
