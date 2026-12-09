import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Store } from '../server/store.js';

const require = createRequire(import.meta.url);
const { ffmpegArgs } = require('../electron/recorder.cjs');

test('Enregistrement : paramètres ffmpeg (fichier et RTMP)', () => {
  const rec = ffmpegArgs({ kind: 'rec', w: 1920, h: 1080, fps: 30, kbps: 8000, audioPort: 5555, target: '/tmp/a.mp4' });
  assert.ok(rec.includes('tcp://127.0.0.1:5555'));
  assert.equal(rec[rec.indexOf('-s') + 1], '1920x1080');
  assert.equal(rec[rec.indexOf('-b:v') + 1], '8000k');
  assert.equal(rec[rec.indexOf('-g') + 1], '60');
  assert.equal(rec.at(-1), '/tmp/a.mp4');
  assert.ok(rec.includes('+frag_keyframe+empty_moov+default_base_moof'));
  const st = ffmpegArgs({ kind: 'stream', w: 1280, h: 720, fps: 25, kbps: 4500, audioPort: 1, target: 'rtmp://x/live/k' });
  assert.equal(st[st.indexOf('-f', st.indexOf('-tune')) + 1], 'flv');
  assert.equal(st.at(-1), 'rtmp://x/live/k');
});

test('Enregistrement : actions de la régie', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-rec-'));
  const store = new Store(dir);
  assert.match(store.dispatch({ type: 'rec.start' }).error, /app Mac\/PC/);
  assert.equal(store.dispatch({ type: 'rec.start' }, 'output').error, 'forbidden');
  const calls = [];
  store.recorder = { start: (k) => { calls.push('start:' + k); return { ok: true }; }, stop: (k) => { calls.push('stop:' + k); return { ok: true }; } };
  assert.match(store.dispatch({ type: 'stream.start' }).error, /adresse du serveur/);
  store.dispatch({ type: 'settings.update', patch: { streamUrl: 'rtmp://a/live' } });
  // Même verrouillée, la régie peut lancer / arrêter l'enregistrement.
  store.dispatch({ type: 'lock.set', value: true });
  assert.deepEqual(store.dispatch({ type: 'stream.start' }), { ok: true });
  store.dispatch({ type: 'rec.start' }); store.dispatch({ type: 'rec.stop' });
  assert.deepEqual(calls, ['start:stream', 'start:rec', 'stop:rec']);
});
