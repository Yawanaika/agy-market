#!/usr/bin/env node
/**
 * Build the agy-market bilingual Web Storefront (inspired by dsh-market).
 *
 * Reads the single-source-of-truth catalog from `dist/catalog/builtin.js`
 * (and optionally merges `data/catalog-snapshot.json` if present), then writes
 * a complete static site + machine-readable `plugins.json` to `docs/` (or `--out`).
 *
 * All internal hrefs use relative paths so the output works seamlessly on:
 *  - Custom domains (https://agymarket.com/)
 *  - GitHub Pages project subpaths (https://<user>.github.io/agy-market/)
 *  - Local preview server (`npm run serve:site` / `agy-market web`)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CAP_LABELS, LOCALES } from '../site/locales.mjs';
import { renderWebCommentsSection } from '../site/comments.mjs';
import { GUIDES, renderGuideDetailBody, renderGuidesIndexBody } from '../site/guides.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function parseFlag(argv, flag) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === flag && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith(`${flag}=`)) return argv[i].slice(flag.length + 1);
  }
  return undefined;
}

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const ldSafe = (s) => s.replaceAll('<', '\\u003c');
const num = (n) => new Intl.NumberFormat('en-US').format(n);

function slugOf(p) {
  return String(p.id || p.name)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Compute relative href between two site paths (e.g. from `/zh/p/agy-dbtool/` to `/assets/site.css`).
 */
function relHref(fromDirPath, toPath) {
  const fromNorm = fromDirPath.replace(/^\/+|\/+$/g, '');
  const toNorm = toPath.replace(/^\/+/, '');
  const depth = fromNorm === '' ? 0 : fromNorm.split('/').length;
  const prefix = depth === 0 ? './' : '../'.repeat(depth);
  return `${prefix}${toNorm}`;
}

function pickDesc(p, code) {
  return p.description?.[code] ?? p.description?.en ?? p.description?.zh ?? '';
}

function catName(categories, id, code) {
  return categories?.[id]?.[code] ?? categories?.[id]?.en ?? id;
}

function renderThemeScript() {
  return `<script>
(() => {
  try {
    const saved = localStorage.getItem('agy-market-theme');
    const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    if (dark) document.documentElement.dataset.theme = 'dark';
  } catch {}
})();
</script>`;
}

function renderInteractiveScript(copyLabel, copiedLabel) {
  return `<script>
(() => {
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    const sync = () => {
      const dark = document.documentElement.dataset.theme === 'dark';
      btn.textContent = dark ? '☀️' : '🌙';
    };
    sync();
    btn.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('agy-market-theme', next); } catch {}
      sync();
    });
  }
  document.querySelectorAll('[data-copy]').forEach((el) => {
    el.addEventListener('click', () => {
      const text = el.getAttribute('data-copy') || '';
      if (!text) return;
      navigator.clipboard?.writeText(text).then(() => {
        const prev = el.textContent;
        el.textContent = ${JSON.stringify(copiedLabel)};
        setTimeout(() => { el.textContent = prev || ${JSON.stringify(copyLabel)}; }, 1500);
      }).catch(() => {});
    });
  });
})();
</script>`;
}

function renderShell({
  loc,
  otherLoc,
  origin,
  pagePath,
  otherPath,
  title,
  description,
  activeNav,
  bodyHtml,
  extraScript = '',
  jsonLd,
}) {
  const s = loc.strings;
  const canonical = `${origin}${pagePath}`;
  const hreflangs = [
    `<link rel="alternate" hreflang="${loc.code}" href="${origin}${pagePath}">`,
    `<link rel="alternate" hreflang="${otherLoc.code}" href="${origin}${otherPath}">`,
    `<link rel="alternate" hreflang="x-default" href="${origin}${loc.code === 'en' ? pagePath : otherPath}">`,
  ].join('\n');

  const homeHref = relHref(pagePath, loc.urlPath);
  const browseHref = relHref(pagePath, loc.browsePath);
  const guidesHref = relHref(pagePath, loc.guidesPath);
  const installHref = relHref(pagePath, loc.installPath);
  const reportHref = relHref(pagePath, loc.reportPath);
  const privacyHref = relHref(pagePath, loc.privacyPath);
  const switchHref = relHref(pagePath, otherPath);
  const cssHref = relHref(pagePath, 'assets/site.css');
  const logoHref = relHref(pagePath, 'assets/logo.svg');
  const pluginsJsonHref = relHref(pagePath, 'plugins.json');

  return `<!doctype html>
<html lang="${loc.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
${hreflangs}
<link rel="icon" href="${esc(logoHref)}" type="image/svg+xml">
<link rel="stylesheet" href="${esc(cssHref)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
${jsonLd ? `<script type="application/ld+json">${ldSafe(JSON.stringify(jsonLd))}</script>` : ''}
${renderThemeScript()}
</head>
<body>
<header class="site-header">
  <div class="wrap">
    <a class="brand-link" href="${esc(homeHref)}">
      <img src="${esc(logoHref)}" alt="AGY Market">
      <span>${esc(s.SITE_NAME)}</span>
    </a>
    <span class="grow"></span>
    <nav class="site-nav" aria-label="Primary">
      <a href="${esc(browseHref)}"${activeNav === 'browse' ? ' class="active"' : ''}>${esc(s.NAV_BROWSE)}</a>
      <a href="${esc(guidesHref)}"${activeNav === 'guides' ? ' class="active"' : ''}>${esc(s.NAV_GUIDES)}</a>
      <a href="${esc(installHref)}"${activeNav === 'install' ? ' class="active"' : ''}>${esc(s.NAV_INSTALL)}</a>
      <a href="${esc(reportHref)}"${activeNav === 'report' ? ' class="active"' : ''}>${esc(s.NAV_REPORT)}</a>
      <a href="https://github.com/Yawanaika/agy-market" rel="noopener">${esc(s.NAV_GITHUB)}</a>
      <a href="https://www.npmjs.com/package/agy-market" rel="noopener">${esc(s.NAV_NPM)}</a>
      <a class="nav-btn" href="${esc(switchHref)}" hreflang="${otherLoc.code}" rel="alternate">${esc(loc.switchLabel)}</a>
      <button id="theme-toggle" class="nav-btn" type="button" aria-label="${esc(s.THEME_TOGGLE)}" title="${esc(s.THEME_TOGGLE)}">🌙</button>
    </nav>
  </div>
</header>
<main class="wrap">
${bodyHtml}
</main>
<footer class="site-footer">
  <div class="wrap">
    <span>${esc(s.FOOTER_LICENSE)} · <a href="${esc(privacyHref)}">${esc(s.NAV_PRIVACY)}</a></span>
    <span><a href="${esc(pluginsJsonHref)}">${esc(s.FOOTER_DATA)}</a> · <a href="${esc(reportHref)}">${esc(s.NAV_REPORT)}</a></span>
  </div>
</footer>
${renderInteractiveScript(s.COPY, s.COPIED)}
${extraScript}
</body>
</html>
`;
}

function renderPluginAvatar(p, { large = false } = {}) {
  const initials = (p.displayName || p.name).replace(/^(?:agy|antigravity)[-_]/i, '').slice(0, 2).toUpperCase() || 'AG';
  const cls = `pavatar${large ? ' pavatar-lg' : ''}`;
  const icon = typeof p.icon === 'string' && /^https:\/\//i.test(p.icon.trim()) ? p.icon.trim() : '';
  if (!icon) {
    return `<div class="${cls}">${esc(initials)}</div>`;
  }
  return `<div class="${cls} has-img"><img src="${esc(icon)}" alt="${esc(p.displayName || p.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.parentElement.classList.remove('has-img');this.remove()"><span class="pavatar-fallback" aria-hidden="true">${esc(initials)}</span></div>`;
}

function renderPluginCard(p, loc, pagePath, categories) {
  const detailPath = `${loc.urlPath}p/${p.slug}/`;
  const href = relHref(pagePath, detailPath);
  const primaryCat = p.categories?.[0] ?? 'utility';
  const tags = [];
  if (p.components?.hasMcpApp) tags.push('<span class="badge badge-accent">MCP App</span>');
  if (p.components?.mcpServers?.length) tags.push('<span class="badge">MCP</span>');
  if (p.components?.skills?.length) tags.push(`<span class="badge">Skills ×${p.components.skills.length}</span>`);
  if (p.components?.hooks) tags.push('<span class="badge">Hooks</span>');
  if (p.capabilityRedLines?.length) {
    tags.push(`<span class="badge badge-warn">${loc.code === 'zh' ? '含高权限' : 'Privileged'}</span>`);
  }

  const metaBits = [];
  if (typeof p.stars === 'number') metaBits.push(`<span>★ ${num(p.stars)}</span>`);
  if (typeof p.downloads === 'number') metaBits.push(`<span>↓ ${num(p.downloads)}</span>`);
  if (p.version) metaBits.push(`<span>v${esc(p.version)}</span>`);
  metaBits.push(`<span class="pc">${esc(catName(categories, primaryCat, loc.code))}</span>`);

  const searchBlob = [
    p.name,
    p.displayName,
    p.owner,
    p.npm,
    ...(p.categories ?? []),
    ...(p.keywords ?? []),
    ...(p.capabilities ?? []),
    p.description?.zh,
    p.description?.en,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return `<li class="pcard" data-search="${esc(searchBlob)}" data-cats="${esc((p.categories ?? []).join(','))}" data-caps="${esc((p.capabilities ?? []).join(','))}" data-mcpapp="${p.components?.hasMcpApp ? '1' : '0'}">
  <div class="pcard-top">
    ${renderPluginAvatar(p)}
    <div>
      <a class="pname" href="${esc(href)}">${esc(p.displayName || p.name)}</a>
      <div class="powner">${esc(p.owner)}/${esc(p.name)}</div>
    </div>
  </div>
  <p>${esc(pickDesc(p, loc.code))}</p>
  <div class="tags">${tags.join('')}</div>
  <div class="pmeta">${metaBits.join('')}</div>
</li>`;
}

function renderHomeBody(loc, plugins, categories) {
  const s = loc.strings;
  const pagePath = loc.urlPath;
  const browseHref = relHref(pagePath, loc.browsePath);
  const installHref = relHref(pagePath, loc.installPath);

  const catCounts = Object.keys(categories)
    .map((id) => ({
      id,
      name: catName(categories, id, loc.code),
      count: plugins.filter((p) => (p.categories ?? []).includes(id)).length,
    }))
    .filter((c) => c.count > 0);

  const featured = plugins
    .filter((p) => p.name !== 'agy-market')
    .sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0) || (b.downloads ?? 0) - (a.downloads ?? 0))
    .slice(0, 12);

  const recent = [...plugins]
    .sort((a, b) => String(b.addedAt ?? '').localeCompare(String(a.addedAt ?? '')))
    .slice(0, 6);

  const features =
    loc.code === 'zh'
      ? [
          ['🔎', '中英智能找插件', '内置口语去噪、中文二元切词与同义词召回，直接说「远程服务器终端」或「多数据库 SQL」即可精准命中。'],
          ['✨', '猜你喜欢', '结合你已安装和收藏的插件分类与关键词，智能推荐尚未安装的互补工具，零额外配置。'],
          ['🛡️', '装前静态能力扫描', '自动静态检测 shell、network、fs-write、credentials、dynamic-code 与 hooks，并高亮高权限红线组合。'],
          ['⚡', '一键安装 / 更新 / 回滚', '支持目录、npm、GitHub 仓库、HTTPS 压缩包与本地软链安装；默认禁用构建脚本，更新失败自动回滚。'],
          ['🗂️', '分组、收藏与备注', '把已装插件归类进自定义分组、收藏待装清单，并写一行个人备注替代作者简介。'],
          ['☁️', '便携备份与云同步', '一键导出 JSON 并支持合并模式恢复；内置 HTTPS + 防内网 SSRF 的 WebDAV 与私有 GitHub Gist 同步。'],
          ['🩺', '冲突诊断与 AI 修复', '自动识别同名插件静默覆盖、MCP 服务名冲突、失效软链与缺失构建入口，一键生成 AI 修复提示词。'],
          ['🌐', '多线路加速容错', '支持中国大陆 GitHub 多线路 fallback 与自定义 HTTPS 代理，自动拒绝假 200 HTML 错误页。'],
        ]
      : [
          ['🔎', 'Bilingual Smart Search', 'Natural-language filler stripping, CJK bigrams, and synonym expansion find plugins even when you describe the job, not the name.'],
          ['✨', 'Recommended for You', 'Analyzes your installed and bookmarked plugins to suggest complementary tools without sending private data anywhere.'],
          ['🛡️', 'Static Capability Disclosure', 'Statically scans shell, network, fs-write, credentials, dynamic-code, and hooks — flagging high-privilege combinations before install.'],
          ['⚡', 'Safe Install & Atomic Rollback', 'Installs from catalog, npm, GitHub, HTTPS tarballs, or local paths with --ignore-scripts by default and automatic rollback on failure.'],
          ['🗂️', 'Groups, Bookmarks & Notes', 'Organize installed plugins into named groups, bookmark candidates for later, and attach personal notes right on each card.'],
          ['☁️', 'Portable Backup & Sync', 'Export/merge-restore JSON backups, or sync across machines via SSRF-protected HTTPS WebDAV or private GitHub Gists.'],
          ['🩺', 'Health & Conflict Diagnostics', 'Catches duplicate plugin names silently dropped by Antigravity, MCP collisions, missing builds, and orphans — plus an AI Repair Prompt.'],
          ['🌐', 'Multi-Mirror & Proxy Support', 'Optional CN multi-mirror fallback and custom HTTPS GitHub proxy while keeping authenticated requests direct to GitHub.'],
        ];

  const faqs =
    loc.code === 'zh'
      ? [
          ['怎么安装 AGY Market？', `执行上方 <code>npm install -g agy-market && agy-market install</code>，然后在 Antigravity 的 Customizations 页面启用 <b>AGY Market</b> 即可。详细步骤与排障见<a href="${esc(installHref)}">安装指南</a>。`],
          ['如何让我的插件出现在这个市场里？', '方式一：在你的 npm 包 <code>package.json</code> 中加入 <code>"agy-plugin"</code> 或 <code>"antigravity-plugin"</code> keyword，AGY Market 的实时发现会自动收录；方式二：向 <code>Yawanaika/agy-market</code> 提 PR 收录到精选目录，或托管自己的 <code>plugins.json</code> 目录源。'],
          ['安装第三方插件安全吗？', 'AGY Market 在安装前会展示静态能力扫描结果与高权限组合提示，默认开启 <code>--ignore-scripts</code> 阻止构建脚本自动执行，且 Agent 工具调用全部受 SHA-256 一次性确认挑战保护。'],
          ['会修改 ~/.gemini/config/config.json 吗？', '绝不会。所有插件包安装在 <code>~/.gemini/config/plugins/</code>，市场自身数据存在 <code>~/.gemini/antigravity/plugin_data/agy-market/</code>，启用与停用始终通过 Antigravity 官方 Customizations 页面完成。'],
        ]
      : [
          ['How do I install AGY Market?', `Run <code>npm install -g agy-market && agy-market install</code> above, then enable <b>AGY Market</b> in Antigravity Customizations. See the <a href="${esc(installHref)}">Install Guide</a> for local development and troubleshooting.`],
          ['How do I list my own Antigravity plugin?', 'Add <code>"agy-plugin"</code> or <code>"antigravity-plugin"</code> to your npm package keywords for automatic live discovery, submit a PR to <code>Yawanaika/agy-market</code> for curated inclusion, or host your own <code>plugins.json</code> catalog source.'],
          ['How does AGY Market keep plugin installs safe?', 'It performs pre-install static capability scanning, disables npm lifecycle scripts by default (<code>--ignore-scripts</code>), blocks tarball path traversal, and gates agent mutations behind one-time SHA-256 confirmation challenges.'],
          ['Does it modify ~/.gemini/config/config.json?', 'Never. Plugin bundles live in <code>~/.gemini/config/plugins/</code>, market state lives in <code>~/.gemini/antigravity/plugin_data/agy-market/</code>, and enabling/disabling plugins always happens via Antigravity Customizations.'],
        ];

  const installCmd = 'npm install -g agy-market && agy-market install';

  return `
<section class="hero">
  <div class="hero-badge">${esc(s.HERO_BADGE)} · <strong>${plugins.length}</strong> ${loc.code === 'zh' ? '款精选插件' : 'curated plugins'}</div>
  <h1>${esc(s.HERO_H1_PREFIX)} <em>${esc(s.HERO_H1_ACCENT)}</em></h1>
  <p class="hero-lead">${esc(s.HERO_LEAD)}</p>
  <div class="install-box">
    <code>${esc(installCmd)}</code>
    <button class="copy-btn" type="button" data-copy="${esc(installCmd)}">${esc(s.COPY)}</button>
  </div>
  <div class="hero-sub">${s.INSTALL_SUB}</div>
  <p class="hero-index-note">${s.INDEX_NOTE}</p>
  <nav class="cats" aria-label="${esc(s.HOME_CATS)}">
    ${catCounts.map((c) => `<a href="${esc(browseHref)}#${esc(c.id)}">${esc(c.name)}<small>${c.count}</small></a>`).join('')}
  </nav>
</section>

<section class="section" id="featured">
  <div class="section-head">
    <div>
      <h2>${esc(s.HOME_POPULAR)}</h2>
      <p class="lead">${esc(s.HOME_POPULAR_LEAD)}</p>
    </div>
    <a href="${esc(browseHref)}">${esc(s.HOME_ALL.replace('{N}', String(plugins.length)))}</a>
  </div>
  <ul class="pgrid">
    ${featured.map((p) => renderPluginCard(p, loc, pagePath, categories)).join('\n')}
  </ul>
</section>

<section class="section" id="recent">
  <div class="section-head">
    <div>
      <h2>${esc(s.HOME_NEW)}</h2>
      <p class="lead">${esc(s.HOME_NEW_LEAD)}</p>
    </div>
  </div>
  <ul class="pgrid">
    ${recent.map((p) => renderPluginCard(p, loc, pagePath, categories)).join('\n')}
  </ul>
</section>

<section class="section" id="features">
  <h2>${esc(s.HOME_FEATURES)}</h2>
  <p class="lead">${esc(s.HOME_FEATURES_LEAD)}</p>
  <div class="fgrid">
    ${features.map(([ic, h, desc]) => `<div class="fcard"><div class="fic">${ic}</div><h3>${esc(h)}</h3><p>${esc(desc)}</p></div>`).join('\n')}
  </div>
</section>

<section class="section" id="faq">
  <h2 style="text-align:center">${esc(s.HOME_FAQ)}</h2>
  <div class="faq-list">
    ${faqs.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${a}</p></details>`).join('\n')}
  </div>
</section>
`;
}

function renderBrowseBody(loc, plugins, categories) {
  const s = loc.strings;
  const pagePath = loc.browsePath;

  const grouped = Object.keys(categories)
    .map((id) => ({
      id,
      name: catName(categories, id, loc.code),
      items: plugins.filter((p) => (p.categories ?? []).includes(id)),
    }))
    .filter((g) => g.items.length > 0);

  const capOptions = Object.entries(CAP_LABELS)
    .map(([k, v]) => `<option value="${esc(k)}">${esc(v[loc.code])}</option>`)
    .join('');

  const bodyHtml = `
<section style="padding: 2rem 0 0.5rem;">
  <h1 style="font-size:clamp(1.7rem,4vw,2.4rem);font-weight:850;letter-spacing:-.025em;">${esc(s.BROWSE_H1)}</h1>
  <p class="lead">${s.BROWSE_LEAD}</p>

  <nav class="cats" style="justify-content:flex-start;margin:1rem 0;">
    ${grouped.map((g) => `<a href="#${esc(g.id)}">${esc(g.name)}<small>${g.items.length}</small></a>`).join('')}
  </nav>

  <div class="filter-bar">
    <input id="browse-q" class="filter-input" type="search" placeholder="${esc(s.FILTER_PH)}" autocomplete="off">
    <select id="browse-cap" class="filter-select" aria-label="${esc(s.FILTER_ALL_CAPS)}">
      <option value="">${esc(s.FILTER_ALL_CAPS)}</option>
      ${capOptions}
    </select>
    <button id="browse-mcpapp" class="chip" type="button">${esc(s.FILTER_MCP_APP)}</button>
  </div>
  <div id="browse-count" class="filter-meta">${esc(s.FILTER_COUNT.replace('{SHOWN}', String(plugins.length)).replace('{TOTAL}', String(plugins.length)))}</div>
  <div id="browse-empty" class="detail-box" hidden style="text-align:center;color:var(--ink2);">${esc(s.EMPTY_FILTER)}</div>
</section>

${grouped
  .map(
    (g) => `<section class="section browse-cat" id="${esc(g.id)}">
  <div class="section-head">
    <h2>${esc(g.name)} <small style="color:var(--ink3);font-size:.85rem;font-weight:500;">(${g.items.length})</small></h2>
  </div>
  <ul class="pgrid">
    ${g.items.map((p) => renderPluginCard(p, loc, pagePath, categories)).join('\n')}
  </ul>
</section>`,
  )
  .join('\n')}
`;

  const extraScript = `<script>
(() => {
  const qEl = document.getElementById('browse-q');
  const capEl = document.getElementById('browse-cap');
  const appBtn = document.getElementById('browse-mcpapp');
  const countEl = document.getElementById('browse-count');
  const emptyEl = document.getElementById('browse-empty');
  const cats = [...document.querySelectorAll('section.browse-cat')].map((el) => ({
    el,
    cards: [...el.querySelectorAll('li.pcard')],
  }));
  let onlyApp = false;
  const tpl = ${JSON.stringify(s.FILTER_COUNT)};
  const totalUnique = ${plugins.length};

  const apply = () => {
    const q = (qEl.value || '').trim().toLowerCase();
    const cap = capEl.value || '';
    const seen = new Set();
    for (const { el, cards } of cats) {
      let visibleInCat = 0;
      for (const card of cards) {
        const blob = card.dataset.search || '';
        const caps = (card.dataset.caps || '').split(',');
        const isApp = card.dataset.mcpapp === '1';
        const hit = (!q || blob.includes(q)) && (!cap || caps.includes(cap)) && (!onlyApp || isApp);
        card.hidden = !hit;
        if (hit) {
          visibleInCat += 1;
          const link = card.querySelector('a.pname');
          if (link) seen.add(link.getAttribute('href'));
        }
      }
      el.hidden = visibleInCat === 0;
    }
    countEl.textContent = tpl.replace('{SHOWN}', String(seen.size)).replace('{TOTAL}', String(totalUnique));
    emptyEl.hidden = seen.size > 0;
  };

  qEl.addEventListener('input', apply);
  capEl.addEventListener('change', apply);
  appBtn.addEventListener('click', () => {
    onlyApp = !onlyApp;
    appBtn.classList.toggle('active', onlyApp);
    apply();
  });
})();
</script>`;

  return { bodyHtml, extraScript };
}

function decodeBasicEntities(input) {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&middot;/g, '·')
    .replace(/&nbsp;/g, ' ');
}

function cleanMdLineHtml(raw) {
  let out = String(raw ?? '');
  out = out.replace(/\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)/g, '');
  out = out.replace(/!\[[^\]]*\]\([^)]+\)/g, '');
  out = out.replace(/<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
    const cleanLabel = String(label).replace(/<[^>]+>/g, '').trim();
    return cleanLabel ? `[${cleanLabel}](${href})` : '';
  });
  out = out.replace(/<br\s*\/?>/gi, ' · ');
  out = out.replace(/<[^>]+>/g, '');
  return decodeBasicEntities(out).trim();
}

function splitMdTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let cur = '';
  let escaped = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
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

function isMdTableSep(line) {
  const t = line.trim();
  if (!t.includes('|') && !t.includes('-')) return false;
  const cells = splitMdTableRow(t);
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function isPureMdBadgeOrHtml(trimmed) {
  if (!trimmed) return true;
  if (/^<\/?(?:div|p|section|header|footer|center|picture|source|img|br|hr|details|summary|table|thead|tbody|tr|td|th|a)\b[^>]*>$/i.test(trimmed)) {
    return true;
  }
  const rest = trimmed
    .replace(/\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .trim();
  return rest === '';
}

export function renderSafeMarkdownHtml(markdown, maxLines = 240, githubSlug = null) {
  if (!markdown || typeof markdown !== 'string') return '';
  const cleaned = markdown.replace(/<!--[\s\S]*?-->/g, '');
  const lines = cleaned.split(/\r?\n/).slice(0, maxLines);

  const inline = (txt) => {
    const tokenRe = /(`[^`]+`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*\n]+)\*)/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = tokenRe.exec(txt)) !== null) {
      if (m.index > last) out += esc(txt.slice(last, m.index));
      const full = m[0];
      if (full.startsWith('`') && full.endsWith('`')) {
        out += `<code>${esc(full.slice(1, -1))}</code>`;
      } else if (m[2] !== undefined && m[3] !== undefined) {
        const label = m[2].replace(/!\[[^\]]*\]\([^)]+\)/g, '').trim();
        const rawHref = m[3].trim();
        let href = null;
        if (/^https?:\/\//i.test(rawHref)) {
          href = rawHref;
        } else if (
          githubSlug &&
          rawHref &&
          !rawHref.startsWith('#') &&
          !rawHref.startsWith('//') &&
          !/^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(rawHref) &&
          !rawHref.includes('..')
        ) {
          const cleanRel = rawHref.replace(/^\.\//, '').replace(/^\/+/, '');
          if (cleanRel) href = `https://github.com/${githubSlug}/blob/HEAD/${cleanRel}`;
        }
        if (href && !/^https?:\/\//i.test(href)) {
          href = null;
        }
        if (label) {
          out += href
            ? `<a href="${esc(href)}" rel="noopener" target="_blank">${esc(label)}</a>`
            : esc(label);
        }
      } else if (m[4] !== undefined) {
        out += `<strong>${esc(m[4])}</strong>`;
      } else if (m[5] !== undefined) {
        out += `<del>${esc(m[5])}</del>`;
      } else if (m[6] !== undefined) {
        out += `<em>${esc(m[6])}</em>`;
      }
      last = m.index + full.length;
    }
    if (last < txt.length) out += esc(txt.slice(last));
    return out;
  };

  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const loopStart = i;
    const trimmed = lines[i].trim();
    if (isPureMdBadgeOrHtml(trimmed)) {
      i += 1;
      continue;
    }
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      blocks.push('<hr>');
      i += 1;
      continue;
    }
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(`<pre><code>${esc(codeLines.join('\n'))}</code></pre>`);
      continue;
    }
    const hm = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (hm) {
      const lvl = Math.min(4, hm[1].length + 1);
      const text = cleanMdLineHtml(hm[2].replace(/\s+#+\s*$/, ''));
      if (text) blocks.push(`<h${lvl}>${inline(text)}</h${lvl}>`);
      i += 1;
      continue;
    }
    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isMdTableSep(lines[i + 1])) {
      const headers = splitMdTableRow(trimmed).map(cleanMdLineHtml);
      const seps = splitMdTableRow(lines[i + 1]);
      const aligns = seps.map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'));
      i += 2;
      const rows = [];
      while (i < lines.length) {
        const rTrim = lines[i].trim();
        if (!rTrim || !rTrim.includes('|') || isPureMdBadgeOrHtml(rTrim)) break;
        rows.push(splitMdTableRow(rTrim).map(cleanMdLineHtml));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h, ci) => `<th style="text-align:${aligns[ci] || 'left'}">${inline(h)}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows.map((r) => `<tr>${headers.map((_, ci) => `<td style="text-align:${aligns[ci] || 'left'}">${inline(r[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`;
      blocks.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }
    // Blockquote
    if (trimmed.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        const stripped = cleanMdLineHtml(lines[i].trim().replace(/^>\s?/, ''));
        if (stripped) qLines.push(stripped);
        i += 1;
      }
      if (qLines.length > 0) {
        blocks.push(`<blockquote>${qLines.map((ql) => `<p>${inline(ql)}</p>`).join('')}</blockquote>`);
      }
      continue;
    }
    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const raw = lines[i].trim().replace(/^[-*+]\s+/, '').replace(/^\[([ xX])\]\s+/, (_, chk) => (chk.toLowerCase() === 'x' ? '☑ ' : '☐ '));
        const clean = cleanMdLineHtml(raw);
        if (clean) items.push(clean);
        i += 1;
      }
      if (items.length > 0) blocks.push(`<ul>${items.map((it) => `<li>${inline(it)}</li>`).join('')}</ul>`);
      continue;
    }
    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const clean = cleanMdLineHtml(lines[i].trim().replace(/^\d+\.\s+/, ''));
        if (clean) items.push(clean);
        i += 1;
      }
      if (items.length > 0) blocks.push(`<ol>${items.map((it) => `<li>${inline(it)}</li>`).join('')}</ol>`);
      continue;
    }
    const pLines = [];
    while (i < lines.length) {
      const curTrim = lines[i].trim();
      if (
        isPureMdBadgeOrHtml(curTrim) ||
        /^(?:[-*_]\s*){3,}$/.test(curTrim) ||
        /^#{1,6}\s+\S/.test(curTrim) ||
        curTrim.startsWith('```') ||
        curTrim.startsWith('~~~') ||
        curTrim.startsWith('>') ||
        /^[-*+]\s+/.test(curTrim) ||
        /^\d+\.\s+/.test(curTrim) ||
        (curTrim.includes('|') && i + 1 < lines.length && isMdTableSep(lines[i + 1]))
      ) {
        break;
      }
      const stripped = cleanMdLineHtml(lines[i]);
      if (stripped) pLines.push(stripped);
      i += 1;
    }
    if (pLines.length > 0) {
      blocks.push(`<p>${inline(pLines.join(' '))}</p>`);
    } else if (i === loopStart) {
      const fallback = cleanMdLineHtml(lines[i]);
      if (fallback) blocks.push(`<p>${inline(fallback)}</p>`);
      i += 1;
    }
  }
  return blocks.join('\n');
}

function renderPluginDetailBody(p, loc, plugins, categories, readmesByName = {}) {
  const s = loc.strings;
  const pagePath = `${loc.urlPath}p/${p.slug}/`;
  const homeHref = relHref(pagePath, loc.urlPath);
  const browseHref = relHref(pagePath, loc.browsePath);

  const promptText = s.P_INSTALL_PROMPT.replace('{NAME}', p.name);
  const cliCmd = p.npm
    ? `npx -y ${p.npm} install`
    : p.github
      ? `# Install inside AGY Market -> Direct Install -> GitHub: ${p.github}`
      : `# Install inside AGY Market: ${p.name}`;

  const caps = p.capabilities ?? [];
  const capBadges =
    caps.length === 0
      ? `<span class="badge badge-ok">${loc.code === 'zh' ? '未检测到高权限能力' : 'No elevated capabilities detected'}</span>`
      : caps
          .map((c) => {
            const meta = CAP_LABELS[c];
            const label = meta ? meta[loc.code] : c;
            return `<span class="badge ${meta?.warn ? 'badge-warn' : 'badge-accent'}">${esc(label)}</span>`;
          })
          .join('');

  const componentsList = [];
  if (p.components?.hasMcpApp) componentsList.push('MCP App Interactive UI (SEP-1865)');
  if (p.components?.mcpServers?.length) componentsList.push(`MCP Servers: ${p.components.mcpServers.join(', ')}`);
  if (p.components?.skills?.length) componentsList.push(`Skills: ${p.components.skills.join(', ')}`);
  if (p.components?.rules?.length) componentsList.push(`Rules: ${p.components.rules.join(', ')}`);
  if (p.components?.hooks) componentsList.push('Lifecycle Hooks (hooks.json)');

  const related = plugins
    .filter((other) => other.slug !== p.slug && other.categories?.some((c) => p.categories?.includes(c)))
    .slice(0, 3);

  return `
<div class="crumb">
  <a href="${esc(homeHref)}">${esc(s.CRUMB_HOME)}</a> /
  <a href="${esc(browseHref)}">${esc(s.CRUMB_BROWSE)}</a> /
  <span>${esc(p.displayName || p.name)}</span>
</div>

<div class="detail-grid">
  <div class="detail-main">
    <div class="pcard-top" style="margin-bottom:.75rem;">
      ${renderPluginAvatar(p, { large: true })}
      <div>
        <h1>${esc(p.displayName || p.name)}</h1>
        <div class="powner">${esc(p.owner)}/${esc(p.name)}${p.version ? ` · v${esc(p.version)}` : ''}</div>
      </div>
    </div>

    <p style="font-size:1rem;color:var(--ink2);">${esc(pickDesc(p, loc.code))}</p>

    <div class="tags" style="margin-top:.8rem;">
      ${(p.categories ?? []).map((c) => `<a class="badge badge-accent" href="${esc(browseHref)}#${esc(c)}">${esc(catName(categories, c, loc.code))}</a>`).join('')}
      ${(p.keywords ?? []).slice(0, 8).map((k) => `<span class="badge">${esc(k)}</span>`).join('')}
    </div>

    <div class="detail-box">
      <h2>${esc(s.P_INSTALL)}</h2>
      <h3>1. ${esc(s.P_INSTALL_MARKET)}</h3>
      <p class="lead">${s.P_INSTALL_MARKET_DESC.replace('{NAME}', esc(p.name))}</p>
      <p style="font-size:.86rem;color:var(--ink2);margin-top:.6rem;">${esc(s.P_INSTALL_PROMPT_LABEL)}</p>
      <div class="install-box" style="margin-top:.4rem;width:100%;justify-content:space-between;">
        <code>${esc(promptText)}</code>
        <button class="copy-btn" type="button" data-copy="${esc(promptText)}">${esc(s.COPY)}</button>
      </div>

      <h3>2. ${esc(s.P_INSTALL_CLI)}</h3>
      <div class="install-box" style="margin-top:.4rem;width:100%;justify-content:space-between;">
        <code>${esc(cliCmd)}</code>
        <button class="copy-btn" type="button" data-copy="${esc(cliCmd)}">${esc(s.COPY)}</button>
      </div>

      <div class="callout-warn">${s.P_SECURITY_NOTE}</div>
    </div>

    <div class="detail-box">
      <h2>${esc(s.P_CAPABILITIES)}</h2>
      <div class="tags">${capBadges}</div>
      ${
        p.capabilityRedLines?.length
          ? `<div class="callout-warn"><strong>${esc(s.P_REDLINES)}:</strong><br>${p.capabilityRedLines.map(esc).join('<br>')}</div>`
          : ''
      }
    </div>

    ${
      componentsList.length > 0
        ? `<div class="detail-box">
      <h2>${esc(s.P_COMPONENTS)}</h2>
      <ul style="margin:.4rem 0 0 1.2rem;color:var(--ink2);font-size:.9rem;">
        ${componentsList.map((item) => `<li>${esc(item)}</li>`).join('')}
      </ul>
    </div>`
        : ''
    }

    ${(() => {
      const rEntry = readmesByName[p.name] ?? readmesByName[p.name.toLowerCase()];
      const shots = [...new Set([...(p.screenshots ?? []), ...(rEntry?.screenshots ?? [])])].slice(0, 6);
      if (shots.length === 0) return '';
      const heading = loc.code === 'zh' ? '界面截图' : 'Screenshots';
      return `<div class="detail-box">
      <h2>${esc(heading)}</h2>
      <div class="shot-grid">
        ${shots.map((url, idx) => `<a class="shot-card" href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="${esc(p.displayName || p.name)} screenshot ${idx + 1}" loading="lazy"></a>`).join('')}
      </div>
    </div>`;
    })()}

    ${(() => {
      const rEntry = readmesByName[p.name] ?? readmesByName[p.name.toLowerCase()];
      const md = rEntry ? (loc.code === 'zh' ? rEntry.zh || rEntry.en : rEntry.en || rEntry.zh) : '';
      if (!md) return '';
      return `<div class="detail-box web-readme">
      <h2>README</h2>
      <div class="prose" style="margin-top:.6rem;">${renderSafeMarkdownHtml(md, 240, p.github)}</div>
    </div>`;
    })()}

    ${renderWebCommentsSection({ slug: p.slug, displayName: p.displayName || p.name, loc })}
  </div>

  <aside>
    <div class="detail-box" style="margin-top:0;">
      <h2>${esc(s.P_DETAILS)}</h2>
      <dl class="kv-list">
        <dt>${esc(s.P_OWNER)}</dt><dd>${esc(p.owner)}</dd>
        ${p.version ? `<dt>${esc(s.P_VERSION)}</dt><dd>v${esc(p.version)}</dd>` : ''}
        ${typeof p.stars === 'number' ? `<dt>${esc(s.P_STARS)}</dt><dd>★ ${num(p.stars)}</dd>` : ''}
        ${typeof p.downloads === 'number' ? `<dt>${esc(s.P_DOWNLOADS)}</dt><dd>${num(p.downloads)}</dd>` : ''}
        ${p.addedAt ? `<dt>${esc(s.P_ADDED)}</dt><dd>${esc(p.addedAt)}</dd>` : ''}
        <dt>${esc(s.P_SOURCE)}</dt><dd>${esc(p.source?.label?.[loc.code] ?? 'Curated')}</dd>
      </dl>

      <h3 style="margin-top:1.1rem;">${esc(s.P_LINKS)}</h3>
      <div style="display:flex;flex-direction:column;gap:.45rem;font-size:.88rem;margin-top:.4rem;">
        ${p.url && /^https?:\/\//i.test(p.url) ? `<a href="${esc(p.url)}" rel="noopener">${esc(s.P_GH)}</a>` : ''}
        ${p.npm ? `<a href="https://www.npmjs.com/package/${esc(p.npm)}" rel="noopener">${esc(s.P_NPM)}</a>` : ''}
      </div>
    </div>
  </aside>
</div>

${
  related.length > 0
    ? `<section class="section">
  <h2>${esc(s.P_RELATED)}</h2>
  <ul class="pgrid" style="margin-top:.8rem;">
    ${related.map((other) => renderPluginCard(other, loc, pagePath, categories)).join('\n')}
  </ul>
</section>`
    : ''
}
`;
}

function renderInstallBody(loc) {
  if (loc.code === 'zh') {
    return `<article class="prose">
  <h1>安装与使用指南</h1>
  <p class="lead">一分钟将 AGY Market 装进 Google Antigravity，并了解如何管理目录源、开发调试和排查常见启动问题。</p>

  <h2>1. 通过 npm 安装（推荐）</h2>
  <pre><code>npm install -g agy-market
agy-market install</code></pre>
  <p>安装命令会将插件包复制到 <code>~/.gemini/config/plugins/agy-market</code>（数据持久化目录位于 <code>~/.gemini/antigravity/plugin_data/agy-market</code>）。</p>

  <h2>2. 本地源码软链接开发</h2>
  <pre><code>git clone https://github.com/Yawanaika/agy-market.git
cd agy-market
npm install
npm run build
node bin/cli.mjs install --link</code></pre>

  <h2>3. 启用与打开可视化市场</h2>
  <ul>
    <li>打开 Antigravity 的 <strong>Customizations</strong> 页面，确认 <strong>AGY Market</strong> 已开启。</li>
    <li>在左侧边栏或辅助面板的 <code>+</code> 菜单中选择 <strong>AGY Market</strong> 即可打开交互式控制台。</li>
    <li>也可以直接在对话中说：「打开 AGY Market」或「帮我找一个数据库插件」。</li>
  </ul>

  <h2>4. 预览或托管 Web 展示端</h2>
  <pre><code>npm run build:site
npm run serve:site   # 或 agy-market web --port 4173</code></pre>
  <p>生成的 <code>docs/</code> 目录包含完整双语静态站和 <code>plugins.json</code>，可直接部署到 GitHub Pages 或 Cloudflare Pages。</p>

  <h2>5. 常见问题排查</h2>
  <ul>
    <li><strong>MCP 服务启动报 <code>initialize: EOF</code></strong>：确认已执行 <code>npm run build</code> 且插件入口支持软链接真实路径解析（<code>agy-market</code> 已内置 <code>fs.realpathSync</code> 保护）。</li>
    <li><strong>插件装好但未出现</strong>：在 AGY Market 的「诊断」页检查是否存在同名 <code>plugin.json</code> 冲突（Antigravity 会静默丢弃后发现的同名插件）。</li>
  </ul>
</article>`;
  }

  return `<article class="prose">
  <h1>Install & Troubleshooting Guide</h1>
  <p class="lead">Get AGY Market running in Google Antigravity in under a minute, host your own catalog, and fix common plugin issues.</p>

  <h2>1. Install via npm (Recommended)</h2>
  <pre><code>npm install -g agy-market
agy-market install</code></pre>
  <p>This copies the plugin bundle to <code>~/.gemini/config/plugins/agy-market</code> while keeping persistent state in <code>~/.gemini/antigravity/plugin_data/agy-market</code>.</p>

  <h2>2. Local Source Symlink Mode (Development)</h2>
  <pre><code>git clone https://github.com/Yawanaika/agy-market.git
cd agy-market
npm install
npm run build
node bin/cli.mjs install --link</code></pre>

  <h2>3. Enable & Launch the Console</h2>
  <ul>
    <li>Open Antigravity <strong>Customizations</strong> and ensure <strong>AGY Market</strong> is enabled.</li>
    <li>Open <strong>AGY Market</strong> from the left sidebar or the side-pane <code>+</code> menu.</li>
    <li>Or ask your agent directly: “Open AGY Market” or “Find an Antigravity plugin for SSH terminals”.</li>
  </ul>

  <h2>4. Build & Preview the Web Storefront</h2>
  <pre><code>npm run build:site
npm run serve:site   # or: agy-market web --port 4173</code></pre>
  <p>The generated <code>docs/</code> folder is a zero-dependency static site plus <code>plugins.json</code> ready for GitHub Pages or Cloudflare Pages.</p>

  <h2>5. Troubleshooting</h2>
  <ul>
    <li><strong>MCP server fails with <code>initialize: EOF</code></strong>: Ensure <code>npm run build</code> ran and symlinked entrypoints resolve via <code>fs.realpathSync</code> (already handled in <code>agy-market</code>).</li>
    <li><strong>Plugin not showing up</strong>: Run <strong>Diagnostics</strong> in AGY Market to catch duplicate <code>plugin.json</code> names (silently dropped by Antigravity) or missing build artifacts.</li>
  </ul>
</article>`;
}

function renderReportBody(loc, plugins, categories) {
  const total = plugins.length || 1;
  const catRows = Object.keys(categories)
    .map((id) => ({
      id,
      name: catName(categories, id, loc.code),
      count: plugins.filter((p) => (p.categories ?? []).includes(id)).length,
    }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);

  const capRows = Object.entries(CAP_LABELS)
    .map(([cap, meta]) => ({
      cap,
      label: meta[loc.code],
      count: plugins.filter((p) => (p.capabilities ?? []).includes(cap)).length,
    }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);

  const withMcp = plugins.filter((p) => (p.components?.mcpServers?.length ?? 0) > 0).length;
  const withApp = plugins.filter((p) => p.components?.hasMcpApp).length;
  const withSkills = plugins.filter((p) => (p.components?.skills?.length ?? 0) > 0).length;
  const withHooks = plugins.filter((p) => p.components?.hooks).length;

  const isZh = loc.code === 'zh';

  return `<article class="prose">
  <h1>${isZh ? 'Antigravity 插件生态报告' : 'Antigravity Plugin Ecosystem Report'}</h1>
  <p class="lead">${
    isZh
      ? `基于当前目录中 ${plugins.length} 款精选社区插件自动生成的结构与安全能力统计。`
      : `Automatically generated breakdown of categories, bundled components, and static capability disclosures across ${plugins.length} curated plugins.`
  }</p>

  <h2>${isZh ? '组件形态分布' : 'Component Adoption'}</h2>
  <table>
    <thead><tr><th>${isZh ? '组件类型' : 'Component'}</th><th class="num">${isZh ? '数量' : 'Plugins'}</th><th class="num">${isZh ? '占比' : 'Share'}</th></tr></thead>
    <tbody>
      <tr><td>MCP Server (<code>mcp_config.json</code>)</td><td class="num">${withMcp}</td><td class="num">${Math.round((withMcp / total) * 100)}%</td></tr>
      <tr><td>Interactive MCP App (SEP-1865 UI)</td><td class="num">${withApp}</td><td class="num">${Math.round((withApp / total) * 100)}%</td></tr>
      <tr><td>Agent Skills (<code>skills/*/SKILL.md</code>)</td><td class="num">${withSkills}</td><td class="num">${Math.round((withSkills / total) * 100)}%</td></tr>
      <tr><td>Lifecycle Hooks (<code>hooks.json</code>)</td><td class="num">${withHooks}</td><td class="num">${Math.round((withHooks / total) * 100)}%</td></tr>
    </tbody>
  </table>

  <h2>${isZh ? '分类统计' : 'Categories'}</h2>
  <table>
    <thead><tr><th>${isZh ? '分类' : 'Category'}</th><th class="num">${isZh ? '插件数' : 'Count'}</th><th>${isZh ? '分布' : 'Distribution'}</th></tr></thead>
    <tbody>
      ${catRows
        .map(
          (r) => `<tr><td>${esc(r.name)}</td><td class="num">${r.count}</td><td><div class="bar-track"><div class="bar-fill" style="width:${Math.max(8, Math.round((r.count / total) * 100))}%"></div></div></td></tr>`,
        )
        .join('')}
    </tbody>
  </table>

  <h2>${isZh ? '静态能力披露分布' : 'Static Capability Breakdown'}</h2>
  <table>
    <thead><tr><th>${isZh ? '能力标签' : 'Capability'}</th><th class="num">${isZh ? '插件数' : 'Count'}</th><th>${isZh ? '占比' : 'Share'}</th></tr></thead>
    <tbody>
      ${capRows
        .map(
          (r) => `<tr><td>${esc(r.label)} (<code>${esc(r.cap)}</code>)</td><td class="num">${r.count}</td><td>${Math.round((r.count / total) * 100)}%</td></tr>`,
        )
        .join('')}
    </tbody>
  </table>
</article>`;
}

function renderPrivacyBody(loc) {
  if (loc.code === 'zh') {
    return `<article class="prose">
  <h1>隐私与安全说明</h1>
  <p class="lead">AGY Market 默认零遥测、零追踪，所有本地状态只保存在你的设备中。</p>
  <h2>本地数据存放位置</h2>
  <ul>
    <li>插件目录：<code>~/.gemini/config/plugins/</code></li>
    <li>市场数据（收藏、分组、备注、自定义目录源与脱敏审计日志）：<code>~/.gemini/antigravity/plugin_data/agy-market/</code>（文件权限 <code>0600</code>）。</li>
  </ul>
  <h2>安全边界</h2>
  <ul>
    <li><strong>永不手改 config.json</strong>：绝不直接写入 <code>~/.gemini/config/config.json</code>。</li>
    <li><strong>构建脚本默认禁用</strong>：通过 npm 安装插件依赖时默认附加 <code>--ignore-scripts</code>。</li>
    <li><strong>AI 写入二次确认</strong>：通过 MCP 工具执行安装、更新、卸载、恢复与清理时，强制校验一次性 SHA-256 <code>challengeId</code>。</li>
    <li><strong>云同步防护</strong>：WebDAV 仅允许 HTTPS 且解析 DNS 拒绝内网/回环 IP（防 SSRF），密码不落盘浏览器；GitHub Gist 鉴权请求始终直连 <code>api.github.com</code>，绝不经过第三方加速代理。</li>
    <li><strong>日志脱敏</strong>：导出的诊断日志会自动打码用户 Home 路径、GitHub/npm Token 与 Bearer 凭据。</li>
  </ul>
</article>`;
  }

  return `<article class="prose">
  <h1>Privacy & Security</h1>
  <p class="lead">AGY Market collects zero telemetry and keeps all user state strictly on your local machine.</p>
  <h2>Where Data Lives</h2>
  <ul>
    <li>Installed plugins: <code>~/.gemini/config/plugins/</code></li>
    <li>Market state (favorites, groups, notes, custom catalogs, and redacted audit log): <code>~/.gemini/antigravity/plugin_data/agy-market/</code> (mode <code>0600</code>).</li>
  </ul>
  <h2>Security Boundaries</h2>
  <ul>
    <li><strong>Never edits config.json</strong>: AGY Market never mutates <code>~/.gemini/config/config.json</code>.</li>
    <li><strong>Lifecycle scripts off by default</strong>: npm dependency installation runs with <code>--ignore-scripts</code> unless explicitly opted in.</li>
    <li><strong>One-time confirmation guard</strong>: Agent-driven install, update, uninstall, restore, and cleanup actions require a single-use SHA-256 bound <code>challengeId</code>.</li>
    <li><strong>Safe cloud sync</strong>: WebDAV enforces HTTPS and blocks private/loopback DNS resolutions (SSRF defense), never storing passwords in browser storage. Authenticated GitHub Gist requests always connect directly to <code>api.github.com</code>.</li>
    <li><strong>Redacted exports</strong>: Diagnostic log exports automatically scrub home paths, GitHub/npm tokens, and Bearer credentials.</li>
  </ul>
</article>`;
}

export async function buildSite(opts = {}) {
  const outDir = path.resolve(opts.outDir ?? path.join(ROOT, 'docs'));
  const origin = (opts.origin ?? process.env['AGY_SITE_ORIGIN'] ?? 'https://yawanaika.github.io/agy-market').replace(/\/+$/, '');

  const builtinModulePath = path.join(ROOT, 'dist', 'catalog', 'builtin.js');
  if (!fs.existsSync(builtinModulePath)) {
    throw new Error('dist/catalog/builtin.js not found — run `npm run build:server` first.');
  }
  const { BUILTIN_CATALOG, BUILTIN_CATEGORIES } = await import(pathToFileURL(builtinModulePath).href);

  // Merge optional snapshot file if present
  const merged = new Map();
  const categories = { ...BUILTIN_CATEGORIES };
  for (const p of BUILTIN_CATALOG) {
    merged.set(p.name.toLowerCase(), { ...p, slug: slugOf(p) });
  }
  const snapshotFile = path.join(ROOT, 'data', 'catalog-snapshot.json');
  if (fs.existsSync(snapshotFile)) {
    try {
      const snap = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
      if (snap.categories && typeof snap.categories === 'object') {
        Object.assign(categories, snap.categories);
      }
      if (Array.isArray(snap.plugins)) {
        for (const p of snap.plugins) {
          if (!p?.name) continue;
          merged.set(String(p.name).toLowerCase(), { ...p, slug: slugOf(p) });
        }
      }
    } catch {
      // ignore malformed optional snapshot
    }
  }

  const plugins = [...merged.values()];

  // Load optional readmes-snapshot.json (+ local README for agy-market itself)
  const readmesByName = {};
  const readmesSnapFile = path.join(ROOT, 'data', 'readmes-snapshot.json');
  if (fs.existsSync(readmesSnapFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(readmesSnapFile, 'utf8'));
      if (parsed?.readmes && typeof parsed.readmes === 'object') {
        Object.assign(readmesByName, parsed.readmes);
      }
    } catch {
      // ignore malformed readmes snapshot
    }
  }
  const localReadmeEn = path.join(ROOT, 'README.md');
  const localReadmeZh = path.join(ROOT, 'README.zh.md');
  if (!readmesByName['agy-market'] && (fs.existsSync(localReadmeEn) || fs.existsSync(localReadmeZh))) {
    readmesByName['agy-market'] = {
      ...(fs.existsSync(localReadmeZh) ? { zh: fs.readFileSync(localReadmeZh, 'utf8').slice(0, 24_000) } : {}),
      ...(fs.existsSync(localReadmeEn) ? { en: fs.readFileSync(localReadmeEn, 'utf8').slice(0, 24_000) } : {}),
      screenshots: [],
    };
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });

  // Copy static assets
  fs.copyFileSync(path.join(ROOT, 'assets', 'logo.svg'), path.join(outDir, 'assets', 'logo.svg'));
  fs.copyFileSync(path.join(ROOT, 'site', 'assets', 'wordmark.svg'), path.join(outDir, 'assets', 'wordmark.svg'));
  fs.copyFileSync(path.join(ROOT, 'site', 'assets', 'site.css'), path.join(outDir, 'assets', 'site.css'));
  fs.copyFileSync(path.join(ROOT, 'site', 'robots.txt'), path.join(outDir, 'robots.txt'));

  // Emit machine-readable catalog + optional readmes/updates JSON
  const catalogJson = {
    schema: 'agy-market/catalog/v1',
    generatedAt: new Date().toISOString(),
    count: plugins.length,
    categories,
    plugins: plugins.map(({ slug: _slug, ...rest }) => rest),
  };
  fs.writeFileSync(path.join(outDir, 'plugins.json'), JSON.stringify(catalogJson, null, 2));
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(catalogJson, null, 2));
  if (Object.keys(readmesByName).length > 0) {
    fs.writeFileSync(
      path.join(outDir, 'readmes.json'),
      JSON.stringify({ generatedAt: new Date().toISOString(), readmes: readmesByName }, null, 2),
    );
  }
  const updatesSnapFile = path.join(ROOT, 'data', 'updates-snapshot.json');
  if (fs.existsSync(updatesSnapFile)) {
    fs.copyFileSync(updatesSnapFile, path.join(outDir, 'updates.json'));
  }

  const sitemapUrls = [];
  const writePage = (urlPath, html) => {
    const clean = urlPath.replace(/^\/+|\/+$/g, '');
    const targetDir = clean === '' ? outDir : path.join(outDir, clean);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'index.html'), html, 'utf8');
    sitemapUrls.push(`${origin}${urlPath}`);
  };

  for (const loc of LOCALES) {
    const otherLoc = LOCALES.find((l) => l.code !== loc.code);
    const s = loc.strings;

    // 1. Home page
    writePage(
      loc.urlPath,
      renderShell({
        loc,
        otherLoc,
        origin,
        pagePath: loc.urlPath,
        otherPath: otherLoc.urlPath,
        title: `${s.SITE_NAME} — ${s.HERO_H1_PREFIX} ${s.HERO_H1_ACCENT} (${plugins.length})`,
        description: s.HERO_LEAD,
        activeNav: 'home',
        bodyHtml: renderHomeBody(loc, plugins, categories),
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: s.SITE_NAME,
          url: `${origin}${loc.urlPath}`,
          inLanguage: loc.htmlLang,
          description: s.HERO_LEAD,
        },
      }),
    );

    // 2. Browse page
    const browse = renderBrowseBody(loc, plugins, categories);
    writePage(
      loc.browsePath,
      renderShell({
        loc,
        otherLoc,
        origin,
        pagePath: loc.browsePath,
        otherPath: otherLoc.browsePath,
        title: s.BROWSE_TITLE.replace('{N}', String(plugins.length)),
        description: s.BROWSE_DESC.replace('{N}', String(plugins.length)),
        activeNav: 'browse',
        bodyHtml: browse.bodyHtml,
        extraScript: browse.extraScript,
      }),
    );

    // 3. Individual plugin pages
    for (const p of plugins) {
      const pPath = `${loc.urlPath}p/${p.slug}/`;
      const otherPPath = `${otherLoc.urlPath}p/${p.slug}/`;
      writePage(
        pPath,
        renderShell({
          loc,
          otherLoc,
          origin,
          pagePath: pPath,
          otherPath: otherPPath,
          title: s.P_TITLE.replace('{NAME}', p.displayName || p.name),
          description: pickDesc(p, loc.code),
          activeNav: 'browse',
          bodyHtml: renderPluginDetailBody(p, loc, plugins, categories, readmesByName),
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'SoftwareApplication',
            name: p.displayName || p.name,
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'macOS, Linux, Windows',
            softwareVersion: p.version ?? undefined,
            description: pickDesc(p, loc.code),
            url: `${origin}${pPath}`,
          },
        }),
      );
    }

    // 4. Guides index & topical guide pages
    writePage(
      loc.guidesPath,
      renderShell({
        loc,
        otherLoc,
        origin,
        pagePath: loc.guidesPath,
        otherPath: otherLoc.guidesPath,
        title: `${s.NAV_GUIDES} — ${s.SITE_NAME}`,
        description: s.HERO_LEAD,
        activeNav: 'guides',
        bodyHtml: renderGuidesIndexBody(loc, relHref),
      }),
    );

    for (const guide of GUIDES) {
      const gPath = `${loc.guidesPath}${guide.slug}/`;
      const otherGPath = `${otherLoc.guidesPath}${guide.slug}/`;
      writePage(
        gPath,
        renderShell({
          loc,
          otherLoc,
          origin,
          pagePath: gPath,
          otherPath: otherGPath,
          title: `${guide.title[loc.code]} — ${s.SITE_NAME}`,
          description: guide.summary[loc.code],
          activeNav: 'guides',
          bodyHtml: renderGuideDetailBody(guide, loc, relHref),
        }),
      );
    }

    // 5. Install guide
    writePage(
      loc.installPath,
      renderShell({
        loc,
        otherLoc,
        origin,
        pagePath: loc.installPath,
        otherPath: otherLoc.installPath,
        title: `${s.NAV_INSTALL} — ${s.SITE_NAME}`,
        description: s.HERO_LEAD,
        activeNav: 'install',
        bodyHtml: renderInstallBody(loc),
      }),
    );

    // 5. Ecosystem report
    writePage(
      loc.reportPath,
      renderShell({
        loc,
        otherLoc,
        origin,
        pagePath: loc.reportPath,
        otherPath: otherLoc.reportPath,
        title: `${s.NAV_REPORT} — ${s.SITE_NAME}`,
        description: s.HERO_LEAD,
        activeNav: 'report',
        bodyHtml: renderReportBody(loc, plugins, categories),
      }),
    );

    // 6. Privacy & Security
    writePage(
      loc.privacyPath,
      renderShell({
        loc,
        otherLoc,
        origin,
        pagePath: loc.privacyPath,
        otherPath: otherLoc.privacyPath,
        title: `${s.NAV_PRIVACY} — ${s.SITE_NAME}`,
        description: s.HERO_LEAD,
        activeNav: 'privacy',
        bodyHtml: renderPrivacyBody(loc),
      }),
    );
  }

  // Sitemap XML
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}
</urlset>
`;
  fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemapXml, 'utf8');

  return { outDir, pluginCount: plugins.length, pageCount: sitemapUrls.length };
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isEntrypoint) {
  const outArg = parseFlag(process.argv.slice(2), '--out');
  const originArg = parseFlag(process.argv.slice(2), '--origin');
  buildSite({ outDir: outArg, origin: originArg })
    .then((res) => {
      console.log(`[agy-market] Built web storefront: ${res.pageCount} pages, ${res.pluginCount} plugins -> ${res.outDir}`);
    })
    .catch((err) => {
      console.error('[agy-market] build-site failed:', err);
      process.exit(1);
    });
}
