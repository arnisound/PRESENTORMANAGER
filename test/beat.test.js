import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { toAction } from '../public/shared/commands.js';

const mk = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'pt-beat-')));

test('Tempo : réglage borné, tap tempo, effets live sans historique', async () => {
  const st = mk();
  assert.equal(st.state.settings.bpm, 120);
  st.dispatch({ type: 'beat.set', bpm: 999 });
  assert.equal(st.state.settings.bpm, 300);
  st.dispatch({ type: 'beat.nudge', delta: -100 });
  assert.equal(st.state.settings.bpm, 200);
  for (let i = 0; i < 4; i++) { st.dispatch({ type: 'beat.tap' }); await new Promise((r) => setTimeout(r, 500)); }
  assert.ok(Math.abs(st.state.settings.bpm - 120) < 8, 'tap ≈ 120 BPM : ' + st.state.settings.bpm);
  assert.ok(st.state.live.beat.t0 > 0);
  const hist = st.state.history?.past?.length;
  st.dispatch({ type: 'livefx.toggle', fx: 'strobe' });
  assert.equal(st.state.live.fxOn.strobe, true);
  assert.equal(st.state.history?.past?.length, hist);
  st.dispatch({ type: 'livefx.set', fx: 'strobe', value: 5, rate: 0.25 });
  const s = st.state.settings.liveFx.find((x) => x.type === 'strobe');
  assert.deepEqual([s.value, s.rate], [1, 0.25]);
  assert.ok(st.dispatch({ type: 'livefx.toggle', fx: 'nope' }).error);
  assert.ok(st.dispatch({ type: 'livefx.toggle', fx: 'flash' }, 'audience').error);
  st.dispatch({ type: 'livefx.clear' });
  assert.deepEqual(st.state.live.fxOn, {});
  // Commandes externes (MIDI / OSC / API).
  assert.deepEqual(toAction(st.state, { act: 'livefx', arg: 'Couleurs' }), { type: 'livefx.toggle', fx: 'colorCycle' });
  assert.deepEqual(toAction(st.state, { act: 'bpm', arg: '128' }), { type: 'beat.set', bpm: 128 });
  // Effet au tempo sur un clip : cadence conservée.
  st.dispatch({ type: 'cue.add', cue: { type: 'color', color: '#ff0000' } });
  const id = st.state.cues.at(-1).id;
  st.dispatch({ type: 'cue.update', id, patch: { effects: [{ type: 'pulse', value: 0.5, rate: 2 }, { type: 'flash', value: 3, rate: 7 }] } });
  assert.deepEqual(st.state.cues.at(-1).effects, [{ type: 'pulse', value: 0.5, on: true, rate: 2 }, { type: 'flash', value: 1, on: true, rate: 1 }]);
});
