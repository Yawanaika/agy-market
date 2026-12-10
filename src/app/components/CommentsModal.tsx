import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, MessageSquare, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { bridge } from '../bridge';
import type { GiscusConfig, Locale } from '../types';

function commentsTerm(slug: string): string {
  const normalized = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `plugin:${normalized || 'unknown'}`;
}

function hostIsDark(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.documentElement.dataset.theme === 'dark' || document.documentElement.classList.contains('dark')) {
    return true;
  }
  const bg = getComputedStyle(document.body).backgroundColor;
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(bg);
  if (!m) return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  return 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]) < 128;
}

export const CommentsModal: React.FC<{
  slug: string;
  displayName: string;
  locale: Locale;
  giscus: GiscusConfig;
  onClose: () => void;
}> = ({ slug, displayName, locale, giscus, onClose }) => {
  const term = commentsTerm(slug);
  const searchUrl = `https://github.com/${giscus.repo}/discussions?discussions_q=${encodeURIComponent(term)}`;
  const newThreadUrl = `https://github.com/${giscus.repo}/discussions/new?${new URLSearchParams({
    title: term,
    body: `Discussion thread for **${displayName}** (\`${term}\`).\n`,
  }).toString()}`;

  const mountRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!giscus.embeddedEnabled) return;
    const host = mountRef.current;
    if (!host) return;

    host.replaceChildren();
    setStatus('loading');

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://giscus.app') return;
      if (event.data && typeof event.data === 'object' && 'giscus' in event.data) {
        setStatus('ready');
      }
    };
    window.addEventListener('message', onMessage);

    const script = document.createElement('script');
    script.src = 'https://giscus.app/client.js';
    script.async = true;
    script.crossOrigin = 'anonymous';
    Object.assign(script.dataset, {
      repo: giscus.repo,
      repoId: giscus.repoId,
      category: giscus.category,
      categoryId: giscus.categoryId,
      mapping: 'specific',
      term,
      strict: '1',
      reactionsEnabled: '1',
      emitMetadata: '0',
      inputPosition: 'top',
      theme: hostIsDark() ? 'dark' : 'light',
      lang: locale === 'zh' ? 'zh-CN' : 'en',
    });
    script.onerror = () => setStatus('failed');
    host.appendChild(script);

    const fallbackTimer = setTimeout(() => {
      setStatus((cur) => (cur === 'loading' ? 'failed' : cur));
    }, 10_000);

    return () => {
      clearTimeout(fallbackTimer);
      window.removeEventListener('message', onMessage);
      host.replaceChildren();
    };
  }, [giscus, term, locale, attempt]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>
            <MessageSquare size={15} style={{ verticalAlign: -2, marginRight: 6 }} />
            {displayName} — {locale === 'zh' ? '插件讨论区' : 'Discussions'}
          </h2>
          <button className="btn btn-sm btn-icon" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="alert alert-info" style={{ marginBottom: 10 }}>
          <ShieldAlert size={14} style={{ flexShrink: 0 }} />
          <div>
            {locale === 'zh'
              ? `本讨论区与 Web 展示站共用同一条 GitHub Discussions 主题（${term}）。加载或发言会连接 giscus.app 与 github.com，发表评论需要 GitHub 账号。`
              : `Shared with the Web Storefront under one unified GitHub Discussions thread (${term}). Loading or posting contacts giscus.app and github.com.`}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          <button className="btn btn-primary btn-sm" onClick={() => void bridge.openExternalUrl(searchUrl)}>
            <ExternalLink size={12} /> {locale === 'zh' ? '在 GitHub Discussions 查看讨论' : 'View on GitHub Discussions'}
          </button>
          <button className="btn btn-sm" onClick={() => void bridge.openExternalUrl(newThreadUrl)}>
            <MessageSquare size={12} /> {locale === 'zh' ? '发起新讨论 / 留言' : 'Start / Post Comment'}
          </button>
          {giscus.embeddedEnabled && (
            <button className="btn btn-sm" onClick={() => setAttempt((n) => n + 1)}>
              <RefreshCw size={12} /> {locale === 'zh' ? '重新加载嵌入' : 'Reload Embed'}
            </button>
          )}
        </div>

        {giscus.embeddedEnabled ? (
          <div className="panel-box" style={{ minHeight: 160 }}>
            {status === 'loading' && (
              <div className="muted" style={{ padding: '12px 0' }}>
                {locale === 'zh' ? '正在连接 giscus.app 加载讨论…' : 'Loading discussion from giscus.app…'}
              </div>
            )}
            {status === 'failed' && (
              <div className="alert alert-warn" style={{ marginBottom: 8 }}>
                {locale === 'zh'
                  ? '内嵌讨论区加载超时或被当前 Webview CSP 限制，请点击上方按钮直接在 GitHub Discussions 中查看与发言。'
                  : 'Embedded comments timed out or were blocked by webview CSP. Use the button above to open the thread directly on GitHub Discussions.'}
              </div>
            )}
            <div ref={mountRef} />
          </div>
        ) : (
          <div className="panel-box" style={{ background: 'var(--bg-secondary)' }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              {locale === 'zh' ? 'GitHub Discussions 统一主题标识' : 'Unified GitHub Discussions Term'}
            </div>
            <p className="muted" style={{ margin: '0 0 8px' }}>
              {locale === 'zh'
                ? '点击上方按钮即可直接进入该插件专属讨论串。如需在面板内直接渲染 giscus 嵌入框，仓库维护者可配置环境变量 AGY_GISCUS_REPO_ID 与 AGY_GISCUS_CATEGORY_ID。'
                : 'Use the buttons above to read or post directly in GitHub Discussions. To enable inline giscus embeds, configure AGY_GISCUS_REPO_ID and AGY_GISCUS_CATEGORY_ID.'}
            </p>
            <code>{term}</code>
          </div>
        )}
      </div>
    </div>
  );
};
