import React, { useEffect, useMemo, useState } from 'react';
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
    if (!out.includes(src)) out.push(src);
  } else {
    if (!out.includes(src)) out.push(src);
    for (const p of CN_PROXIES) {
      const u = `${p}${src}`;
      if (!out.includes(u)) out.push(u);
    }
  }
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

  useEffect(() => {
    setIdx(0);
    setFailed(false);
  }, [src, region, customProxy]);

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

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&middot;/g, '·')
    .replace(/&nbsp;/g, ' ');
}

function cleanLineHtml(raw: string): string {
  let out = raw;
  // Remove linked badge images [![alt](img)](url) and inline markdown images ![alt](img)
  out = out.replace(/\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)/g, '');
  out = out.replace(/!\[[^\]]*\]\([^)]+\)/g, '');
  // Convert <a href="https://...">label</a> to Markdown links
  out = out.replace(/<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
    const cleanLabel = String(label).replace(/<[^>]+>/g, '').trim();
    return cleanLabel ? `[${cleanLabel}](${href})` : '';
  });
  // Convert <br> to space separator and strip remaining HTML tags
  out = out.replace(/<br\s*\/?>/gi, ' · ');
  out = out.replace(/<[^>]+>/g, '');
  return decodeBasicEntities(out).trim();
}

function resolveInlineHref(rawHref: string, github?: string | null): string | null {
  const href = rawHref.trim();
  if (!href || href.startsWith('#') || href.startsWith('//')) return null;
  if (/^https:\/\//i.test(href)) return href;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return null;
  if (github && !href.includes('..')) {
    const cleaned = href.replace(/^\.\//, '').replace(/^\/+/, '');
    if (cleaned) return `https://github.com/${github}/blob/HEAD/${cleaned}`;
  }
  return null;
}

function renderInline(text: string, github?: string | null): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Order matters: protect `code` spans first, then links, bold, strikethrough, italic
  const tokenRe =
    /(`[^`]+`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*\n]+)\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      nodes.push(text.slice(last, m.index));
    }
    const full = m[0];
    if (full.startsWith('`') && full.endsWith('`')) {
      nodes.push(
        <code key={`c-${k++}`} className="md-code">
          {full.slice(1, -1)}
        </code>,
      );
    } else if (m[2] !== undefined && m[3] !== undefined) {
      const href = resolveInlineHref(m[3], github);
      const label = m[2].replace(/!\[[^\]]*\]\([^)]+\)/g, '').trim();
      if (label) {
        if (href) {
          nodes.push(
            <a
              key={`a-${k++}`}
              href={href}
              onClick={(e) => {
                e.preventDefault();
                void bridge.openExternalUrl(href);
              }}
            >
              {label}
            </a>,
          );
        } else {
          nodes.push(<span key={`s-${k++}`}>{label}</span>);
        }
      }
    } else if (m[4] !== undefined) {
      nodes.push(<strong key={`b-${k++}`}>{m[4]}</strong>);
    } else if (m[5] !== undefined) {
      nodes.push(<del key={`d-${k++}`}>{m[5]}</del>);
    } else if (m[6] !== undefined) {
      nodes.push(<em key={`i-${k++}`}>{m[6]}</em>);
    }
    last = m.index + full.length;
  }
  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let escaped = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (escaped) {
      cur += ch;
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const t = line.trim();
  if (!t.includes('|') && !t.includes('-')) return false;
  const cells = splitTableRow(t);
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function isPureBadgeOrHtmlLine(trimmed: string): boolean {
  if (!trimmed) return true;
  if (/^<\/?(?:div|p|section|header|footer|center|picture|source|img|br|hr|details|summary|table|thead|tbody|tr|td|th|a)\b[^>]*>$/i.test(trimmed)) {
    return true;
  }
  const withoutBadges = trimmed
    .replace(/\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .trim();
  return withoutBadges === '';
}

/**
 * Safe GFM Markdown renderer using pure React elements (no raw HTML injection).
 * Supports headings, tables, ordered/unordered/task lists, blockquotes, fenced code, HR, and inline styling.
 */
export const SafeMarkdown: React.FC<{
  markdown: string;
  github?: string | null;
  maxLines?: number;
}> = ({ markdown, github, maxLines = 360 }) => {
  const blocks = useMemo(() => {
    const cleaned = markdown.replace(/<!--[\s\S]*?-->/g, '');
    const lines = cleaned.split(/\r?\n/).slice(0, maxLines);
    const out: React.ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const loopStart = i;
      const line = lines[i]!;
      const trimmed = line.trim();

      if (isPureBadgeOrHtmlLine(trimmed)) {
        i += 1;
        continue;
      }

      // Horizontal rule (---, ***, ___)
      if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
        out.push(<hr key={`hr-${key++}`} className="md-hr" />);
        i += 1;
        continue;
      }

      // Fenced code block (``` or ~~~)
      const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
      if (fenceMatch) {
        const fenceChar = fenceMatch[1]![0]!;
        const fenceLen = fenceMatch[1]!.length;
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length) {
          const closeTrim = lines[i]!.trim();
          if (closeTrim.startsWith(fenceChar.repeat(fenceLen)) && closeTrim.replace(new RegExp(`^${fenceChar}+`), '').trim() === '') {
            i += 1;
            break;
          }
          codeLines.push(lines[i]!);
          i += 1;
        }
        out.push(
          <pre key={`pre-${key++}`} className="md-pre">
            <code>{codeLines.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      // Headings (# through ######)
      const hMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
      if (hMatch) {
        const level = hMatch[1]!.length;
        const headingText = cleanLineHtml(hMatch[2]!.replace(/\s+#+\s*$/, ''));
        if (headingText) {
          const Tag = level === 1 ? 'h3' : level === 2 ? 'h4' : 'h5';
          out.push(
            <Tag key={`h-${key++}`} className={`md-heading md-h${Math.min(level, 4)}`}>
              {renderInline(headingText, github)}
            </Tag>,
          );
        }
        i += 1;
        continue;
      }

      // GFM Table (header row + |---|---| separator + body rows)
      if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!)) {
        const headerCells = splitTableRow(trimmed).map(cleanLineHtml);
        const sepCells = splitTableRow(lines[i + 1]!);
        const aligns = sepCells.map((c) => {
          if (c.startsWith(':') && c.endsWith(':')) return 'center' as const;
          if (c.endsWith(':')) return 'right' as const;
          return 'left' as const;
        });
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length) {
          const rowTrim = lines[i]!.trim();
          if (!rowTrim || !rowTrim.includes('|') || isPureBadgeOrHtmlLine(rowTrim)) break;
          bodyRows.push(splitTableRow(rowTrim).map(cleanLineHtml));
          i += 1;
        }
        out.push(
          <div key={`tbl-${key++}`} className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  {headerCells.map((cell, ci) => (
                    <th key={ci} style={{ textAlign: aligns[ci] ?? 'left' }}>
                      {renderInline(cell, github)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, ri) => (
                  <tr key={ri}>
                    {headerCells.map((_, ci) => (
                      <td key={ci} style={{ textAlign: aligns[ci] ?? 'left' }}>
                        {renderInline(row[ci] ?? '', github)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Blockquote (including GitHub alerts > [!NOTE] etc.)
      if (trimmed.startsWith('>')) {
        const qLines: string[] = [];
        while (i < lines.length && lines[i]!.trim().startsWith('>')) {
          const stripped = cleanLineHtml(lines[i]!.trim().replace(/^>\s?/, ''));
          if (stripped) qLines.push(stripped);
          i += 1;
        }
        if (qLines.length > 0) {
          out.push(
            <blockquote key={`q-${key++}`} className="md-quote">
              {qLines.map((ql, qi) => (
                <div key={qi}>{renderInline(ql, github)}</div>
              ))}
            </blockquote>,
          );
        }
        continue;
      }

      // Unordered list (- / * / +)
      if (/^[-*+]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
          const rawItem = lines[i]!.trim().replace(/^[-*+]\s+/, '');
          const cleanItem = cleanLineHtml(
            rawItem.replace(/^\[([ xX])\]\s+/, (_, chk) => (chk.toLowerCase() === 'x' ? '☑ ' : '☐ ')),
          );
          if (cleanItem) items.push(cleanItem);
          i += 1;
        }
        if (items.length > 0) {
          out.push(
            <ul key={`ul-${key++}`} className="md-list">
              {items.map((it, idx) => (
                <li key={idx}>{renderInline(it, github)}</li>
              ))}
            </ul>,
          );
        }
        continue;
      }

      // Ordered list (1. / 2. ...)
      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
          const cleanItem = cleanLineHtml(lines[i]!.trim().replace(/^\d+\.\s+/, ''));
          if (cleanItem) items.push(cleanItem);
          i += 1;
        }
        if (items.length > 0) {
          out.push(
            <ol key={`ol-${key++}`} className="md-list md-ol">
              {items.map((it, idx) => (
                <li key={idx}>{renderInline(it, github)}</li>
              ))}
            </ol>,
          );
        }
        continue;
      }

      // Regular paragraph
      const pLines: string[] = [];
      while (i < lines.length) {
        const curTrim = lines[i]!.trim();
        if (
          isPureBadgeOrHtmlLine(curTrim) ||
          /^(?:[-*_]\s*){3,}$/.test(curTrim) ||
          /^#{1,6}\s+\S/.test(curTrim) ||
          curTrim.startsWith('```') ||
          curTrim.startsWith('~~~') ||
          curTrim.startsWith('>') ||
          /^[-*+]\s+/.test(curTrim) ||
          /^\d+\.\s+/.test(curTrim) ||
          (curTrim.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!))
        ) {
          break;
        }
        const stripped = cleanLineHtml(lines[i]!);
        if (stripped) pLines.push(stripped);
        i += 1;
      }
      if (pLines.length > 0) {
        out.push(
          <p key={`p-${key++}`} className="md-p">
            {renderInline(pLines.join(' '), github)}
          </p>,
        );
      } else if (i === loopStart) {
        // Guaranteed forward-progress fallback so no exotic markdown line can ever hang the loop
        const fallback = cleanLineHtml(lines[i]!);
        if (fallback) {
          out.push(
            <p key={`p-${key++}`} className="md-p">
              {renderInline(fallback, github)}
            </p>,
          );
        }
        i += 1;
      }
    }
    return out;
  }, [markdown, github, maxLines]);

  return <div className="md-body">{blocks}</div>;
};
