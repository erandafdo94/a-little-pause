import { setTheme } from './theme.js';
import { normalizeDomain, matchedDomain, targetFromPauseURL, formatMinutes } from './core.js';
import { minute, duration, clock, renderChart, siteTotals, allTimeText } from './statsview.js';
const $ = id => document.getElementById(id);
let settings;
let stats;
let currentDomain;

async function request(type, extra = {}) {
  const response = await chrome.runtime.sendMessage({type, ...extra});
  if (response.error) throw new Error(response.error);
  return response.data;
}
// Errors stay until the next successful action; confirmations are brief and also visible elsewhere.
function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}
const showError = error => status(error.message, true);

// ---- Tabs ----
const tabs = ['today', 'stats', 'settings'];
function selectTab(name, focus = false) {
  for (const tab of tabs) {
    const selected = tab === name;
    $(`tab-${tab}`).setAttribute('aria-selected', selected);
    $(`tab-${tab}`).tabIndex = selected ? 0 : -1;
    $(`panel-${tab}`).hidden = !selected;
  }
  if (focus) $(`tab-${name}`).focus();
  try { localStorage.setItem('tab', name); } catch {}
  if (name === 'stats') drawStats();
}
for (const tab of tabs) {
  $(`tab-${tab}`).addEventListener('click', () => selectTab(tab));
  $(`tab-${tab}`).addEventListener('keydown', event => {
    const step = {ArrowRight: 1, ArrowLeft: -1}[event.key];
    if (!step) return;
    event.preventDefault();
    selectTab(tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length], true);
  });
}

// ---- Saving ----
// Saves run one after another, each built from the latest saved settings.
let queue = Promise.resolve();
function save(change, message) {
  const run = queue.then(async () => {
    $('save-state').textContent = 'Saving…';
    try {
      settings = await request('settings:save', {settings: change(settings)});
      draw();
      $('save-state').textContent = 'Saved';
      setTimeout(() => { if ($('save-state').textContent === 'Saved') $('save-state').textContent = ''; }, 1800);
      if (message) status(message); else if ($('status').classList.contains('error')) status('');
    } catch (error) {
      $('save-state').textContent = '';
      draw(); // put the controls back to what is actually saved
      throw error;
    }
    await refresh();
  });
  queue = run.catch(() => {});
  return run;
}

// ---- Settings tab ----
function draw() {
  $('enabled').checked = settings.enabled;
  $('enabled-label').textContent = settings.enabled ? 'On' : 'Off';
  $('seconds').value = settings.seconds;
  $('visit-minutes').value = settings.visitMinutes;
  $('daily-limit').value = settings.dailyLimit;
  $('site-count').textContent = `${settings.domains.length} ${settings.domains.length === 1 ? 'site' : 'sites'}`;
  $('sites').replaceChildren();
  if (!settings.domains.length) {
    const empty = document.createElement('li'); empty.className = 'empty';
    empty.textContent = 'Start with the site you open on autopilot.'; $('sites').append(empty);
  }
  for (const domain of settings.domains) {
    const li = document.createElement('li');
    const name = document.createElement('span'); name.textContent = domain;
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'icon-button'; remove.setAttribute('aria-label', `Remove ${domain}`); remove.title = 'Remove';
    remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    remove.addEventListener('click', () => save(s => ({...s, domains: s.domains.filter(d => d !== domain)}), `${domain} removed.`).catch(showError));
    li.append(name, remove); $('sites').append(li);
  }
  drawToday();
}
const limitInputs = ['seconds', 'visit-minutes', 'daily-limit'];
let limitTimer;
function saveLimits(delay) {
  clearTimeout(limitTimer);
  limitTimer = setTimeout(() => {
    const [seconds, visitMinutes, dailyLimit] = limitInputs.map(id => Number($(id).value));
    save(s => ({...s, seconds, visitMinutes, dailyLimit})).catch(showError);
  }, delay);
}
for (const button of document.querySelectorAll('[data-step]')) {
  button.addEventListener('click', () => {
    const input = $(button.dataset.for);
    const next = Number(input.value || 0) + Number(button.dataset.step);
    input.value = Math.min(Number(input.max), Math.max(Number(input.min), next));
    saveLimits(500); // let quick taps add up into one save
  });
}
for (const id of limitInputs) $(id).addEventListener('change', () => saveLimits(0));
async function add(raw) {
  const domain = normalizeDomain(raw);
  await save(s => ({...s, domains: [...new Set([...s.domains, domain])]}), `Added ${domain}, including its subdomains.`);
}
$('site-form').addEventListener('submit', async event => {
  event.preventDefault();
  try { await add($('domain').value); $('domain').value = ''; } catch (error) { showError(error); }
});
$('add-current').addEventListener('click', () => add(currentDomain).catch(showError));
$('enabled').addEventListener('change', () => {
  const on = $('enabled').checked;
  save(s => ({...s, enabled: on}), on ? 'Pauses are on.' : 'Pauses are off.').catch(showError);
});
// Theme
function drawTheme(theme) {
  for (const button of document.querySelectorAll('[data-theme-choice]')) button.setAttribute('aria-pressed', button.dataset.themeChoice === theme);
}
for (const button of document.querySelectorAll('[data-theme-choice]')) {
  button.addEventListener('click', () => { setTheme(button.dataset.themeChoice); drawTheme(button.dataset.themeChoice); });
}
// If Chrome's site access is set to "On click" or "On specific sites", the redirect rule silently does nothing.
const siteAccess = {origins: ['http://*/*', 'https://*/*']};
async function checkAccess() {
  const allowed = await chrome.permissions.contains(siteAccess);
  $('access').hidden = allowed;
  if (!allowed) selectTab('settings');
}
$('grant').addEventListener('click', async () => {
  let granted = false;
  try { granted = await chrome.permissions.request(siteAccess); } catch {}
  if (granted) { status('Allowed. Your sites will pause from the next visit.'); return checkAccess(); }
  // Chrome often refuses this request without a prompt, so open the setting instead.
  await chrome.tabs.create({url: `chrome://extensions/?id=${chrome.runtime.id}`});
  window.close();
});

// ---- Today tab ----
const runningVisit = () => currentDomain && stats?.visits.find(v => v.endsAt > Date.now() && matchedDomain(`https://${currentDomain}`, [v.domain]));
function drawToday() {
  if (!settings) return;
  const listed = currentDomain && matchedDomain(`https://${currentDomain}`, settings.domains);
  const visit = runningVisit();
  const chip = $('site-chip');
  chip.hidden = !currentDomain;
  chip.className = visit ? 'chip on' : 'chip';
  chip.textContent = visit ? 'Visit running' : listed ? 'On your list' : 'Not on your list';
  $('add-current').hidden = Boolean(listed) || !currentDomain;
  $('add-current').disabled = !currentDomain;
  $('end-visits').hidden = !visit;
  $('visit').hidden = !visit;
  tickVisit();
  if (!stats) return;
  const today = stats.days[stats.today] ?? {};
  const used = stats.usedToday;
  $('stat-used').textContent = duration(used);
  $('budget-chip').className = stats.blocked ? 'chip warn' : 'chip';
  $('budget-chip').textContent = !stats.limit ? 'Off' : stats.blocked ? 'Used up' : `${formatMinutes(stats.limit)} a day`;
  $('stat-left').textContent = !stats.limit ? 'No budget set' : stats.blocked ? 'Blocked until midnight' : `${duration(stats.limit * minute - used)} left`;
  $('budget-meter-wrap').hidden = !stats.limit;
  const share = stats.limit ? Math.min(1, used / (stats.limit * minute)) : 0;
  $('budget-meter').style.width = `${share * 100}%`;
  $('budget-meter').classList.toggle('low', share >= 0.8);
  $('stat-visits').textContent = today.visits ?? 0;
  $('stat-pauses').textContent = today.pauses ?? 0;
  $('stat-back').textContent = today.turnedBack ?? 0;
  $('stat-timeout').textContent = today.timedOut ?? 0;
}
// The current tab's visit, counted down every second between fetches.
function tickVisit() {
  const visit = runningVisit();
  if (!visit) { if (!$('visit').hidden) drawToday(); return; }
  const left = visit.endsAt - Date.now();
  const total = visit.endsAt - visit.startedAt;
  $('visit-clock').textContent = clock(left);
  $('visit-of').textContent = `left of ${formatMinutes(Math.round(total / minute))}`;
  $('visit-meter').style.width = `${Math.max(0, left / total) * 100}%`;
  $('visit-meter').classList.toggle('low', left <= minute);
}
setInterval(tickVisit, 1000);
$('end-visits').addEventListener('click', async () => {
  $('end-visits').disabled = true;
  try {
    const {domains} = await request('visits:end');
    status(domains.length ? `Ended your visit to ${domains.join(', ')}.` : 'No visits running.');
    await refresh();
  } catch (error) { showError(error); }
  finally { $('end-visits').disabled = false; }
});

// ---- Stats tab ----
function drawStats() {
  if (!stats || $('panel-stats').hidden) return;
  const {summary} = renderChart($('week-chart'), stats, 7, {labelEvery: 1});
  $('week-total').textContent = summary.split(' · ')[0];
  const rows = siteTotals(stats, 7);
  const most = Math.max(...rows.map(([, s]) => s.ms), 1);
  $('site-rows').replaceChildren(...(rows.length ? rows.map(([domain, site]) => {
    const li = document.createElement('li');
    const name = document.createElement('strong'); name.textContent = domain;
    const time = document.createElement('span'); time.className = 'num'; time.textContent = duration(site.ms);
    const meter = document.createElement('div'); meter.className = 'meter';
    const fill = document.createElement('div'); fill.style.width = `${site.ms / most * 100}%`; meter.append(fill);
    const detail = document.createElement('small'); detail.textContent = `${site.visits} visits · ${site.turnedBack} turned back`;
    li.append(name, time, meter, detail);
    return li;
  }) : [Object.assign(document.createElement('li'), {className: 'muted', textContent: 'Add a site to start counting.'})]));
  $('all-time').textContent = allTimeText(stats);
}
$('open-stats').addEventListener('click', async () => {
  await chrome.tabs.create({url: chrome.runtime.getURL('stats.html')});
  window.close();
});

// Best effort: a failed fetch leaves the numbers as they were rather than hiding other messages.
async function refresh() {
  try { stats = await request('stats:get'); } catch { return; }
  drawToday();
  drawStats();
}

// ---- Start ----
try {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  try {
    let url = tab?.url ?? '';
    if (url.startsWith(chrome.runtime.getURL('pause.html'))) url = targetFromPauseURL(url);
    currentDomain = normalizeDomain(url);
  } catch { currentDomain = null; }
  $('current-site').textContent = currentDomain ?? 'No website in this tab';
  let tab0 = 'today';
  try { tab0 = tabs.includes(localStorage.getItem('tab')) ? localStorage.getItem('tab') : 'today'; } catch {}
  selectTab(tab0);
  drawTheme((await chrome.storage.local.get('theme')).theme ?? 'dark');
  settings = await request('settings:get');
  draw();
  await checkAccess();
  await refresh();
  setInterval(refresh, 15000);
} catch (error) { showError(error); }
