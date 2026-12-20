export const DEFAULTS = { seconds: 5, domains: [], enabled: true, visitMinutes: 5, dailyLimit: 0 };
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
  const visitMinutes = Number(input.visitMinutes ?? DEFAULTS.visitMinutes);
  if (!Number.isInteger(visitMinutes) || visitMinutes < 1 || visitMinutes > 240) throw new Error('Choose a visit length from 1 to 240 minutes.');
  const dailyLimit = Number(input.dailyLimit ?? 0);
  if (!Number.isInteger(dailyLimit) || dailyLimit < 0 || dailyLimit > 1440) throw new Error('Choose a daily limit from 0 to 1440 minutes. 0 turns it off.');
  if (!Array.isArray(input.domains) || input.domains.length > 500) throw new Error('You can add up to 500 sites.');
  return { seconds, visitMinutes, dailyLimit, enabled: Boolean(input.enabled), domains: [...new Set(input.domains.map(normalizeDomain))].sort() };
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

// Daily limit. Usage is {day, ms, since}: ms counted so far on `day` (local date), and `since`
// is when the current stretch on a listed site began, or null when you are not on one.
const minute = 60 * 1000;
export const dayKey = now => { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const startOfDay = now => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
export const nextMidnight = now => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); };
export function accrue(usage, now, onSite) {
  const day = dayKey(now);
  let ms = 0, since = null;
  if (usage?.day === day) ({ms, since} = usage);
  else if (usage?.since != null) since = Math.max(usage.since, startOfDay(now)); // a stretch that ran past midnight counts toward today
  if (since != null) ms += Math.max(0, now - since);
  return {day, ms, since: onSite ? now : null};
}
// Time used today, including a stretch still in progress.
export function usedToday(usage, now) {
  if (usage?.day !== dayKey(now)) return 0;
  return usage.ms + (usage.since != null ? Math.max(0, now - usage.since) : 0);
}
// Match patterns for the on-page timer: each domain and its subdomains.
export function contentMatches(domains) {
  return domains.flatMap(d => [`*://${d}/*`, `*://*.${d}/*`]);
}
export function isBlocked(settings, usage, now) {
  return Boolean(settings.enabled && settings.dailyLimit && usage?.day === dayKey(now) && usage.ms >= settings.dailyLimit * minute);
}
// Once blocked for the day, settings may get stricter but not looser.
export function loosens(previous, next) {
  return !next.enabled || !next.dailyLimit || next.dailyLimit > previous.dailyLimit || previous.domains.some(d => !next.domains.includes(d));
}
export function formatMinutes(total) {
  const h = Math.floor(total / 60), m = Math.round(total % 60);
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}
