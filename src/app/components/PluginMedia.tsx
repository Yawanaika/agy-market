import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react';
import { bridge } from '../bridge';

const CN_PROXIES = ['https://ghfast.top/', 'https://gh-proxy.com/'];

function buildImageCandidates(src: string, region: 'global' | 'cn', customProxy?: string): string[] {
  const isGithubRaw = /^https:\/\/(?:raw\.githubusercontent\.com|github\.com\/)/i.test(src);
  if (!isGithubRaw) return [src];
  const out: string[] = [];
  const normCustom = customProxy?.trim()
    ? customProxy.trim().endsWith('/')
      ? customProxy.trim()
      : `${customProxy.trim()}/`
    : '';
  if (normCustom && normCustom.startsWith('https://')) {
    out.push(`${normCustom}${src}`);
  }
  if (region === 'cn') {
    for (const p of CN_PROXIES) {
      const u = `${p}${src}`;
      if (!out.includes(u)) out.push(u);
    }
  }
  if (!out.includes(src)) out.push(src);
  return out;
}

export const GithubRoutedImg: React.FC<{
  src: string;
  alt: string;
  region?: 'global' | 'cn';
  customProxy?: string;
  className?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
}> = ({ src, alt, region = 'global', customProxy, className, style, onClick }) => {
  const candidates = useMemo(() => buildImageCandidates(src, region, customProxy), [src, region, customProxy]);
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState(false);

  if (failed) return null;

  return (
    <img
      src={candidates[Math.min(idx, candidates.length - 1)]}
      alt={alt}
      loading="lazy"
      className={className}
      style={style}
      onClick={onClick}
      onError={() => {
        if (idx + 1 < candidates.length) {
          setIdx((v) => v + 1);
        } else {
          setFailed(true);
        }
      }}
    />
  );
};

export const ScreenshotCarousel: React.FC<{
  screenshots: string[];
  altPrefix: string;
  region?: 'global' | 'cn';
  customProxy?: string;
}> = ({ screenshots, altPrefix, region = 'global', customProxy }) => {
  const [active, setActive] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  if (!screenshots || screenshots.length === 0) return null;
  const current = screenshots[Math.min(active, screenshots.length - 1)]!;

  const prev = () => setActive((i) => (i - 1 + screenshots.length) % screenshots.length);
  const next = () => setActive((i) => (i + 1) % screenshots.length);

  return (
    <>
      <div className="screenshot-carousel">
        <div className="screenshot-stage" onClick={() => setLightboxOpen(true)}>
          <GithubRoutedImg
            key={current}
            src={current}
            alt={`${altPrefix} screenshot ${active + 1}`}
            region={region}
            customProxy={customProxy}
            className="screenshot-img"
          />
          <button
            type="button"
            className="screenshot-zoom-btn"
            title="Zoom"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxOpen(true);
            }}
          >
            <Maximize2 size={12} />
          </button>
          {screenshots.length > 1 && (
            <>
              <button
                type="button"
                className="screenshot-nav screenshot-nav-prev"
                onClick={(e) => {
                  e.stopPropagation();
                  prev();
                }}
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                className="screenshot-nav screenshot-nav-next"
                onClick={(e) => {
                  e.stopPropagation();
                  next();
                }}
              >
                <ChevronRight size={14} />
              </button>
            </>
          )}
        </div>
        {screenshots.length > 1 && (
          <div className="screenshot-dots">
            {screenshots.map((url, idx) => (
              <button
                key={url}
                type="button"
                className={`screenshot-dot ${idx === active ? 'active' : ''}`}
                aria-label={`Screenshot ${idx + 1}`}
                onClick={() => setActive(idx)}
              />
            ))}
          </div>
        )}
      </div>

      {lightboxOpen && (
        <div className="modal-backdrop lightbox-backdrop" onClick={() => setLightboxOpen(false)}>
          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="btn btn-sm btn-icon lightbox-close"
              onClick={() => setLightboxOpen(false)}
            >
              <X size={15} />
            </button>
            <GithubRoutedImg
              key={`lb-${current}`}
              src={current}
              alt={`${altPrefix} screenshot ${active + 1}`}
              region={region}
              customProxy={customProxy}
              className="lightbox-img"
            />
            {screenshots.length > 1 && (
              <div className="lightbox-footer">
                <button type="button" className="btn btn-sm" onClick={prev}>
                  <ChevronLeft size={13} />
                </button>
                <span className="muted">
                  {active + 1} / {screenshots.length}
                </span>
                <button type="button" className="btn btn-sm" onClick={next}>
                  <ChevronRight size={13} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches `code`, **bold**, [label](https://...)
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\[([^\]]+)\]\((https:\/\/[^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      nodes.push(text.slice(last, m.index));
    }
    const full = m[0];
    if (full.startsWith('`') && full.endsWith('`')) {
      nodes.push(<code key={`c-${k++}`}>{full.slice(1, -1)}</code>);
    } else if (full.startsWith('**') && full.endsWith('**')) {
      nodes.push(<strong key={`b-${k++}`}>{full.slice(2, -2)}</strong>);
    } else if (m[2] && m[3]) {
      const href = m[3];
      nodes.push(
        <a
          key={`a-${k++}`}
          href={href}
          onClick={(e) => {
            e.preventDefault();
            void bridge.openExternalUrl(href);
          }}
        >
          {m[2]}
        </a>,
      );
    }
    last = m.index + full.length;
  }
  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

/**
 * Safe subset Markdown renderer using pure React elements (no raw HTML injection).
 */
export const SafeMarkdown: React.FC<{
  markdown: string;
  maxLines?: number;
}> = ({ markdown, maxLines = 260 }) => {
  const blocks = useMemo(() => {
    // Strip raw HTML tags cleanly while preserving text inside
    const cleaned = markdown.replace(/<!--[\s\S]*?-->/g, '');
    const lines = cleaned.split(/\r?\n/).slice(0, maxLines);
    const out: React.ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i]!;
      const trimmed = line.trim();

      if (!trimmed || /^<[^>]+>$/.test(trimmed)) {
        i += 1;
        continue;
      }

      // Fenced code block
      if (trimmed.startsWith('```')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
          codeLines.push(lines[i]!);
          i += 1;
        }
        i += 1;
        out.push(
          <pre key={`pre-${key++}`} className="md-pre">
            <code>{codeLines.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      // Headings
      const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
      if (hMatch) {
        const level = hMatch[1]!.length;
        const headingText = hMatch[2]!.replace(/<[^>]+>/g, '').trim();
        const Tag = level === 1 ? 'h3' : level === 2 ? 'h4' : 'h5';
        out.push(
          <Tag key={`h-${key++}`} className="md-heading">
            {renderInline(headingText)}
          </Tag>,
        );
        i += 1;
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('>')) {
        const qLines: string[] = [];
        while (i < lines.length && lines[i]!.trim().startsWith('>')) {
          qLines.push(lines[i]!.trim().replace(/^>\s?/, ''));
          i += 1;
        }
        out.push(
          <blockquote key={`q-${key++}`} className="md-quote">
            {renderInline(qLines.join(' '))}
          </blockquote>,
        );
        continue;
      }

      // Bullet / ordered list
      if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && (/^[-*+]\s+/.test(lines[i]!.trim()) || /^\d+\.\s+/.test(lines[i]!.trim()))) {
          items.push(lines[i]!.trim().replace(/^(?:[-*+]|\d+\.)\s+/, '').replace(/<[^>]+>/g, ''));
          i += 1;
        }
        out.push(
          <ul key={`ul-${key++}`} className="md-list">
            {items.map((it, idx) => (
              <li key={idx}>{renderInline(it)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Skip pure standalone markdown image lines (shown in ScreenshotCarousel instead)
      if (/^!?\[[^\]]*\]\([^)]+\)$/.test(trimmed) && trimmed.startsWith('!')) {
        i += 1;
        continue;
      }

      // Regular paragraph
      const pLines: string[] = [];
      while (
        i < lines.length &&
        lines[i]!.trim() !== '' &&
        !lines[i]!.trim().startsWith('#') &&
        !lines[i]!.trim().startsWith('```') &&
        !lines[i]!.trim().startsWith('>') &&
        !/^[-*+]\s+/.test(lines[i]!.trim()) &&
        !/^\d+\.\s+/.test(lines[i]!.trim())
      ) {
        const stripped = lines[i]!.replace(/<[^>]+>/g, '').trim();
        if (stripped) pLines.push(stripped);
        i += 1;
      }
      if (pLines.length > 0) {
        out.push(
          <p key={`p-${key++}`} className="md-p">
            {renderInline(pLines.join(' '))}
          </p>,
        );
      }
    }
    return out;
  }, [markdown, maxLines]);

  return <div className="md-body">{blocks}</div>;
};
