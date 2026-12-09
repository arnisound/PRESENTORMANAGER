import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { Store } from '../server/store.js';
import { writePackage, readPackage } from '../server/safety.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pthr-safety-'));

test('annuler / rétablir une modification de clip', () => {
  const st = new Store(tmp());
  const { id } = st.dispatch({ type: 'cue.add', cue: { type: 'title', name: 'A' } });
  st.dispatch({ type: 'cue.update', id, patch: { name: 'B' } });
  assert.equal(st.cue(id).name, 'B');
  assert.equal(st.dispatch({ type: 'undo' }).ok, true);
  assert.equal(st.cue(id).name, 'A');
  st.dispatch({ type: 'redo' });
  assert.equal(st.cue(id).name, 'B');
  st.dispatch({ type: 'undo' }); st.dispatch({ type: 'undo' });
  assert.equal(st.cue(id), undefined);
  assert.ok(st.dispatch({ type: 'undo' }).error);
});

test('modifications rapprochées du même réglage : un seul pas', () => {
  const st = new Store(tmp());
  const { id } = st.dispatch({ type: 'cue.add', cue: { type: 'title', name: 'A' } });
  for (const n of ['B', 'C', 'D']) st.dispatch({ type: 'cue.update', id, patch: { name: n } });
  st.dispatch({ type: 'undo' });
  assert.equal(st.cue(id).name, 'A');
});

test('mode spectacle : préparation verrouillée, direct et niveaux autorisés', () => {
  const st = new Store(tmp());
  const { id } = st.dispatch({ type: 'cue.add', cue: { type: 'title', name: 'A' } });
  st.dispatch({ type: 'lock.set', value: true });
  assert.ok(st.dispatch({ type: 'cue.update', id, patch: { name: 'X' } }).error);
  assert.ok(st.dispatch({ type: 'cue.remove', id }).error);
  assert.ok(st.dispatch({ type: 'settings.update', patch: { masterGainDb: -6 } }).ok);
  assert.ok(st.dispatch({ type: 'settings.update', patch: { pptAnimations: false } }).error);
  assert.ok(st.dispatch({ type: 'blackout.toggle' }).ok);
  assert.ok(st.dispatch({ type: 'undo' }).error);
  st.dispatch({ type: 'lock.set', value: false });
  assert.ok(st.dispatch({ type: 'cue.update', id, patch: { name: 'X' } }).ok);
});

test('show.json abîmé : reprise sur la dernière sauvegarde', () => {
  const dir = tmp();
  const st = new Store(dir);
  st.dispatch({ type: 'cue.add', cue: { type: 'title', name: 'Sauvé' } });
  st.backups.write(st.state);
  fs.writeFileSync(path.join(dir, 'show.json'), '{"cues": [');
  const st2 = new Store(dir);
  assert.equal(st2.state.cues[0]?.name, 'Sauvé');
  assert.ok(st2.state.recovery?.from);
});

test('paquet de spectacle : aller-retour show + médias', async () => {
  const dir = tmp();
  const st = new Store(dir);
  const media = path.join(dir, 'media');
  fs.writeFileSync(path.join(media, 'm_1.png'), Buffer.alloc(1500, 7));
  st.state.media.push({ id: 'm_1', name: 'logo.png', file: 'm_1.png', kind: 'image', status: 'ready' });
  const chunks = [];
  const res = new Writable({ write(c, e, cb) { chunks.push(Buffer.from(c)); cb(); } });
  await writePackage(res, st.state, media);
  const out = tmp();
  const r = await readPackage(Readable.from([Buffer.concat(chunks)]), out);
  assert.equal(r.files, 1);
  assert.equal(r.show.media[0].file, 'm_1.png');
  assert.equal(fs.readFileSync(path.join(out, 'm_1.png')).length, 1500);
});
