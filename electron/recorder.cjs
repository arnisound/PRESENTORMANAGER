// Enregistrement et diffusion en direct (RTMP) du programme, avec ffmpeg.
// Une fenêtre hors écran affiche la sortie choisie (image + son) : chaque image est
// envoyée à ffmpeg à cadence fixe, le son arrive de la page par un petit flux PCM.
// L'enregistrement et le streaming sont deux encodages séparés de la même capture.
const { BrowserWindow, ipcMain, app } = require('electron');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');

const RATE = 48000;

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const evenInt = (v, def, min, max) => { const n = Math.round(+v || def); return Math.max(min, Math.min(max, n - (n % 2))); };

// Paramètres ffmpeg d'un encodage (exportés pour les tests).
function ffmpegArgs({ kind, w, h, fps, kbps, audioPort, target }) {
  const v = Math.max(500, Math.round(+kbps || (kind === 'stream' ? 6000 : 8000)));
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1',
    '-thread_queue_size', '1024', '-probesize', '32', '-analyzeduration', '0', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', `tcp://127.0.0.1:${audioPort}`,
    '-thread_queue_size', '512', '-probesize', '32', '-analyzeduration', '0', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0',
    '-map', '1:v', '-map', '0:a',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
    '-b:v', `${v}k`, '-maxrate', `${v}k`, '-bufsize', `${v * 2}k`, '-g', String(fps * 2), '-keyint_min', String(fps),
    '-c:a', 'aac', '-b:a', '192k', '-ar', String(RATE),
  ];
  if (kind === 'stream') args.push('-tune', 'zerolatency', '-f', 'flv', target);
  else args.push('-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', target);
  return args;
}

class Recorder {
  constructor({ server, ffmpegPath }) {
    this.server = server;
    this.ffmpegPath = ffmpegPath;
    this.sessions = new Map(); // kind -> session
    this.win = null;
    this.frame = null;
    this.capW = 0; this.capH = 0; this.fps = 30;
    ipcMain.on('rec:audio', (e, buf) => {
      if (!this.win || e.sender !== this.win.webContents) return;
      const b = Buffer.from(buf);
      for (const s of this.sessions.values()) if (s.audio && !s.audio.destroyed && s.audio.writableLength < RATE * 8 * 2) s.audio.write(b);
    });
  }

  get store() { return this.server.store; }
  settings() { return this.store.state.settings; }

  folder() {
    const f = String(this.settings().recFolder || '').trim();
    return f || path.join(app.getPath(process.platform === 'darwin' ? 'movies' : 'videos'), 'PresenThor');
  }

  setLive(kind, v) {
    this.store.state.live[kind] = v;
    this.store.emit();
  }

  start(kind) {
    if (this.sessions.has(kind)) return { ok: true };
    if (!this.ffmpegPath) return { error: 'ffmpeg introuvable' };
    const st = this.settings();
    if (kind === 'stream' && !String(st.streamUrl || '').trim()) return { error: 'adresse du serveur de streaming manquante' };
    const s = { kind, wanted: true, startedAt: Date.now(), retries: 0 };
    this.sessions.set(kind, s);
    this.openCapture();
    this.launch(s);
    return { ok: true };
  }

  stop(kind) {
    const s = this.sessions.get(kind);
    if (!s) { this.setLive(kind, null); return { ok: true }; }
    s.wanted = false;
    this.sessions.delete(kind);
    this.finish(s);
    if (!this.sessions.size) this.closeCapture();
    this.setLive(kind, null);
    return { ok: true };
  }

  target(s) {
    const st = this.settings();
    if (s.kind === 'stream') {
      const url = String(st.streamUrl || '').trim().replace(/\/+$/, '');
      const key = String(st.streamKey || '').trim();
      return key ? `${url}/${key}` : url;
    }
    const dir = this.folder();
    fs.mkdirSync(dir, { recursive: true });
    const base = safeName(`${this.store.state.show?.name || 'PresenThor'} ${stamp()}`) || 'PresenThor';
    let file = path.join(dir, base + '.mp4');
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${base} (${i}).mp4`);
    return file;
  }

  launch(s) {
    const st = this.settings();
    let target;
    try { target = this.target(s); } catch (e) { return this.fail(s, 'dossier d’enregistrement inaccessible : ' + e.message); }
    s.file = s.kind === 'rec' ? target : null;
    const audioSrv = net.createServer((sock) => {
      if (s.audio) return sock.destroy();
      sock.setNoDelay(true);
      sock.on('error', () => {});
      s.audio = sock;
      // L'image et le son démarrent ensemble, quand ffmpeg est prêt.
      s.t0 = Date.now(); s.sent = 0;
      s.timer = setInterval(() => this.pump(s), Math.max(5, Math.floor(500 / this.fps)));
    });
    s.audioSrv = audioSrv;
    audioSrv.on('error', (e) => this.fail(s, e.message));
    audioSrv.listen(0, '127.0.0.1', () => {
      const args = ffmpegArgs({ kind: s.kind, w: this.capW, h: this.capH, fps: this.fps,
        kbps: s.kind === 'stream' ? st.streamBitrate : st.recBitrate, audioPort: audioSrv.address().port, target });
      const p = spawn(this.ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      s.proc = p;
      s.err = '';
      p.stdin.on('error', () => {});
      p.stderr.on('data', (d) => { s.err = (s.err + String(d)).slice(-4000); });
      // Progression (-progress) : débit réel et vitesse d'encodage.
      p.stdout.on('data', (d) => {
        const t = String(d);
        const m = /bitrate=\s*([\d.]+)kbits\/s/.exec(t);
        if (m) { s.kbps = Math.round(+m[1]); if (s.kbps > 0) s.lastError = null; }
        const sp = /speed=\s*([\d.]+)x/.exec(t);
        if (sp) s.speed = +sp[1];
        if (process.env.PT_REC_DEBUG) console.log(s.kind, 'sent', s.sent, 'dropped', s.dropped || 0, 'q', p.stdin.writableLength, t.replace(/\n/g, ' ').slice(0, 200));
      });
      p.on('error', (e) => this.fail(s, e.message));
      p.on('exit', (code) => {
        if (s.proc !== p) return;
        this.cleanup(s);
        if (s.wanted) {
          const last = s.err.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).pop();
          this.fail(s, last || `ffmpeg s’est arrêté (code ${code})`);
        }
      });
      this.report(s);
    });
    s.statTimer = setInterval(() => this.report(s), 2000);
  }

  // Envoie à ffmpeg autant d'images que le temps écoulé en demande (cadence exacte,
  // la dernière image est répétée si la page n'a pas changé).
  pump(s) {
    if (!s.proc || !this.frame) return;
    const due = Math.floor(((Date.now() - s.t0) * this.fps) / 1000);
    const max = this.capW * this.capH * 4 * this.fps * 2; // 2 s d'images en attente au plus
    while (s.sent < due) {
      s.sent++;
      if (s.proc.stdin.writableLength > max) { s.dropped = (s.dropped || 0) + 1; continue; }
      s.proc.stdin.write(this.frame);
    }
  }

  report(s) {
    if (!this.sessions.has(s.kind) || this.sessions.get(s.kind) !== s) return;
    this.setLive(s.kind, {
      on: true, startedAt: s.startedAt, file: s.file ? path.basename(s.file) : null,
      kbps: s.kbps || 0, slow: (Date.now() - s.startedAt > 6000 && !!s.speed && s.speed < 0.9) || !!s.dropped, error: s.lastError || null,
    });
  }

  fail(s, msg) {
    s.lastError = msg;
    this.cleanup(s);
    if (!s.wanted || this.sessions.get(s.kind) !== s) return;
    this.report(s);
    // Reprise automatique (coupure réseau, serveur indisponible…) ; un nouveau fichier si besoin.
    s.retries++;
    clearTimeout(s.retryT);
    s.retryT = setTimeout(() => { if (s.wanted && this.sessions.get(s.kind) === s) this.launch(s); }, Math.min(15000, 2000 * s.retries));
  }

  cleanup(s) {
    clearInterval(s.timer); clearInterval(s.statTimer);
    s.timer = s.statTimer = null;
    try { s.audio?.destroy(); } catch {}
    try { s.audioSrv?.close(); } catch {}
    s.audio = s.audioSrv = null;
  }

  finish(s) {
    clearTimeout(s.retryT);
    const p = s.proc;
    this.cleanup(s);
    s.proc = null;
    if (!p) return;
    // Fin propre : ffmpeg termine le fichier quand ses entrées se ferment.
    try { p.stdin.end(); } catch {}
    const kill = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 8000);
    p.once('exit', () => clearTimeout(kill));
  }

  openCapture() {
    if (this.win) return;
    const st = this.settings();
    this.capW = evenInt(st.recWidth, 1920, 320, 3840);
    this.capH = evenInt(st.recHeight, 1080, 180, 2160);
    this.fps = Math.max(10, Math.min(60, Math.round(+st.recFps || 30)));
    this.frame = Buffer.alloc(this.capW * this.capH * 4); // noir tant que la page n'est pas prête
    const win = new BrowserWindow({
      show: false, width: this.capW, height: this.capH, useContentSize: true, frame: false,
      webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: false, preload: path.join(__dirname, 'preload.cjs') },
    });
    win.webContents.setFrameRate(this.fps);
    win.webContents.setAudioMuted(true); // le son part dans l'enregistrement, pas dans les haut-parleurs
    win.webContents.on('paint', (e, dirty, image) => {
      let img = image;
      const sz = img.getSize();
      if (sz.width !== this.capW || sz.height !== this.capH) img = img.resize({ width: this.capW, height: this.capH });
      const bmp = img.toBitmap();
      if (bmp.length === this.capW * this.capH * 4) this.frame = bmp;
    });
    win.webContents.on('render-process-gone', () => { if (this.win === win) { this.win = null; win.destroy(); if (this.sessions.size) this.openCapture(); } });
    const out = this.store.state.outputs.find((o) => o.id === st.recOutput) || this.store.state.outputs.find((o) => o.source === 'program') || this.store.state.outputs[0];
    win.loadURL(`${this.server.url}/output/?id=${encodeURIComponent(out?.id || 'out_public')}&capture=1`);
    this.win = win;
  }

  closeCapture() {
    const w = this.win;
    this.win = null;
    if (w && !w.isDestroyed()) w.destroy();
  }

  stopAll() {
    for (const k of [...this.sessions.keys()]) this.stop(k);
  }
}

module.exports = { Recorder, ffmpegArgs };
