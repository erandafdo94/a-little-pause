import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDomain, matchedDomain, validateSettings, redirectRules, targetFromPauseURL } from '../core.js';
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
  assert.deepEqual(validateSettings({seconds: 5, enabled: true, domains: ['x.com', 'www.x.com']}), {seconds: 5, enabled: true, domains: ['x.com']});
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
