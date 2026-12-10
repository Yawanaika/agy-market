import type { GiscusConfig } from '../types.js';

export const DEFAULT_COMMENTS_REPO = 'Yawanaika/agy-market';

/**
 * Unified discussion term shared between the MCP App CommentsModal and the Web Storefront,
 * so each plugin has exactly one GitHub Discussions thread across both surfaces.
 */
export function commentsTerm(slug: string): string {
  const normalized = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `plugin:${normalized || 'unknown'}`;
}

export function commentsDiscussionUrl(slug: string, repo = DEFAULT_COMMENTS_REPO): string {
  const term = commentsTerm(slug);
  return `https://github.com/${repo}/discussions?discussions_q=${encodeURIComponent(term)}`;
}

export function commentsNewDiscussionUrl(
  slug: string,
  displayName: string,
  repo = DEFAULT_COMMENTS_REPO,
  category = 'General',
): string {
  const term = commentsTerm(slug);
  const params = new URLSearchParams({
    category,
    title: term,
    body: `Discussion thread for **${displayName}** (\`${term}\`).\n`,
  });
  return `https://github.com/${repo}/discussions/new?${params.toString()}`;
}

/**
 * Resolve Giscus configuration from environment variables (when configured by repo maintainer).
 * Even when `repoId` / `categoryId` are empty, `repo` and `enabled` metadata let the UI link
 * straight to the unified `plugin:<slug>` GitHub Discussions search/thread.
 */
export function getGiscusConfig(env: NodeJS.ProcessEnv = process.env): GiscusConfig {
  const repo = env['AGY_GISCUS_REPO']?.trim() || DEFAULT_COMMENTS_REPO;
  const repoId = env['AGY_GISCUS_REPO_ID']?.trim() || '';
  const category = env['AGY_GISCUS_CATEGORY']?.trim() || 'Plugin Discussions';
  const categoryId = env['AGY_GISCUS_CATEGORY_ID']?.trim() || '';
  return {
    repo,
    repoId,
    category,
    categoryId,
    embeddedEnabled: Boolean(repo && repoId && categoryId),
  };
}
