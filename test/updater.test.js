import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { newer } = createRequire(import.meta.url)('../electron/updater.cjs');

test('Mises à jour : comparaison des versions', () => {
  assert.equal(newer('0.2.0', '0.1.0'), true);
  assert.equal(newer('v1.2.10', '1.2.9'), true);
  assert.equal(newer('1.2.9', '1.2.10'), false);
  assert.equal(newer('1.0.0', '1.0.0'), false);
  assert.equal(newer('1.1.0-beta', '1.0.5'), true);
});
