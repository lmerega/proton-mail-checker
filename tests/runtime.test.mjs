import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const runtimeRoots = ['background','captcha','fido2','lib','offscreen','options','popup','preview'];

async function filesBelow(dir) {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...await filesBelow(full));
    else if (/\.(?:js|html|css|json)$/i.test(entry.name) && !entry.name.endsWith('.map')) result.push(full);
  }
  return result;
}

const runtimeFiles = (await Promise.all(runtimeRoots.map((dir) => filesBelow(path.join(root, dir))))).flat();
runtimeFiles.push(path.join(root, 'manifest.json'), path.join(root, 'service_worker.js'));
const runtimeText = (await Promise.all(runtimeFiles.map((file) => readFile(file, 'utf8')))).join('\n');

test('commercial licensing system is absent from runtime', () => {
  for (const forbidden of [
    'mcpm-license.olausson.de', 'apps.olausson.de', 'Paddle',
    'GET_PREMIUM_STATUS', 'SET_LICENSE_KEY', 'START_TRIAL',
    'PREMIUM_REQUIRED', 'ProtonPremium', 'ProtonAccountLimit',
  ]) assert.ok(!runtimeText.includes(forbidden), `found forbidden runtime marker: ${forbidden}`);
});

test('all extension features are enabled without entitlement state', () => {
  assert.match(runtimeText, /function allFeaturesEnabled\(\) \{ return true; \}/);
  assert.ok(!runtimeText.includes('background/premium.js'));
  assert.ok(!runtimeText.includes('lib/account-limit.js'));
});

test('LibreMail shell replaces appearance and account-alignment controls', () => {
  assert.match(runtimeText, /libremail-shell\.css/);
  assert.match(runtimeText, /id="shell-menu"/);
  assert.match(runtimeText, /class="shell-menu-item"/);
  assert.match(runtimeText, /btn\.dataset\.label = title/);
  assert.match(runtimeText, /--bg: #08111f/);
  assert.ok(!runtimeText.includes('decryption active'));
  for (const removedControl of [
    'id="theme-select"', 'id="color-scheme"', 'id="custom-css"',
    'id="badge-color"', 'id="account-alignment-list"',
  ]) assert.ok(!runtimeText.includes(removedControl), `found removed control: ${removedControl}`);
});

test('quiet-mail rules are absent from the product', () => {
  for (const removedSurface of [
    'id="quiet-rules-section"', 'id="quiet-rules-list"',
    'id="quiet-rule-add-btn"', 'data-target="quiet-rules-section"',
  ]) assert.ok(!runtimeText.includes(removedSurface), `found removed surface: ${removedSurface}`);
  for (const removedRuntime of [
    'lib/notification-rules.js', 'ProtonNotificationRules', 'QUIET_RULES_TEST',
    '_applyNotificationRules', 'reapplyQuietRules',
  ]) assert.ok(!runtimeText.includes(removedRuntime), `found removed runtime: ${removedRuntime}`);
});

test('popup and preferences scripts reference existing static controls', async () => {
  for (const page of ['popup', 'options']) {
    const html = await readFile(path.join(root, page, `${page}.html`), 'utf8');
    const script = await readFile(path.join(root, page, `${page}.js`), 'utf8');
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
    const referenced = [...script.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)]
      .map((match) => match[1]);
    for (const id of referenced) assert.ok(ids.has(id), `${page}.js references missing #${id}`);
  }
});

test('service worker imports only existing scripts', async () => {
  const source = await readFile(path.join(root, 'service_worker.js'), 'utf8');
  const imports = [...source.matchAll(/"([^"]+\.js)"/g)].map((match) => match[1]);
  assert.ok(imports.length > 10);
  await Promise.all(imports.map((entry) => accessFile(path.join(root, entry))));
});

async function accessFile(file) {
  const content = await readFile(file);
  assert.ok(content.length > 0, `empty imported file: ${file}`);
}
