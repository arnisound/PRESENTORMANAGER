import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';

test('Projets : nouveau, ouvrir, dupliquer, supprimer — médias rangés par projet', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-prj-'));
  const st = new Store(root);
  st.state.show.name = 'Conseil';
  st.dispatch({ type: 'cue.add', cue: { type: 'color', color: '#ff0000' } });
  fs.writeFileSync(path.join(st.mediaDir, 'm_logo.png'), 'png');
  st.state.media.push({ id: 'm_logo', name: 'logo.png', file: 'm_logo.png', kind: 'image', status: 'ready' });
  st.state.settings.companyLogoMediaId = 'm_logo';
  st.state.settings.language = 'en';
  st.state.settings.lowerThirdStyle = 'neon';
  const first = st.projects.current;
  assert.equal(st.mediaDir, path.join(root, 'media'));

  const r = st.newProject('Gala');
  assert.ok(r.ok);
  assert.notEqual(st.projects.current, first);
  assert.equal(st.state.show.name, 'Gala');
  assert.equal(st.state.cues.length, 0);
  assert.notEqual(st.mediaDir, path.join(root, 'media'));
  assert.ok(fs.existsSync(path.join(st.mediaDir, 'm_logo.png')), 'logo de l\'entreprise copié');
  assert.equal(st.state.settings.companyLogoMediaId, 'm_logo');
  assert.equal(st.state.settings.language, 'en');
  const gala = st.projects.current;
  st.state.settings.lowerThirdStyle = 'news';
  st.state.settings.language = 'fr';

  st.openProject(first);
  assert.equal(st.state.show.name, 'Conseil');
  assert.equal(st.state.cues.length, 1);
  assert.equal(st.state.settings.lowerThirdStyle, 'neon', 'réglage du projet conservé');
  assert.equal(st.state.settings.language, 'fr', 'réglage machine suivi');
  assert.equal(st.mediaDir, path.join(root, 'media'));

  const list = st.listProjects();
  assert.deepEqual(list.map((p) => p.name).sort(), ['Conseil', 'Gala']);
  assert.ok(st.deleteProject(first).error, 'le projet ouvert ne se supprime pas');
  const d = st.duplicateProject(first);
  assert.ok(d.ok);
  assert.ok(fs.existsSync(path.join(st.projects.dirOf(d.id), 'media', 'm_logo.png')));
  assert.ok(st.deleteProject(gala).ok);
  assert.ok(fs.readdirSync(path.join(root, 'corbeille')).length === 1);
  assert.equal(st.listProjects().length, 2);

  // Relance : le dernier projet ouvert revient.
  st.openProject(d.id);
  st.save();
  const st2 = new Store(root);
  assert.equal(st2.state.show.name, 'Conseil (copie)');
  assert.equal(st2.state.cues.length, 1);
});
