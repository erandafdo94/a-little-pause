import { DEFAULTS, validateSettings, matchedDomain, redirectRules, targetFromPauseURL, accrue, isBlocked, loosens, nextMidnight, formatMinutes, usedToday, contentMatches, dayKey } from './core.js';
const extensionURL = chrome.runtime.getURL('');
const pausePrefix = `${extensionURL}pause.html?target=`;
const minute = 60 * 1000;
let work = Promise.resolve();
function serial(task) {
  const result = work.then(task);
  work = result.catch(error => console.error(error));
  return result;
}
async function settings() {
  return {...DEFAULTS, ...(await chrome.storage.local.get('settings')).settings};
}
async function setRules(value) {
  const old = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(r => r.id), addRules: redirectRules(value, extensionURL) });
  // The on-page timer runs on listed sites only.
  const registered = await chrome.scripting.getRegisteredContentScripts({ids: ['timer']});
  if (registered.length) await chrome.scripting.unregisterContentScripts({ids: ['timer']});
  if (value.enabled && value.domains.length) {
    await chrome.scripting.registerContentScripts([{id: 'timer', js: ['timer.js'], matches: contentMatches(value.domains), runAt: 'document_idle'}]);
  }
}
async function clearTab(tabId) {
  await chrome.storage.session.remove(`pause:${tabId}`);
}
async function sessionEntries(prefix) {
  return Object.entries(await chrome.storage.session.get(null)).filter(([key]) => key.startsWith(prefix));
}

// ---- Visits ----
// Clicking Continue starts a visit to that site: for visitMinutes, the site opens in any tab
// without a pause. When it ends, the site's tabs close. Stored as "visit:<domain>".
const visitKey = domain => `visit:${domain}`;
async function getVisit(domain) {
  const visit = (await chrome.storage.session.get(visitKey(domain)))[visitKey(domain)];
  return visit && visit.endsAt > Date.now() ? visit : null;
}
async function visits() {
  return (await sessionEntries('visit:')).map(([key, visit]) => ({domain: key.slice('visit:'.length), ...visit}));
}
async function startVisit(domain, value) {
  const running = await getVisit(domain);
  if (running) return running;
  await endVisit(domain); // clear an expired visit whose alarm has not fired yet
  const used = new Set((await chrome.declarativeNetRequest.getSessionRules()).map(r => r.id));
  let ruleId = 1;
  while (used.has(ruleId)) ruleId++;
  const now = Date.now();
  const visit = {ruleId, startedAt: now, endsAt: now + value.visitMinutes * minute};
  await chrome.declarativeNetRequest.updateSessionRules({addRules: [{
    id: ruleId, priority: 100, action: {type: 'allow'}, condition: {requestDomains: [domain], resourceTypes: ['main_frame']}
  }]});
  await chrome.storage.session.set({[visitKey(domain)]: visit});
  await chrome.alarms.create(visitKey(domain), {when: visit.endsAt});
  await updateBadges();
  return visit;
}
async function endVisit(domain, {closeTabs = false} = {}) {
  const visit = (await chrome.storage.session.get(visitKey(domain)))[visitKey(domain)];
  if (visit) await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: [visit.ruleId]});
  await chrome.storage.session.remove(visitKey(domain));
  await chrome.alarms.clear(visitKey(domain));
  if (closeTabs) await closeSiteTabs(domain);
  await updateBadges();
}
async function endAllVisits(options) {
  const ended = [];
  for (const {domain} of await visits()) { await endVisit(domain, options); ended.push(domain); }
  return ended;
}
async function closeSiteTabs(domain) {
  const tabs = await chrome.tabs.query({});
  const perWindow = new Map();
  for (const tab of tabs) perWindow.set(tab.windowId, (perWindow.get(tab.windowId) ?? 0) + 1);
  for (const tab of tabs) {
    if (!matchedDomain(tab.url ?? '', [domain])) continue;
    // Closing a window's last tab can quit Chrome, so show a new-tab page there instead.
    if (perWindow.get(tab.windowId) === 1) { await chrome.tabs.update(tab.id, {url: 'chrome://newtab/'}); continue; }
    perWindow.set(tab.windowId, perWindow.get(tab.windowId) - 1);
    await chrome.tabs.remove(tab.id);
  }
}
// Send tabs already on these sites (with no visit running) to the pause page.
async function pauseOpenTabs(domains) {
  for (const tab of await chrome.tabs.query({url: ['http://*/*', 'https://*/*']})) {
    if (tab.pendingUrl?.startsWith(pausePrefix)) continue;
    const domain = matchedDomain(tab.url ?? '', domains);
    if (domain && !(await getVisit(domain))) await chrome.tabs.update(tab.id, {url: pausePrefix + tab.url});
  }
}

// ---- Toolbar timer ----
// The extension icon shows the minutes left in the visit for tabs on a visited site.
async function updateBadges() {
  const running = await visits();
  const now = Date.now();
  for (const tab of await chrome.tabs.query({})) {
    const visit = running.find(v => v.endsAt > now && matchedDomain(tab.url ?? '', [v.domain]));
    const left = visit ? visit.endsAt - now : 0;
    await chrome.action.setBadgeText({tabId: tab.id, text: visit ? (left < minute ? '<1m' : `${Math.ceil(left / minute)}m`) : ''});
    if (visit) await chrome.action.setBadgeBackgroundColor({tabId: tab.id, color: left <= minute ? '#9a4a12' : '#365d4b'});
  }
  if (running.length) { if (!(await chrome.alarms.get('badge'))) await chrome.alarms.create('badge', {periodInMinutes: 0.5}); }
  else await chrome.alarms.clear('badge');
}

// ---- Stats ----
// Per local day: time on listed sites and what happened at each pause, in total and per site.
// Kept on this device for 90 days.
const keepDays = 90;
async function updateDay(change, day = dayKey(Date.now())) {
  const stats = (await chrome.storage.local.get('stats')).stats ?? {days: {}};
  stats.days[day] ??= {ms: 0, sites: {}};
  change(stats.days[day]);
  for (const old of Object.keys(stats.days).sort().slice(0, -keepDays)) delete stats.days[old];
  await chrome.storage.local.set({stats});
}
function count(domain, field, amount = 1) {
  return updateDay(day => {
    day[field] = (day[field] ?? 0) + amount;
    if (domain) { const site = day.sites[domain] ??= {}; site[field] = (site[field] ?? 0) + amount; }
  });
}

// ---- Daily budget ----
// Time counts while the active tab of the focused window is on a listed site and you are not idle.
// It is tracked for stats even with no budget set.
const idleSeconds = 10 * 60;
async function storedUsage() { return (await chrome.storage.local.get('usage')).usage; }
async function lookingAtSite(value) {
  if (!value.enabled) return null;
  if (await chrome.idle.queryState(idleSeconds) !== 'active') return null;
  const win = await chrome.windows.getLastFocused().catch(() => null);
  if (!win?.focused) return null;
  const [tab] = await chrome.tabs.query({active: true, windowId: win.id});
  return (tab?.url && matchedDomain(tab.url, value.domains)) || null;
}
async function refreshUsage() {
  const value = await settings();
  const now = Date.now();
  const previous = await storedUsage();
  const site = await lookingAtSite(value);
  const usage = {...accrue(previous, now, site), site};
  // The time just banked belongs to the site that was being looked at until now.
  const banked = usage.ms - (previous?.day === usage.day ? previous.ms : 0);
  if (banked > 0 && previous?.site) await count(previous.site, 'ms', banked);
  await chrome.storage.local.set({usage});
  const blocked = isBlocked(value, usage, now);
  // The midnight alarm exists only while a block is in force, so enforce once, not on every recount.
  if (blocked && !(await chrome.alarms.get('midnight'))) await enforceBlock(value);
  if (!blocked && usage.since != null) {
    if (value.dailyLimit) await chrome.alarms.create('budget', {when: now + value.dailyLimit * minute - usage.ms});
    else await chrome.alarms.clear('budget');
    // Bank the time every minute, so a crash or restart loses at most a minute of it.
    if (!(await chrome.alarms.get('heartbeat'))) await chrome.alarms.create('heartbeat', {periodInMinutes: 1});
  } else {
    await chrome.alarms.clear('budget');
    await chrome.alarms.clear('heartbeat');
  }
  return {...usage, blocked, limit: value.dailyLimit};
}
function leftToday(value, usage) {
  return value.dailyLimit ? Math.max(0, value.dailyLimit * minute - usedToday(usage, Date.now())) : null;
}
// Budget used up: end every visit and send tabs on listed sites to the pause page, which shows the block.
async function enforceBlock(value) {
  await chrome.alarms.create('midnight', {when: nextMidnight(Date.now())});
  await updateDay(day => { day.blockedAt ??= Date.now(); });
  await endAllVisits();
  await pauseOpenTabs(value.domains);
}
const recount = () => serial(async () => { await refreshUsage(); await updateBadges(); });
chrome.tabs.onActivated.addListener(recount);
chrome.tabs.onUpdated.addListener((tabId, change) => { if (change.url) recount(); });
chrome.windows.onFocusChanged.addListener(recount);
chrome.idle.setDetectionInterval(idleSeconds);
chrome.idle.onStateChanged.addListener(recount);

// ---- Lifecycle ----
// Visits and countdowns live in session storage, which Chrome clears on restart and on extension
// reload, so start clean: drop leftover allow rules and timers from earlier versions too.
async function startFresh() {
  const value = await settings();
  await setRules(value);
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: rules.map(r => r.id)});
  await chrome.alarms.clearAll();
  await chrome.storage.session.clear();
  const usage = await storedUsage();
  // Time with the browser closed does not count. The heartbeat banked all but the last minute before it.
  if (usage) await chrome.storage.local.set({usage: {...usage, since: null}});
  return value;
}
chrome.runtime.onInstalled.addListener(() => serial(async () => {
  const value = await startFresh();
  await chrome.storage.local.set({settings: value});
  await refreshUsage();
}));
chrome.runtime.onStartup.addListener(() => serial(async () => { await startFresh(); await refreshUsage(); }));

// ---- Messages ----
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  serial(async () => {
    const fromPopup = sender.url?.startsWith(`${extensionURL}popup.html`);
    if (message.type === 'settings:get') return settings();
    if (message.type === 'usage:get') return refreshUsage();
    if (message.type === 'visits:end') {
      if (!fromPopup) throw new Error('Open the extension to change settings.');
      const domains = await endAllVisits({closeTabs: true});
      for (const domain of domains) await count(domain, 'endedEarly');
      return {domains};
    }
    // Stats for the popup and the stats page (extension pages only, not content scripts).
    if (message.type === 'stats:get') {
      if (!sender.url?.startsWith(extensionURL) || sender.url.startsWith(pausePrefix)) throw new Error('Open the extension to see your numbers.');
      const usage = await refreshUsage();
      const value = await settings();
      return {
        today: usage.day, limit: value.dailyLimit, usedToday: usedToday(usage, Date.now()), blocked: usage.blocked,
        visitMinutes: value.visitMinutes, domains: value.domains,
        days: (await chrome.storage.local.get('stats')).stats?.days ?? {},
        visits: (await visits()).filter(v => v.endsAt > Date.now()).map(({domain, startedAt, endsAt}) => ({domain, startedAt, endsAt}))
      };
    }
    if (message.type === 'settings:save') {
      // Only the extension's popup/settings page can change preferences.
      if (!fromPopup) throw new Error('Open the extension to change settings.');
      const value = validateSettings(message.settings);
      const previous = await settings();
      // Bank time counted under the old settings first, so the block check is up to date.
      if ((await refreshUsage()).blocked && loosens(previous, value))
        throw new Error('Your sites are blocked for today. You can make settings stricter, but not looser, until midnight.');
      try {
        await setRules(value);
        await chrome.storage.local.set({settings: value});
      } catch (error) {
        await setRules(previous).catch(console.error);
        throw error;
      }
      // Visits to sites still listed carry on and follow the new length. The rest end.
      for (const visit of await visits()) {
        if (!value.enabled || !value.domains.includes(visit.domain)) { await endVisit(visit.domain); continue; }
        if (value.visitMinutes === previous.visitMinutes) continue;
        const endsAt = visit.startedAt + value.visitMinutes * minute;
        await chrome.storage.session.set({[visitKey(visit.domain)]: {ruleId: visit.ruleId, startedAt: visit.startedAt, endsAt}});
        await chrome.alarms.create(visitKey(visit.domain), {when: endsAt});
      }
      // A newly added site pauses right away in tabs that already have it open.
      const added = value.enabled ? value.domains.filter(d => !previous.enabled || !previous.domains.includes(d)) : [];
      if (added.length) await pauseOpenTabs(added);
      await refreshUsage();
      return value;
    }
    // The on-page timer, from the content script on a listed site.
    if (message.type === 'timer:get' || message.type === 'visit:end') {
      const value = await settings();
      const domain = sender.tab && value.enabled && matchedDomain(sender.url ?? '', value.domains);
      if (!domain) return null;
      if (message.type === 'visit:end') {
        if (await getVisit(domain)) await count(domain, 'endedEarly');
        await endVisit(domain, {closeTabs: true});
        return {ok: true};
      }
      const visit = await getVisit(domain);
      const usage = await storedUsage();
      return {domain, startedAt: visit?.startedAt ?? null, endsAt: visit?.endsAt ?? null, leftToday: leftToday(value, usage), counting: Boolean(value.dailyLimit && usage?.since != null)};
    }
    if (!sender.tab || !sender.url?.startsWith(pausePrefix)) throw new Error('Open a pause page first.');
    const target = targetFromPauseURL(sender.url);
    const value = await settings();
    const domain = value.enabled && matchedDomain(target, value.domains);
    const key = `pause:${sender.tab.id}`;
    let pause = (await chrome.storage.session.get(key))[key];
    if (message.type === 'pause:start') {
      const blocked = Boolean(domain) && (await refreshUsage()).blocked;
      if (blocked) {
        await clearTab(sender.tab.id);
        return {target, domain, blocked, dailyLimit: value.dailyLimit};
      }
      if (!pause || pause.target !== target) {
        pause = {target, domain, deadline: Date.now() + (domain ? value.seconds * 1000 : 0)};
        await chrome.storage.session.set({[key]: pause});
        if (domain) await count(domain, 'pauses');
      }
      return {
        ...pause, seconds: value.seconds, dailyLimit: value.dailyLimit, visitMinutes: domain ? value.visitMinutes : null, blocked,
        leftToday: domain ? leftToday(value, await storedUsage()) : null
      };
    }
    if (message.type === 'pause:continue') {
      if (domain && (await refreshUsage()).blocked) throw new Error(`That's your ${formatMinutes(value.dailyLimit)} for today. This site opens again tomorrow.`);
      if (domain && (!pause || pause.target !== target || Date.now() < pause.deadline)) throw new Error('Take a moment. Your pause is still running.');
      if (domain && !(await getVisit(domain))) await count(domain, 'visits');
      if (domain) await startVisit(domain, value);
      await chrome.tabs.update(sender.tab.id, {url: target});
      return {ok: true};
    }
    // "Go back" on the pause page: a visit you chose not to make.
    if (message.type === 'pause:leave') {
      if (domain && pause?.target === target) { await count(domain, 'turnedBack'); await clearTab(sender.tab.id); }
      return {ok: true};
    }
    throw new Error('Unknown request.');
  }).then(data => respond({data}), error => respond({error: error.message}));
  return true;
});

// ---- Navigation ----
// Backup for page loads the redirect rule never sees, such as pages a site's service worker
// serves from its own cache. Swap the page for the pause page, replacing its history entry
// so "Go back" does not land on the site again.
async function catchMissedPause({tabId, url, documentLifecycle, transitionType}, domain) {
  if ((documentLifecycle && documentLifecycle !== 'active') || transitionType === 'form_submit') return;
  if (!domain || await getVisit(domain)) return;
  const pause = pausePrefix + url;
  try {
    await chrome.scripting.executeScript({target: {tabId}, injectImmediately: true, func: next => location.replace(next), args: [pause]});
  } catch { await chrome.tabs.update(tabId, {url: pause}); }
}
chrome.webNavigation.onCommitted.addListener(details => {
  if (details.frameId !== 0) return;
  serial(async () => {
    if (details.url.startsWith(`${extensionURL}pause.html`)) return;
    await clearTab(details.tabId);
    const value = await settings();
    await catchMissedPause(details, value.enabled && matchedDomain(details.url, value.domains));
    await updateBadges(); // a tab's badge resets when it navigates
  });
});
chrome.tabs.onRemoved.addListener(tabId => serial(() => clearTab(tabId)));
chrome.alarms.onAlarm.addListener(alarm => serial(async () => {
  if (['budget', 'midnight', 'heartbeat'].includes(alarm.name)) return refreshUsage();
  if (alarm.name === 'badge') return updateBadges();
  if (!alarm.name.startsWith('visit:')) return;
  const domain = alarm.name.slice('visit:'.length);
  const visit = (await chrome.storage.session.get(alarm.name))[alarm.name];
  if (!visit) return;
  if (visit.endsAt > Date.now() + 1000) return chrome.alarms.create(alarm.name, {when: visit.endsAt});
  await count(domain, 'timedOut');
  await endVisit(domain, {closeTabs: true});
}));
