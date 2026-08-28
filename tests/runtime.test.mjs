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

