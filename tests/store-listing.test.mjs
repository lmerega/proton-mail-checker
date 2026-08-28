import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');

function pngSize(buffer) {
  assert.equal(buffer.subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(buffer.subarray(12, 16).toString('ascii'), 'IHDR');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test('Chrome Web Store screenshots and promos have exact required dimensions', async () => {
  const expected = new Map([
    ['store-listing/assets/screenshots/01-dark-inbox.png', [1280, 800]],
    ['store-listing/assets/screenshots/02-multiple-accounts.png', [1280, 800]],
    ['store-listing/assets/screenshots/03-message-preview.png', [1280, 800]],
    ['store-listing/assets/screenshots/04-compose-and-attachments.png', [1280, 800]],
    ['store-listing/assets/screenshots/05-essential-preferences.png', [1280, 800]],
    ['store-listing/assets/promo/small-promo-440x280.png', [440, 280]],
    ['store-listing/assets/promo/marquee-1400x560.png', [1400, 560]],
  ]);
  for (const [relative, [width, height]] of expected) {
    const actual = pngSize(await readFile(path.join(root, relative)));
    assert.deepEqual(actual, { width, height }, relative);
  }
});

test('listing short descriptions fit the 132 character limit', async () => {
  const listing = await readFile(path.join(root, 'store-listing/LISTING.md'), 'utf8');
  const descriptions = [...listing.matchAll(/### (?:Short description|Descrizione breve)\s+([^#]+?)(?=\n###)/g)]
    .map((match) => match[1].replace(/\s+/g, ' ').trim());
  assert.equal(descriptions.length, 2);
  for (const description of descriptions) assert.ok(description.length <= 132, description);
});

test('every manifest permission is explained for reviewers', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  const permissions = await readFile(path.join(root, 'store-listing/PERMISSIONS.md'), 'utf8');
  for (const permission of manifest.permissions) {
    assert.match(permissions, new RegExp('`' + permission + '`'));
  }
  for (const host of manifest.host_permissions) assert.ok(permissions.includes(host));
});
