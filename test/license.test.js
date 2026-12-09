import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { License, signKey, verifyKey, TRIAL_DAYS } from '../server/license.js';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pt-lic-'));
const DAY = 86400000;

test('Licence : signature et vérification hors ligne', () => {
  const k = signKey({ n: 'Société X', e: 'pro', x: 0 }, priv);
  assert.equal(verifyKey(k, pub).n, 'Société X');
  assert.equal(verifyKey(k.slice(0, -3) + 'AAA', pub), null); // signature altérée
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  assert.equal(verifyKey(k, other), null); // autre éditeur
  assert.equal(verifyKey('n’importe quoi', pub), null);
});

test('Licence : essai, fin d’essai, activation, expiration', () => {
  let now = Date.UTC(2026, 0, 1);
  const dir = tmp();
  const L = new License(dir, { publicKey: pub, now: () => now });
  assert.equal(L.status().status, 'trial');
  assert.equal(L.status().daysLeft, TRIAL_DAYS);
  now += (TRIAL_DAYS + 1) * DAY;
  assert.equal(L.status().status, 'expired');
  // La date de premier lancement est conservée d'un démarrage à l'autre.
  assert.equal(new License(dir, { publicKey: pub, now: () => now }).status().status, 'expired');
  assert.match(L.activate('PT1-abc.def').error, /invalide/);
  assert.deepEqual(L.activate(signKey({ n: 'Client', x: now + 10 * DAY }, priv)), { ok: true });
  assert.equal(L.status().status, 'licensed');
  assert.equal(L.status().daysLeft, 10);
  now += 11 * DAY;
  assert.equal(L.status().status, 'expired');
  assert.match(L.activate(signKey({ n: 'Client', x: now - DAY }, priv)).error, /expiré/);
  assert.deepEqual(L.activate(signKey({ n: 'Client', x: 0 }, priv)), { ok: true });
  assert.equal(L.status().status, 'licensed');
  assert.equal(new License(tmp(), { publicKey: '' }).status().status, 'off');
});
