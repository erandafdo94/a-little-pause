export const DEFAULTS = { seconds: 5, domains: [], enabled: true };
export function normalizeDomain(input) {
  const text = String(input).trim();
  if (!text || /\s/.test(text)) throw new Error('Enter a domain, like x.com.');
  let url;
  try { url = new URL(text.includes('://') ? text : `https://${text}`); }
  catch { throw new Error('Enter a valid domain, like x.com.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Use an HTTP or HTTPS website.');
  const domain = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (domain.length > 253 || !domain.includes('.') || !domain.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))
    throw new Error('Enter a full domain, like x.com.');
  return domain;
}
export function matchesDomain(host, domain) {
  host = host.toLowerCase().replace(/\.$/, '');
  return host === domain || host.endsWith(`.${domain}`);
}
export function matchedDomain(url, domains) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return [...domains].sort((a, b) => a.length - b.length).find(d => matchesDomain(parsed.hostname, d)) ?? null;
  } catch { return null; }
}
export function validateSettings(input) {
  const seconds = Number(input.seconds);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 300) throw new Error('Choose a whole number from 1 to 300 seconds.');
  if (!Array.isArray(input.domains) || input.domains.length > 500) throw new Error('You can add up to 500 sites.');
  return { seconds, enabled: Boolean(input.enabled), domains: [...new Set(input.domains.map(normalizeDomain))].sort() };
}
export function redirectRules(settings, extensionURL) {
  if (!settings.enabled || !settings.domains.length) return [];
  return [{ id: 1, priority: 1,
    action: { type: 'redirect', redirect: { regexSubstitution: `${extensionURL}pause.html?target=\\0` } },
    condition: { regexFilter: '^https?://.*', requestDomains: settings.domains, resourceTypes: ['main_frame'], requestMethods: ['get'] }
  }];
}
// The target is the entire raw suffix, not an individual query parameter.
export function targetFromPauseURL(value) {
  const marker = '?target=';
  const index = value.indexOf(marker);
  if (index < 0) throw new Error('No destination was provided.');
  const target = new URL(value.slice(index + marker.length));
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw new Error('Invalid destination.');
  return target.href;
}
