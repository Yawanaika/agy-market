import { lookup } from 'node:dns/promises';
import * as net from 'node:net';
import { redactText } from '../store/index.js';

const DEFAULT_TIMEOUT_MS = 12_000;

const CN_GITHUB_PROXIES = [
  'https://ghfast.top/',
  'https://gh-proxy.com/',
];

let lastWorkingGithubProxy: string | null = null;

export function normalizeProxyPrefix(raw?: string): string {
  const envProxy = process.env['AGY_MARKET_GITHUB_PROXY']?.trim();
  const chosen = (envProxy || raw || '').trim();
  if (!chosen) return '';
  try {
    const u = new URL(chosen);
    if (u.protocol !== 'https:') return '';
    return chosen.endsWith('/') ? chosen : `${chosen}/`;
  } catch {
    return '';
  }
}

export function buildGithubCandidateUrls(
  canonicalUrl: string,
  opts?: { region?: 'global' | 'cn'; customProxy?: string; authenticated?: boolean },
): string[] {
  // Never route authenticated requests through public proxies (dsh-market security rule)
  if (opts?.authenticated) return [canonicalUrl];
  const custom = normalizeProxyPrefix(opts?.customProxy);
  const candidates: string[] = [];
  if (custom) {
    candidates.push(`${custom}${canonicalUrl}`);
  }
  if (opts?.region === 'cn') {
    if (lastWorkingGithubProxy && !candidates.includes(`${lastWorkingGithubProxy}${canonicalUrl}`)) {
      candidates.push(`${lastWorkingGithubProxy}${canonicalUrl}`);
    }
    for (const p of CN_GITHUB_PROXIES) {
      const full = `${p}${canonicalUrl}`;
      if (!candidates.includes(full)) candidates.push(full);
    }
  }
  if (!candidates.includes(canonicalUrl)) {
    candidates.push(canonicalUrl);
  }
  return candidates;
}

export async function fetchWithTimeout(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<Response> {
  const timeoutMs = init?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': 'agy-market/1.0.0',
        ...(init?.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reject HTML error pages masquerading as HTTP 200 from flaky public GitHub proxies.
 */
export function looksLikeHtmlErrorPage(contentType: string | null, previewText: string): boolean {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('text/html')) return true;
  const trimmed = previewText.trimStart().slice(0, 120).toLowerCase();
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
}

export async function fetchGithubText(
  canonicalUrl: string,
  opts?: { region?: 'global' | 'cn'; customProxy?: string; timeoutMs?: number },
): Promise<{ text: string; urlUsed: string }> {
  const urls = buildGithubCandidateUrls(canonicalUrl, opts);
  let lastError = 'Unknown error';
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(url, { timeoutMs: opts?.timeoutMs ?? 10_000 });
      if (!res.ok) {
        lastError = `HTTP ${res.status} (${url})`;
        continue;
      }
      const text = await res.text();
      if (looksLikeHtmlErrorPage(res.headers.get('content-type'), text)) {
        lastError = `Proxy returned HTML error page (${url})`;
        continue;
      }
      const matchedProxy = CN_GITHUB_PROXIES.find((p) => url.startsWith(p));
      if (matchedProxy) lastWorkingGithubProxy = matchedProxy;
      return { text, urlUsed: url };
    } catch (err) {
      lastError = redactText(err instanceof Error ? err.message : String(err));
    }
  }
  throw new Error(`Failed to fetch ${canonicalUrl}: ${lastError}`);
}

export async function fetchGithubBuffer(
  canonicalUrl: string,
  opts?: { region?: 'global' | 'cn'; customProxy?: string; timeoutMs?: number; maxBytes?: number },
): Promise<{ buffer: Buffer; urlUsed: string }> {
  const urls = buildGithubCandidateUrls(canonicalUrl, opts);
  const maxBytes = opts?.maxBytes ?? 50 * 1024 * 1024;
  let lastError = 'Unknown error';
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(url, { timeoutMs: opts?.timeoutMs ?? 30_000 });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const ct = res.headers.get('content-type') ?? '';
      const arr = new Uint8Array(await res.arrayBuffer());
      if (arr.byteLength > maxBytes) {
        throw new Error(`Download exceeds maximum allowed size (${maxBytes} bytes)`);
      }
      const head = Buffer.from(arr.subarray(0, 128)).toString('utf8');
      if (looksLikeHtmlErrorPage(ct, head)) {
        lastError = 'Proxy returned HTML error page instead of archive';
        continue;
      }
      const matchedProxy = CN_GITHUB_PROXIES.find((p) => url.startsWith(p));
      if (matchedProxy) lastWorkingGithubProxy = matchedProxy;
      return { buffer: Buffer.from(arr), urlUsed: url };
    } catch (err) {
      lastError = redactText(err instanceof Error ? err.message : String(err));
    }
  }
  throw new Error(`Failed to download ${canonicalUrl}: ${lastError}`);
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

function isPrivateIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
    if (lower.startsWith('::ffff:')) return isPrivateIpv4(lower.slice(7));
    return false;
  }
  return true;
}

/**
 * Validate a remote URL for WebDAV or untrusted remote fetch:
 * HTTPS only, no localhost, and DNS must not resolve to loopback/private networks (SSRF protection).
 */
export async function assertSafeRemoteHttpsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL / 无效的 URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are allowed / 仅允许 HTTPS 地址');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local or internal hostnames are rejected / 拒绝本机或内网域名');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Private or loopback IP addresses are rejected / 拒绝内网或回环 IP 地址');
    }
    return parsed;
  }
  const records = await lookup(host, { all: true });
  if (records.length === 0) {
    throw new Error(`Unable to resolve host ${host}`);
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error('Host resolves to a private/loopback network and is blocked / 目标主机解析到内网地址，已拦截');
    }
  }
  return parsed;
}
