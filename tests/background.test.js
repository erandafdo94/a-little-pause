import test from 'node:test';
import assert from 'node:assert/strict';
const listeners = {};
const hook = name => ({addListener(fn) {listeners[name] = fn;}});
const store = () => {
  let data = {};
  return {
    async get(key) {
      if (key == null) return structuredClone(data);
      return Object.fromEntries([key].flat().map(k => [k, structuredClone(data[k])]));
    },
    async set(next) {Object.assign(data, structuredClone(next));},
    async remove(keys) {for (const key of [keys].flat()) delete data[key];}, async clear() {data = {};}
  };
};
let dynamic = [], session = [], navigations = [], injected = [], removed = [], scripts = [];
const tabs = new Map(); // id -> {url, windowId}
const badges = new Map();
let activeTab = null, focused = true, idleState = 'active', failRegister = false;
const alarms = new Map();
const ext = 'chrome-extension://test/';
const tabList = () => [...tabs].map(([id, tab]) => ({id, ...tab}));
globalThis.chrome = {
  runtime: {id: 'test', getURL: path => ext + path, onInstalled: hook('installed'), onStartup: hook('startup'), onMessage: hook('message')},
  alarms: {
    async create(name, options) {alarms.set(name, options);},
    async get(name) {return alarms.get(name);},
    async clearAll() {alarms.clear();},
    async getAll() {return [...alarms.keys()].map(name => ({name, ...alarms.get(name)}));},
    async clear(name) {return alarms.delete(name);},
    onAlarm: hook('alarm')
  },
  storage: {local: store(), session: store()},
  declarativeNetRequest: {
    async getDynamicRules() {return structuredClone(dynamic);},
    async updateDynamicRules({removeRuleIds = [], addRules = []}) {dynamic = dynamic.filter(r => !removeRuleIds.includes(r.id)).concat(addRules);},
    async getSessionRules() {return structuredClone(session);},
    async updateSessionRules({removeRuleIds = [], addRules = []}) {session = session.filter(r => !removeRuleIds.includes(r.id)).concat(addRules);}
  },
  tabs: {
    async update(id, options) {navigations.push({id, ...options}); if (tabs.has(id)) tabs.get(id).url = options.url;},
    async remove(id) {removed.push(id); tabs.delete(id);},
    async query({active}) {
      if (active) return activeTab ? tabList().filter(t => t.id === activeTab) : [];
      return tabList();
    },
    onRemoved: hook('removed'), onActivated: hook('activated'), onUpdated: hook('updated')
  },
  action: {
    async setBadgeText({tabId, text}) {badges.set(tabId, text);},
    async setBadgeBackgroundColor() {}
  },
  windows: {async getLastFocused() {return {id: 1, focused};}, onFocusChanged: hook('focus')},
  idle: {async queryState() {return idleState;}, setDetectionInterval() {}, onStateChanged: hook('idle')},
  webNavigation: {onCommitted: hook('committed')},
  scripting: {
    async executeScript({target, args}) {injected.push({tabId: target.tabId, url: args[0]});},
    async getRegisteredContentScripts({ids}) {return scripts.filter(s => ids.includes(s.id));},
    async unregisterContentScripts({ids}) {scripts = scripts.filter(s => !ids.includes(s.id));},
    async registerContentScripts(list) {if (failRegister) throw new Error('bad pattern'); scripts.push(...list);}
  }
};
await import('../background.js');
const popup = {id: 'test', url: ext + 'popup.html'};
const pausePage = (tabId, target = 'https://x.com/home?a=1&b=2') => ({id: 'test', tab: {id: tabId}, url: ext + 'pause.html?target=' + target});
const onSite = (tabId, url) => ({id: 'test', tab: {id: tabId}, url});
function send(message, from = popup) {
  return new Promise(resolve => listeners.message(message, from, resolve));
}
async function flush() {await send({type: 'settings:get'});}
const base = {seconds: 5, visitMinutes: 5, dailyLimit: 0, domains: ['x.com'], enabled: true};
const save = extra => send({type: 'settings:save', settings: {...base, ...extra}});
async function reset() {
  dynamic = []; session = []; scripts = []; navigations.length = 0; injected.length = 0; removed.length = 0;
  tabs.clear(); alarms.clear(); activeTab = null; focused = true; idleState = 'active';
  await chrome.storage.local.clear(); await chrome.storage.session.clear();
  await listeners.installed();
}
// Get through a tab's pause as if the countdown had finished.
async function continueFrom(tabId, target = 'https://x.com/home?a=1&b=2') {
  await send({type: 'pause:start'}, pausePage(tabId, target));
  const key = `pause:${tabId}`;
  const pause = (await chrome.storage.session.get(key))[key];
  await chrome.storage.session.set({[key]: {...pause, deadline: Date.now() - 1}});
  return send({type: 'pause:continue'}, pausePage(tabId, target));
}
// Let a visit run out, then fire its alarm.
async function expire(domain) {
  const key = `visit:${domain}`;
  const visit = (await chrome.storage.session.get(key))[key];
  await chrome.storage.session.set({[key]: {...visit, endsAt: Date.now() - 1}});
  await listeners.alarm({name: key}); await flush();
}

test('pause, then a timed visit that closes the site when it ends', async () => {
  await reset();
  assert.equal((await save({})).data.visitMinutes, 5);
  assert.equal(dynamic.length, 1);
  assert.deepEqual(scripts[0].matches, ['*://x.com/*', '*://*.x.com/*'], 'the on-page timer runs on listed sites');
  // The pause countdown is enforced and survives a refresh.
  const start = await send({type: 'pause:start'}, pausePage(7));
  assert.ok(start.data.deadline > Date.now());
  assert.equal(start.data.visitMinutes, 5);
  assert.equal((await send({type: 'pause:start'}, pausePage(7))).data.deadline, start.data.deadline, 'refresh preserves deadline');
  assert.match((await send({type: 'pause:continue'}, pausePage(7))).error, /still running/);
  assert.equal(navigations.length, 0); assert.equal(session.length, 0);
  // Continue starts a 5-minute visit across tabs.
  tabs.set(7, {url: ext + 'pause.html?target=https://x.com/home?a=1&b=2', windowId: 1});
  assert.ok((await continueFrom(7)).data.ok);
  assert.equal(navigations[0].url, 'https://x.com/home?a=1&b=2');
  assert.deepEqual(session[0].condition.requestDomains, ['x.com']);
  const endsAt = alarms.get('visit:x.com').when;
  assert.ok(Math.abs(endsAt - Date.now() - 5 * 60000) < 1000);
  // The on-page timer sees the visit.
  const timer = await send({type: 'timer:get'}, onSite(7, 'https://x.com/home'));
  assert.equal(timer.data.endsAt, endsAt);
  assert.equal((await send({type: 'timer:get'}, onSite(7, 'https://example.com/'))).data, null, 'unlisted sites get no timer');
  // Other tabs on the site ride along; navigation does not re-pause.
  tabs.set(8, {url: 'https://sub.x.com/next', windowId: 1});
  tabs.set(9, {url: 'https://example.com/', windowId: 1});
  listeners.committed({frameId: 0, tabId: 8, url: 'https://sub.x.com/next'}); await flush();
  assert.equal(injected.length, 0);
  await listeners.alarm({name: 'visit:x.com'}); await flush();
  assert.deepEqual(removed, [], 'an early alarm does not cut the visit short');
  // When the visit ends, the site's tabs close and the pause is back.
  await expire('x.com');
  assert.deepEqual(removed.sort(), [7, 8]);
  assert.ok(tabs.has(9), 'other sites stay open');
  assert.equal(session.length, 0);
  assert.equal((await send({type: 'timer:get'}, onSite(9, 'https://x.com/'))).data.endsAt, null);
  listeners.committed({frameId: 0, tabId: 9, url: 'https://x.com/home', documentLifecycle: 'active', transitionType: 'typed'}); await flush();
  assert.deepEqual(injected, [{tabId: 9, url: ext + 'pause.html?target=https://x.com/home'}], 'a load the redirect missed is still paused');
  listeners.committed({frameId: 0, tabId: 9, url: 'https://x.com/home', documentLifecycle: 'prerender'});
  listeners.committed({frameId: 0, tabId: 9, url: 'https://x.com/login', documentLifecycle: 'active', transitionType: 'form_submit'});
  listeners.committed({frameId: 0, tabId: 9, url: ext + 'pause.html?target=https://x.com/home'}); await flush();
  assert.equal(injected.length, 1, 'prerenders, form posts and the pause page itself are skipped');
});

test('closing the last tab of a window shows a new-tab page instead', async () => {
  await reset(); await save({});
  tabs.set(1, {url: 'https://x.com/', windowId: 5});
  await continueFrom(1, 'https://x.com/');
  await expire('x.com');
  assert.deepEqual(removed, []);
  assert.equal(tabs.get(1).url, 'chrome://newtab/');
});

test("I'm done and End visits close the site straight away", async () => {
  await reset(); await save({domains: ['x.com', 'y.com']});
  tabs.set(1, {url: 'https://x.com/', windowId: 1}); tabs.set(2, {url: 'https://y.com/', windowId: 1}); tabs.set(3, {url: 'https://example.com/', windowId: 1});
  await continueFrom(1, 'https://x.com/'); await continueFrom(2, 'https://y.com/');
  assert.equal(session.length, 2);
  assert.ok((await send({type: 'visit:end'}, onSite(1, 'https://x.com/'))).data.ok);
  assert.deepEqual(removed, [1]); assert.equal(session.length, 1);
  assert.match((await send({type: 'visits:end'}, pausePage(2))).error, /Open the extension/);
  assert.deepEqual((await send({type: 'visits:end'})).data.domains, ['y.com']);
  assert.deepEqual(removed, [1, 2]); assert.equal(session.length, 0);
});

test('settings changes keep running visits in sync', async () => {
  await reset(); await save({});
  tabs.set(1, {url: 'https://x.com/', windowId: 1}); tabs.set(2, {url: 'https://other.com/', windowId: 1});
  await continueFrom(1, 'https://x.com/');
  const startedAt = alarms.get('visit:x.com').when - 5 * 60000;
  await save({visitMinutes: 15});
  assert.equal(session.length, 1, 'the visit carries on');
  assert.ok(Math.abs(alarms.get('visit:x.com').when - (startedAt + 15 * 60000)) < 1000, 'and follows the new length');
  assert.equal((await send({type: 'timer:get'}, onSite(1, 'https://x.com/'))).data.endsAt, alarms.get('visit:x.com').when, 'the on-page timer agrees');
  // Adding a site pauses tabs already on it.
  navigations.length = 0;
  await save({visitMinutes: 15, domains: ['x.com', 'other.com']});
  assert.deepEqual(navigations.map(n => n.url), [ext + 'pause.html?target=https://other.com/']);
  assert.equal(session.length, 1, 'adding a site leaves other visits alone');
  assert.equal(scripts[0].matches.length, 4);
  // Removing a site ends its visit; turning everything off removes the timer script.
  await save({visitMinutes: 15, domains: ['other.com']});
  assert.equal(session.length, 0);
  await save({visitMinutes: 15, domains: ['other.com'], enabled: false});
  assert.equal(dynamic.length, 0); assert.equal(scripts.length, 0);
  assert.match((await save({}).then(() => send({type: 'settings:save', settings: base}, pausePage(1)))).error, /Open the extension/);
  const disabled = await send({type: 'pause:start'}, pausePage(8, 'https://nope.com/'));
  assert.ok(disabled.data.deadline <= Date.now());
});

test('daily budget counts time on listed sites, then blocks them until midnight', async () => {
  await reset();
  const realNow = Date.now;
  let now = new Date(2026, 11, 21, 9, 0).getTime();
  Date.now = () => now;
  try {
    await save({dailyLimit: 120, visitMinutes: 240});
    tabs.set(30, {url: 'https://x.com/home', windowId: 1}); tabs.set(31, {url: 'https://example.com/', windowId: 1});
    activeTab = 30; listeners.activated({tabId: 30}); await flush();
    assert.equal(alarms.get('budget').when, now + 120 * 60000, 'a budget alarm fires when time runs out');
    now += 30 * 60000;
    assert.equal((await send({type: 'timer:get'}, onSite(30, 'https://x.com/home'))).data.leftToday, 90 * 60000, 'the on-page timer counts the stretch in progress');
    activeTab = 31; listeners.activated({tabId: 31}); await flush();
    assert.equal((await send({type: 'usage:get'})).data.ms, 30 * 60000);
    now += 60 * 60000;
    assert.equal((await send({type: 'usage:get'})).data.ms, 30 * 60000, 'unlisted sites do not count');
    activeTab = 30; listeners.activated({tabId: 30}); await flush();
    now += 20 * 60000; focused = false; listeners.focus(-1); await flush();
    now += 60 * 60000; focused = true;
    idleState = 'idle'; listeners.idle('idle'); await flush();
    assert.equal((await send({type: 'usage:get'})).data.ms, 50 * 60000, 'unfocused and idle time do not count');
    idleState = 'active'; listeners.idle('active'); await flush();
    await continueFrom(32, 'https://x.com/');
    assert.equal(session.length, 1);
    navigations.length = 0;
    now += 70 * 60000;
    await listeners.alarm({name: 'budget'}); await flush();
    assert.ok((await send({type: 'usage:get'})).data.blocked);
    assert.equal(session.length, 0, 'running visits end');
    assert.deepEqual(navigations.map(n => n.url), [ext + 'pause.html?target=https://x.com/home'], 'open tabs on listed sites are sent to the pause page');
    assert.equal(alarms.get('midnight').when, new Date(2026, 11, 22).getTime());
    const start = await send({type: 'pause:start'}, pausePage(30, 'https://x.com/home'));
    assert.ok(start.data.blocked);
    assert.match((await continueFrom(30, 'https://x.com/home')).error, /2 h for today/);
    for (const loose of [{enabled: false}, {dailyLimit: 0}, {dailyLimit: 180}, {domains: []}]) {
      assert.match((await save({dailyLimit: 120, ...loose})).error, /blocked for today/);
    }
    assert.ok((await save({dailyLimit: 60, domains: ['x.com', 'y.com']})).data, 'stricter settings are allowed');
    activeTab = 31;
    now = new Date(2026, 11, 22, 0, 0, 1).getTime();
    await listeners.alarm({name: 'midnight'}); await flush();
    const tomorrow = (await send({type: 'usage:get'})).data;
    assert.ok(!tomorrow.blocked); assert.equal(tomorrow.ms, 0);
    assert.ok(!(await send({type: 'pause:start'}, pausePage(33))).data.blocked);
  } finally { Date.now = realNow; }
});

test('review fixes: budget checks use up-to-date usage and blocks are applied once', async () => {
  await reset();
  const realNow = Date.now;
  let now = new Date(2026, 11, 21, 9, 0).getTime();
  Date.now = () => now;
  try {
    await save({dailyLimit: 30, visitMinutes: 240});
    tabs.set(1, {url: 'https://x.com/', windowId: 1}); tabs.set(2, {url: 'https://example.com/', windowId: 1});
    activeTab = 1; listeners.activated({tabId: 1}); await flush();
    assert.deepEqual(alarms.get('heartbeat'), {periodInMinutes: 1}, 'a heartbeat banks time while counting');
    now += 10 * 60000;
    await listeners.alarm({name: 'heartbeat'}); await flush();
    assert.equal((await chrome.storage.local.get('usage')).usage.ms, 10 * 60000);
    // A restart only drops the time since the last heartbeat.
    now += 30 * 1000;
    await listeners.startup(); await flush();
    assert.equal((await chrome.storage.local.get('usage')).usage.ms, 10 * 60000 + 30 * 1000 - 30 * 1000);
    // Budget runs out with no event in between: loosening is still refused.
    listeners.activated({tabId: 1}); await flush();
    now += 21 * 60000;
    assert.match((await save({dailyLimit: 0, visitMinutes: 240})).error, /blocked for today/);
    assert.equal((await send({type: 'settings:get'})).data.dailyLimit, 30, 'looser settings were not applied');
    assert.ok(!alarms.has('heartbeat'), 'no heartbeat while blocked');
    // The block is enforced once, not on every recount.
    navigations.length = 0;
    tabs.set(3, {url: 'https://x.com/again', windowId: 1});
    listeners.activated({tabId: 2}); await flush();
    assert.deepEqual(navigations, [], 'recounts while blocked do not redo enforcement');
    // A blocked pause page keeps no countdown, so a fresh one starts when the block lifts.
    const blocked = await send({type: 'pause:start'}, pausePage(3, 'https://x.com/again'));
    assert.ok(blocked.data.blocked);
    assert.equal((await chrome.storage.session.get('pause:3'))['pause:3'], undefined);
    now = new Date(2026, 11, 22, 0, 0, 1).getTime();
    await listeners.alarm({name: 'midnight'}); alarms.delete('midnight'); await flush();
    const fresh = await send({type: 'pause:start'}, pausePage(3, 'https://x.com/again'));
    assert.ok(!fresh.data.blocked);
    assert.equal(fresh.data.deadline, now + 5000, 'the pause countdown starts over');
  } finally { Date.now = realNow; }
});

test('review fixes: continuing re-checks the budget first', async () => {
  await reset();
  const realNow = Date.now;
  let now = new Date(2026, 11, 21, 9, 0).getTime();
  Date.now = () => now;
  try {
    await save({dailyLimit: 30});
    tabs.set(1, {url: 'https://x.com/', windowId: 1});
    activeTab = 1; listeners.activated({tabId: 1}); await flush();
    await send({type: 'pause:start'}, pausePage(4, 'https://x.com/'));
    now += 31 * 60000; // budget ran out, no event yet
    await chrome.storage.session.set({'pause:4': {target: 'https://x.com/', domain: 'x.com', deadline: now - 1}});
    assert.match((await send({type: 'pause:continue'}, pausePage(4, 'https://x.com/'))).error, /for today/);
    assert.equal(session.length, 0, 'no visit starts');
  } finally { Date.now = realNow; }
});

test('review fixes: a failed timer registration rolls back the whole save', async () => {
  await reset(); await save({});
  failRegister = true;
  try {
    assert.match((await save({domains: ['x.com', 'y.com']})).error, /bad pattern/);
  } finally { failRegister = false; }
  assert.deepEqual(dynamic[0].condition.requestDomains, ['x.com'], 'redirect rules are rolled back');
  assert.deepEqual((await send({type: 'settings:get'})).data.domains, ['x.com']);
});

test('toolbar timer and stats', async () => {
  await reset();
  const realNow = Date.now;
  let now = new Date(2026, 11, 21, 9, 0).getTime();
  Date.now = () => now;
  try {
    await save({domains: ['x.com', 'y.com']}); // no budget: time is still counted for stats
    const stats = async () => (await send({type: 'stats:get'}, {id: 'test', url: ext + 'stats.html'})).data;
    tabs.set(1, {url: ext + 'pause.html?target=https://x.com/', windowId: 1}); tabs.set(2, {url: 'https://example.com/', windowId: 1});
    // Pause, go back.
    await send({type: 'pause:start'}, pausePage(1, 'https://x.com/'));
    await send({type: 'pause:start'}, pausePage(1, 'https://x.com/')); // a refresh is not another pause
    await send({type: 'pause:leave'}, pausePage(1, 'https://x.com/'));
    // Pause again, continue: a visit with a toolbar countdown.
    await continueFrom(1, 'https://x.com/');
    listeners.committed({frameId: 0, tabId: 1, url: 'https://x.com/'}); await flush();
    assert.equal(badges.get(1), '5m'); assert.equal(badges.get(2), '');
    assert.ok(alarms.has('badge'));
    // 3 minutes looking at x.com, then 2 at y.com (via a visit too).
    activeTab = 1; listeners.activated({tabId: 1}); await flush();
    now += 3 * 60000;
    assert.equal((await send({type: 'timer:get'}, onSite(1, 'https://x.com/'))).data.leftToday, null);
    await listeners.alarm({name: 'badge'}); await flush();
    assert.equal(badges.get(1), '2m');
    tabs.set(3, {url: 'https://y.com/', windowId: 1});
    await continueFrom(3, 'https://y.com/');
    activeTab = 3; listeners.activated({tabId: 3}); await flush();
    now += 2 * 60000;
    // x.com's visit runs out; y.com is ended early with I'm done.
    await expire('x.com');
    await send({type: 'visit:end'}, onSite(3, 'https://y.com/'));
    const s = await stats();
    const today = s.days[s.today];
    assert.equal(s.usedToday, 5 * 60000);
    assert.equal(today.sites['x.com'].ms, 3 * 60000);
    assert.equal(today.sites['y.com'].ms, 2 * 60000);
    assert.equal(today.pauses, 3, 'two pauses on x.com and one on y.com');
    assert.equal(today.turnedBack, 1);
    assert.equal(today.visits, 2);
    assert.equal(today.timedOut, 1); assert.equal(today.endedEarly, 1);
    assert.ok(!alarms.has('badge'), 'the toolbar timer stops with no visits running');
    assert.match((await send({type: 'stats:get'}, onSite(2, 'https://x.com/'))).error, /Open the extension/, 'web pages cannot read stats');
  } finally { Date.now = realNow; }
});
