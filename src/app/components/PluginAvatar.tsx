import React, { useEffect, useMemo, useState } from 'react';

const CN_PROXIES = ['https://ghfast.top/', 'https://gh-proxy.com/'];

function buildIconCandidates(src: string, region: 'global' | 'cn', customProxy?: string): string[] {
  const trimmed = src.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('data:image/')) return [trimmed];
  const isGithubRaw = /^https:\/\/(?:raw\.githubusercontent\.com|github\.com\/)/i.test(trimmed);
  if (!isGithubRaw) return [trimmed];

  const out: string[] = [];
  const normCustom = customProxy?.trim()
    ? customProxy.trim().endsWith('/')
      ? customProxy.trim()
      : `${customProxy.trim()}/`
    : '';
  if (normCustom && normCustom.startsWith('https://')) {
    out.push(`${normCustom}${trimmed}`);
  }
  if (region === 'cn') {
    for (const p of CN_PROXIES) {
      const u = `${p}${trimmed}`;
      if (!out.includes(u)) out.push(u);
    }
    if (!out.includes(trimmed)) out.push(trimmed);
  } else {
    if (!out.includes(trimmed)) out.push(trimmed);
    for (const p of CN_PROXIES) {
      const u = `${p}${trimmed}`;
      if (!out.includes(u)) out.push(u);
    }
  }
  return out;
}

export const PluginAvatar: React.FC<{
  name: string;
  displayName?: string;
  icon?: string | null;
  region?: 'global' | 'cn';
  customProxy?: string;
  size?: 'sm' | 'md' | 'lg';
}> = ({ name, displayName, icon, region = 'global', customProxy, size = 'md' }) => {
  const initials = (displayName || name).replace(/^(?:agy|antigravity)[-_]/i, '').slice(0, 2).toUpperCase() || 'AG';
  const candidates = useMemo(
    () => (icon ? buildIconCandidates(icon, region, customProxy) : []),
    [icon, region, customProxy],
  );
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setIdx(0);
    setFailed(false);
  }, [icon, region, customProxy]);

  const showImg = candidates.length > 0 && !failed;
  const sizeClass = size === 'lg' ? 'plugin-avatar-lg' : size === 'sm' ? 'plugin-avatar-sm' : '';

  return (
    <div className={`plugin-avatar ${sizeClass} ${showImg ? 'has-img' : ''}`.trim()}>
      {showImg ? (
        <img
          src={candidates[Math.min(idx, candidates.length - 1)]}
          alt={displayName || name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            if (idx + 1 < candidates.length) {
              setIdx((v) => v + 1);
            } else {
              setFailed(true);
            }
          }}
        />
      ) : (
        initials
      )}
    </div>
  );
};
