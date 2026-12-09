// Préférences → Contrôle externe : OSC (Companion, Stream Deck…), MIDI et timecode.
import { esc } from '/shared/client.js';
import { EXT_ACTIONS, isFader, needsArg, fmtTc } from './ext-control.js';

const actSel = (attr, cur, onlyFaders = null) => `<select ${attr}>${EXT_ACTIONS.filter(([k]) => onlyFaders !== false || !isFader(k)).map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const keyLabel = (k) => { const [t, ch, n] = k.split(':'); return `${{ note: 'Note', cc: 'CC', pc: 'Prog' }[t] || t} ${n} · canal ${ch}`; };
const uid = () => Math.random().toString(36).slice(2, 9);

export function extSectionHtml({ st, row, chk, num, info, ext, audioInputs }) {
  const host = (info.lan?.[0] || location.origin).replace(/^https?:\/\//, '').replace(/:\d+\/?$/, '');
  const midiMap = st.midiMap || [];
  const tcCues = st.tcCues || [];
  const learning = !!ext?.learnCb;
  return `<h3 class="pref-h">OSC — Companion, Stream Deck, QLab, console…</h3>`
    + row('Recevoir les commandes OSC', chk('oscEnabled'), `UDP, adresse <code>${esc(host)}</code>. Dans Companion : module « Generic OSC ».`)
    + row('Port OSC', num('oscPort', 1024, 65535))
    + `<details class="pref-help"><summary>Adresses OSC</summary><pre>/presenthor/next · /presenthor/prev · /presenthor/take
/presenthor/column/3            déclencher la colonne 3
/presenthor/clip/2/4            calque 2, colonne 4
/presenthor/clear · /presenthor/clear-layer/2
/presenthor/blackout [0|1] · /presenthor/logo [0|1]
/presenthor/opacity/2 0.5       opacité du calque 2
/presenthor/master 0.8          master image
/presenthor/volume -6           son général en dB · /presenthor/mute [0|1]
/presenthor/layer-volume/2 -3   son du calque 2 en dB
/presenthor/slide/5 · /presenthor/timer/start|pause|reset
/presenthor/lock [0|1] · /presenthor/message "texte"
/presenthor/ping                répond /presenthor/pong</pre><span class="hint">Mêmes commandes en HTTP : /api/go/… (Préférences → Commandes à distance).</span></details>`
    + `<h3 class="pref-h">MIDI — contrôleurs, surfaces, pédales</h3>`
    + row('Appareils MIDI', `<span data-midi-devs>${ext?.midi ? esc(ext.inputs.join(', ') || 'aucun appareil branché') : ext?.midiError ? esc(ext.midiError) : '<button class="btn sm" data-midi-enable>Activer le MIDI</button>'}</span>`, 'Branchez le contrôleur sur l\'ordinateur de la régie (fenêtre principale ouverte).')
    + `<table class="ext-t"><thead><tr><th>Touche / fader</th><th>Commande</th><th>Paramètre</th><th></th></tr></thead><tbody>${midiMap.map((m, i) => `<tr data-midi-row="${i}">
        <td>${esc(keyLabel(m.key))}</td><td>${actSel(`data-midi-act="${i}"`, m.act)}</td>
        <td>${needsArg(m.act) ? `<input data-midi-arg="${i}" value="${esc(m.arg ?? '')}" placeholder="${m.act === 'clip' ? 'calque, colonne' : m.act === 'message' ? 'texte' : 'n°'}">` : isFader(m.act) ? '<span class="hint">fader</span>' : ''}</td>
        <td><button class="btn sm" data-midi-del="${i}" title="Supprimer">✕</button></td></tr>`).join('') || '<tr><td colspan="4" class="hint">Aucune affectation.</td></tr>'}</tbody></table>
      <div class="row">${actSel('data-midi-new-act', 'next')}<input data-midi-new-arg placeholder="paramètre" style="width:110px"><button class="btn sm ${learning ? 'primary' : ''}" data-midi-learn>${learning ? 'Bougez une touche ou un fader…' : '＋ Apprendre'}</button><span class="hint" data-midi-last></span></div>`
    + `<h3 class="pref-h">Timecode — synchronisation sur une bande, une console, QLab…</h3>`
    + row('Suivre le timecode', chk('tcEnabled'))
    + row('Source', `<select data-pref="tcSource"><option value="mtc"${st.tcSource !== 'ltc' ? ' selected' : ''}>MTC (MIDI Time Code)</option><option value="ltc"${st.tcSource === 'ltc' ? ' selected' : ''}>LTC (entrée audio)</option></select>`)
    + (st.tcSource === 'ltc' ? row('Entrée audio LTC', `<select data-pref="tcAudioInput"><option value="">Entrée par défaut</option>${(audioInputs || []).map((d) => `<option value="${esc(d.deviceId)}"${d.deviceId === st.tcAudioInput ? ' selected' : ''}>${esc(d.label || 'Entrée audio')}</option>`).join('')}</select>`) : '')
    + row('Timecode reçu', `<b class="tc-live" data-tc-live>${fmtTc(ext?.tc)}</b>`, ext?.tcError ? esc(ext.tcError) : '')
    + `<table class="ext-t"><thead><tr><th>Timecode</th><th>Commande</th><th>Paramètre</th><th>Actif</th><th></th></tr></thead><tbody>${tcCues.map((c, i) => `<tr>
        <td><input data-tc-time="${i}" value="${esc(c.tc)}" placeholder="00:00:00:00" style="width:110px"></td><td>${actSel(`data-tc-act="${i}"`, c.act, false)}</td>
        <td>${needsArg(c.act) ? `<input data-tc-arg="${i}" value="${esc(c.arg ?? '')}">` : ''}</td>
        <td><input type="checkbox" data-tc-on="${i}"${c.off ? '' : ' checked'}></td><td><button class="btn sm" data-tc-del="${i}">✕</button></td></tr>`).join('') || '<tr><td colspan="5" class="hint">Aucun déclenchement.</td></tr>'}</tbody></table>
      <div class="row"><button class="btn sm" data-tc-add>＋ Ajouter</button><button class="btn sm" data-tc-add-now>＋ Au timecode actuel</button><span class="hint">Chaque commande part une fois quand le timecode passe le temps indiqué.</span></div>`;
}

export function bindExt(root, { getState, send, ext, render, toast }) {
  const st = () => getState().settings;
  const saveMap = (map) => send({ type: 'settings.update', patch: { midiMap: map } });
  const saveTc = (list) => send({ type: 'settings.update', patch: { tcCues: list } });
  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (!root.querySelector('.ext-t') && !t.closest('[data-midi-enable]')) return;
    if (t.closest('[data-midi-enable]')) { await ext?.enableMidi(); return render(); }
    if (t.closest('[data-midi-learn]')) {
      if (!ext) return toast('MIDI disponible dans la fenêtre principale de la régie');
      if (!ext.midi) await ext.enableMidi();
      if (ext.learnCb) { ext.cancelLearn(); return render(); }
      const act = root.querySelector('[data-midi-new-act]').value;
      const arg = root.querySelector('[data-midi-new-arg]').value.trim();
      ext.learn(async (key) => {
        const map = (st().midiMap || []).filter((m) => !(m.key === key && m.act === act && String(m.arg ?? '') === arg));
        map.push({ key, act, arg: arg || undefined });
        await saveMap(map);
        toast('Affecté : ' + key);
        render();
      });
      return render();
    }
    const md = t.closest('[data-midi-del]')?.dataset.midiDel;
    if (md != null) { const map = [...(st().midiMap || [])]; map.splice(+md, 1); await saveMap(map); return render(); }
    if (t.closest('[data-tc-add]') || t.closest('[data-tc-add-now]')) {
      const now = t.closest('[data-tc-add-now]') ? fmtTc(ext?.tc) : '00:00:00:00';
      await saveTc([...(st().tcCues || []), { id: uid(), tc: now.includes('-') ? '00:00:00:00' : now, act: 'column', arg: '1' }]);
      return render();
    }
    const td = t.closest('[data-tc-del]')?.dataset.tcDel;
    if (td != null) { const l = [...(st().tcCues || [])]; l.splice(+td, 1); await saveTc(l); return render(); }
  });
  root.addEventListener('change', async (e) => {
    const el = e.target, d = el.dataset;
    const patchMap = async (i, p) => { const map = (st().midiMap || []).map((m, j) => (j === +i ? { ...m, ...p } : m)); await saveMap(map); render(); };
    const patchTc = async (i, p) => { const l = (st().tcCues || []).map((c, j) => (j === +i ? { ...c, ...p } : c)); await saveTc(l); if (p.act) render(); };
    if (d.midiAct != null) return patchMap(d.midiAct, { act: el.value });
    if (d.midiArg != null) return patchMap(d.midiArg, { arg: el.value.trim() || undefined });
    if (d.tcTime != null) {
      if (!/^\d{1,2}:\d{2}:\d{2}[:;.]\d{2}$/.test(el.value.trim())) { toast('Format : HH:MM:SS:II'); return; }
      return patchTc(d.tcTime, { tc: el.value.trim() });
    }
    if (d.tcAct != null) return patchTc(d.tcAct, { act: el.value });
    if (d.tcArg != null) return patchTc(d.tcArg, { arg: el.value.trim() || undefined });
    if (d.tcOn != null) return patchTc(d.tcOn, { off: !el.checked });
  });
  // Affichage en direct : timecode et dernier message MIDI.
  const upd = (x) => {
    const tc = root.querySelector('[data-tc-live]');
    if (tc) tc.textContent = fmtTc(x.tc) + (x.tc ? '  ' + x.tc.src + ' ' + x.tc.fps : '');
    const lm = root.querySelector('[data-midi-last]');
    if (lm && x.lastMidi) lm.textContent = 'Reçu : ' + x.lastMidi.key + (x.lastMidi.v != null ? ' (' + Math.round(x.lastMidi.v * 127) + ')' : '');
    const devs = root.querySelector('[data-midi-devs]');
    if (devs && x.midi) devs.textContent = x.inputs.join(', ') || 'aucun appareil branché';
  };
  ext?.onUpdate.add(upd);
  return () => ext?.onUpdate.delete(upd);
}
