import { DEFAULTS, validateSettings, matchedDomain, redirectRules, targetFromPauseURL } from './core.js';
const extensionURL = chrome.runtime.getURL('');
let work = Promise.resolve();
function serial(task) {
  const result = work.then(task);
  work = result.catch(error => console.error(error));
  return result;
}
async function settings() {
  return (await chrome.storage.local.get('settings')).settings ?? DEFAULTS;
}
async function setRules(value) {
  const old = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(r => r.id), addRules: redirectRules(value, extensionURL) });
}
const approvalDuration = 10 * 60 * 1000;
async function clearTab(tabId) {
  await chrome.storage.session.remove(`pause:${tabId}`);
}
async function resetVisits() {
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: rules.map(r => r.id)});
  await chrome.alarms.clearAll();
  await chrome.storage.session.clear();
  return rules.flatMap(r => r.condition?.requestDomains ?? []);
}
chrome.runtime.onInstalled.addListener(() => serial(async () => {
  const value = await settings();
  await setRules(value);
  await chrome.storage.local.set({settings: value});
  await resetVisits();
}));
chrome.runtime.onStartup.addListener(() => serial(async () => { await setRules(await settings()); await resetVisits(); }));
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  serial(async () => {
    if (message.type === 'settings:get') return settings();
    const fromPopup = sender.url?.startsWith(`${extensionURL}popup.html`);
    if (message.type === 'approvals:reset') {
      if (!fromPopup) throw new Error('Open the extension to change settings.');
      return {domains: await resetVisits()};
    }
    if (message.type === 'settings:save') {
      // Only the extension's popup/settings page can change preferences.
      if (!fromPopup) throw new Error('Open the extension to change settings.');
      const value = validateSettings(message.settings);
      const previous = await settings();
      await setRules(value);
      try { await chrome.storage.local.set({settings: value}); }
      catch (error) { await setRules(previous); throw error; }
      await resetVisits();
      return value;
    }
    if (!sender.tab || !sender.url?.startsWith(`${extensionURL}pause.html?target=`)) throw new Error('Open a pause page first.');
    const target = targetFromPauseURL(sender.url);
    const value = await settings();
    const domain = value.enabled && matchedDomain(target, value.domains);
    const key = `pause:${sender.tab.id}`;
    let visit = (await chrome.storage.session.get(key))[key];
    if (message.type === 'pause:start') {
      if (!visit || visit.target !== target) {
        visit = {target, domain, deadline: Date.now() + (domain ? value.seconds * 1000 : 0)};
        await chrome.storage.session.set({[key]: visit});
      }
      return visit;
    }
    if (message.type === 'pause:continue') {
      if (domain && (!visit || visit.target !== target || Date.now() < visit.deadline)) throw new Error('Take a moment. Your pause is still running.');
      if (domain) {
        const id = value.domains.indexOf(domain) + 1;
        const alarm = `approval:${id}`;
        if (!(await chrome.alarms.get(alarm))) {
          await chrome.alarms.create(alarm, {when: Date.now() + approvalDuration});
        }
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id], addRules: [{
          id, priority: 100,
          action: {type: 'allow'}, condition: {requestDomains: [domain], resourceTypes: ['main_frame']}
        }] });
      }
      await chrome.tabs.update(sender.tab.id, {url: target});
      return {ok: true};
    }
    throw new Error('Unknown request.');
  }).then(data => respond({data}), error => respond({error: error.message}));
  return true;
});
// Backup for page loads the redirect rule never sees, such as pages a site's service worker
// serves from its own cache. Swap the page for the pause page, replacing its history entry
// so "Go back" does not land on the site again.
async function catchMissedPause({tabId, url, documentLifecycle, transitionType}) {
  if ((documentLifecycle && documentLifecycle !== 'active') || transitionType === 'form_submit') return;
  const value = await settings();
  const domain = value.enabled && matchedDomain(url, value.domains);
  if (!domain) return;
  const approvals = await chrome.declarativeNetRequest.getSessionRules();
  if (approvals.some(rule => rule.condition.requestDomains?.includes(domain))) return;
  const pause = `${extensionURL}pause.html?target=${url}`;
  try {
    await chrome.scripting.executeScript({target: {tabId}, injectImmediately: true, func: next => location.replace(next), args: [pause]});
  } catch { await chrome.tabs.update(tabId, {url: pause}); }
}
chrome.webNavigation.onCommitted.addListener(details => {
  if (details.frameId !== 0) return;
  serial(async () => {
    if (details.url.startsWith(`${extensionURL}pause.html`)) return;
    await clearTab(details.tabId);
    await catchMissedPause(details);
  });
});
chrome.tabs.onRemoved.addListener(tabId => serial(() => clearTab(tabId)));
chrome.alarms.onAlarm.addListener(alarm => serial(async () => {
  if (!alarm.name.startsWith('approval:')) return;
  if (await chrome.alarms.get(alarm.name)) return;
  const id = Number(alarm.name.slice('approval:'.length));
  await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: [id]});
}));
