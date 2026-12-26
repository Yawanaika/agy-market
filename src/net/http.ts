import { lookup } from 'node:dns/promises';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactText } from '../store/index.js';

const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_REDIRECTS = 5;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readPkgVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, '../../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '1.1.0';
  } catch {
    return '1.1.0';
  }
}

export const USER_AGENT = `agy-market/${readPkgVersion()}`;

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

function normalizeHeadersRecord(headers?: RequestInit['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((v, k) => {
      out[k] = v;
    });
  } else if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      out[k] = v;
    }
  } else {
    for (const [k, v] of Object.entries(headers)) {
      if (v !== undefined) out[k] = String(v);
    }
  }
  return out;
}

function stripCrossOriginAuthHeaders(headers: Record<string, string>): Record<string, string> {
  // Keep only non-sensitive standard headers when redirecting across origins
  const safeLower = new Set(['accept', 'accept-encoding', 'accept-language', 'user-agent', 'content-type']);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (safeLower.has(k.toLowerCase())) {
      out[k] = v;
    }
  }
  return out;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface FetchWithTimeoutInit extends RequestInit {
  timeoutMs?: number;
  /** When true, validates initial URL and every redirect hop with `assertSafeRemoteHttpsUrl`. */
  ssrfSafe?: boolean;
  /** Maximum redirect hops to follow manually (default 5). */
  maxRedirects?: number;
  /** Optional custom fetch implementation (primarily for tests). */
  fetchImpl?: typeof fetch;
  /** Optional URL validator override when `ssrfSafe` is true. */
  urlValidator?: (url: string) => Promise<URL>;
}

export async function fetchWithTimeout(
  url: string,
  init?: FetchWithTimeoutInit,
): Promise<Response> {
  const {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    ssrfSafe = false,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    fetchImpl,
    urlValidator,
    headers: rawHeaders,
    ...restInit
  } = init ?? {};

  const doFetch = fetchImpl ?? fetch;
  const validateUrl = urlValidator ?? assertSafeRemoteHttpsUrl;

  if (ssrfSafe) {
    await validateUrl(url);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  let currentUrl = url;
  const initialOrigin = new URL(url).origin;
  let method = (restInit.method ?? 'GET').toUpperCase();
  let body = restInit.body;
  let headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    ...normalizeHeadersRecord(rawHeaders),
  };

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const res = await doFetch(currentUrl, {
        ...restInit,
        method,
        body,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (!REDIRECT_STATUSES.has(res.status)) {
        return res;
      }

      const location = res.headers.get('location');
      if (!location) {
        return res;
      }

      // Drain/cancel redirect body before following
      try {
        await res.body?.cancel();
      } catch {
        // ignore cancel errors
      }

      if (hop >= maxRedirects) {
        throw new Error(`Too many redirects (max ${maxRedirects})`);
      }

      const nextParsed = new URL(location, currentUrl);
      const nextUrl = nextParsed.toString();

      if (ssrfSafe) {
        await validateUrl(nextUrl);
      }

      if (nextParsed.origin !== initialOrigin) {
        headers = stripCrossOriginAuthHeaders(headers);
      }

      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === 'content-type') delete headers[key];
        }
      }

      currentUrl = nextUrl;
    }

    throw new Error(`Too many redirects (max ${maxRedirects})`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Stream a Response body into a Buffer while strictly enforcing `maxBytes` so oversized responses
 * abort immediately instead of buffering into memory first (OOM protection).
 */
export async function readResponseBufferWithLimit(res: Response, maxBytes: number): Promise<Buffer> {
  const contentLenRaw = res.headers.get('content-length');
  if (contentLenRaw) {
    const declared = Number.parseInt(contentLenRaw, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      throw new Error(`Download exceeds maximum allowed size (${maxBytes} bytes)`);
    }
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    const arr = new Uint8Array(await res.arrayBuffer());
    if (arr.byteLength > maxBytes) {
      throw new Error(`Download exceeds maximum allowed size (${maxBytes} bytes)`);
    }
    return Buffer.from(arr);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        throw new Error(`Download exceeds maximum allowed size (${maxBytes} bytes)`);
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  return Buffer.concat(chunks, total);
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
  opts?: { region?: 'global' | 'cn'; customProxy?: string; timeoutMs?: number; maxBytes?: number },
): Promise<{ text: string; urlUsed: string }> {
  const urls = buildGithubCandidateUrls(canonicalUrl, opts);
  const maxBytes = opts?.maxBytes ?? 10 * 1024 * 1024;
  let lastError = 'Unknown error';
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(url, { timeoutMs: opts?.timeoutMs ?? 10_000, ssrfSafe: true });
      if (!res.ok) {
        lastError = `HTTP ${res.status} (${url})`;
        continue;
      }
      const buf = await readResponseBufferWithLimit(res, maxBytes);
      const text = buf.toString('utf8');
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
      const res = await fetchWithTimeout(url, { timeoutMs: opts?.timeoutMs ?? 30_000, ssrfSafe: true });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const ct = res.headers.get('content-type') ?? '';
      const buffer = await readResponseBufferWithLimit(res, maxBytes);
      const head = buffer.subarray(0, 128).toString('utf8');
      if (looksLikeHtmlErrorPage(ct, head)) {
        lastError = 'Proxy returned HTML error page instead of archive';
        continue;
      }
      const matchedProxy = CN_GITHUB_PROXIES.find((p) => url.startsWith(p));
      if (matchedProxy) lastWorkingGithubProxy = matchedProxy;
      return { buffer, urlUsed: url };
    } catch (err) {
      lastError = redactText(err instanceof Error ? err.message : String(err));
    }
  }
  throw new Error(`Failed to download ${canonicalUrl}: ${lastError}`);
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark/interconnect
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function parseIpv6Hextets(raw: string): number[] | null {
  let addr = raw.toLowerCase();
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1) to two hex groups
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4Part = addr.slice(lastColon + 1);
    const octets = v4Part.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dblParts = addr.split('::');
  if (dblParts.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(Number.parseInt(g, 16));
    }
    return out;
  };

  if (dblParts.length === 1) {
    const groups = parseGroups(dblParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseGroups(dblParts[0]!);
  const right = parseGroups(dblParts[1]!);
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) {
    const h = parseIpv6Hextets(ip);
    if (!h) return true;
    const allZeroPrefix6 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
    // ::/128 (unspecified) and ::1/128 (loopback)
    if (allZeroPrefix6 && h[5] === 0 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true;
    // ::ffff:0:0/96 IPv4-mapped IPv6
    if (allZeroPrefix6 && h[5] === 0xffff) {
      return isPrivateIpv4(hextetsToIpv4(h[6]!, h[7]!));
    }
    // ::/96 deprecated IPv4-compatible IPv6
    if (allZeroPrefix6 && h[5] === 0 && (h[6] !== 0 || h[7]! > 1)) {
      return isPrivateIpv4(hextetsToIpv4(h[6]!, h[7]!));
    }
    // fc00::/7 Unique Local Address
    if ((h[0]! & 0xfe00) === 0xfc00) return true;
    // fe80::/10 Link-Local (fe80:: through febf::, covering fe90-febf)
    if ((h[0]! & 0xffc0) === 0xfe80) return true;
    // ff00::/8 Multicast
    if ((h[0]! & 0xff00) === 0xff00) return true;
    // 64:ff9b::/96 NAT64 well-known prefix & 64:ff9b:1::/48 local NAT64
    if (h[0] === 0x0064 && h[1] === 0xff9b) {
      if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return true;
      if (h[2] === 0x0001) return true;
    }
    // 100::/64 Discard-Only
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
    return false;
  }
  return true;
}

/**
 * Validate a remote URL for WebDAV, custom catalogs, or untrusted remote fetch:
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
  const rawHost = parsed.hostname.toLowerCase();
  const host = rawHost.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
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
