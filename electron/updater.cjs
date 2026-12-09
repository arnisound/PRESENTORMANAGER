// Mises à jour de l'app. Les nouvelles versions sont publiées sur GitHub (Releases).
// Windows : téléchargement en arrière-plan, installation au prochain redémarrage
// (ou tout de suite à la demande, jamais pendant un spectacle sans accord).
// Mac : l'app n'étant pas signée par Apple, l'installation automatique est
// impossible ; on prévient et on ouvre la page de téléchargement.
const { app, shell } = require('electron');

const OWNER = 'arnisound';
const REPO = 'PRESENTORMANAGER';
const PAGE = `https://github.com/${OWNER}/${REPO}/releases/latest`;
const EVERY = 6 * 3600 * 1000;

// "1.2.10" > "1.2.9" ; les préversions ("1.3.0-beta") passent après la version finale.
function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('-')[0].split('.').map(Number);
  const pb = String(b).replace(/^v/, '').split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

class Updater {
  constructor({ server }) {
    this.server = server;
    this.native = null;
    this.timer = null;
    if (process.platform === 'win32' && app.isPackaged) {
      try {
        const { autoUpdater } = require('electron-updater');
        autoUpdater.autoDownload = true;
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on('update-available', (i) => this.set({ state: 'downloading', version: i.version, progress: 0 }));
        autoUpdater.on('download-progress', (p) => this.set({ state: 'downloading', progress: Math.round(p.percent) }));
        autoUpdater.on('update-downloaded', (i) => this.set({ state: 'ready', version: i.version }));
        autoUpdater.on('update-not-available', () => this.set({ state: 'none' }));
        autoUpdater.on('error', (e) => this.set({ state: 'error', error: String(e?.message || e).slice(0, 200) }));
        this.native = autoUpdater;
      } catch {}
    }
  }

  get store() { return this.server.store; }

  set(patch) {
    const cur = this.store.state.appUpdate || {};
    this.store.state.appUpdate = { current: app.getVersion(), ...cur, ...patch, checkedAt: Date.now() };
    this.store.emit();
  }

  start() {
    if (!app.isPackaged) return;
    const go = () => { if (this.store.state.settings.autoUpdate !== false) this.check().catch(() => {}); };
    setTimeout(go, 20000); // après le démarrage, sans gêner l'ouverture du show
    this.timer = setInterval(go, EVERY);
  }

  async check() {
    if (this.native) { await this.native.checkForUpdates(); return { ok: true }; }
    const r = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'PresenThor-updater' } });
    if (!r.ok) { this.set({ state: 'error', error: `GitHub ${r.status}` }); return { ok: false }; }
    const rel = await r.json();
    const v = String(rel.tag_name || '').replace(/^v/, '');
    if (v && newer(v, app.getVersion())) this.set({ state: 'available', version: v, notes: String(rel.body || '').slice(0, 2000), url: rel.html_url || PAGE });
    else this.set({ state: 'none' });
    return { ok: true };
  }

  // Bouton « Mettre à jour » de la régie.
  install() {
    const u = this.store.state.appUpdate;
    if (this.native && u?.state === 'ready') { setImmediate(() => this.native.quitAndInstall(false, true)); return { ok: true }; }
    shell.openExternal(u?.url || PAGE);
    return { ok: true };
  }
}

module.exports = { Updater, newer };
