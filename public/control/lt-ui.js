// Bandeaux préparés : la liste des intervenants (nom, fonction), saisie dans un tableau
// ou collée depuis Excel / Google Sheets / un CSV, puis affichée en un clic,
// avec Suivant / Précédent (aussi au conducteur, en OSC, MIDI, HTTP, sur Stream Deck).
import { esc } from '/shared/client.js';

export const LT_STYLES = [['', 'Défaut'], ['dark', 'Sombre'], ['news', 'Info TV'], ['minimal', 'Minimal'], ['glass', 'Verre'], ['card', 'Carte claire'], ['band', 'Bande'], ['neon', 'Néon'], ['accent', 'Couleur d\'accent'], ['light', 'Clair']];
const POS = [['', 'Défaut'], ['left', 'Gauche'], ['center', 'Centre'], ['right', 'Droite']];
const opts = (list, v) => list.map(([k, l]) => `<option value="${k}"${k === (v || '') ? ' selected' : ''}>${esc(l)}</option>`).join('');

// Tableau collé (tabulations), CSV (; ou ,), avec ou sans ligne d'en-tête.
export function parseTable(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = lines.some((l) => l.includes('\t')) ? '\t' : lines.some((l) => l.includes(';')) ? ';' : ',';
  const split = (line) => {
    if (sep === '\t') return line.split('\t');
    const out = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if (c === sep) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  };
  const rows = lines.map((l) => split(l).map((x) => x.trim()));
  if (/^(nom|name|intervenant|speaker|prénom nom|titre)$/i.test(rows[0][0] || '')) rows.shift();
  const styleOf = (v) => LT_STYLES.find(([k, l]) => k && (k === v?.toLowerCase() || l.toLowerCase() === v?.toLowerCase()))?.[0] || '';
  const posOf = (v) => ({ gauche: 'left', left: 'left', centre: 'center', center: 'center', droite: 'right', right: 'right' }[v?.toLowerCase()] || '');
  return rows.filter((r) => r[0] || r[1]).map((r) => ({ text: r[0] || '', sub: r[1] || '', style: styleOf(r[2]), position: posOf(r[3]) }));
}

export function toCsv(list) {
  const q = (v) => (/[";\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v);
  return ['Nom;Fonction;Modèle;Position', ...list.map((x) => [x.text, x.sub, x.style, x.position].map((v) => q(v || '')).join(';'))].join('\n');
}

export function ltTabHtml(S, ui) {
  const list = S.lowerThirds || [];
  const on = S.live.overlay;
  const st = S.settings;
  const rows = list.map((x, i) => `<tr class="${on?.id === x.id ? 'on' : ''}" data-lt-id="${x.id}">
      <td class="lt-n">${i + 1}</td>
      <td><button class="btn sm ${on?.id === x.id ? 'danger' : 'primary'}" data-lt-fire="${x.id}" title="${on?.id === x.id ? 'Retirer ce bandeau' : 'Afficher ce bandeau'}">${on?.id === x.id ? '■' : '▶'}</button></td>
      <td><input data-lt-f="text" value="${esc(x.text)}" placeholder="Nom" translate="no"></td>
      <td><input data-lt-f="sub" value="${esc(x.sub)}" placeholder="Fonction / société" translate="no"></td>
      <td><select data-lt-f="style" title="Modèle de ce bandeau (Défaut : celui des Préférences)">${opts(LT_STYLES, x.style)}</select></td>
      <td><select data-lt-f="position" title="Position de ce bandeau (Défaut : celle des Préférences)">${opts(POS, x.position)}</select></td>
      <td class="lt-tools"><button class="btn sm ghost" data-lt-up title="Monter">▲</button><button class="btn sm ghost" data-lt-down title="Descendre">▼</button><button class="btn sm ghost" data-lt-del title="Supprimer">✕</button></td>
    </tr>`).join('');
  return `<div class="lt-bar">
      <button class="btn" data-lt-prev title="Bandeau précédent de la liste">◀ Précédent</button>
      <button class="btn primary" data-lt-next title="Bandeau suivant de la liste">Suivant ▶</button>
      <button class="btn" data-lt-off${on ? '' : ' disabled'}>■ Retirer</button>
      <span class="lt-live hint">${on ? `À l'antenne : <b translate="no">${esc(on.text)}</b>${on.sub ? ' · <span translate="no">' + esc(on.sub) + '</span>' : ''}` : 'Aucun bandeau à l\'antenne'}</span>
      <span class="spacer"></span>
      <label class="hint row">Retirer après <input type="number" min="0" step="1" data-lt-autohide value="${+st.lowerThirdAutoHide || 0}" style="width:60px"> s <span title="0 = le bandeau reste jusqu'à ce qu'on le retire">(0 = jamais)</span></label>
    </div>
    ${list.length ? `<table class="lt-table"><thead><tr><th>#</th><th></th><th>Nom</th><th>Fonction / société</th><th>Modèle</th><th>Position</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p class="hint">Préparez ici les bandeaux du spectacle (noms et fonctions des intervenants). Collez directement un tableau Excel / Google Sheets (colonnes : Nom, Fonction, Modèle, Position) ou importez un fichier CSV.</p>'}
    <div class="row wrap">
      <button class="btn sm" data-lt-add>＋ Ligne</button>
      <button class="btn sm" data-lt-paste>Coller un tableau…</button>
      <label class="btn sm">Importer CSV…<input type="file" accept=".csv,.txt,.tsv,text/csv" data-lt-file hidden></label>
      <button class="btn sm" data-lt-export${list.length ? '' : ' disabled'}>Exporter CSV</button>
      <span class="spacer"></span>
      <button class="btn sm danger" data-lt-clear${list.length ? '' : ' disabled'}>Tout effacer</button>
    </div>
    ${ui.paste ? `<div class="box lt-paste"><b>Coller un tableau</b>
      <span class="hint">Une ligne par intervenant. Colonnes : Nom, Fonction, Modèle (facultatif), Position (facultatif). Copiez les cellules dans Excel ou Google Sheets puis collez ici.</span>
      <textarea data-lt-pastearea rows="6" placeholder="Marie Dupont&#9;Directrice générale&#10;Paul Martin&#9;Responsable produit"></textarea>
      <div class="row"><button class="btn sm primary" data-lt-pasteok>Ajouter à la liste</button><label class="hint row"><input type="checkbox" data-lt-pastereplace> Remplacer la liste</label><span class="spacer"></span><button class="btn sm" data-lt-pastecancel>Annuler</button></div></div>` : ''}`;
}

export function bindLt(el, { send, getState, rerender, toast }) {
  const ui = { paste: false };
  const S = () => getState();
  const idOf = (t) => t.closest('[data-lt-id]')?.dataset.ltId;
  const addRows = async (items, replace) => {
    if (!items.length) { toast('Aucune ligne reconnue'); return; }
    if (replace && (S().lowerThirds || []).length && !confirm(`Remplacer les ${S().lowerThirds.length} bandeaux de la liste ?`)) return;
    const r = await send({ type: 'lt.add', items, replace: !!replace });
    toast(r?.error || `${items.length} bandeau(x) ajouté(s)`);
  };
  el.addEventListener('click', async (e) => {
    const t = e.target;
    if (!t.closest('[data-lt-prev],[data-lt-next],[data-lt-off],[data-lt-add],[data-lt-paste],[data-lt-export],[data-lt-clear],[data-lt-pasteok],[data-lt-pastecancel],[data-lt-id]')) return;
    const r = (x) => x?.error && toast(x.error);
    if (t.closest('[data-lt-prev]')) return r(await send({ type: 'lt.show', step: -1 }));
    if (t.closest('[data-lt-next]')) return r(await send({ type: 'lt.show', step: 1 }));
    if (t.closest('[data-lt-off]')) return send({ type: 'overlay.set', overlay: null });
    if (t.closest('[data-lt-add]')) { await send({ type: 'lt.add', item: { text: '', sub: '' } }); setTimeout(() => { const ins = el.querySelectorAll('[data-lt-f="text"]'); ins[ins.length - 1]?.focus(); }, 60); return; }
    if (t.closest('[data-lt-paste]')) { ui.paste = true; rerender(); setTimeout(() => el.querySelector('[data-lt-pastearea]')?.focus(), 30); return; }
    if (t.closest('[data-lt-pastecancel]')) { ui.paste = false; return rerender(); }
    if (t.closest('[data-lt-pasteok]')) {
      const items = parseTable(el.querySelector('[data-lt-pastearea]').value);
      await addRows(items, el.querySelector('[data-lt-pastereplace]')?.checked);
      ui.paste = false; return rerender();
    }
    if (t.closest('[data-lt-export]')) {
      const blob = new Blob(['﻿' + toCsv(S().lowerThirds || [])], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bandeaux ${S().show?.name || ''}.csv`.trim();
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      return;
    }
    if (t.closest('[data-lt-clear]')) {
      if (!confirm('Effacer toute la liste des bandeaux ?')) return;
      for (const x of [...S().lowerThirds]) await send({ type: 'lt.remove', id: x.id });
      return;
    }
    const id = idOf(t);
    if (!id) return;
    if (t.closest('[data-lt-fire]')) return r(await send({ type: 'lt.show', id, toggle: true }));
    const i = S().lowerThirds.findIndex((x) => x.id === id);
    if (t.closest('[data-lt-up]')) return send({ type: 'lt.move', id, to: i - 1 });
    if (t.closest('[data-lt-down]')) return send({ type: 'lt.move', id, to: i + 1 });
    if (t.closest('[data-lt-del]')) return send({ type: 'lt.remove', id });
  });
  el.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.matches('[data-lt-autohide]')) return send({ type: 'settings.update', patch: { lowerThirdAutoHide: Math.max(0, +t.value || 0) } });
    if (t.matches('[data-lt-file]')) {
      const f = t.files?.[0];
      if (!f) return;
      await addRows(parseTable(await f.text()), false);
      t.value = '';
      return;
    }
    const f = t.dataset.ltF;
    const id = idOf(t);
    if (f && id) send({ type: 'lt.update', id, patch: { [f]: t.value } });
  });
  // Entrée dans un champ : ligne suivante (saisie rapide au clavier).
  el.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key !== 'Enter' || !t.dataset?.ltF) return;
    e.preventDefault();
    t.blur();
    const ins = [...el.querySelectorAll(`[data-lt-f="${t.dataset.ltF}"]`)];
    ins[ins.indexOf(t) + 1]?.focus();
  });
  // Coller un tableau directement sur l'onglet (hors champ de saisie) : import immédiat.
  document.addEventListener('paste', (e) => {
    const t = e.target;
    if (!el.querySelector('.lt-bar') || t.closest?.('input, textarea, [contenteditable]')) return;
    const text = e.clipboardData?.getData('text/plain') || '';
    if (!/\n|\t/.test(text.trim())) return;
    e.preventDefault();
    addRows(parseTable(text), false);
  });
  return { ui };
}
