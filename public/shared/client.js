// Connexion temps réel au serveur : reconnexion automatique, horloge synchronisée,
// actions avec accusé de réception. Partagé par toutes les pages.

import { setLang } from '/shared/i18n.js';
import { askText } from '/shared/ask.js';

const PIN_KEY = 'presenthor.pin';

export function getPin() {
  try { return new URLSearchParams(location.search).get('pin') || localStorage.getItem(PIN_KEY) || ''; } catch { return ''; }
}
function setPin(p) { try { localStorage.setItem(PIN_KEY, p); } catch {} }

export class Client {
  constructor({ role, output = null, onState, onPublic, onStatus, onRtc, onPerf, onLevels, query = {} } = {}) {
    Object.assign(this, { role, output, onState, onPublic, onStatus, onRtc, onPerf, onLevels, query });
    this.rtcHandlers = new Set();
    this.offset = 0; // horloge serveur - horloge locale
    this.bestRtt = Infinity;
    this.pending = new Map();
    this.seq = 0;
    this.state = null;
    this.retry = 0;
    this.lastMsg = Date.now();
    this.connect();
    // Surveillance de la liaison : ping toutes les 2 s ; une connexion muette depuis 6 s
    // (Wi-Fi qui décroche, tablette qui s'est endormie) est relancée immédiatement.
    setInterval(() => {
      if (this.ws?.readyState === 1 && Date.now() - this.lastMsg > 6000) { try { this.ws.close(); } catch {} return; }
      this.ping();
    }, 2000);
    // Retour au premier plan / réseau retrouvé : reconnexion sans attendre.
    const wake = () => { if (document.visibilityState === 'visible') this.reconnectNow(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', () => this.reconnectNow());
    window.addEventListener('pageshow', wake);
  }

  reconnectNow() {
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) {
      if (this.ws.readyState === 1 && Date.now() - this.lastMsg > 4000) { try { this.ws.close(); } catch {} }
      else { this.ping(); return; }
    }
    clearTimeout(this.retryT);
    this.retry = 0;
    if (!this.ws || this.ws.readyState === 3) this.connect();
  }

  now() { return Date.now() + this.offset; }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const q = new URLSearchParams({ role: this.role });
    if (this.output) q.set('output', this.output);
    for (const [k, v] of Object.entries(this.query || {})) if (v != null) q.set(k, v);
    const pin = getPin();
    if (pin) q.set('pin', pin);
    clearTimeout(this.retryT);
    const ws = (this.ws = new WebSocket(`${proto}://${location.host}/ws?${q}`));
    ws.onopen = () => { this.retry = 0; this.lastMsg = Date.now(); this.status('online'); for (let i = 0; i < 4; i++) setTimeout(() => this.ping(), i * 300); };
    ws.onmessage = (e) => { this.lastMsg = Date.now(); this.receive(JSON.parse(e.data)); };
    ws.onclose = (e) => {
      if (this.ws !== ws) return; // ancienne connexion déjà remplacée
      this.status('offline');
      if (e.code === 4003 || e.code === 4004) { this.onStatus?.(e.code === 4003 ? 'refused' : 'replaced'); return; }
      if (e.code === 4001) {
        // Code PIN demandé une seule fois, puis reconnexion.
        if (this.askingPin) return;
        this.askingPin = true;
        askText('Code PIN de la régie :', '', { type: 'password' }).then((p) => {
          this.askingPin = false;
          if (p != null) setPin(p);
          this.retryT = setTimeout(() => this.connect(), 200);
        });
        return;
      }
      this.retryT = setTimeout(() => this.connect(), Math.min(2000, 250 * 2 ** this.retry++));
    };
  }

  status(s) { this.connected = s === 'online'; this.onStatus?.(s); }

  receive(m) {
    if (m.t === 'pong') {
      const rtt = Date.now() - m.c;
      // On garde la mesure au plus faible aller-retour : la plus précise.
      if (rtt <= this.bestRtt * 1.5) {
        this.bestRtt = Math.min(this.bestRtt, rtt);
        this.offset = m.s - (m.c + rtt / 2);
      }
    } else if (m.t === 'rtc') {
      this.onRtc?.(m);
      for (const h of this.rtcHandlers) h(m);
    } else if (m.t === 'hello') {
      this.cid = m.cid;
      if (this.bestRtt === Infinity) this.offset = m.serverNow - Date.now();
    } else if (m.t === 'state') {
      this.state = m.state;
      this.onState?.(m.state);
      setLang(m.state?.settings?.language);
    } else if (m.t === 'levels') {
      this.onLevels?.(m);
    } else if (m.t === 'perf') {
      this.onPerf?.(m.perf);
    } else if (m.t === 'public') {
      this.onPublic?.(m.state);
      setLang(m.state?.language);
    } else if (m.t === 'ack') {
      this.pending.get(m.id)?.(m.result);
      this.pending.delete(m.id);
    }
  }

  ping() { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t: 'ping', c: Date.now() })); }

  // Message de signalisation WebRTC vers une autre connexion (invité, écran, régie).
  rtc(to, data) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t: 'rtc', to, data })); }
  raw(msg) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg)); }

  send(action) {
    return new Promise((resolve) => {
      if (this.ws?.readyState !== 1) return resolve({ error: 'hors ligne' });
      const id = ++this.seq;
      this.pending.set(id, resolve);
      this.ws.send(JSON.stringify({ t: 'action', id, action }));
    });
  }
}

// Touches émises par les télécommandes de présentation (Logitech, Kensington,
// Targus…) : elles se comportent comme un clavier.
export function bindClicker(client, { allowBlackout = true } = {}) {
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    let type = null;
    const st = client.state?.settings || {};
    if (['PageDown', 'ArrowRight', 'ArrowDown', 'MediaTrackNext'].includes(e.key) || (e.key === ' ' && st.spaceNext)) type = 'next';
    else if (['PageUp', 'ArrowLeft', 'ArrowUp', 'MediaTrackPrevious'].includes(e.key)) type = 'prev';
    else if (allowBlackout && st.blackoutKey !== false && ['b', 'B', '.', ','].includes(e.key)) type = 'blackout.toggle';
    if (!type) return;
    e.preventDefault();
    if (!e.repeat) client.send({ type });
  });
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function fmtTime(ms, withSign = false) {
  const neg = ms < 0;
  let s = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const pad = (n) => String(n).padStart(2, '0');
  return (neg && withSign ? '-' : '') + (h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`);
}

// Le chrono est-il affiché à cet endroit ? (where : 'Regie' | 'Presenter' | 'Remote')
export function timerVisible(state, where) {
  const s = state?.settings || {}, t = state?.timer || {};
  if (s['timerOn' + where] === false) return false;
  const mode = s.timerShow || 'running';
  if (mode === 'never') return false;
  if (mode === 'running') return !!(t.running || t.elapsed > 0);
  return true;
}

export function timerValue(timer, now) {
  const elapsed = timer.elapsed + (timer.running ? now - timer.startedAt : 0);
  return timer.mode === 'down' ? timer.duration - elapsed : elapsed;
}

// Logo et nom de l'entreprise (Préférences → Entreprise), si affichés à cet endroit.
export function brandFor(state, where) {
  const st = state?.settings || {};
  if (st[where] === false) return null;
  const m = state?.media?.find((x) => x.id === st.companyLogoMediaId);
  if (!m && !st.companyName) return null;
  return { name: st.companyName || '', logo: m ? '/media/' + m.file : null };
}
export const brandHtml = (b, cls = 'brand-co') => (b ? `<div class="${cls}">${b.logo ? `<img src="${esc(b.logo)}" alt="">` : ''}${b.name ? `<span>${esc(b.name)}</span>` : ''}</div>` : '');

// Présentation : PDF utilisé selon le rendu choisi. Avec des animations au clic,
// chaque clic est une page (media.builds décrit l'étape et l'effet à rejouer).
export function deckOf(media, cue) {
  if (!media) return { file: null, pages: 1, builds: null };
  if (media.buildFile && media.builds?.length && !['flat', 'powerpoint'].includes(cue?.engine)) return { file: media.buildFile, pages: media.builds.length, builds: media.builds };
  return { file: media.file, pages: media.pages || 1, builds: null };
}
// Numéro de la diapositive d'origine (notes, vidéos intégrées, transitions).
export const origSlide = (dk, page) => dk?.builds?.[page - 1]?.s || page;
// « 3 / 12 » ou « 3 / 12 · clic 1/2 » pour l'affichage.
export function slideLabel(dk, page) {
  const b = dk?.builds?.[page - 1];
  if (!b) return `${page} / ${dk?.pages || 1}`;
  const total = dk.builds[dk.builds.length - 1].s;
  return `${b.s} / ${total}` + (b.k ? ` · clic ${b.k}/${b.n}` : '');
}

// Mesures de performance de cet écran (images/s, images perdues des vidéos, mémoire),
// envoyées au serveur toutes les 2 s pour le moniteur de la régie.
export function startPerfReport(client, label = '') {
  let frames = 0, worst = 0, last = performance.now(), lastDropped = null;
  const loop = (t) => { frames++; worst = Math.max(worst, t - last); last = t; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  let t0 = performance.now();
  setInterval(() => {
    const now = performance.now();
    const fps = Math.round((frames * 1000) / (now - t0));
    frames = 0; t0 = now;
    let dropped = 0, total = 0, videos = 0;
    for (const v of document.querySelectorAll('video')) {
      const q = v.getVideoPlaybackQuality?.();
      if (q) { dropped += q.droppedVideoFrames; total += q.totalVideoFrames; }
      if (!v.paused) videos++;
    }
    const newDrops = lastDropped == null ? 0 : Math.max(0, dropped - lastDropped);
    lastDropped = dropped;
    const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
    client.raw({ t: 'perf', perf: { fps, jank: Math.round(worst), drops: newDrops, videos, mem, w: innerWidth, h: innerHeight, hidden: document.hidden, ...(label ? { label: String(label).slice(0, 60) } : {}) } });
    worst = 0;
  }, 2000);
}
