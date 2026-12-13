import { targetFromPauseURL } from './core.js';
const $ = id => document.getElementById(id);
let timer;
let cancelled = false;
async function request(type) {
  const response = await chrome.runtime.sendMessage({type});
  if (response.error) throw new Error(response.error);
  return response.data;
}
function fail(error) {
  clearInterval(timer);
  $('message').textContent = error.message;
  $('retry').hidden = false;
}
async function proceed() {
  clearInterval(timer);
  $('continue').disabled = true;
  $('message').textContent = 'Opening your site…';
  $('retry').hidden = true;
  try { await request('pause:continue'); } catch (error) { fail(error); }
}
$('leave').addEventListener('click', async () => {
  cancelled = true; clearInterval(timer);
  try {
    const tab = await chrome.tabs.getCurrent();
    try { await chrome.tabs.goBack(tab.id); }
    catch { await chrome.tabs.update(tab.id, {url: 'chrome://newtab/'}); }
  } catch (error) { fail(error); }
});
$('continue').addEventListener('click', proceed);
$('retry').addEventListener('click', () => location.reload());
try {
  const target = targetFromPauseURL(location.href);
  $('destination').textContent = new URL(target).hostname;
  const visit = await request('pause:start');
  const tick = () => {
    if (cancelled) return;
    const remaining = Math.max(0, Math.ceil((visit.deadline - Date.now()) / 1000));
    $('countdown').textContent = remaining;
    document.title = remaining ? `${remaining}s · A Little Pause` : 'Ready · A Little Pause';
    if (!remaining) {
      clearInterval(timer);
      $('continue').disabled = false;
      $('message').textContent = 'Ready when you are. Go back or continue to your site.';
    }
  };
  timer = setInterval(tick, 100); tick();
} catch (error) { fail(error); }
