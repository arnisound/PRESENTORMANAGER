import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';

const mk = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'pt-fr-')));

test('Encadrement et rognage des clips : valeurs bornées, fusion des réglages', () => {
  const st = mk();
  st.dispatch({ type: 'cue.add', cue: { type: 'color', color: '#ff0000' } });
  const id = st.state.cues.at(-1).id;
  st.dispatch({ type: 'cue.update', id, patch: { frame: { on: true, width: 99, color: 'rouge', label: 'x'.repeat(200), style: 'bizarre' } } });
  let f = st.state.cues.at(-1).frame;
  assert.equal(f.on, true); assert.equal(f.width, 10); assert.equal(f.color, '#ffffff'); assert.equal(f.label.length, 80); assert.equal(f.style, 'solid');
  st.dispatch({ type: 'cue.update', id, patch: { frame: { radius: 5 } } });
  f = st.state.cues.at(-1).frame;
  assert.equal(f.on, true); assert.equal(f.radius, 5); assert.equal(f.width, 10);
  st.dispatch({ type: 'cue.update', id, patch: { crop: { t: 80, l: 10 } } });
  st.dispatch({ type: 'cue.update', id, patch: { crop: { r: 5 } } });
  const c = st.state.cues.at(-1).crop;
  assert.deepEqual([c.t, c.l, c.r, c.b], [49, 10, 5, 0]);
});

test('Rognage d\'un calque entier', () => {
  const st = mk();
  const l = st.state.comp.layers[0];
  st.dispatch({ type: 'comp.layer.update', id: l.id, patch: { crop: { l: 12, mode: 'fill' } } });
  st.dispatch({ type: 'comp.layer.update', id: l.id, patch: { crop: { feather: 40 } } });
  assert.deepEqual({ l: l.crop.l, mode: l.crop.mode, feather: l.crop.feather }, { l: 12, mode: 'fill', feather: 25 });
  st.dispatch({ type: 'undo' });
  assert.equal(st.state.comp.layers[0].crop?.feather ?? 0, 0);
});
