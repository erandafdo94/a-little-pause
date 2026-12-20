import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDomain, matchedDomain, validateSettings, redirectRules, targetFromPauseURL, accrue, formatMinutes } from '../core.js';
test('normalizes URLs and www while preserving a deliberately chosen subdomain', () => {
  assert.equal(normalizeDomain(' HTTPS://WWW.X.COM/home?a=1 '), 'x.com');
  assert.equal(normalizeDomain('news.example.com/articles'), 'news.example.com');
  assert.equal(normalizeDomain('example.com.'), 'example.com');
  assert.equal(normalizeDomain('münich.de'), 'xn--mnich-kva.de');
  for (const bad of ['', 'not a website', 'chrome://extensions', 'https://user:pass@x.com', '-bad.com', 'com']) assert.throws(() => normalizeDomain(bad));
});
test('covers all paths and subdomains with strict hostname boundaries', () => {
  for (const url of ['https://x.com', 'http://x.com/a?q=x', 'https://www.x.com', 'https://a.b.x.com/a']) assert.equal(matchedDomain(url, ['x.com']), 'x.com');
  for (const url of ['https://notx.com', 'https://x.com.evil.org', 'https://example.org/x.com', 'https://x.com@evil.org', 'chrome://x.com', 'bad']) assert.equal(matchedDomain(url, ['x.com']), null);
  assert.equal(matchedDomain('https://a.x.com', ['a.x.com', 'x.com']), 'x.com');
});
test('validates duration and deduplicates normalized domains', () => {
  assert.deepEqual(validateSettings({seconds: 5, enabled: true, domains: ['x.com', 'www.x.com']}), {seconds: 5, visitMinutes: 5, dailyLimit: 0, enabled: true, domains: ['x.com']});
  assert.equal(validateSettings({seconds: 5, visitMinutes: 15, domains: []}).visitMinutes, 15);
  for (const visitMinutes of [0, 241, 1.5, 'oops']) assert.throws(() => validateSettings({seconds: 5, visitMinutes, domains: []}));
  for (const seconds of [0, -1, 301, 2.5, 'oops']) assert.throws(() => validateSettings({seconds, domains: []}));
});
test('redirect rule intercepts only top-level GET navigation on selected domains', () => {
  const config = {enabled: true, domains: ['x.com']};
  const [rule] = redirectRules(config, 'chrome-extension://test/');
  assert.deepEqual(rule.condition.requestDomains, ['x.com']);
  assert.deepEqual(rule.condition.resourceTypes, ['main_frame']);
  assert.deepEqual(rule.condition.requestMethods, ['get']);
  const target = 'https://x.com/search?q=one%26two&lang=en#latest';
  const pause = target.replace(new RegExp(rule.condition.regexFilter), match => rule.action.redirect.regexSubstitution.replace('\\0', match));
  assert.equal(targetFromPauseURL(pause), target);
  assert.deepEqual(redirectRules({...config, enabled: false}, 'ext/'), []);
  assert.deepEqual(redirectRules({...config, domains: []}, 'ext/'), []);
  assert.throws(() => targetFromPauseURL('chrome-extension://test/pause.html?target=javascript:alert(1)'));
});

test('usage accrues per local day and a stretch over midnight counts toward the new day', () => {
  const nine = new Date(2026, 11, 21, 9).getTime();
  let u = accrue(undefined, nine, true);
  u = accrue(u, nine + 60000, false);
  assert.equal(u.ms, 60000); assert.equal(u.since, null);
  const late = accrue(accrue(undefined, new Date(2026, 11, 21, 23, 50).getTime(), true), new Date(2026, 11, 22, 0, 5).getTime(), true);
  assert.equal(late.day, '2026-12-22'); assert.equal(late.ms, 5 * 60000);
  for (const dailyLimit of [-1, 1441, 1.5]) assert.throws(() => validateSettings({seconds: 5, dailyLimit, domains: []}));
  assert.equal(formatMinutes(120), '2 h'); assert.equal(formatMinutes(95), '1 h 35 min'); assert.equal(formatMinutes(5), '5 min');
});
