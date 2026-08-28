import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));

test('manifest is Chrome MV3 and branded for LibreMail', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'LibreMail for Proton');
  assert.equal(manifest.background.service_worker, 'service_worker.js');
  assert.equal(manifest.minimum_chrome_version, '121');
  assert.equal(manifest.update_url, undefined);
  assert.equal(manifest.browser_specific_settings, undefined);
  assert.equal(manifest.applications, undefined);
  assert.equal(manifest.options_ui.open_in_tab, true);
});

test('manifest permissions and origins stay narrow', () => {
  assert.deepEqual(manifest.host_permissions, ['*://*.proton.me/*']);
  assert.ok(!manifest.permissions.includes('tabs'));
  assert.ok(!manifest.permissions.includes('webRequestBlocking'));
});

test('every manifest entry file exists', async () => {
  const paths = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.options_ui.page,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((entry) => entry.js),
  ];
  await Promise.all(paths.map((entry) => access(path.join(root, entry))));
});
