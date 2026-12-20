import './theme.js';
import { DEFAULTS, targetFromPauseURL, formatMinutes, isBlocked, matchedDomain } from './core.js';
const $ = id => document.getElementById(id);
let timer;
let cancelled = false;
const ringLength = 2 * Math.PI * 96;
$('ring').style.strokeDasharray = ringLength;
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
  await request('pause:leave').catch(() => {}); // counted in your stats as a visit you chose not to make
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
  if (visit.blocked) showBlocked(visit);
  else startCountdown(visit);
  // Reload when the daily limit starts or ends (for example at midnight) while this page is open.
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local' || !(changes.usage || changes.settings)) return;
    const stored = await chrome.storage.local.get(['settings', 'usage']);
    const value = {...DEFAULTS, ...stored.settings};
    const blocked = isBlocked(value, stored.usage, Date.now()) && Boolean(matchedDomain(target, value.domains));
    if (blocked !== visit.blocked) location.reload();
  });
} catch (error) { fail(error); }
function minutesLeft(ms) { return formatMinutes(Math.ceil(ms / 60000)); }
function showBlocked(visit) {
  document.title = 'Blocked for today · A Little Pause';
  document.querySelector('.pause-content > .eyebrow').textContent = 'Done for today';
  document.querySelector('.pause-content h1').textContent = 'That’s enough for today.';
  document.querySelector('.pause-content > .muted').textContent = `You’ve used your ${formatMinutes(visit.dailyLimit)} on these sites.`;
  document.querySelector('.countdown').hidden = true;
  $('continue').hidden = true;
  $('message').textContent = 'Your listed sites open again tomorrow.';
}
function startCountdown(visit) {
  const tick = () => {
    if (cancelled) return;
    const left = Math.max(0, visit.deadline - Date.now());
    const remaining = Math.ceil(left / 1000);
    $('countdown').textContent = remaining;
    // The ring drains as the pause runs out.
    const total = (visit.seconds ?? remaining) * 1000;
    $('ring').style.strokeDashoffset = ringLength * (1 - (total ? Math.min(1, left / total) : 0));
    document.title = remaining ? `${remaining}s · A Little Pause` : 'Ready · A Little Pause';
    if (!remaining) {
      clearInterval(timer);
      $('continue').disabled = false;
      const notes = [];
      if (visit.visitMinutes != null) notes.push(`You get ${formatMinutes(visit.visitMinutes)}, then it closes.`);
      if (visit.leftToday != null) notes.push(`${minutesLeft(visit.leftToday)} left today.`);
      $('message').textContent = notes.length ? `Ready when you are. ${notes.join(' ')}` : 'Ready when you are. Go back or continue to your site.';
    }
  };
  timer = setInterval(tick, 100); tick();
}
