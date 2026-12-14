// Projets : chaque projet a son dossier (show, médias, sauvegardes). Nouveau projet,
// ouverture, copie, renommage, suppression (corbeille), import d'un paquet.
import { askText } from '/shared/ask.js';
import { esc, getPin } from '/shared/client.js';
import { modal } from './safety-ui.js';

const hdr = () => ({ 'content-type': 'application/json', 'x-pin': getPin() });
const call = (body) => fetch('/api/projects', { method: 'POST', headers: hdr(), body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, ...(await r.json().catch(() => ({}))) }));
const when = (t) => (t ? new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export async function newProject({ toast, getState }) {
  const st = getState?.();
  if ((st?.live?.rec?.on || st?.live?.stream?.on) && !confirm('Un enregistrement ou une diffusion est en cours : il continue, mais l\'image changera. Créer un nouveau projet ?')) return false;
  const name = await askText('Nom du nouveau projet :', '', { ok: 'Créer' });
  if (name == null) return false;
  const r = await call({ action: 'new', name });
  if (r.error) { toast(r.error); return false; }
  toast(`Projet « ${name.trim() || 'Nouveau projet'} » créé`);
  return true;
}

export function openProjects({ toast, getState }) {
  const m = modal('projects', 'Projets');
  m.tools.innerHTML = `<button class="btn primary" data-pj="new">＋ Nouveau projet</button>
    <label class="btn" title="Ouvrir un paquet .presenthor (show + médias) comme nouveau projet">Importer un paquet…<input type="file" accept=".presenthor,.tar" hidden data-pj-import></label>`;
  const draw = async () => {
    const r = await fetch('/api/projects', { headers: hdr() }).then((x) => x.json()).catch(() => null);
    if (!r) { m.main.innerHTML = '<p class="hint">Liste des projets indisponible.</p>'; return; }
    const list = r.list.sort((a, b) => (b.current - a.current) || (b.updatedAt || 0) - (a.updatedAt || 0));
    m.main.innerHTML = `<ul class="pj-list">${list.map((p) => `<li class="${p.current ? 'cur' : ''}" data-id="${esc(p.id)}">
        <div class="pj-name"><b translate="no">${esc(p.name)}</b>${p.current ? '<span class="pj-badge">ouvert</span>' : ''}
          <small>${p.cues} clip${p.cues > 1 ? 's' : ''} · ${p.media} média${p.media > 1 ? 's' : ''} · modifié le ${when(p.updatedAt)}</small></div>
        ${p.current ? '<a class="btn sm" data-pj-export>Exporter (paquet)</a>' : '<button class="btn sm primary" data-pj="open">Ouvrir</button>'}
        <button class="btn sm" data-pj="rename">Renommer</button><button class="btn sm" data-pj="duplicate">Dupliquer</button>
        ${p.current || p.id === 'default' ? '' : '<button class="btn sm danger" data-pj="delete">Supprimer</button>'}</li>`).join('')}</ul>
      <p class="hint">Chaque projet garde ses propres médias, clips, conducteur et sauvegardes. Les réglages de cette machine (cartes son, réseau, NDI, OSC, langue…) restent les mêmes d'un projet à l'autre. Un projet supprimé va dans le dossier « corbeille » des données de PresenThor.</p>`;
    const ex = m.main.querySelector('[data-pj-export]');
    if (ex) ex.href = '/api/package' + (getPin() ? '?pin=' + encodeURIComponent(getPin()) : '');
  };
  m.root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pj]');
    if (!b) return;
    const id = b.closest('li')?.dataset.id;
    const name = b.closest('li')?.querySelector('.pj-name b')?.textContent || '';
    const act = b.dataset.pj;
    let r;
    if (act === 'new') { if (await newProject({ toast, getState })) m.close(); return; }
    if (act === 'open') {
      const st = getState?.();
      if ((st?.live?.rec?.on || st?.live?.stream?.on) && !confirm('Un enregistrement ou une diffusion est en cours : il continue avec le nouveau projet. Ouvrir ?')) return;
      r = await call({ action: 'open', id });
      if (!r.error) { toast(`Projet « ${name} » ouvert`); m.close(); return; }
    }
    if (act === 'rename') { const n = await askText('Nouveau nom :', name); if (n == null) return; r = await call({ action: 'rename', id, name: n }); }
    if (act === 'duplicate') { b.disabled = true; r = await call({ action: 'duplicate', id, name: name + ' (copie)' }); }
    if (act === 'delete') { if (!confirm(`Supprimer le projet « ${name} » et ses médias ? Il sera déplacé dans la corbeille.`)) return; r = await call({ action: 'delete', id }); }
    if (r?.error) toast(r.error);
    draw();
  });
  m.root.addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-pj-import]');
    if (!inp?.files?.[0]) return;
    toast('Import du paquet…');
    const r = await fetch('/api/package?asProject=1', { method: 'POST', headers: { 'x-pin': getPin() }, body: inp.files[0] }).then(async (x) => ({ ok: x.ok, ...(await x.json().catch(() => ({}))) }));
    if (r.error) toast(r.error); else { toast('Paquet importé comme nouveau projet'); m.close(); }
  });
  draw();
  return m;
}
