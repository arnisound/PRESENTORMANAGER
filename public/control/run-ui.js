// Conducteur façon QLab : liste d'étapes jouées une à une avec GO (barre espace).
// Chaque étape déclenche une colonne et/ou des commandes, avec enchaînement automatique.
import { esc } from '/shared/client.js';
import { EXT_ACTIONS, needsArg } from '/shared/commands.js';

const actOpts = (cur) => EXT_ACTIONS.map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
const argPh = (act) => ({ clip: 'calque, colonne', 'layer-opacity': 'calque, 0…1', 'layer-volume': 'calque, 0…1', 'lower-third': 'Titre | sous-titre', message: 'texte', column: 'n°', 'layer-clear': 'n°' }[act] || '');

export function runTabHtml(S, openId) {
  const list = S.runlist || [];
  const run = S.live.run || { standby: 0, last: -1 };
  const cols = S.comp.columns;
  const rows = list.map((st, i) => {
    const state = i === run.standby ? 'standby' : i === run.last ? 'last' : i < run.standby ? 'done' : '';
    const open = st.id === openId;
    const what = [st.column ? `▶ colonne ${st.column}${cols[st.column - 1] ? ' · ' + esc(cols[st.column - 1].name) : ''}` : '', ...(st.actions || []).map((c) => esc((EXT_ACTIONS.find(([k]) => k === c.act)?.[1] || c.act) + (c.arg ? ' ' + c.arg : '')))].filter(Boolean).join(' · ');
    return `<div class="rs ${state}${open ? ' open' : ''}" data-run-step="${st.id}">
      <div class="rs-head" data-run-open="${st.id}">
        <span class="rs-n">${i + 1}</span>
        <button class="rs-go btn sm" data-run-fire="${i}" title="Jouer cette étape maintenant">▶</button>
        <span class="rs-name">${esc(st.name)}</span>
        <span class="rs-what hint">${what || 'aucune commande'}</span>
        ${st.follow ? `<span class="rs-follow" title="Enchaîne automatiquement">↪ ${st.followSec || 0}s</span>` : ''}
        <button class="btn sm" data-run-sb="${i}" title="Placer en attente (prochain GO)">⏎</button>
      </div>
      ${open ? `<div class="rs-body">
        <div class="row"><input data-run-f="name" value="${esc(st.name)}" placeholder="Nom de l'étape" style="flex:1">
          <label class="hint">Colonne <select data-run-f="column"><option value="">—</option>${cols.map((c, j) => `<option value="${j + 1}"${st.column === j + 1 ? ' selected' : ''}>${j + 1} · ${esc(c.name)}</option>`).join('')}</select></label></div>
        ${(st.actions || []).map((c, k) => `<div class="row rs-act"><select data-run-act="${k}">${actOpts(c.act)}</select>${needsArg(c.act) || ['master', 'volume'].includes(c.act) ? `<input data-run-arg="${k}" value="${esc(c.arg ?? '')}" placeholder="${argPh(c.act)}">` : ''}<button class="btn sm" data-run-actdel="${k}">✕</button></div>`).join('')}
        <div class="row"><button class="btn sm" data-run-actadd>＋ Commande</button>
          <label class="row hint"><input type="checkbox" data-run-f="follow"${st.follow ? ' checked' : ''}> Enchaîner l'étape suivante après</label><input type="number" min="0" step="0.5" data-run-f="followSec" value="${st.followSec || 0}" style="width:70px"><span class="hint">s</span></div>
        <textarea data-run-f="notes" placeholder="Notes (visibles dans le conducteur)" rows="2">${esc(st.notes || '')}</textarea>
        <div class="row"><button class="btn sm" data-run-up>▲</button><button class="btn sm" data-run-down>▼</button><button class="btn sm" data-run-dup>Dupliquer</button><div class="spacer"></div><button class="btn sm danger" data-run-del>Supprimer</button></div>
      </div>` : st.notes ? `<div class="rs-notes hint">${esc(st.notes)}</div>` : ''}
    </div>`;
  }).join('');
  const next = list[run.standby];
  return `<div class="run-bar">
      <button class="btn go-big" data-run-go ${next ? '' : 'disabled'}>GO</button>
      <div class="run-next"><span class="hint">En attente</span><b>${next ? `${run.standby + 1}. ${esc(next.name)}` : list.length ? 'Fin du conducteur' : 'Conducteur vide'}</b></div>
      <button class="btn sm" data-run-back title="Étape précédente en attente">▲</button><button class="btn sm" data-run-skip title="Passer l'étape">▼</button><button class="btn sm" data-run-reset title="Revenir au début">⏮</button>
    </div>
    <div class="run-list">${rows || '<p class="hint">Ajoutez les étapes du spectacle : chacune déclenche une colonne et/ou des commandes (bandeau, noir, son, chrono…). GO (barre espace) joue l\'étape en attente.</p>'}</div>
    <div class="row"><button class="btn sm" data-run-add>＋ Étape</button><button class="btn sm" data-run-fromcols title="Une étape par colonne de la grille">＋ Une étape par colonne</button></div>`;
}

export function bindRun(el, { send, getState, rerender }) {
  let openId = null;
  const S = () => getState();
  const step = (id) => S().runlist.find((x) => x.id === id);
  const stepEl = (t) => t.closest('[data-run-step]')?.dataset.runStep;
  const upd = (id, patch) => send({ type: 'runlist.update', id, patch });
  el.addEventListener('click', async (e) => {
    const t = e.target;
    if (!t.closest('[data-run-go],[data-run-back],[data-run-skip],[data-run-reset],[data-run-add],[data-run-fromcols],[data-run-step]')) return;
    if (t.closest('[data-run-go]')) return send({ type: 'run.go' });
    if (t.closest('[data-run-back]')) return send({ type: 'run.back' });
    if (t.closest('[data-run-skip]')) return send({ type: 'run.skip' });
    if (t.closest('[data-run-reset]')) return send({ type: 'run.reset' });
    if (t.closest('[data-run-add]')) { const r = await send({ type: 'runlist.add', step: { name: 'Étape ' + (S().runlist.length + 1) }, after: openId || undefined }); openId = r?.id || null; return rerender(); }
    if (t.closest('[data-run-fromcols]')) {
      for (const [i, c] of S().comp.columns.entries()) await send({ type: 'runlist.add', step: { name: c.name, column: i + 1 } });
      return rerender();
    }
    const id = stepEl(t);
    if (!id) return;
    const fire = t.closest('[data-run-fire]')?.dataset.runFire;
    if (fire != null) return send({ type: 'run.go', index: +fire });
    const sb = t.closest('[data-run-sb]')?.dataset.runSb;
    if (sb != null) return send({ type: 'run.standby', index: +sb });
    const st = step(id);
    if (t.closest('[data-run-actadd]')) return upd(id, { actions: [...(st.actions || []), { act: 'lower-third', arg: '' }] }).then(rerender);
    const ad = t.closest('[data-run-actdel]')?.dataset.runActdel;
    if (ad != null) { const acts = [...st.actions]; acts.splice(+ad, 1); return upd(id, { actions: acts }).then(rerender); }
    const i = S().runlist.findIndex((x) => x.id === id);
    if (t.closest('[data-run-up]')) return send({ type: 'runlist.move', id, to: i - 1 });
    if (t.closest('[data-run-down]')) return send({ type: 'runlist.move', id, to: i + 1 });
    if (t.closest('[data-run-dup]')) { const r = await send({ type: 'runlist.add', step: { name: st.name + ' (copie)', column: st.column, actions: st.actions }, after: id }); if (r?.id) await upd(r.id, { follow: st.follow, followSec: st.followSec, notes: st.notes }); return; }
    if (t.closest('[data-run-del]')) { if (confirm(`Supprimer l'étape « ${st.name} » ?`)) { openId = null; await send({ type: 'runlist.remove', id }); rerender(); } return; }
    if (t.closest('[data-run-open]') && !t.closest('button')) { openId = openId === id ? null : id; rerender(); }
  });
  el.addEventListener('change', (e) => {
    const t = e.target;
    const id = stepEl(t);
    if (!id) return;
    const st = step(id);
    const f = t.dataset.runF;
    if (f) return upd(id, { [f]: t.type === 'checkbox' ? t.checked : t.value }).then(() => (f === 'column' || f === 'follow') && rerender());
    const ak = t.dataset.runAct, ag = t.dataset.runArg;
    if (ak != null) { const acts = st.actions.map((c, k) => (k === +ak ? { act: t.value, arg: c.arg } : c)); return upd(id, { actions: acts }).then(rerender); }
    if (ag != null) { const acts = st.actions.map((c, k) => (k === +ag ? { ...c, arg: t.value } : c)); return upd(id, { actions: acts }); }
  });
  return { openId: () => openId };
}
