// Contrôle externe côté régie : contrôleurs MIDI (apprentissage) et timecode (MTC par
// MIDI, LTC par une entrée audio) avec déclenchements à des temps précis.
// Fonctionne dans la fenêtre principale de la régie (navigateur Chrome / Edge ou app).

// Commandes disponibles pour le MIDI et le timecode.
export const EXT_ACTIONS = [
  ['next', 'Suivant (diapo / colonne)'], ['prev', 'Précédent'], ['take', 'Prendre l\'aperçu'], ['blackout', 'Écran noir (bascule)'], ['logo', 'Logo (bascule)'],
  ['clear', 'Tout vider'], ['column', 'Déclencher la colonne n°'], ['clip', 'Déclencher le clip (calque n°, colonne n°)'],
  ['layer-clear', 'Vider le calque n°'], ['layer-opacity', 'Opacité du calque n° (fader)'], ['layer-volume', 'Volume du calque n° (fader)'],
  ['master', 'Master image (fader)'], ['volume', 'Son général (fader)'], ['mute', 'Couper le son (bascule)'],
  ['timer-start', 'Chrono : démarrer'], ['timer-pause', 'Chrono : pause'], ['timer-reset', 'Chrono : remise à zéro'], ['message', 'Message au présentateur'],
];
const FADERS = new Set(['layer-opacity', 'layer-volume', 'master', 'volume']);
export const isFader = (act) => FADERS.has(act);
export const needsArg = (act) => ['column', 'clip', 'layer-clear', 'layer-opacity', 'layer-volume', 'message'].includes(act);

// Action de la régie pour une commande ; v = 0…1 pour un fader.
export function toAction(state, m, v = 1) {
  const L = state.comp.layers;
  const [a1, a2] = String(m.arg ?? '').split(/[,;\s]+/);
  const layer = (n) => L[(parseInt(n, 10) || 1) - 1];
  switch (m.act) {
    case 'next': case 'prev': case 'take': return { type: m.act };
    case 'blackout': return { type: 'blackout.toggle' };
    case 'logo': return { type: 'logo.toggle' };
    case 'clear': return { type: 'comp.clear' };
    case 'column': return { type: 'comp.column.trigger', col: (parseInt(a1, 10) || 1) - 1 };
    case 'clip': { const l = layer(a1); return l && { type: 'comp.trigger', layerId: l.id, col: (parseInt(a2, 10) || 1) - 1 }; }
    case 'layer-clear': { const l = layer(a1); return l && { type: 'comp.layer.clear', layerId: l.id }; }
    case 'layer-opacity': { const l = layer(a1); return l && { type: 'comp.layer.update', id: l.id, patch: { opacity: v } }; }
    case 'layer-volume': { const l = layer(a1); return l && { type: 'comp.layer.update', id: l.id, patch: { gainDb: faderDb(v) } }; }
    case 'master': return { type: 'comp.master', value: v };
    case 'volume': return { type: 'settings.update', patch: { masterGainDb: faderDb(v) } };
    case 'mute': return { type: 'settings.update', patch: { masterMute: !state.settings.masterMute } };
    case 'timer-start': return { type: 'timer.start' };
    case 'timer-pause': return { type: 'timer.pause' };
    case 'timer-reset': return { type: 'timer.reset' };
    case 'message': return { type: 'message.send', text: String(m.arg || '') };
    default: return null;
  }
}
// Fader MIDI → dB : course de console (−60 dB en bas, 0 dB aux ¾, +12 dB en haut).
export const faderDb = (v) => Math.round((v <= 0 ? -60 : v < 0.75 ? -60 + (v / 0.75) * 60 : ((v - 0.75) / 0.25) * 12) * 2) / 2;

// ---------------------------------------------------------------- timecode
export const tcToFrames = (tc, fps = 25) => {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})[:;.](\d{2})$/.exec(String(tc).trim());
  return m ? ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * fps + +m[4] : null;
};
export const fmtTc = (t) => t ? [t.h, t.m, t.s, t.f].map((n) => String(n).padStart(2, '0')).join(':') : '--:--:--:--';

// MTC : 8 quarter-frames forment un temps complet (en avance de 2 images).
export class MtcDecoder {
  constructor(onTime) { this.onTime = onTime; this.q = new Array(8).fill(0); this.seen = 0; }
  quarter(byte) {
    const piece = byte >> 4, val = byte & 0x0f;
    this.q[piece] = val;
    this.seen |= 1 << piece;
    if (piece !== 7 || this.seen !== 0xff) return;
    this.seen = 0;
    const rate = [24, 25, 29.97, 30][(this.q[7] >> 1) & 3];
    let f = this.q[0] | (this.q[1] << 4), s = this.q[2] | (this.q[3] << 4), m = this.q[4] | (this.q[5] << 4), h = this.q[6] | ((this.q[7] & 1) << 4);
    f += 2; // la trame complète arrive 2 images après son début
    const fr = Math.round(rate);
    if (f >= fr) { f -= fr; s++; if (s >= 60) { s = 0; m++; if (m >= 60) { m = 0; h = (h + 1) % 24; } } }
    this.onTime({ h, m, s, f, fps: rate, src: 'MTC' });
  }
  full(data) { // F0 7F 7F 01 01 hh mm ss ff F7
    const hr = data[5];
    this.onTime({ h: hr & 0x1f, m: data[6], s: data[7], f: data[8], fps: [24, 25, 29.97, 30][(hr >> 5) & 3], src: 'MTC' });
  }
}

// LTC : décodage du signal audio (code biphase) dans un AudioWorklet.
const LTC_WORKLET = `
class LtcProc extends AudioWorkletProcessor {
  constructor() { super(); this.prev = 0; this.n = 0; this.avg = 0; this.half = false; this.bits = []; this.lvl = 0; }
  bit(b) {
    const B = this.bits; B.push(b); if (B.length > 80) B.shift();
    if (B.length < 80) return;
    // Mot de synchro (bits 64…79) : 0011 1111 1111 1101
    const SYNC = [0,0,1,1,1,1,1,1,1,1,1,1,1,1,0,1];
    for (let i = 0; i < 16; i++) if (B[64 + i] !== SYNC[i]) return;
    const v = (o, n) => { let x = 0; for (let i = 0; i < n; i++) x |= B[o + i] << i; return x; };
    const f = v(0, 4) + 10 * v(8, 2), s = v(16, 4) + 10 * v(24, 3), m = v(32, 4) + 10 * v(40, 3), h = v(48, 4) + 10 * v(56, 2);
    this.port.postMessage({ h, m, s, f, drop: !!B[10] });
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i];
      this.lvl = Math.max(this.lvl * 0.9999, Math.abs(x));
      this.n++;
      const thr = this.lvl * 0.1;
      const sign = x > thr ? 1 : x < -thr ? -1 : this.prev;
      if (sign !== this.prev && this.prev !== 0) {
        const d = this.n; this.n = 0;
        if (!this.avg) this.avg = d;
        if (d > this.avg * 1.5) { // intervalle long : bit 0
          this.half = false; this.bit(0); this.avg = this.avg * 0.9 + (d / 2) * 0.1;
        } else { // intervalle court : moitié d'un bit 1
          if (this.half) { this.half = false; this.bit(1); } else this.half = true;
          this.avg = this.avg * 0.9 + d * 0.1;
        }
      }
      this.prev = sign;
    }
    return true;
  }
}
registerProcessor('ltc-proc', LtcProc);`;

export class LtcDecoder {
  constructor(onTime) { this.onTime = onTime; }
  async start(deviceId) {
    await this.stop();
    this.ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([LTC_WORKLET], { type: 'text/javascript' }));
    await this.ctx.audioWorklet.addModule(url);
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'ltc-proc');
    let last = null;
    this.node.port.onmessage = (e) => {
      const t = e.data;
      // Cadence déduite du plus grand numéro d'image observé.
      this.maxF = Math.max(this.maxF || 0, t.f);
      const fps = this.maxF >= 29 ? (t.drop ? 29.97 : 30) : this.maxF >= 24 ? 25 : 24;
      last = { ...t, fps, src: 'LTC' };
      this.onTime(last);
    };
    this.src.connect(this.node);
    // Sans geste de l'utilisateur, le navigateur peut suspendre l'audio : reprise au premier clic.
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
      const ctx = this.ctx;
      const wake = () => { if (ctx.state !== 'closed') ctx.resume().catch(() => {}); };
      for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, wake, { once: true, capture: true });
    }
  }
  get suspended() { return this.ctx?.state === 'suspended'; }
  async stop() {
    try { this.src?.disconnect(); this.node?.disconnect(); } catch {}
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close().catch(() => {});
    this.ctx = this.stream = this.src = this.node = null;
  }
}

// ---------------------------------------------------------------- moteur
export function startExtControl({ getState, send, toast }) {
  const ext = { midi: null, inputs: [], learnCb: null, tc: null, tcAt: 0, onUpdate: new Set() };
  const notify = () => { for (const fn of ext.onUpdate) fn(ext); };
  const fired = new Set();
  let lastFrames = null;
  const btnState = new Map();

  const runMap = (key, v, press) => {
    const S = getState();
    if (!S) return;
    for (const m of S.settings.midiMap || []) {
      if (m.key !== key) continue;
      if (isFader(m.act)) { const a = toAction(S, m, v); if (a) send(a); }
      else if (press) { const a = toAction(S, m); if (a) send(a); }
    }
  };

  const onTime = (t) => {
    ext.tc = t; ext.tcAt = performance.now();
    const S = getState();
    const fps = Math.round(t.fps || 25);
    const cur = ((t.h * 60 + t.m) * 60 + t.s) * fps + t.f;
    // Déclenchements : une fois quand le timecode franchit le temps prévu
    // (retour en arrière ou saut > 2 s : on réarme).
    if (S?.settings.tcEnabled && lastFrames != null) {
      if (cur < lastFrames || cur - lastFrames > fps * 2) { fired.clear(); for (const c of S.settings.tcCues || []) { const at = tcToFrames(c.tc, fps); if (at != null && at < cur) fired.add(c.id); } }
      else {
        for (const c of S.settings.tcCues || []) {
          if (c.off || fired.has(c.id)) continue;
          const at = tcToFrames(c.tc, fps);
          if (at != null && at > lastFrames && at <= cur) { fired.add(c.id); const a = toAction(S, c); if (a) send(a); }
        }
      }
    }
    lastFrames = cur;
    notify();
  };
  const mtc = new MtcDecoder(onTime);
  const ltc = new LtcDecoder(onTime);
  ext.ltc = ltc;

  const onMidi = (e) => {
    const d = e.data;
    const st = d[0] & 0xf0, ch = (d[0] & 0x0f) + 1;
    if (d[0] === 0xf1) return mtc.quarter(d[1]);
    if (d[0] === 0xf0 && d[1] === 0x7f && d[3] === 0x01 && d[4] === 0x01) return mtc.full(d);
    let key = null, v = 1, press = false;
    if (st === 0x90 && d[2] > 0) { key = `note:${ch}:${d[1]}`; v = d[2] / 127; press = true; }
    else if (st === 0x80 || (st === 0x90 && d[2] === 0)) { key = `note:${ch}:${d[1]}`; v = 0; }
    else if (st === 0xb0) {
      key = `cc:${ch}:${d[1]}`; v = d[2] / 127;
      // Bouton envoyé en CC : déclenche au passage au-dessus de la moitié.
      const was = btnState.get(key) || false;
      press = v >= 0.5 && !was;
      btnState.set(key, v >= 0.5);
    } else if (st === 0xc0) { key = `pc:${ch}:${d[1]}`; press = true; }
    if (!key) return;
    ext.lastMidi = { key, v, name: e.target?.name || '' };
    if (ext.learnCb && (press || st === 0xb0)) { const cb = ext.learnCb; ext.learnCb = null; cb(key); notify(); return; }
    runMap(key, v, press);
    notify();
  };

  const bindInputs = () => {
    ext.inputs = [];
    for (const inp of ext.midi.inputs.values()) { inp.onmidimessage = onMidi; ext.inputs.push(inp.name); }
    notify();
  };
  ext.enableMidi = async (sysex = false) => {
    if (!navigator.requestMIDIAccess) { ext.midiError = 'MIDI non disponible dans ce navigateur (utilisez Chrome, Edge ou l\'app).'; notify(); return; }
    try {
      ext.midi = await navigator.requestMIDIAccess({ sysex });
      ext.midi.onstatechange = bindInputs;
      ext.midiError = null;
      bindInputs();
    } catch (e) { ext.midiError = 'Accès MIDI refusé'; notify(); }
  };
  ext.learn = (cb) => { ext.learnCb = cb; notify(); };
  ext.cancelLearn = () => { ext.learnCb = null; notify(); };

  // Source timecode selon les préférences (MIDI ou entrée audio).
  let tcSrc = null;
  ext.sync = async () => {
    const S = getState();
    if (!S) return;
    const want = S.settings.tcEnabled ? (S.settings.tcSource === 'ltc' ? 'ltc:' + (S.settings.tcAudioInput || '') : 'mtc') : null;
    const usesMidi = want === 'mtc' || (S.settings.midiMap || []).length > 0;
    if (usesMidi && !ext.midi && !ext.midiTried) { ext.midiTried = true; await ext.enableMidi(false); }
    if (want === tcSrc) return;
    tcSrc = want;
    await ltc.stop();
    if (want?.startsWith('ltc:')) {
      try { await ltc.start(S.settings.tcAudioInput || ''); ext.tcError = null; } catch (e) { ext.tcError = 'Entrée audio LTC indisponible : ' + e.message; toast?.(ext.tcError); }
    }
    notify();
  };
  return ext;
}
