/**
 * Unified GitHub Discussions / Giscus configuration for the agy-market Web Storefront.
 * Shares the exact same `plugin:<slug>` term as `src/comments/config.ts` and `CommentsModal.tsx`.
 */

export const DEFAULT_COMMENTS_REPO = 'Yawanaika/agy-market';

export function commentsTerm(slug) {
  const normalized = String(slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `plugin:${normalized || 'unknown'}`;
}

export function getWebGiscusConfig(env = process.env) {
  const repo = env.AGY_GISCUS_REPO?.trim() || DEFAULT_COMMENTS_REPO;
  const repoId = env.AGY_GISCUS_REPO_ID?.trim() || '';
  const category = env.AGY_GISCUS_CATEGORY?.trim() || 'Plugin Discussions';
  const categoryId = env.AGY_GISCUS_CATEGORY_ID?.trim() || '';
  return {
    repo,
    repoId,
    category,
    categoryId,
    embeddedEnabled: Boolean(repo && repoId && categoryId),
  };
}

export function renderWebCommentsSection({ slug, displayName, loc, env = process.env }) {
  const cfg = getWebGiscusConfig(env);
  const term = commentsTerm(slug);
  const isZh = loc.code === 'zh';
  const searchUrl = `https://github.com/${cfg.repo}/discussions?discussions_q=${encodeURIComponent(term)}`;
  const newUrl = `https://github.com/${cfg.repo}/discussions/new?${new URLSearchParams({
    title: term,
    body: `Discussion thread for **${displayName}** (\`${term}\`).\n`,
  }).toString()}`;

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const title = isZh ? '讨论与反馈' : 'Discussions';
  const notice = isZh
    ? `与 AGY Market 插件内共享同一条 GitHub Discussions 主题（<code>${esc(term)}</code>）。仅在你点击加载或跳转后才会连接 giscus.app 与 GitHub。`
    : `Shares one unified GitHub Discussions thread (<code>${esc(term)}</code>) with the in-app AGY Market console. No connection is made to giscus.app or GitHub until you click below.`;

  const loadBtn = cfg.embeddedEnabled
    ? `<button type="button" class="btn-secondary" id="load-giscus-btn"
        data-repo="${esc(cfg.repo)}"
        data-repo-id="${esc(cfg.repoId)}"
        data-category="${esc(cfg.category)}"
        data-category-id="${esc(cfg.categoryId)}"
        data-term="${esc(term)}"
        data-lang="${isZh ? 'zh-CN' : 'en'}">${isZh ? '加载内嵌讨论区 (giscus)' : 'Load embedded comments (giscus)'}</button>`
    : '';

  const script = cfg.embeddedEnabled
    ? `<script>
(() => {
  const btn = document.getElementById('load-giscus-btn');
  const mount = document.getElementById('giscus-mount');
  if (!btn || !mount) return;
  btn.addEventListener('click', () => {
    btn.disabled = true;
    const s = document.createElement('script');
    s.src = 'https://giscus.app/client.js';
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.dataset.repo = btn.dataset.repo || '';
    s.dataset.repoId = btn.dataset.repoId || '';
    s.dataset.category = btn.dataset.category || '';
    s.dataset.categoryId = btn.dataset.categoryId || '';
    s.dataset.mapping = 'specific';
    s.dataset.term = btn.dataset.term || '';
    s.dataset.strict = '1';
    s.dataset.reactionsEnabled = '1';
    s.dataset.emitMetadata = '0';
    s.dataset.inputPosition = 'top';
    s.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    s.dataset.lang = btn.dataset.lang || 'en';
    mount.replaceChildren(s);
  });
})();
</script>`
    : '';

  return `<div class="detail-box" id="discussions">
  <h2>${esc(title)}</h2>
  <p style="font-size:.88rem;color:var(--ink2);margin-top:.35rem;">${notice}</p>
  <div style="display:flex;gap:.55rem;flex-wrap:wrap;margin-top:.75rem;">
    ${loadBtn}
    <a class="btn-secondary" href="${esc(searchUrl)}" rel="noopener" target="_blank">${isZh ? '在 GitHub Discussions 查看' : 'View on GitHub Discussions'}</a>
    <a class="btn-secondary" href="${esc(newUrl)}" rel="noopener" target="_blank">${isZh ? '发起讨论 / 留言' : 'Start / Post Comment'}</a>
  </div>
  <div id="giscus-mount" style="margin-top:.85rem;"></div>
</div>${script}`;
}
