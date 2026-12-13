import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
const root = new URL('../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
test('pause redirects are accessible from websites and extension new-tab pages', () => {
  const entry = manifest.web_accessible_resources.find(item => item.resources.includes('pause.html'));
  assert.ok(entry);
  assert.ok(entry.matches.includes('<all_urls>'));
  assert.ok(entry.extension_ids.includes('*'));
  assert.equal(entry.use_dynamic_url ?? false, false, 'redirects must retain their target query');
  assert.deepEqual(entry.resources, ['pause.html'], 'only the pause entry page is public');
  assert.ok(existsSync(new URL('pause.html', root)));
});
