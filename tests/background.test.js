import test from 'node:test';
import assert from 'node:assert/strict';
const listeners = {};
const hook = name => ({addListener(fn) {listeners[name] = fn;}});
const store = () => {
  let data = {};
  return {
    async get(key) {return {[key]: data[key]};},
    async set(next) {Object.assign(data, structuredClone(next));},
    async remove(key) {delete data[key];}, async clear() {data = {};}
  };
};
let dynamic = [], session = [], navigations = [], injected = [];
const alarms = new Map();
const ext = 'chrome-extension://test/';
globalThis.chrome = {
  runtime: {id: 'test', getURL: path => ext + path, onInstalled: hook('installed'), onStartup: hook('startup'), onMessage: hook('message')},
  alarms: {
    async create(name, options) {alarms.set(name, options);},
    async get(name) {return alarms.get(name);},
    async clearAll() {alarms.clear();},
    onAlarm: hook('alarm')
  },
  storage: {local: store(), session: store()},
  declarativeNetRequest: {
    async getDynamicRules() {return structuredClone(dynamic);},
    async updateDynamicRules({removeRuleIds = [], addRules = []}) {dynamic = dynamic.filter(r => !removeRuleIds.includes(r.id)).concat(addRules);},
    async getSessionRules() {return structuredClone(session);},
    async updateSessionRules({removeRuleIds = [], addRules = []}) {session = session.filter(r => !removeRuleIds.includes(r.id)).concat(addRules);}
  },
  tabs: {async update(id, options) {navigations.push({id, ...options});}, onRemoved: hook('removed')},
  webNavigation: {onCommitted: hook('committed')},
  scripting: {async executeScript({target, args}) {injected.push({tabId: target.tabId, url: args[0]});}}
};
await import('../background.js');
const popup = {id: 'test', url: ext + 'popup.html'};
const sender = tabId => ({id: 'test', tab: {id: tabId}, url: ext + 'pause.html?target=https://x.com/home?a=1&b=2'});
function send(message, from = popup) {
  return new Promise(resolve => listeners.message(message, from, resolve));
}
async function flush() {await send({type: 'settings:get'});}
test('settings, enforced countdown, shared site approvals and expiration', async () => {
  await listeners.installed();
  let result = await send({type: 'settings:save', settings: {seconds: 5, domains: ['x.com'], enabled: true}});
  assert.equal(result.data.seconds, 5); assert.equal(dynamic.length, 1);
  const start = await send({type: 'pause:start'}, sender(7));
  assert.ok(start.data.deadline > Date.now());
  assert.equal((await send({type: 'pause:start'}, sender(7))).data.deadline, start.data.deadline, 'refresh preserves deadline');
  assert.match((await send({type: 'pause:continue'}, sender(7))).error, /still running/);
  assert.equal(navigations.length, 0); assert.equal(session.length, 0);
  await chrome.storage.session.set({'pause:7': {...start.data, deadline: Date.now() - 1}});
  assert.ok((await send({type: 'pause:continue'}, sender(7))).data.ok);
  assert.equal(navigations[0].url, 'https://x.com/home?a=1&b=2');
  assert.equal(session[0].condition.tabIds, undefined);
  const expires = alarms.get("approval:1").when;
  assert.ok(Math.abs(expires - Date.now() - 600000) < 1000);
  assert.deepEqual(session[0].condition.requestDomains, ['x.com']);
  listeners.committed({frameId: 0, tabId: 7, url: 'https://sub.x.com/next'}); await flush();
  assert.equal(session.length, 1, 'same-site browsing remains allowed');
  listeners.committed({frameId: 0, tabId: 7, url: 'https://example.com'}); await flush();
  assert.equal(session.length, 1, 'approval survives leaving the site');
  assert.equal(injected.length, 0, 'approved and unlisted sites are left alone'); 
  alarms.delete('approval:1');
  await listeners.alarm({name: 'approval:1'});
  assert.equal(session.length, 0, 'expiration rearms the pause across tabs');
  listeners.committed({frameId: 0, tabId: 9, url: 'https://x.com/home', documentLifecycle: 'active', transitionType: 'typed'}); await flush();
  assert.deepEqual(injected, [{tabId: 9, url: ext + 'pause.html?target=https://x.com/home'}], 'a load the redirect missed is still paused');
  listeners.committed({frameId: 0, tabId: 9, url: 'https://x.com/home', documentLifecycle: 'prerender', transitionType: 'typed'});
  listeners.committed({frameId: 0, tabId: 9, url: 'https://x.com/login', documentLifecycle: 'active', transitionType: 'form_submit'});
  listeners.committed({frameId: 0, tabId: 9, url: ext + 'pause.html?target=https://x.com/home'}); await flush();
  assert.equal(injected.length, 1, 'prerenders, form posts and the pause page itself are skipped');
  assert.equal((await chrome.storage.session.get('pause:7'))['pause:7'], undefined);
  await chrome.storage.session.set({'pause:7': {...start.data, deadline: Date.now() - 1}});
  assert.ok((await send({type: 'pause:continue'}, sender(7))).data.ok);
  assert.equal(session.length, 1);
  assert.match((await send({type: 'approvals:reset'}, sender(7))).error, /Open the extension/);
  assert.equal(session.length, 1, 'pause pages cannot reset approvals');
  assert.deepEqual((await send({type: 'approvals:reset'})).data.domains, ['x.com']);
  assert.equal(session.length, 0, 'reset rearms the pause immediately');
  assert.equal(alarms.size, 0);
  assert.deepEqual((await send({type: 'approvals:reset'})).data.domains, []);
  result = await send({type: 'settings:save', settings: {seconds: 10, domains: ['x.com'], enabled: true}}, sender(7));
  assert.match(result.error, /Open the extension/);
  await send({type: 'settings:save', settings: {seconds: 10, domains: ['x.com'], enabled: false}});
  assert.equal(dynamic.length, 0);
  const disabled = await send({type: 'pause:start'}, sender(8));
  assert.ok(disabled.data.deadline <= Date.now());
  assert.ok((await send({type: 'pause:continue'}, sender(8))).data.ok);
});
