// Fiabilité côté régie : vérification avant spectacle, sauvegardes horodatées et
// paquet de spectacle (show + médias en un seul fichier).
import { esc, getPin } from '/shared/client.js';

const withPin = (url) => url + (getPin() ? (url.includes('?') ? '&' : '?') + 'pin=' + encodeURIComponent(getPin()) : '');
const api = (url, opts = {}) => fetch(url, { ...opts, headers: { 'x-pin': getPin(), ...(opts.headers || {}) } }).then(async (r) => ({ ok: r.ok, ...(await r.json().catch(() => ({}))) }));

export function modal(cls, title, hint = '') {
  const root = document.createElement('div');
  root.className = 'modal';
  root.innerHTML = `<div class="modal-box ${cls}"><header class="modal-head"><b>${title}</b>${hint ? `<span class="hint">${hint}</span>` : ''}<div class="spacer"></div><span class="mh-tools"></span><button class="btn primary" data-close>Fermer</button></header><div class="modal-main"></div></div>`;
  document.body.append(root);
  const close = () => { root.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  root.addEventListener('click', (e) => { if (e.target === root || e.target.closest('[data-close]')) close(); });
  return { root, main: root.querySelector('.modal-main'), tools: root.querySelector('.mh-tools'), close };
}

const ICON = { error: '⛔', warn: '⚠️', info: 'ℹ️', ok: '✅' };

// ---------------------------------------------------------------- vérification avant spectacle
export function openCheck({ send, toast, onResult }) {
  const m = modal('check', 'Vérification avant spectacle', 'Médias, écrans, son, disque, sauvegardes');
  m.tools.innerHTML = '<button class="btn" data-run>↻ Relancer</button>';
  const run = async () => {
    m.main.innerHTML = '<p class="hint">Vérification…</p>';
    const r = await api('/api/check');
    if (!r.items) { m.main.innerHTML = '<p class="hint">Vérification impossible.</p>'; return; }
    onResult?.(r);
    const head = r.errors ? `<div class="chk-sum bad">${r.errors} problème(s) à corriger avant le direct</div>`
      : r.warnings ? `<div class="chk-sum warn">Prêt, avec ${r.warnings} point(s) à surveiller</div>` : '<div class="chk-sum good">Tout est prêt pour le spectacle</div>';
    m.main.innerHTML = head + `<ul class="chk-list">${r.items.map((i) => `<li class="chk ${i.level}"><span class="chk-i">${ICON[i.level]}</span><div><b>${esc(i.title)}</b>${i.detail ? `<div class="hint">${esc(i.detail)}</div>` : ''}</div>${
      i.fix === 'lock' ? '<button class="btn sm" data-fix="lock">🔒 Verrouiller</button>' : i.fix === 'backup' ? '<button class="btn sm" data-fix="backup">Sauvegarder</button>' : ''}</li>`).join('')}</ul>`;
  };
  m.root.addEventListener('click', async (e) => {
    if (e.target.closest('[data-run]')) run();
    const f = e.target.closest('[data-fix]')?.dataset.fix;
    if (f === 'lock') { await send({ type: 'lock.set', value: true }); run(); }
    if (f === 'backup') { const r = await api('/api/backups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); toast(r.ok ? 'Sauvegarde créée' : r.error || 'Échec'); run(); }
  });
  run();
}

// ---------------------------------------------------------------- sauvegardes et paquet
export function openBackups({ toast }) {
  const m = modal('backups', 'Sauvegardes et paquet de spectacle', 'Une copie horodatée du show est faite automatiquement');
  const fmtSize = (n) => (n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko');
  const render = async () => {
    const r = await api('/api/backups');
    const list = r.backups || [];
    m.main.innerHTML = `
      <section class="bk-sec"><h3>Paquet de spectacle</h3>
        <p class="hint">Un seul fichier <b>.presenthor</b> avec la grille, les réglages et <b>tous les médias</b> : pour changer de machine ou archiver l'événement.</p>
        <div class="row"><a class="btn primary" href="${withPin('/api/package')}">⬇ Exporter le paquet</a><label class="btn">⬆ Ouvrir un paquet…<input type="file" accept=".presenthor,.tar" data-pkg hidden></label><span class="hint" data-pkg-st></span></div>
      </section>
      <section class="bk-sec"><h3>Sauvegardes horodatées</h3>
        <div class="row"><button class="btn" data-now>Sauvegarder maintenant</button><span class="hint">Restaurer remplace la préparation actuelle (elle est sauvegardée juste avant).</span></div>
        <ul class="bk-list">${list.map((b) => `<li><span>${new Date(b.at).toLocaleString('fr-FR')}</span><span class="hint">${b.tag ? esc(b.tag.replace(/-/g, ' ')) : 'auto'} · ${fmtSize(b.size)}</span><button class="btn sm" data-restore="${esc(b.name)}">Restaurer</button></li>`).join('') || '<li class="hint">Aucune sauvegarde pour l\'instant.</li>'}</ul>
      </section>`;
  };
  m.root.addEventListener('click', async (e) => {
    if (e.target.closest('[data-now]')) {
      const r = await api('/api/backups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      toast(r.ok ? 'Sauvegarde créée' : r.error || 'Échec'); render();
    }
    const rs = e.target.closest('[data-restore]')?.dataset.restore;
    if (rs && confirm('Restaurer cette sauvegarde ? La préparation actuelle sera remplacée (une copie est gardée).')) {
      const r = await api('/api/backups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ restore: rs }) });
      toast(r.ok ? 'Sauvegarde restaurée' : r.error || 'Échec'); render();
    }
  });
  m.root.addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-pkg]');
    const file = inp?.files?.[0];
    if (!file) return;
    if (!confirm(`Ouvrir « ${file.name} » ? La préparation actuelle sera remplacée (une copie est gardée).`)) return;
    const st = m.root.querySelector('[data-pkg-st]');
    // Envoi en flux avec progression (fichiers de plusieurs Go).
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/package');
    xhr.setRequestHeader('x-pin', getPin());
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) st.textContent = `Envoi… ${Math.round((ev.loaded / ev.total) * 100)} %`; };
    xhr.onload = () => {
      let r = {};
      try { r = JSON.parse(xhr.responseText); } catch {}
      st.textContent = xhr.status === 200 ? `Ouvert : ${r.files || 0} fichier(s) média` : r.error || 'Échec';
      toast(xhr.status === 200 ? 'Paquet de spectacle ouvert' : r.error || 'Échec de l\'ouverture');
      render();
    };
    xhr.onerror = () => { st.textContent = 'Échec de l\'envoi'; };
    xhr.send(file);
  });
  render();
}
