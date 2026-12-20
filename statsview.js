// Shared stats rendering for the popup's Stats tab and the full stats page.
import { formatMinutes, dayKey } from './core.js';
export const minute = 60000;
export const duration = ms => ms < minute ? (ms > 0 ? '<1 min' : '0 min') : formatMinutes(Math.floor(ms / minute));
export const percent = (part, whole) => whole ? `${Math.round(part / whole * 100)}%` : '';
export const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// The last n local days, oldest first.
export function lastDays(n) {
  const now = new Date();
  return Array.from({length: n}, (_, i) => dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (n - 1 - i)).getTime()));
}
export const dateOf = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
export const longDate = key => dateOf(key).toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'});
// Today's banked total lags by up to a minute; the worker's live figure is more current.
export const dayMs = (stats, key) => key === stats.today ? Math.max(stats.usedToday, stats.days[key]?.ms ?? 0) : stats.days[key]?.ms ?? 0;
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };

// Bar chart of time per day with the budget as a dashed line. Each bar has a hover/focus tooltip.
export function renderChart(container, stats, days, {labelEvery = 2} = {}) {
  const keys = lastDays(days);
  const values = keys.map(key => dayMs(stats, key));
  const budget = stats.limit * minute;
  const ceiling = Math.max(budget, ...values, 10 * minute);
  const plot = el('div', 'plot');
  for (const fraction of [0.5, 1]) {
    const line = el('div', 'gridline'); line.style.bottom = `${fraction * 100}%`;
    line.append(el('span', '', duration(ceiling * fraction))); plot.append(line);
  }
  if (budget) {
    const line = el('div', 'budget-line'); line.style.bottom = `${budget / ceiling * 100}%`;
    line.append(el('span', '', `Budget ${formatMinutes(stats.limit)}`)); plot.append(line);
  }
  const tip = el('div', 'tip'); tip.hidden = true;
  keys.forEach((key, i) => {
    const day = stats.days[key] ?? {};
    const column = el('div', 'column'); column.tabIndex = 0;
    const bar = el('div', key === stats.today ? 'bar today' : 'bar');
    bar.style.height = values[i] ? `max(4px, ${values[i] / ceiling * 100}%)` : '0';
    column.append(bar);
    column.setAttribute('aria-label', `${longDate(key)}: ${duration(values[i])}, ${day.visits ?? 0} visits`);
    const show = () => {
      const lines = [duration(values[i]), `${day.visits ?? 0} visits · ${day.turnedBack ?? 0} turned back`];
      if (day.blockedAt) lines.push('Budget used up');
      tip.replaceChildren(el('strong', '', longDate(key)), ...lines.map(text => el('span', '', text)));
      tip.hidden = false;
      tip.style.left = `${(i + 0.5) / keys.length * 100}%`;
      // Keep the tooltip inside the chart at either end.
      tip.style.transform = i < 2 ? 'translateX(-12%)' : i > keys.length - 3 ? 'translateX(-88%)' : 'translateX(-50%)';
    };
    const hide = () => { tip.hidden = true; };
    column.addEventListener('mouseenter', show); column.addEventListener('focus', show);
    column.addEventListener('mouseleave', hide); column.addEventListener('blur', hide);
    plot.append(column);
  });
  plot.append(tip);
  const axis = el('div', 'axis');
  keys.forEach((key, i) => {
    // Label today and every labelEvery-th day back from it, so labels never collide.
    const show = (keys.length - 1 - i) % labelEvery === 0;
    axis.append(el('span', '', !show ? '' : key === stats.today ? 'Today' : dateOf(key).toLocaleDateString(undefined, days > 7 ? {month: 'short', day: 'numeric'} : {weekday: 'short'})));
  });
  const total = values.reduce((a, b) => a + b, 0);
  const active = values.filter(Boolean).length;
  const summary = `${duration(total)} total · ${duration(active ? total / active : 0)} a day on days you visited`;
  container.replaceChildren(plot, axis);
  container.setAttribute('role', 'img');
  container.setAttribute('aria-label', `Time on your sites per day for the last ${days} days. ${summary}.`);
  return {keys, values, summary};
}

// Per-site totals over the last n days, busiest first. Every listed site appears, even at zero.
export function siteTotals(stats, days) {
  const sites = new Map(stats.domains.map(domain => [domain, {ms: 0, today: 0, visits: 0, turnedBack: 0}]));
  for (const key of lastDays(days)) {
    for (const [domain, site] of Object.entries(stats.days[key]?.sites ?? {})) {
      const total = sites.get(domain) ?? {ms: 0, today: 0, visits: 0, turnedBack: 0};
      total.ms += site.ms ?? 0; total.visits += site.visits ?? 0; total.turnedBack += site.turnedBack ?? 0;
      if (key === stats.today) total.today += site.ms ?? 0;
      sites.set(domain, total);
    }
  }
  return [...sites].sort((a, b) => b[1].ms - a[1].ms || a[0].localeCompare(b[0]));
}

export function allTimeText(stats) {
  const days = Object.keys(stats.days);
  if (!days.length) return 'Your numbers start today.';
  const sum = field => days.reduce((total, key) => total + (stats.days[key][field] ?? 0), 0);
  const pauses = sum('pauses'), back = sum('turnedBack'), visits = sum('visits');
  const total = days.reduce((t, key) => t + dayMs(stats, key), 0);
  const blockedDays = days.filter(key => stats.days[key].blockedAt).length;
  const since = dateOf(days.sort()[0]).toLocaleDateString(undefined, {month: 'long', day: 'numeric'});
  return `Since ${since}: ${duration(total)} on your sites over ${visits} ${visits === 1 ? 'visit' : 'visits'}. `
    + `You paused ${pauses} ${pauses === 1 ? 'time' : 'times'} and turned back ${back}${pauses ? ` (${percent(back, pauses)})` : ''}. `
    + `You used up your budget on ${blockedDays} ${blockedDays === 1 ? 'day' : 'days'}.`;
}
