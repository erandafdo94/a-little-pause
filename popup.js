import { normalizeDomain, matchedDomain, targetFromPauseURL } from './core.js';
const $ = id => document.getElementById(id);
let settings;
let currentDomain;
async function request(type, extra = {}) {
  const response = await chrome.runtime.sendMessage({type, ...extra});
  if (response.error) throw new Error(response.error);
  return response.data;
}
function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}
function draw() {
  $('enabled').checked = settings.enabled;
  $('seconds').value = settings.seconds;
  $('site-count').textContent = `${settings.domains.length} ${settings.domains.length === 1 ? 'site' : 'sites'}`;
  $('sites').replaceChildren();
  if (!settings.domains.length) {
    const empty = document.createElement('li'); empty.className = 'empty';
    empty.textContent = 'Start with the site you open on autopilot.'; $('sites').append(empty);
  }
  for (const domain of settings.domains) {
    const li = document.createElement('li');
    const name = document.createElement('span'); name.textContent = domain;
    const remove = document.createElement('button'); remove.textContent = 'Remove'; remove.className = 'remove';
    remove.setAttribute('aria-label', `Remove ${domain}`);
    remove.addEventListener('click', () => save({...settings, domains: settings.domains.filter(d => d !== domain)}, `${domain} removed.`).catch(showError));
    li.append(name, remove); $('sites').append(li);
  }
  const included = currentDomain && matchedDomain(`https://${currentDomain}`, settings.domains);
  $('add-current').disabled = !currentDomain || Boolean(included);
  $('add-current').textContent = included ? 'Already on your list' : '+ Add this site';
}
let saving = false;
async function save(next, message) {
  if (saving) return;
  saving = true;
  try { settings = await request('settings:save', {settings: next}); draw(); status(message); }
  finally { saving = false; }
}
function showError(error) { status(error.message, true); }
async function add(raw) {
  const domain = normalizeDomain(raw);
  await save({...settings, domains: [...new Set([...settings.domains, domain])]}, `Added ${domain}, including its subdomains.`);
}
$('site-form').addEventListener('submit', async event => {
  event.preventDefault();
  try { await add($('domain').value); $('domain').value = ''; } catch (error) { showError(error); }
});
$('add-current').addEventListener('click', () => add(currentDomain).catch(showError));
$('duration-form').addEventListener('submit', event => {
  event.preventDefault(); save({...settings, seconds: Number($('seconds').value)}, 'Pause duration saved.').catch(showError);
});
$('reset-approvals').addEventListener('click', async () => {
  $('reset-approvals').disabled = true;
  try {
    const {domains} = await request('approvals:reset');
    status(domains.length ? `Pauses are back on for ${domains.join(', ')}.` : 'No open passes. Every site will pause.');
  } catch (error) { showError(error); }
  finally { $('reset-approvals').disabled = false; }
});
// If Chrome's site access is set to "On click" or "On specific sites", the redirect rule silently does nothing.
const siteAccess = {origins: ['http://*/*', 'https://*/*']};
async function checkAccess() { $('access').hidden = await chrome.permissions.contains(siteAccess); }
$('grant').addEventListener('click', async () => {
  let granted = false;
  try { granted = await chrome.permissions.request(siteAccess); } catch {}
  if (granted) { status('Allowed. Your sites will pause from the next visit.'); return checkAccess(); }
  // Chrome often refuses this request without a prompt, so open the setting instead.
  await chrome.tabs.create({url: `chrome://extensions/?id=${chrome.runtime.id}`});
  window.close();
});
$('enabled').addEventListener('change', () => save({...settings, enabled: $('enabled').checked}, $('enabled').checked ? 'Pauses enabled.' : 'Pauses turned off.').catch(error => {draw(); showError(error);}));
try {
  settings = await request('settings:get');
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  try {
    let url = tab?.url ?? '';
    if (url.startsWith(chrome.runtime.getURL('pause.html'))) url = targetFromPauseURL(url);
    currentDomain = normalizeDomain(url);
  } catch { currentDomain = null; }
  $('current-site').textContent = currentDomain ?? 'Open a website to add it';
  draw();
  await checkAccess();
} catch (error) { showError(error); }
