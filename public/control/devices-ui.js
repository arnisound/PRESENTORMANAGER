// Pilotage depuis d'autres appareils : QR codes de la régie complète (iPad,
// tablette, autre ordinateur) et de la télécommande smartphone.
import { esc, getPin } from '/shared/client.js';
import { modal } from './safety-ui.js';

let infoP = null;
const loadInfo = () => (infoP ||= fetch('/api/info').then((r) => r.json()).catch(() => ({ lan: [] })));
let pick = 0; // adresse réseau choisie (Wi-Fi, Ethernet…)

// Adresses joignables depuis un autre appareil : celles du réseau local quand la
// régie est ouverte sur la machine elle-même, sinon l'adresse déjà utilisée.
async function bases() {
  const i = await loadInfo();
  const local = /^(localhost|127\.|\[::1\]$)/.test(location.hostname);
  return { list: local ? (i.lan || []) : [location.origin], pinRequired: !!i.pinRequired };
}
const withPin = (u) => u + (getPin() ? '?pin=' + encodeURIComponent(getPin()) : '');
const qr = (u) => '/api/qr.svg?text=' + encodeURIComponent(u);

export async function devicesHtml() {
  const { list, pinRequired } = await bases();
  if (!list.length) return '<p class="dev-warn">Aucun réseau détecté : connectez cet ordinateur au même Wi-Fi que l\'iPad (ou à un routeur), puis rouvrez ce panneau.</p>';
  const base = list[Math.min(pick, list.length - 1)];
  const ctl = withPin(base + '/control/'), rem = withPin(base + '/remote/');
  return `<div class="dev-grid">
    <div class="dev-card"><img src="${qr(ctl)}" alt=""><div><b>Régie sur iPad / tablette</b>
      <div class="link" translate="no">${esc(ctl)}</div>
      <span class="hint">Scannez avec l'appareil photo de l'iPad. Pour l'ouvrir en plein écran comme une app : Partager → « Sur l'écran d'accueil ».</span></div></div>
    <div class="dev-card"><img src="${qr(rem)}" alt=""><div><b>Télécommande smartphone</b>
      <div class="link" translate="no">${esc(rem)}</div>
      <span class="hint">Diapos suivante / précédente, chrono, noir. Idéale pour l'orateur.</span></div></div>
  </div>
  <div class="dev-net">${list.length > 1 ? `Réseau : <select data-dev-net>${list.map((u, i) => `<option value="${i}"${i === pick ? ' selected' : ''}>${esc(u.replace(/^https?:\/\//, ''))}</option>`).join('')}</select>` : ''}
    <span>L'appareil doit être sur le même réseau Wi-Fi que cet ordinateur.</span>
    ${pinRequired ? '<span>Le code PIN est inclus dans le QR code.</span>' : '<span class="dev-warn">Régie non protégée : toute personne sur ce réseau peut la piloter (utilisez un réseau dédié).</span>'}</div>`;
}

// Version synchrone (pour les onglets re-rendus à chaque changement d'état) :
// renvoie le dernier rendu connu et prévient quand il change.
let cache = null;
const waiting = new Set();
function refresh() {
  return devicesHtml().then((h) => { cache = h; for (const f of waiting) f(); return h; });
}
export function devicesSync(onReady) {
  if (onReady) waiting.add(onReady);
  if (cache == null) { cache = '<span class="hint">Recherche des adresses réseau…</span>'; refresh(); }
  return cache;
}
window.addEventListener('presenthor:network', () => { infoP = null; pick = 0; if (cache != null) refresh(); });
document.addEventListener('change', (e) => {
  const s = e.target.closest?.('[data-dev-net]');
  if (s) { pick = +s.value; refresh(); }
});

export function openDevices() {
  const m = modal('devices', 'Piloter depuis un iPad ou un smartphone', 'Scannez le QR code avec l\'appareil photo');
  const draw = () => { if (m.root.isConnected) m.main.innerHTML = cache; else waiting.delete(draw); };
  m.main.innerHTML = devicesSync(draw);
  refresh();
  return m;
}
