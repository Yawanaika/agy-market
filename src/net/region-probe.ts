import type { RegionProbeResult } from '../types.js';

interface ProbeCandidate {
  region: 'global' | 'cn';
  url: string;
}

const DEFAULT_CANDIDATES: ProbeCandidate[] = [
  { region: 'global', url: 'https://registry.npmjs.org/-/ping' },
  { region: 'cn', url: 'https://registry.npmmirror.com/-/ping' },
  { region: 'cn', url: 'https://mirrors.cloud.tencent.com/npm/-/ping' },
];

/**
 * First-past-the-post download region probe (modeled on dsh-market/src/region-probe.ts).
 *
 * Races tiny ping/metadata reads against the official npm registry and mainland China
 * mirrors, reading the full body before declaring a winner so stalled captive portals
 * cannot win, and immediately aborts the losing requests.
 *
 * Falls back safely to `'global'` if offline or every candidate fails.
 */
export async function probeDownloadRegion(opts?: {
  timeoutMs?: number;
  candidates?: ProbeCandidate[];
  fetchImpl?: typeof fetch;
}): Promise<RegionProbeResult> {
  const timeoutMs = opts?.timeoutMs ?? 3_000;
  const candidates = opts?.candidates ?? DEFAULT_CANDIDATES;
  const fetchImpl = opts?.fetchImpl ?? globalThis.fetch;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const ask = async (cand: ProbeCandidate): Promise<RegionProbeResult> => {
    const res = await fetchImpl(cand.url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'agy-market/1.0.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    const head = text.trimStart().slice(0, 80).toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
      throw new Error('HTML error/captive portal response');
    }
    return {
      region: cand.region,
      winnerUrl: cand.url,
      elapsedMs: Math.max(1, Date.now() - startedAt),
      probedAt: new Date().toISOString(),
      fallback: false,
    };
  };

  try {
    return await Promise.any(candidates.map(ask));
  } catch {
    return {
      region: 'global',
      winnerUrl: candidates[0]?.url ?? 'https://registry.npmjs.org/-/ping',
      elapsedMs: Math.max(1, Date.now() - startedAt),
      probedAt: new Date().toISOString(),
      fallback: true,
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
