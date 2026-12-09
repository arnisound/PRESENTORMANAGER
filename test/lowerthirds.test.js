import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { toAction } from '../public/shared/commands.js';

const mk = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'pt-lt-')));

test('Bandeaux préparés : liste, suivant / précédent, modèle propre', () => {
  const st = mk();
  st.dispatch({ type: 'lt.add', items: [{ text: 'Marie Dupont', sub: 'DG' }, { text: 'Paul Martin', sub: 'Produit', style: 'news', position: 'right' }, { text: 'Zoé', style: 'inconnu' }] });
  const L = st.state.lowerThirds;
  assert.equal(L.length, 3);
  assert.equal(L[2].style, '');
  assert.equal(st.dispatch({ type: 'lt.show', step: 1 }).ok, true);
  assert.equal(st.state.live.overlay.text, 'Marie Dupont');
  st.dispatch({ type: 'lt.show', step: 1 });
  assert.deepEqual(st.state.live.overlay, { id: L[1].id, text: 'Paul Martin', sub: 'Produit', style: 'news', position: 'right' });
  // Après un retrait, « suivant » repart du dernier affiché.
  st.dispatch({ type: 'overlay.set', overlay: null });
  st.dispatch({ type: 'lt.show', step: 1 });
  assert.equal(st.state.live.overlay.text, 'Zoé');
  assert.match(st.dispatch({ type: 'lt.show', step: 1 }).error, /fin/);
  st.dispatch({ type: 'lt.show', step: -1 });
  assert.equal(st.state.live.overlay.text, 'Paul Martin');
  // Bouton ▶ d'une ligne déjà à l'antenne : retire.
  st.dispatch({ type: 'lt.show', id: L[1].id, toggle: true });
  assert.equal(st.state.live.overlay, null);
  // Modification d'une ligne à l'antenne : mise à jour immédiate.
  st.dispatch({ type: 'lt.show', index: 0 });
  st.dispatch({ type: 'lt.update', id: L[0].id, patch: { sub: 'Directrice générale' } });
  assert.equal(st.state.live.overlay.sub, 'Directrice générale');
  st.dispatch({ type: 'lt.move', id: L[0].id, to: 2 });
  assert.equal(st.state.lowerThirds[2].text, 'Marie Dupont');
  // Annuler l'ajout d'une ligne
  st.dispatch({ type: 'lt.add', item: { text: 'Nouveau' } });
  assert.equal(st.state.lowerThirds.length, 4);
  st.dispatch({ type: 'undo' });
  assert.equal(st.state.lowerThirds.length, 3);
  // Commandes MIDI / conducteur
  assert.deepEqual(toAction(st.state, { act: 'lt-item', arg: '2' }), { type: 'lt.show', index: 1 });
  assert.deepEqual(toAction(st.state, { act: 'lt-next' }), { type: 'lt.show', step: 1 });
});

test('Bandeaux préparés : retrait automatique', async () => {
  const st = mk();
  st.dispatch({ type: 'settings.update', patch: { lowerThirdAutoHide: 0.05 } });
  st.dispatch({ type: 'lt.add', item: { text: 'A' } });
  st.dispatch({ type: 'lt.show', index: 0 });
  assert.equal(st.state.live.overlay.text, 'A');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(st.state.live.overlay, null);
});
