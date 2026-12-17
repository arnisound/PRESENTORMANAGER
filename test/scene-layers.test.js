import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';

const mk = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'pt-sl-')));

test('Calques de scène : rognage en %, effets et cadre conservés, anciennes scènes converties', () => {
  const st = mk();
  st.dispatch({ type: 'cue.add', cue: { type: 'color', color: '#ff0000' } });
  const src = st.state.cues.at(-1).id;
  st.dispatch({ type: 'cue.add', cue: { type: 'scene', layers: [{ id: 'a', cueId: src, crop: { l: 0.1, t: 0.2 } }] } });
  const sc = st.state.cues.at(-1);
  assert.deepEqual([sc.layers[0].crop.l, sc.layers[0].crop.t, sc.layers[0].cropV], [10, 20, 2]);
  const layers = [{ ...sc.layers[0], crop: { t: 80, l: 5, feather: 3, mode: 'fill' }, effects: [{ type: 'blur', value: 4 }, { type: 'nope' }], frame: { on: true, style: 'neon' } }];
  st.dispatch({ type: 'cue.update', id: sc.id, patch: { layers } });
  const l = st.state.cues.at(-1).layers[0];
  assert.deepEqual([l.crop.t, l.crop.l, l.crop.feather, l.crop.mode], [49, 5, 3, 'fill']);
  assert.deepEqual(l.effects, [{ type: 'blur', value: 4, on: true }]);
  assert.equal(l.frame.style, 'neon');
});
