import type { CatalogPlugin, InstalledPlugin, LocalizedText, SearchMatchResult } from '../types.js';

interface SynonymGroup {
  terms: string[];
  broad?: string[];
}

export const SEARCH_SYNONYM_GROUPS: SynonymGroup[] = [
  { terms: ['数据库', 'database', 'db', 'sql', 'mysql', 'postgres', 'postgresql', 'sqlite', 'redis', 'mongodb', 'nosql'], broad: ['data', 'query'] },
  { terms: ['终端', 'ssh', 'sftp', '服务器', '远程', '隧道', '跳板机', 'terminal', 'xterm', 'tunnel', 'proxyjump', 'linux', 'devops'] },
  { terms: ['记忆', '黑板', '历史', '会话', 'memory', 'blackboard', 'archive', 'history', 'session'] },
  { terms: ['上下文', '省token', '压缩', '日志', 'context', 'fts5', 'token', 'log', 'sandbox'] },
  { terms: ['加速', '性能', '延迟', '批量', 'fast', 'speed', 'latency', 'batch', 'outline', 'performance'] },
  { terms: ['市场', '插件管理', '安装', '备份', '诊断', 'market', 'marketplace', 'plugin', 'backup', 'diagnostics'] },
  { terms: ['云', '部署', 'cloudflare', 'workers', 'deploy', 'cloud', 'serverless', 'edge'] },
  { terms: ['界面', '面板', '分支', '子代理', 'ui', 'dashboard', 'branch', 'subagent', 'codex', 'claude', 'telemetry'] },
  { terms: ['安全', '扫描', '审计', '权限', 'security', 'audit', 'scan', 'permission', 'guard'] },
];

// Avoid destructive single-char CJK stopwords ('能'/'找'/'搜'/'个') so compound words like '性能', '智能搜索' stay intact
const FILLER_ZH = [
  '帮我找找', '帮我找', '帮我', '给我找', '给我', '找一找', '找找', '找一下', '找个', '搜一下',
  '我想要', '我想', '想要', '需要', '有没有', '有什么', '有哪些', '推荐一下', '推荐', '一些', '一下', '请问',
  '插件市场里的', '插件市场', '插件', '工具', '类型', '种类', '相关的', '相关', '方面的', '方面', '用于', '用来', '可以', '能够',
  '的', '了', '吗', '呢', '吧', '一个',
];

const FILLER_EN = new Set([
  'find', 'search', 'show', 'give', 'recommend', 'looking', 'look', 'need', 'want', 'please', 'help', 'me', 'my', 'i',
  'a', 'an', 'the', 'some', 'any', 'for', 'to', 'of', 'that', 'which', 'with', 'can', 'could', 'would', 'is', 'are',
  'there', 'plugin', 'plugins', 'agy', 'antigravity', 'about', 'related', 'type', 'kind', 'and', 'or', 'tool', 'tools',
]);

const SEAM_CHARS = new Set([...'我你他她它们的了过着说让把被给会要想在是和与或就都也还很']);

export function extractSearchTerms(input: string): string[] {
  let text = input.toLowerCase().replace(/\s+/gu, ' ').trim();
  for (const word of [...FILLER_ZH].sort((a, b) => b.length - a.length)) {
    text = text.split(word).join(' ');
  }
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\s,，。.!！?？、;；:：()（）"'“”‘’/\\|]+/u)) {
    const token = raw.trim();
    if (!token || FILLER_EN.has(token)) continue;
    const han = token.match(/\p{Script=Han}+/gu) ?? [];
    const latin = token
      .replace(/\p{Script=Han}+/gu, ' ')
      .split(' ')
      .map((s) => s.trim())
      .filter((piece) => piece.length >= 2 && !FILLER_EN.has(piece));
    const pieces = [...latin];
    for (const run of han) {
      if (run.length >= 2) pieces.push(run);
      if (run.length > 2) {
        for (let i = 0; i + 2 <= run.length; i += 1) {
          const piece = run.slice(i, i + 2);
          if (![...piece].some((ch) => SEAM_CHARS.has(ch))) {
            pieces.push(piece);
          }
        }
      }
    }
    for (const p of pieces) {
      if (!seen.has(p)) {
        seen.add(p);
        terms.push(p);
      }
    }
  }
  return terms;
}

function synonymsOf(term: string): string[] {
  const out = new Set<string>();
  for (const group of SEARCH_SYNONYM_GROUPS) {
    const lower = group.terms.map((t) => t.toLowerCase());
    if (!lower.includes(term)) continue;
    for (const w of [...lower, ...(group.broad ?? []).map((b) => b.toLowerCase())]) {
      if (w !== term) out.add(w);
    }
  }
  return [...out];
}

interface CompiledWordMatcher {
  isHan: boolean;
  word: string;
  exact?: RegExp;
  prefix?: RegExp;
}

const HAN_RE = /\p{Script=Han}/u;

function compileWordMatcher(word: string): CompiledWordMatcher {
  if (HAN_RE.test(word)) {
    return { isHan: true, word };
  }
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return {
    isHan: false,
    word,
    exact: new RegExp(`(^|[^a-z0-9])${escaped}s?($|[^a-z0-9])`, 'u'),
    prefix: word.length >= 3 ? new RegExp(`(^|[^a-z0-9])${escaped}[a-z0-9_-]{1,12}($|[^a-z0-9])`, 'u') : undefined,
  };
}

function matchStrength(text: string, matcher: CompiledWordMatcher): number {
  if (matcher.isHan) return text.includes(matcher.word) ? 1 : 0;
  if (matcher.exact!.test(text)) return 1;
  if (matcher.prefix && matcher.prefix.test(text)) return 0.75;
  return 0;
}

const WEIGHT = { name: 8, keyword: 5, category: 4, description: 3, owner: 1 } as const;

export function findPluginsNatural(
  plugins: CatalogPlugin[],
  categories: Record<string, LocalizedText>,
  query: string,
  opts?: { limit?: number; excludeNames?: ReadonlySet<string> },
): SearchMatchResult[] {
  const limit = opts?.limit ?? 15;
  const terms = extractSearchTerms(query);
  const rawLower = query.trim().toLowerCase();
  const candidates = opts?.excludeNames
    ? plugins.filter((p) => !opts.excludeNames!.has(p.name.toLowerCase()))
    : plugins;

  if (terms.length === 0 && !rawLower) {
    return candidates.slice(0, limit).map((plugin) => ({
      plugin,
      score: 1,
      matchedTerms: [],
      reason: { zh: '精选推荐', en: 'Featured plugin' },
    }));
  }

  const effectiveTerms = terms.length > 0 ? terms : [rawLower];

  // Precompile matchers for all query terms & synonyms once per search
  const matcherCache = new Map<string, CompiledWordMatcher>();
  const getMatcher = (word: string): CompiledWordMatcher => {
    let m = matcherCache.get(word);
    if (!m) {
      m = compileWordMatcher(word);
      matcherCache.set(word, m);
    }
    return m;
  };
  const termSynonyms = new Map<string, CompiledWordMatcher[]>();
  for (const term of effectiveTerms) {
    getMatcher(term);
    termSynonyms.set(
      term,
      synonymsOf(term).map((s) => getMatcher(s)),
    );
  }

  // Compute IDF rarity across catalog
  const corpus = candidates.map((p) =>
    `${p.name} ${p.displayName ?? ''} ${p.npm ?? ''} ${(p.keywords ?? []).join(' ')} ${p.description.zh} ${p.description.en}`.toLowerCase(),
  );
  const rarity = new Map<string, number>();
  for (const term of effectiveTerms) {
    const matcher = getMatcher(term);
    let df = 0;
    for (const doc of corpus) if (matchStrength(doc, matcher) > 0) df += 1;
    rarity.set(term, Math.log((candidates.length + 1) / (df + 1)) + 1);
  }

  const scored: SearchMatchResult[] = [];
  for (const plugin of candidates) {
    const nameHay = `${plugin.name} ${plugin.displayName ?? ''} ${plugin.npm ?? ''}`.toLowerCase();
    const kwHay = (plugin.keywords ?? []).join(' ').toLowerCase();
    const catHay = plugin.categories
      .flatMap((c) => [c, categories[c]?.zh ?? '', categories[c]?.en ?? ''])
      .join(' ')
      .toLowerCase();
    const descHay = `${plugin.description.zh} ${plugin.description.en}`.toLowerCase();
    const ownerHay = plugin.owner.toLowerCase();

    const fieldScore = (matcher: CompiledWordMatcher): number => {
      const sName = matchStrength(nameHay, matcher);
      if (sName > 0) return WEIGHT.name * sName;
      const sKw = matchStrength(kwHay, matcher);
      if (sKw > 0) return WEIGHT.keyword * sKw;
      const sCat = matchStrength(catHay, matcher);
      if (sCat > 0) return WEIGHT.category * sCat;
      const sDesc = matchStrength(descHay, matcher);
      if (sDesc > 0) return WEIGHT.description * sDesc;
      const sOwner = matchStrength(ownerHay, matcher);
      if (sOwner > 0) return WEIGHT.owner * sOwner;
      return 0;
    };

    let total = 0;
    const matchedTerms: string[] = [];
    for (const term of effectiveTerms) {
      const w = rarity.get(term) ?? 1;
      const direct = fieldScore(getMatcher(term));
      if (direct > 0) {
        total += direct * w;
        matchedTerms.push(term);
        continue;
      }
      const synMatchers = termSynonyms.get(term) ?? [];
      let bestSyn = 0;
      for (const sm of synMatchers) {
        const s = fieldScore(sm);
        if (s > bestSyn) bestSyn = s;
      }
      if (bestSyn > 0) {
        total += (bestSyn * 0.55) * w;
        matchedTerms.push(`${term}≈`);
      }
    }

    if (total > 0) {
      // Small tie-breaker boost for popularity
      const popBoost = Math.log10((plugin.stars ?? 0) + (plugin.downloads ?? 0) / 20 + 1) * 0.15;
      scored.push({
        plugin,
        score: Number((total + popBoost).toFixed(2)),
        matchedTerms,
        reason: {
          zh: `匹配关键词：${matchedTerms.join('、')}`,
          en: `Matched terms: ${matchedTerms.join(', ')}`,
        },
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || (b.plugin.stars ?? 0) - (a.plugin.stars ?? 0));
  return scored.slice(0, limit);
}

/**
 * Personalized "Guess You Like" recommender inspired by dsh-market's AI Recommend.
 * Scores uninstalled plugins using installed + favorited categories, keywords, and complementary capabilities.
 */
export function recommendPlugins(
  catalog: CatalogPlugin[],
  installed: InstalledPlugin[],
  favorites: string[],
  limit = 6,
): SearchMatchResult[] {
  const installedNames = new Set(installed.map((p) => p.name.toLowerCase()));
  const favSet = new Set(favorites.map((f) => f.toLowerCase()));

  const categoryAffinity = new Map<string, number>();
  const keywordAffinity = new Map<string, number>();

  for (const item of catalog) {
    const isInst = installedNames.has(item.name.toLowerCase());
    const isFav = favSet.has(item.id.toLowerCase()) || favSet.has(item.name.toLowerCase());
    if (!isInst && !isFav) continue;
    const weight = (isInst ? 2 : 0) + (isFav ? 1.5 : 0);
    for (const c of item.categories) {
      categoryAffinity.set(c, (categoryAffinity.get(c) ?? 0) + weight);
    }
    for (const k of item.keywords ?? []) {
      const lk = k.toLowerCase();
      keywordAffinity.set(lk, (keywordAffinity.get(lk) ?? 0) + weight * 0.5);
    }
  }

  const results: SearchMatchResult[] = [];
  for (const plugin of catalog) {
    if (installedNames.has(plugin.name.toLowerCase()) || plugin.deprecated) continue;
    let score = 0;
    const reasonsZh: string[] = [];
    const reasonsEn: string[] = [];

    for (const c of plugin.categories) {
      const aff = categoryAffinity.get(c) ?? 0;
      if (aff > 0) {
        score += aff * 1.4;
        reasonsZh.push(`同属 ${c} 分类`);
        reasonsEn.push(`matches your ${c} workflow`);
      }
    }
    for (const k of plugin.keywords ?? []) {
      const aff = keywordAffinity.get(k.toLowerCase()) ?? 0;
      if (aff > 0) score += aff;
    }

    // Encourage high-utility complementary essentials when user has few plugins
    if (plugin.components?.hasMcpApp) {
      score += 1.2;
      reasonsZh.push('附带交互式控制台界面');
      reasonsEn.push('includes interactive MCP App console');
    }
    const pop = Math.log10((plugin.stars ?? 0) + (plugin.downloads ?? 0) / 10 + 1);
    score += pop;

    if (reasonsZh.length === 0) {
      reasonsZh.push('社区热门精选插件');
      reasonsEn.push('popular Antigravity community pick');
    }

    results.push({
      plugin,
      score: Number(score.toFixed(2)),
      matchedTerms: plugin.categories,
      reason: {
        zh: [...new Set(reasonsZh)].slice(0, 2).join('，'),
        en: [...new Set(reasonsEn)].slice(0, 2).join('; '),
      },
    });
  }

  results.sort((a, b) => b.score - a.score || (b.plugin.stars ?? 0) - (a.plugin.stars ?? 0));
  return results.slice(0, limit);
}
