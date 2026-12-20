import './theme.js';
import { formatMinutes } from './core.js';
import { minute, duration, percent, clock, longDate, dayMs, lastDays, renderChart, siteTotals, allTimeText } from './statsview.js';
const $ = id => document.getElementById(id);
let stats;
function cell(row, text, className) { const td = row.insertCell(); td.textContent = text; if (className) td.className = className; return td; }

function drawToday() {
  const today = stats.days[stats.today] ?? {};
  const used = dayMs(stats, stats.today);
  $('t-used').textContent = duration(used);
  $('t-left').textContent = !stats.limit ? 'No budget' : stats.blocked ? 'Used up' : duration(stats.limit * minute - used);
  $('t-visits').textContent = today.visits ?? 0;
  $('t-pauses').textContent = today.pauses ?? 0;
  $('t-back').textContent = today.turnedBack ?? 0;
  $('t-back-rate').textContent = today.pauses ? `${percent(today.turnedBack ?? 0, today.pauses)} of pauses` : '';
  $('t-timeout').textContent = today.timedOut ?? 0;
  $('t-early').textContent = today.endedEarly ?? 0;
  $('meter').hidden = !stats.limit;
  if (stats.limit) {
    const share = Math.min(1, used / (stats.limit * minute));
    $('meter-fill').style.width = `${share * 100}%`;
    $('meter-fill').classList.toggle('low', share >= 0.8);
    $('meter-label').textContent = `${Math.round(share * 100)}% of your ${formatMinutes(stats.limit)} budget`;
  }
}

function drawDays() {
  const {summary} = renderChart($('chart'), stats, 14);
  $('days-summary').textContent = summary;
  const body = $('days-table').tBodies[0]; body.replaceChildren();
  for (const key of lastDays(14).reverse()) {
    const day = stats.days[key] ?? {};
    const row = body.insertRow();
    cell(row, longDate(key)); cell(row, duration(dayMs(stats, key))); cell(row, day.visits ?? 0); cell(row, day.pauses ?? 0); cell(row, day.turnedBack ?? 0);
  }
}

function drawSites() {
  const rows = siteTotals(stats, 7);
  const most = Math.max(...rows.map(([, s]) => s.ms), 1);
  const body = $('sites-table').tBodies[0]; body.replaceChildren();
  if (!rows.length) { const td = cell(body.insertRow(), 'Add a site to start counting.', 'muted'); td.colSpan = 5; }
  for (const [domain, site] of rows) {
    const row = body.insertRow();
    cell(row, domain, 'site-cell');
    const time = cell(row, '');
    const text = document.createElement('span'); text.textContent = duration(site.ms);
    const bar = document.createElement('span'); bar.className = 'site-bar'; bar.style.width = `${site.ms / most * 100}%`;
    time.append(text, bar);
    cell(row, duration(site.today)); cell(row, site.visits); cell(row, site.turnedBack);
  }
}

function tickRunning() {
  const now = Date.now();
  $('running').textContent = (stats?.visits ?? []).filter(v => v.endsAt > now)
    .map(v => `On ${v.domain} now: ${clock(v.endsAt - now)} left in this visit.`).join(' ');
}

async function load() {
  const response = await chrome.runtime.sendMessage({type: 'stats:get'});
  if (response.error) { $('running').textContent = response.error; return; }
  stats = response.data;
  drawToday(); drawDays(); drawSites(); $('all-time').textContent = allTimeText(stats); tickRunning();
}
await load();
setInterval(load, 15000);
setInterval(tickRunning, 1000);
