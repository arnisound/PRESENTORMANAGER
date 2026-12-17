// Moteur de rendu "sans coupure" : chaque contenu est préparé dans un calque
// invisible, et n'est affiché (fondu ou cut) qu'une fois entièrement prêt.
// L'ancien calque reste à l'écran jusque-là : jamais d'écran noir intempestif.
import { esc, deckOf, origSlide } from './client.js';
import { guestStream, syncGuests } from './rtc.js';

const normUrl = (u) => { const v = String(u || '').trim(); return !v || /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : 'https://' + v; };

// ---------------------------------------------------------------- PDF
let pdfjs;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = import('/vendor/pdfjs/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
      return m;
    });
  }
  return pdfjs;
}
const docs = new Map();
function pdfDoc(url) {
  if (!docs.has(url)) docs.set(url, loadPdfjs().then((p) => p.getDocument({ url, isEvalSupported: false }).promise));
  return docs.get(url);
}
const pageCache = new Map(); // clé -> Promise<canvas>, LRU
function pageCanvas(url, n, w, h) {
  const key = `${url}#${n}@${w}x${h}`;
  if (pageCache.has(key)) {
    const v = pageCache.get(key);
    pageCache.delete(key); pageCache.set(key, v); // rafraîchit la position LRU
    return v;
  }
  const p = pdfDoc(url).then(async (doc) => {
    const page = await doc.getPage(Math.min(n, doc.numPages));
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(w / base.width, h / base.height);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    return c;
  });
  pageCache.set(key, p);
  p.catch(() => pageCache.delete(key));
  while (pageCache.size > 24) pageCache.delete(pageCache.keys().next().value);
  return p;
}
export async function pdfThumb(url, n, w, h) {
  const src = await pageCanvas(url, n, w, h);
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

// ---------------------------------------------------------------- caméras / cartes d'acquisition
const streams = new Map();
async function cameraStream(cue) {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const cams = devices.filter((d) => d.kind === 'videoinput');
  // L'identifiant change d'une machine à l'autre : on retombe sur le nom du périphérique.
  const dev = cams.find((d) => d.deviceId === cue.deviceId) || cams.find((d) => d.label && d.label === cue.deviceLabel);
  const key = (dev?.deviceId || 'default') + (cue.withAudio ? '+a' : '');
  if (!streams.has(key)) {
    const p = navigator.mediaDevices.getUserMedia({
      video: { deviceId: dev ? { exact: dev.deviceId } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 50 } },
      audio: cue.withAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
    });
    streams.set(key, p);
    p.catch(() => streams.delete(key));
  }
  return streams.get(key);
}

// ---------------------------------------------------------------- capture de fenêtre (app desktop)
const captures = new Map();
function captureStream(sourceId, withAudio = false) {
  const key = sourceId + (withAudio ? '+a' : '');
  if (!captures.has(key)) {
    const p = navigator.mediaDevices.getUserMedia({
      // Son de l'ordinateur (Windows) : capture en boucle de la sortie audio.
      audio: withAudio ? { mandatory: { chromeMediaSource: 'desktop' } } : false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxWidth: 3840, maxHeight: 2160, maxFrameRate: 60 } },
    });
    captures.set(key, p);
    p.catch(() => captures.delete(key));
  }
  return captures.get(key);
}

// ---------------------------------------------------------------- lien de participation
let infoPromise;
// Réseau modifié (Préférences → Réseau) : adresses relues.
if (typeof window !== 'undefined') window.addEventListener('presenthor:network', () => { infoPromise = null; });
export function joinUrl(state) {
  if (state?.settings?.publicUrl) return Promise.resolve(state.settings.publicUrl.replace(/\/$/, '') + '/vote/');
  infoPromise ||= fetch('/api/info').then((r) => r.json()).catch(() => ({ lan: [] }));
  return infoPromise.then((i) => {
    const local = /^(localhost|127\.)/.test(location.hostname);
    return ((local && i.lan?.[0]) || location.origin) + '/vote/';
  });
}

// ---------------------------------------------------------------- description d'un contenu
export function describe(state, pos, { blackout = false, logo = false, depth = 0 } = {}) {
  if (!state) return { key: 'none', type: 'black' };
  if (blackout) return { key: 'black', type: 'black' };
  const logoMedia = state.media.find((m) => m.id === state.settings.logoMediaId);
  if (logo || !pos) {
    return logoMedia ? { key: 'logo:' + logoMedia.id, type: 'image', src: '/media/' + logoMedia.file } : { key: 'black', type: 'black' };
  }
  const cue = state.cues.find((c) => c.id === pos.cueId);
  if (!cue) return { key: 'black', type: 'black' };
  const media = cue.mediaId ? state.media.find((m) => m.id === cue.mediaId) : null;
  const base = { cue, media, type: cue.type };
  switch (cue.type) {
    case 'slides':
      if (!media || media.status !== 'ready') return { ...base, key: 'wait:' + cue.id, type: 'placeholder', label: media?.status === 'error' ? 'Erreur : ' + media.error : 'Conversion en cours…' };
      {
        // PowerPoint natif : capture continue de la fenêtre du diaporama (animations comprises).
        // Ailleurs (navigateur, preview d'une autre diapo) : image de la diapo.
        const nat = state.live?.native;
        if (cue.engine === 'powerpoint' && window.presenthor?.isDesktop && nat?.cueId === cue.id && nat.sourceId && !nat.error && pos.slide === nat.slide) {
          const cr = cue.captureCrop || {};
          return { ...base, type: 'capture', key: `cap:${cue.id}:${nat.sourceId}:${cr.t || 0}:${cr.r || 0}:${cr.b || 0}:${cr.l || 0}`, sourceId: nat.sourceId, crop: cr };
        }
      }
      {
        // Animations au clic : chaque clic est une page ; on garde la diapo d'origine
        // (notes, vidéos, transition) et l'effet à rejouer.
        const dk = deckOf(media, cue);
        const slide = Math.min(pos.slide, dk.pages);
        const orig = origSlide(dk, slide);
        return { ...base, key: `${cue.id}:${slide}:${dk.file}`, src: '/media/' + dk.file, slide, pages: dk.pages, orig, build: dk.builds?.[slide - 1] || null, slideTransition: media.transitions?.[orig - 1] || null };
      }
    case 'video':
    case 'audio':
      if (!media) return { ...base, key: 'wait:' + cue.id, type: 'placeholder', label: 'Média manquant' };
      return { ...base, key: `${cue.id}:${media.file}`, src: '/media/' + media.file };
    case 'image':
      if (!media) return { ...base, key: 'wait:' + cue.id, type: 'placeholder', label: 'Média manquant' };
      return { ...base, key: `${cue.id}:${media.file}`, src: '/media/' + media.file };
    case 'web':
      return { ...base, key: `${cue.id}:${normUrl(cue.url)}` };
    case 'window':
      return { ...base, key: `${cue.id}:${cue.sourceName}:${cue.sourceId}:${cue.withAudio}` };
    case 'guest': {
      const g = state.guests?.find((x) => x.id === cue.guestId);
      if (!g) return { ...base, key: 'noguest:' + cue.id, type: 'placeholder', label: `${cue.name || 'Invité'} : en attente de connexion…` };
      return { ...base, key: `${cue.id}:${g.cid}` };
    }
    case 'camera':
      return { ...base, key: `${cue.id}:${cue.deviceId}:${cue.deviceLabel}:${cue.withAudio}` };
    case 'ndi':
      return { ...base, key: `${cue.id}:${cue.source?.name}:${cue.source?.urlAddress}` };
    case 'scene':
      if (depth > 0) return { ...base, key: 'nested:' + cue.id, type: 'placeholder', label: 'Scène imbriquée non autorisée' };
      return { ...base, key: 'scene:' + cue.id, slide: pos.slide };
    default:
      return { ...base, key: cue.id + ':' + (cue.bgMediaId || '') };
  }
}

export function notesFor(state, pos) {
  if (!state || !pos) return '';
  const cue = state.cues.find((c) => c.id === pos.cueId);
  if (!cue) return '';
  if (cue.type === 'scene') {
    const main = mainLayerOf(cue, state.cues);
    const inner = main ? notesFor(state, { cueId: main.cueId, slide: pos.slide }) : '';
    return [cue.notes, inner].filter(Boolean).join('\n\n');
  }
  const media = cue.mediaId ? state.media.find((m) => m.id === cue.mediaId) : null;
  const slideNotes = cue.type === 'slides' ? media?.notes?.[origSlide(deckOf(media, cue), pos.slide) - 1] || '' : '';
  return [cue.notes, slideNotes].filter(Boolean).join('\n\n');
}

// ---------------------------------------------------------------- Stage
export class Stage {
  /**
   * @param {HTMLElement} root
   * @param {object} opts
   *  - client: Client (horloge + actions)
   *  - audio: la sortie joue le son
   *  - monitor: vignette de régie (pas d'iframe, pas de son)
   *  - reportEnded: signale la fin des vidéos (enchaînement auto)
   */
  constructor(root, opts = {}) {
    this.root = root;
    this.opts = opts;
    root.classList.add('stage');
    if (opts.transparent) root.classList.add('transparent');
    this.layers = document.createElement('div');
    this.layers.className = 'stage-layers';
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'stage-overlay';
    root.append(this.layers, this.overlayEl);
    this.current = null;
    this.pending = null;
    this.state = null;
    let rt;
    new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (this.current?.desc.cue) applyCrop(this.current.el, this.current.desc.cue);
        if (this.current && this.current.desc.type === 'slides') { this.current.key = 'stale'; this.update(this.state, this.lastDesc); }
      }, 200);
    }).observe(root);
  }

  size() {
    const r = this.root.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, this.state?.settings?.renderScale || 2);
    return { w: Math.max(64, Math.round(r.width * dpr)), h: Math.max(36, Math.round(r.height * dpr)) };
  }

  // Promesse résolue quand le contenu demandé est à l'écran (utilisée par les scènes).
  whenReady() { return this.pending ? this.pending.ready : Promise.resolve(); }

  update(state, desc, overlay = null, overlayScenes = null) {
    this.state = state;
    setBeatClock(state, this.opts.client);
    if (state?.guests) syncGuests(state);
    this.lastDesc = desc;
    this.renderOverlay(overlay);
    this.renderOverlayScenes(state, overlayScenes || []);
    if (this.current && this.current.key === desc.key) return this.current.update(desc, state);
    // Clic dans la même diapo (animations) : l'image change sur place, les vidéos continuent.
    if (this.current?.sameSlide?.(desc)) {
      if (this.pending) { this.pending.destroy(); this.pending = null; }
      this.current.step(desc);
      return this.current.update(desc, state);
    }
    if (this.pending && this.pending.key === desc.key) return this.pending.update(desc, state);
    if (this.pending) this.pending.destroy();
    const layer = new Layer(this, desc);
    this.pending = layer;
    layer.update(desc, state);
    const fallback = setTimeout(() => this.reveal(layer), desc.type === 'web' ? 6000 : 4000);
    layer.ready.then(() => { clearTimeout(fallback); this.reveal(layer); });
  }

  reveal(layer) {
    if (this.pending !== layer) return;
    this.pending = null;
    const old = this.current;
    this.current = layer;
    const s = this.state?.settings || {};
    // Fondu entre éléments du conducteur, cut entre diapositives (comme PowerPoint).
    const sameCue = old && old.desc.cue && layer.desc.cue && old.desc.cue.id === layer.desc.cue.id;
    // Transition propre à la diapo (définie dans PowerPoint), entre deux diapos d'une même présentation.
    const st = sameCue && layer.desc.slideTransition && s.pptTransitions !== false && !this.opts.monitor ? layer.desc.slideTransition : null;
    const ms = st ? st.ms : sameCue ? 0 : this.opts.transitionMs ? this.opts.transitionMs() : s.transition === 'cut' ? 0 : s.transitionMs ?? 400;
    const tr = st ? { type: st.type, curve: 'ease-in-out', audio: false } : this.opts.transitionSpec?.() || {};
    const type = ms ? tr.type || 'fade' : 'cut';
    layer.el.style.transition = 'none';
    layer.el.style.opacity = 1;
    layer.activate();
    if (type !== 'cut') this.animate(layer, old, type, ms, tr);
    if (old) setTimeout(() => old.destroy(), (type === 'cut' ? 0 : ms) + 50);
  }

  // Transition entre deux clips : image (fondu, noir, glissé, zoom, volet) et son (fondu croisé).
  animate(layer, old, type, ms, tr) {
    const easing = tr.curve || 'ease';
    const o = { duration: ms, easing, fill: 'none' };
    const el = layer.el, oe = old?.el;
    const slide = { 'slide-left': ['100%', 0, '-100%', 0], 'slide-right': ['-100%', 0, '100%', 0], 'slide-up': [0, '100%', 0, '-100%'], 'slide-down': [0, '-100%', 0, '100%'] }[type];
    try {
      if (type === 'fade') el.animate([{ opacity: 0 }, { opacity: 1 }], o);
      else if (type === 'dip') {
        // Passage par une couleur (noir par défaut) : l'ancien s'efface, le nouveau apparaît.
        const dip = document.createElement('div');
        Object.assign(dip.style, { position: 'absolute', inset: 0, background: tr.color || '#000', zIndex: 3, pointerEvents: 'none', opacity: 0 });
        this.layers.append(dip);
        dip.animate([{ opacity: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], { duration: ms, easing: 'linear' });
        el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1, offset: 0.5 }, { opacity: 1 }], { duration: ms, easing: 'linear' });
        setTimeout(() => dip.remove(), ms + 30);
      } else if (slide) {
        el.animate([{ transform: `translate(${slide[0]}, ${slide[1]})` }, { transform: 'translate(0, 0)' }], o);
        oe?.animate([{ transform: 'translate(0, 0)' }, { transform: `translate(${slide[2]}, ${slide[3]})` }], { ...o, fill: 'forwards' });
      } else if (type === 'zoom') {
        el.animate([{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'scale(1)' }], o);
        oe?.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.25)' }], { ...o, fill: 'forwards' });
      } else if (type === 'wipe') {
        el.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], o);
      }
    } catch {}
    // Son : le nouveau monte pendant que l'ancien descend (sauf si désactivé).
    if (tr.audio === false) return;
    const t0 = performance.now();
    const ease = (t) => (easing === 'linear' ? t : t * t * (3 - 2 * t));
    const step = () => {
      const t = Math.min(1, (performance.now() - t0) / ms);
      layer.setXfade(ease(t));
      old?.setXfade(1 - ease(t));
      if (t < 1 && !layer.destroyed) requestAnimationFrame(step);
    };
    layer.setXfade(0);
    requestAnimationFrame(step);
  }

  // Préchauffe un contenu à venir (diapo suivante) pour un affichage instantané.
  preload(desc) {
    if (desc?.type === 'slides') { const { w, h } = this.size(); pageCanvas(desc.src, desc.slide, w, h).catch(() => {}); }
  }

  // Scènes d'habillage (logo, bandeau, cadre…) superposées au programme.
  renderOverlayScenes(state, ids) {
    this.ovScenes ||= new Map();
    ids = ids.filter((id) => id !== this.lastDesc?.cue?.id); // jamais la scène déjà à l'antenne
    for (const [id, o] of this.ovScenes) if (!ids.includes(id)) { o.stage.destroy(); o.el.remove(); this.ovScenes.delete(id); }
    ids.forEach((id, i) => {
      let o = this.ovScenes.get(id);
      if (!o) {
        const el = document.createElement('div');
        el.className = 'stage-ovscene';
        this.overlayEl.before(el);
        o = { el, stage: new Stage(el, { ...this.opts, transparent: true, reportEnded: false }) };
        this.ovScenes.set(id, o);
      }
      o.el.style.zIndex = 2 + i;
      o.stage.update(state, describe(state, { cueId: id, slide: 1 }));
    });
  }

  destroy() {
    this.pending?.destroy();
    this.current?.destroy();
    for (const o of this.ovScenes?.values() || []) o.stage.destroy();
    this.destroyed = true;
  }

  renderOverlay(o) {
    const st = this.state?.settings || {};
    // Modèle de bandeau, logo de l'entreprise en option, animation d'entrée et de sortie.
    const logoM = st.lowerThirdLogo && this.state?.media?.find((m) => m.id === st.companyLogoMediaId);
    const html = o ? `<div class="lower-third lt-${esc(o?.position || st.lowerThirdPosition || 'left')} lt-${esc(o?.style || st.lowerThirdStyle || 'dark')}${logoM ? ' lt-has-logo' : ''}">${logoM ? `<img class="lt-logo" src="/media/${esc(logoM.file)}" alt="">` : ''}<div class="lt-body" translate="no"><div class="lt-text">${esc(o.text)}</div>${o.sub ? `<div class="lt-sub">${esc(o.sub)}</div>` : ''}</div></div>` : '';
    if (this.overlayEl.dataset.html === html) return;
    const prev = this.overlayEl.querySelector('.lower-third:not(.lt-out)');
    this.overlayEl.dataset.html = html;
    if (!html && prev) {
      prev.classList.add('lt-out');
      clearTimeout(this.ltOutT);
      this.ltOutT = setTimeout(() => { if (!this.overlayEl.dataset.html) this.overlayEl.innerHTML = ''; }, 450);
      return;
    }
    clearTimeout(this.ltOutT);
    this.overlayEl.innerHTML = html;
  }
}

// ---------------------------------------------------------------- animations PowerPoint
// Zone (en pixels) où les deux images diffèrent, limitée à la boîte de la forme.
function changedRect(a, b, box) {
  const W = a.width, H = a.height;
  let x0 = 0, y0 = 0, x1 = W, y1 = H;
  if (box) {
    x0 = Math.max(0, Math.floor(box[0] * W) - 2); y0 = Math.max(0, Math.floor(box[1] * H) - 2);
    x1 = Math.min(W, Math.ceil((box[0] + box[2]) * W) + 2); y1 = Math.min(H, Math.ceil((box[1] + box[3]) * H) + 2);
  }
  const rw = x1 - x0, rh = y1 - y0;
  if (rw < 1 || rh < 1) return null;
  try {
    const da = a.getContext('2d').getImageData(x0, y0, rw, rh).data, db = b.getContext('2d').getImageData(x0, y0, rw, rh).data;
    let minX = rw, minY = rh, maxX = -1, maxY = -1;
    const stepPx = Math.max(1, Math.round(Math.min(rw, rh) / 400));
    for (let y = 0; y < rh; y += stepPx) {
      for (let x = 0; x < rw; x += stepPx) {
        const i = (y * rw + x) * 4;
        if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 24) {
          if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    const pad = stepPx + 2;
    const rx = Math.max(0, x0 + minX - pad), ry = Math.max(0, y0 + minY - pad);
    return { x: rx, y: ry, w: Math.min(W, x0 + maxX + pad + 1) - rx, h: Math.min(H, y0 + maxY + pad + 1) - ry };
  } catch { return box ? { x: x0, y: y0, w: rw, h: rh } : null; }
}

function piece(srcCanvas, r) {
  const c = document.createElement('canvas');
  c.width = r.w; c.height = r.h;
  c.getContext('2d').drawImage(srcCanvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  const W = srcCanvas.width, H = srcCanvas.height;
  c.className = 'build-piece';
  Object.assign(c.style, { left: (r.x / W) * 100 + '%', top: (r.y / H) * 100 + '%', width: (r.w / W) * 100 + '%', height: (r.h / H) * 100 + '%' });
  return c;
}

// Rejoue un clic : les formes qui apparaissent arrivent avec leur effet, celles qui
// sortent s'effacent ; le reste de la diapo ne bouge pas.
function playBuild(box, oldC, newC, fx) {
  const W = newC.width, H = newC.height;
  const items = fx.map((f) => ({ f, r: changedRect(oldC, newC, f.box) })).filter((x) => x.r);
  if (!items.length) { oldC.replaceWith(newC); return; }
  // Fond : nouvelle image où les zones d'apparition gardent l'ancien contenu (l'objet arrive par-dessus).
  const base = document.createElement('canvas');
  base.width = W; base.height = H; base.className = 'slide-page';
  const g = base.getContext('2d');
  g.drawImage(newC, 0, 0);
  for (const { f, r } of items) if (f.cls === 'in') g.drawImage(oldC, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  oldC.replaceWith(base);
  let end = 0;
  const pieces = [];
  for (const { f, r } of items) {
    const p = piece(f.cls === 'in' ? newC : oldC, r);
    box.insertBefore(p, base.nextSibling);
    pieces.push(p);
    const ms = Math.max(1, f.ms || 0);
    end = Math.max(end, f.delay + ms);
    const o = { duration: ms, delay: f.delay || 0, easing: f.fx === 'fly' ? 'cubic-bezier(.2,.7,.2,1)' : 'ease-in-out', fill: 'both' };
    // Distance de vol : depuis le bord de la diapo, dans la direction choisie.
    const off = { left: [-(r.x + r.w) / r.w * 100, 0], right: [(W - r.x) / r.w * 100, 0], top: [0, -(r.y + r.h) / r.h * 100], bottom: [0, (H - r.y) / r.h * 100], center: [0, 0] }[f.dir] || [0, 100];
    const peek = { left: [-100, 0], right: [100, 0], top: [0, -100], bottom: [0, 100], center: [0, 0] }[f.dir] || [0, 100];
    const clipFrom = { left: 'inset(0 100% 0 0)', right: 'inset(0 0 0 100%)', top: 'inset(0 0 100% 0)', bottom: 'inset(100% 0 0 0)', center: 'inset(50% 50% 50% 50%)' }[f.dir] || 'inset(100% 0 0 0)';
    let k;
    switch (f.fx) {
      case 'appear': k = [{ opacity: 0 }, { opacity: 0, offset: 0.999 }, { opacity: 1 }]; break;
      case 'fly': k = [{ transform: `translate(${off[0]}%, ${off[1]}%)` }, { transform: 'translate(0, 0)' }]; break;
      case 'peek': k = [{ transform: `translate(${peek[0]}%, ${peek[1]}%)`, clipPath: clipFrom }, { transform: 'translate(0, 0)', clipPath: 'inset(0 0 0 0)' }]; break;
      case 'wipe': k = [{ clipPath: clipFrom }, { clipPath: 'inset(0 0 0 0)' }]; break;
      case 'split': k = [{ clipPath: f.dir === 'left' || f.dir === 'right' ? 'inset(0 50% 0 50%)' : 'inset(50% 0 50% 0)' }, { clipPath: 'inset(0 0 0 0)' }]; break;
      case 'circle': k = [{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(75% at 50% 50%)' }]; break;
      case 'zoom': k = [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, transform: 'scale(1)' }]; break;
      default: k = [{ opacity: 0 }, { opacity: 1 }];
    }
    if (f.cls === 'out') k = k.slice().reverse().map((x, i, arr) => ({ ...x, offset: x.offset != null ? 1 - x.offset : i / (arr.length - 1) }));
    try { p.animate(k, o); } catch { /* navigateur sans Web Animations : image finale directe */ }
  }
  const finish = () => {
    clearTimeout(timer);
    if (box._finish === finish) box._finish = null;
    if (base.isConnected) base.replaceWith(newC);
    for (const p of pieces) p.remove();
  };
  const timer = setTimeout(finish, end + 40);
  box._finish = finish;
}

class Layer {
  constructor(stage, desc) {
    this.stage = stage;
    this.desc = desc;
    this.key = desc.key;
    this.el = document.createElement('div');
    this.el.className = 'layer layer-' + desc.type;
    if (stage.opts.clipStyle && desc.cue) applyClipStyle(this.el, desc.cue);
    this.el.style.opacity = 0;
    stage.layers.append(this.el);
    this.timers = [];
    this.ready = this.build(desc).then(() => { this.applyAudio(); if (desc.cue) { applyCrop(this.el, desc.cue); this.setupKey(); } }).catch((e) => {
      console.warn('Rendu impossible', desc, e);
      this.el.innerHTML = `<div class="placeholder">${esc(e.message || 'Erreur de rendu')}</div>`;
    });
  }

  async build(d) {
    const { monitor } = this.stage.opts;
    const el = this.el;
    switch (d.type) {
      case 'black': return;
      case 'placeholder':
        el.innerHTML = `<div class="placeholder">${esc(d.label)}</div>`;
        return;
      case 'image': {
        const img = new Image();
        img.src = d.src;
        img.className = 'fit';
        await img.decode().catch(() => {});
        el.append(img);
        return;
      }
      case 'slides': {
        const { w, h } = this.stage.size();
        const src = await pageCanvas(d.src, d.slide, w, h);
        const c = document.createElement('canvas');
        c.width = src.width; c.height = src.height;
        c.getContext('2d').drawImage(src, 0, 0);
        // Boîte aux proportions exactes de la diapo : les vidéos intégrées s'y placent en %.
        const box = document.createElement('div');
        box.className = 'slide-box';
        box.style.setProperty('--ar', src.width / src.height);
        box.append(c);
        el.append(box);
        c.className = 'slide-page';
        const vids = (d.media?.videos || []).filter((v) => v.slide === (d.orig || d.slide));
        this.slideMedia = vids.map((v) => {
          const m = document.createElement(v.kind === 'audio' ? 'audio' : 'video');
          m.src = '/media/' + v.file;
          m.preload = 'auto';
          m.playsInline = true;
          m.loop = !!v.loop;
          m.muted = this.silent() || v.muted;
          m.volume = v.volume ?? 1;
          if (v.kind !== 'audio') {
            m.className = 'slide-video';
            Object.assign(m.style, { left: v.x * 100 + '%', top: v.y * 100 + '%', width: v.w * 100 + '%', height: v.h * 100 + '%' });
            box.append(m);
          }
          return m;
        });
        await Promise.race([Promise.all(this.slideMedia.map((m) => new Promise((r) => (m.readyState >= 2 ? r() : m.addEventListener('loadeddata', r, { once: true }))))), new Promise((r) => setTimeout(r, 2500))]);
        // Préchargement des diapositives voisines.
        const ahead = this.stage.state?.settings?.preloadSlides ?? 2;
        if (!monitor) for (const n of [...Array.from({ length: ahead }, (_, i) => d.slide + i + 1), d.slide - 1]) if (n >= 1 && n <= d.pages) pageCanvas(d.src, n, w, h).catch(() => {});
        return;
      }
      case 'video':
      case 'audio': {
        // Écrans de contrôle : image fixe ou rien si la machine doit être économisée (préférence).
        const mv = this.stage.state?.settings?.monitorVideo || 'proxy';
        if (monitor && d.type === 'video' && mv !== 'proxy') {
          el.innerHTML = mv === 'still' && d.media?.thumb ? `<img class="fit" src="/media/${esc(d.media.thumb)}" alt="">` : `<div class="placeholder">🎬 ${esc(d.cue.name)}</div>`;
          return;
        }
        const v = (this.video = document.createElement('video'));
        v.className = 'fit';
        // Écrans de contrôle : version allégée si elle existe (les fichiers 4K restent pour les sorties).
        v.src = monitor && d.media?.proxy ? '/media/' + d.media.proxy : d.src;
        v.preload = 'auto';
        v.playsInline = true;
        v.muted = this.silent();
        v.loop = this.loops(d.cue);
        setGain(v, this.volume(d.cue));
        if (d.type === 'audio') { el.innerHTML = `<div class="audio-badge">♪ ${esc(d.cue.name)}</div>`; v.style.display = 'none'; }
        el.append(v);
        v.addEventListener('ended', () => {
          if (!this.stage.opts.reportEnded || v.loop || this.wantsLoop(d.cue)) return;
          const layerId = this.stage.opts.compLayer;
          this.stage.opts.client?.send(layerId ? { type: 'comp.ended', layerId, cueId: d.cue.id, duration: v.duration } : { type: 'video.ended', cueId: d.cue.id, duration: v.duration });
        });
        await new Promise((res, rej) => {
          if (v.readyState >= 3) return res();
          v.addEventListener('canplay', res, { once: true });
          v.addEventListener('error', () => rej(new Error('Vidéo illisible (format/codec)')), { once: true });
        });
        return;
      }
      case 'web': {
        if (monitor && (d.cue.noPreview || !window.presenthor?.isDesktop)) {
          el.innerHTML = `<div class="placeholder"><b>Page web</b><small>${esc(d.cue.url || 'aucune URL')}</small></div>`;
          return;
        }
        const url = normUrl(d.cue.url);
        if (!url) { el.innerHTML = '<div class="placeholder">Aucune adresse : saisissez-la dans les réglages du clip</div>'; return; }
        const zoom = d.cue.zoom || 1;
        if (window.presenthor?.isDesktop) {
          // App Mac / PC : vrai navigateur intégré (pas de blocage d'intégration,
          // connexions mémorisées d'un événement à l'autre, son contrôlable).
          const wv = (this.webview = document.createElement('webview'));
          wv.setAttribute('partition', 'persist:presenthor-web');
          wv.setAttribute('allowpopups', '');
          wv.setAttribute('src', url);
          wv.className = 'web-view';
          el.append(wv);
          // Diagnostic : si la page ne charge pas, on affiche la raison (réseau, certificat, refus…).
          wv.addEventListener('did-fail-load', (e) => {
            if (!e.isMainFrame || e.errorCode === -3) return;
            const msg = document.createElement('div');
            msg.className = 'web-error';
            msg.innerHTML = `<b>La page ne s'est pas chargée</b><span>${esc(e.errorDescription || 'erreur')} (code ${e.errorCode})</span><small>${esc(e.validatedURL || url)}</small>`;
            el.append(msg);
          });
          wv.addEventListener('did-start-loading', () => el.querySelector('.web-error')?.remove());
          await new Promise((r) => { wv.addEventListener('dom-ready', r, { once: true }); setTimeout(r, 8000); });
          try {
            wv.setZoomFactor(zoom);
            wv.setAudioMuted(!!monitor || !this.stage.opts.audio);
          } catch {}
          return;
        }
        const f = document.createElement('iframe');
        f.src = url;
        f.allow = 'camera; microphone; fullscreen; autoplay; display-capture; clipboard-write';
        f.referrerPolicy = 'no-referrer';
        if (zoom !== 1) Object.assign(f.style, { width: 100 / zoom + '%', height: 100 / zoom + '%', transform: `scale(${zoom})`, transformOrigin: '0 0' });
        el.append(f);
        await new Promise((r) => { f.addEventListener('load', r, { once: true }); setTimeout(r, 8000); });
        return;
      }
      case 'camera': {
        const v = document.createElement('video');
        v.className = 'fit' + (d.cue.fill ? ' cover' : '');
        v.autoplay = true; v.playsInline = true;
        v.muted = this.silent() || !d.cue.withAudio;
        el.append(v);
        v.srcObject = await cameraStream(d.cue);
        await v.play().catch(() => {});
        return;
      }
      case 'color':
        el.style.background = d.cue.color || '#000';
        return;
      case 'qr':
      case 'title':
      case 'poll':
      case 'qa':
        this.renderCard(d, this.stage.state);
        return;
      case 'scene':
        this.builtAt = this.stage.opts.client ? this.stage.opts.client.now() : Date.now();
        this.children = new Map();
        this.syncScene(d, this.stage.state);
        // On attend que tous les calques soient prêts (avec un plafond) avant d'afficher la scène.
        await Promise.race([Promise.all([...this.children.values()].map((c) => c.stage.whenReady())), new Promise((r) => setTimeout(r, 3500))]);
        return;
      case 'window': {
        // Fenêtre ou écran de l'ordinateur (app Mac / PC).
        const api = window.presenthor;
        if (!api?.captureSources) { el.innerHTML = `<div class="placeholder"><b>${esc(d.cue.sourceName || 'Fenêtre')}</b><small>Capture disponible dans l'app Mac / PC</small></div>`; return; }
        const list = await api.captureSources();
        const src = list.find((x) => x.id === d.cue.sourceId) || list.find((x) => x.name === d.cue.sourceName) || list.find((x) => d.cue.sourceName && x.name.includes(d.cue.sourceName));
        if (!src) { el.innerHTML = `<div class="placeholder"><b>${esc(d.cue.sourceName || 'Aucune fenêtre choisie')}</b><small>Fenêtre introuvable (logiciel fermé ?)</small></div>`; return; }
        const v = document.createElement('video');
        v.autoplay = true; v.playsInline = true; v.className = 'fit';
        v.muted = this.silent() || !d.cue.withAudio;
        el.append(v);
        v.srcObject = await captureStream(src.id, !!d.cue.withAudio && !monitor && api.platform === 'win32');
        await v.play().catch(() => {});
        return;
      }
      case 'guest': {
        // Invité à distance (visio intégrée) : image + son en direct.
        if (!this.stage.opts.client?.rtcHandlers) { el.innerHTML = `<div class="placeholder">${esc(d.cue.name || 'Invité')}</div>`; return; }
        const v = document.createElement('video');
        v.autoplay = true; v.playsInline = true; v.className = 'fit' + (d.cue.fill ? ' cover' : '');
        v.muted = this.silent();
        v.volume = Math.min(1, this.volume(d.cue));
        el.append(v);
        v.srcObject = await guestStream(this.stage.opts.client, () => this.stage.state, d.cue.guestId);
        await v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
        return;
      }
      case 'capture': {
        const v = document.createElement('video');
        v.autoplay = true; v.muted = true; v.playsInline = true;
        const c = d.crop || {};
        // Recadrage (barre de titre, bords de la fenêtre PowerPoint) en % de la capture.
        if (c.t || c.r || c.b || c.l) v.style.objectViewBox = `inset(${c.t || 0}% ${c.r || 0}% ${c.b || 0}% ${c.l || 0}%)`;
        el.append(v);
        v.srcObject = await captureStream(d.sourceId);
        await v.play().catch(() => {});
        if (v.readyState < 2) await new Promise((r) => { v.addEventListener('loadeddata', r, { once: true }); setTimeout(r, 2000); });
        return;
      }
      case 'ndi': {
        const api = window.presenthor?.ndi;
        if (!api) { el.innerHTML = `<div class="placeholder"><b>NDI : ${esc(d.cue.source?.name || 'aucune source')}</b><small>Réception NDI disponible dans l'app Mac / PC</small></div>`; return; }
        if (!d.cue.source?.name) { el.innerHTML = '<div class="placeholder">Choisissez une source NDI</div>'; return; }
        const c = document.createElement('canvas');
        c.className = 'fit' + (d.cue.fill ? ' cover' : '');
        c.id = 'ndi-' + Math.random().toString(36).slice(2);
        el.append(c);
        // Le module natif tourne dans le preload : il dessine directement dans ce canvas.
        this.ndiHandle = await api.attach(c.id, d.cue.source, { low: !!monitor, audio: !monitor && !!this.stage.opts.audio && d.cue.withAudio !== false });
        await api.firstFrame(this.ndiHandle, 3000);
        return;
      }
    }
  }

  // Positionne / met à jour les calques d'une scène.
  syncScene(d, state) {
    const cue = state?.cues.find((c) => c.id === d.cue.id) || d.cue;
    const el = this.el;
    const transparent = cue.background === 'transparent' || this.stage.opts.transparent;
    el.style.background = transparent ? 'transparent' : cue.background || '#000';
    const bg = cue.bgMediaId && state?.media.find((m) => m.id === cue.bgMediaId);
    el.style.backgroundImage = bg ? `url('/media/${bg.file}')` : '';
    el.style.backgroundSize = 'cover';
    const main = mainLayerOf(cue, state?.cues || []);
    const layers = (cue.layers || []).filter((l) => l.visible !== false && l.cueId);
    for (const [id, ch] of this.children) if (!layers.some((l) => l.id === id)) { ch.stage.destroy(); ch.el.remove(); this.children.delete(id); }
    layers.forEach((l, i) => {
      let ch = this.children.get(l.id);
      if (!ch) {
        const box = document.createElement('div');
        box.className = 'scene-layer';
        const inner = document.createElement('div');
        inner.className = 'scene-inner';
        box.append(inner);
        el.append(box);
        const startAt = () => (this.stage.state?.live?.program?.cueId === cue.id ? this.stage.state.live.cueAt : this.builtAt);
        // clipStyle : rognage, cadre et effets s'appliquent toujours, dans l'éditeur comme à l'antenne.
        ch = { el: box, inner, stage: new Stage(inner, { ...this.stage.opts, clipStyle: true, transparent: true, reportEnded: false, startAt, depth: 1 }) };
        this.children.set(l.id, ch);
      }
      Object.assign(ch.el.style, {
        left: l.x * 100 + '%', top: l.y * 100 + '%', width: l.w * 100 + '%', height: l.h * 100 + '%',
        opacity: l.opacity ?? 1, zIndex: i + 1, borderRadius: (l.radius || 0) * 100 + '%',
      });
      ch.el.classList.toggle('framed', !!l.frame?.on); // le cadre déborde de la boîte du calque
      Object.assign(ch.inner.style, { width: '100%', height: '100%', left: 0, top: 0, transform: '' });
      ch.inner.dataset.fit = l.fit || 'contain';
      const slide = main && main.id === l.id ? d.slide || 1 : l.slide || 1;
      const st = sceneLayerState(state, l);
      ch.stage.update(st, describe(st, { cueId: l.cueId, slide }, { depth: 1 }));
    });
  }

  // Même diapo d'origine, même fichier : un clic d'animation (ou retour arrière).
  sameSlide(d) {
    const c = this.desc;
    return c.type === 'slides' && d.type === 'slides' && c.cue?.id === d.cue?.id && c.src === d.src && !!d.build && !!c.build && c.orig === d.orig && !this.destroyed;
  }

  async step(d) {
    const prev = this.desc;
    this.desc = d;
    this.key = d.key;
    const tok = (this.stepTok = (this.stepTok || 0) + 1);
    await this.ready;
    const { w, h } = this.stage.size();
    const src = await pageCanvas(d.src, d.slide, w, h).catch(() => null);
    if (!src || tok !== this.stepTok || this.destroyed) return;
    const box = this.el.querySelector('.slide-box');
    box?._finish?.(); // clic rapide : l'animation précédente se termine aussitôt
    const oldC = box?.querySelector('canvas.slide-page');
    if (!box || !oldC) return;
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    c.className = 'slide-page';
    c.getContext('2d').drawImage(src, 0, 0);
    const forward = d.build.k === prev.build.k + 1;
    const cropped = getComputedStyle(this.el).getPropertyValue('--crop').trim() && getComputedStyle(this.el).getPropertyValue('--crop').trim() !== 'none';
    if (!forward || this.stage.opts.monitor || cropped || !d.build.fx?.length || this.stage.state?.settings?.pptAnimations === false) { oldC.replaceWith(c); return; }
    playBuild(box, oldC, c, d.build.fx);
    // Préchargement de l'étape suivante.
    if (d.slide < d.pages) pageCanvas(d.src, d.slide + 1, w, h).catch(() => {});
  }

  activate() {
    this.active = true;
    this.syncMedia();
    if (this.video) this.fadeLoop();
    if (this.slideMedia?.length && this.desc.cue?.slideVideos !== 'manual') {
      this.builtAt = this.stage.opts.client ? this.stage.opts.client.now() : Date.now();
      this.syncSlideMedia();
      this.slideTimer = setInterval(() => this.syncSlideMedia(), 300);
    }
  }

  // Fondus d'entrée / de sortie (image et son) selon la position dans la fenêtre de lecture.
  fadeLoop() {
    const v = this.video;
    if (!v || this.destroyed) return;
    const cue = this.desc.cue;
    const w = this.win;
    if (w && this.stage.opts.compLayer) {
      this.clipT = Math.max(0, v.currentTime - w.inP); this.clipLen = w.len;
      // Point de fin atteint : boucle (retour au départ) ou arrêt sur la dernière image.
      if (isFinite(w.outP) && !v.paused && v.currentTime >= w.outP - 0.03 && (cue.outPoint > 0 || !w.loop)) {
        if (w.loop) { v.currentTime = w.inP; this.lastSeek = performance.now(); }
        else {
          v.pause();
          this.ended = true;
          const pf = this.stage.opts.playbackFor;
          const pb = pf?.(cue.id);
          if (pb) this.reportEnd(pb, w.len);
        }
      }
    }
    const fi = +cue.fadeIn || 0, fo = +cue.fadeOut || 0;
    let f = 1;
    if ((fi || fo) && this.stage.opts.compLayer) {
      const inP = +cue.inPoint || 0;
      const dur = v.duration || this.desc.media?.duration || 0;
      const outP = cue.outPoint > inP ? Math.min(+cue.outPoint, dur || Infinity) : dur;
      const t = v.currentTime - inP;
      if (fi) f = Math.min(f, Math.max(0, t / fi));
      if (fo && outP) f = Math.min(f, Math.max(0, (outP - v.currentTime) / fo));
    }
    if (this.fade !== f) {
      this.fade = f;
      v.style.opacity = f;
      setGain(v, this.volume(cue) * f * (this.xfade ?? 1));
    }
    requestAnimationFrame(() => this.fadeLoop());
  }

  // Vidéos intégrées à la diapo : démarrent au début (ou au point de découpe fait dans
  // PowerPoint) quand la diapo s'affiche, puis jouent normalement — sans recalage qui
  // pourrait les faire sauter.
  syncSlideMedia() {
    const vids = (this.desc.media?.videos || []).filter((v) => v.slide === (this.desc.orig || this.desc.slide));
    this.slideMedia.forEach((m, i) => {
      const info = vids[i] || {};
      const st = info.start || 0;
      if (!m.dataset.started) {
        if (m.readyState < 1) return; // métadonnées pas encore chargées
        m.dataset.started = '1';
        m.currentTime = st;
        m.play().catch(() => { m.muted = true; m.play().catch(() => {}); });
        return;
      }
      if (info.trimEnd && m.currentTime >= info.trimEnd) {
        if (m.loop) m.currentTime = st;
        else if (!m.paused) m.pause();
      }
    });
  }

  update(desc, state) {
    this.desc = desc;
    if (['title', 'poll', 'qa', 'qr'].includes(desc.type)) this.renderCard(desc, state);
    if (desc.type === 'color') this.el.style.background = desc.cue.color || '#000';
    if (this.webview) { try { this.webview.setZoomFactor(desc.cue.zoom || 1); this.webview.setAudioMuted(!!this.stage.opts.monitor || !this.stage.opts.audio); } catch {} }
    if (this.stage.opts.clipStyle && desc.cue) applyClipStyle(this.el, desc.cue);
    if (this.built && desc.cue) this.setupKey();
    if (this.built) this.applyAudio();
    if (desc.type === 'scene' && this.children) this.syncScene(desc, state);
    if (this.video) {
      this.video.loop = this.loops(desc.cue);
      setGain(this.video, this.volume(desc.cue) * (this.fade ?? 1) * (this.xfade ?? 1));
      this.syncMedia();
      if (!this.syncTimer) this.syncTimer = setInterval(() => this.syncMedia(), 250);
    }
  }

  // Niveau de la transition en cours (0…1) appliqué au son du clip.
  setXfade(x) {
    this.xfade = x;
    if (this.video) setGain(this.video, this.volume(this.desc.cue) * (this.fade ?? 1) * x);
    for (const m of this.slideMedia || []) if (!m.muted) m.volume = Math.max(0, Math.min(1, x));
  }

  // Son coupé ? (sortie sans son, ou écran de contrôle sans pré-écoute)
  silent() { const o = this.stage.opts; return !o.audio || (!!o.monitor && !o.listen?.()); }

  // Son : muet / audible selon la sortie, et carte son choisie dans les préférences.
  applyAudio() {
    const els = [this.video, ...(this.slideMedia || []), ...this.el.querySelectorAll('.layer-camera video, .layer-guest video, .layer-window video')].filter(Boolean);
    if (!els.length) return;
    const silent = this.silent();
    if (this.video && this.video.muted !== silent) this.video.muted = silent;
    const sink = this.stage.opts.sink?.();
    if (sink && !silent) resolveSink(sink).then((id) => { if (id != null) for (const m of els) setSink(m, id); });
  }

  // Dans la composition, les clips bouclent par défaut (comme en VJ) ; ailleurs, réglage "boucle".
  loops(cue) {
    if (!this.stage.opts.compLayer) return !!cue.loop;
    // Avec un point de départ / fin, la boucle est gérée à la main (entre ces deux points).
    return (cue.loopMode || 'loop') === 'loop' && !(cue.inPoint > 0 || cue.outPoint > 0);
  }
  wantsLoop(cue) { return this.stage.opts.compLayer ? (cue.loopMode || 'loop') === 'loop' : !!cue.loop; }
  // Gain linéaire du clip (dB, 0 par défaut, jusqu'à +12) × calque × master.
  volume(cue) { return Math.max(0, Math.min(4, clipGain(cue) * (this.stage.opts.volumeFor?.() ?? 1))); }

  // Lecture calée sur l'horloge du serveur : toutes les sorties restent synchronisées.
  syncMedia() {
    const v = this.video;
    if (!v || !this.active) return;
    const startAt = this.stage.opts.startAt;
    if (startAt && this.stage.opts.client) {
      // Vidéo dans une scène : démarre avec la scène, synchronisée entre toutes les sorties.
      const dur = v.duration || Infinity;
      let t = (this.stage.opts.client.now() - startAt()) / 1000;
      if (t < 0) { if (!v.paused) v.pause(); return; }
      if (v.loop && isFinite(dur)) t %= dur;
      else if (t >= dur) { if (!v.paused) v.pause(); return; }
      if (Math.abs(v.currentTime - t) > 0.5) v.currentTime = t;
      if (v.paused) v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
      return;
    }
    if (this.stage.opts.free) {
      // Écran périphérique sur un élément fixe : boucle autonome.
      v.loop = true;
      if (v.paused) v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
      return;
    }
    const pf = this.stage.opts.playbackFor;
    const pb = pf ? pf(this.desc.cue.id) : this.stage.state?.live?.playback;
    const client = this.stage.opts.client;
    if (!pb || (!pf && pb.cueId !== this.desc.cue.id) || !client) { if (!v.paused) v.pause(); return; }
    const cue = this.desc.cue;
    const speed = Math.max(0.1, Math.min(4, cue.speed || 1));
    const dur = v.duration || this.desc.media?.duration || Infinity;
    // Fenêtre de lecture (timeline) : point de départ, point de fin.
    const inP = Math.max(0, Math.min(+cue.inPoint || 0, isFinite(dur) ? dur - 0.05 : Infinity));
    const outP = cue.outPoint > inP ? Math.min(+cue.outPoint, dur) : dur;
    const len = outP - inP;
    const loop = this.wantsLoop(cue);
    this.win = { inP, outP, len, loop };
    if (v.playbackRate !== speed) v.playbackRate = speed;
    const sig = `${pb.startedAt}|${pb.playing}|${pb.offset}|${speed}|${inP}|${cue.outPoint || 0}`;
    // Temps du clip = temps écoulé × vitesse (l'horloge de lecture est en secondes réelles).
    let clipT = (pb.playing ? (client.now() - pb.startedAt) / 1000 : +pb.offset || 0) * speed;
    if (clipT < 0) {
      // Départ programmé (quelques ms) : prêt sur la première image, lancement à l'heure exacte.
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - inP) > 0.05) v.currentTime = inP;
      clearTimeout(this.startT);
      this.startT = setTimeout(() => this.syncMedia(), Math.max(0, -clipT * 1000 / speed));
      return;
    }
    if (loop && isFinite(len) && len > 0) clipT %= len;
    else if (isFinite(len) && clipT >= len && sig !== this.pbSig) {
      // Écran ouvert après la fin du clip : on reste sur la dernière image.
      this.pbSig = sig;
      if (!v.paused) v.pause();
      v.currentTime = Math.max(inP, outP - 0.04);
      this.reportEnd(pb, len);
      return;
    }
    const target = inP + clipT;
    const mon = this.stage.opts.monitor;
    if (sig !== this.pbSig) {
      // Nouvel ordre (départ, pause, déplacement) : on se cale UNE fois, puis la vidéo
      // joue librement, comme dans un lecteur classique (aucune variation de vitesse).
      const fresh = this.pbSig === undefined || this.pbSig === null;
      this.pbSig = sig;
      this.ended = false;
      const strict = this.stage.state?.settings?.videoSync === 'strict';
      // Un clip qui vient d'être lancé démarre à sa première image (sans sauter le début).
      const at = pb.playing && fresh && !strict && clipT < 1.5 ? inP : target;
      // Simple changement de vitesse : la position n'a pas bougé, on ne recale pas
      // (sinon l'image saute à chaque cran du curseur).
      let gap = v.currentTime - at;
      if (loop && isFinite(len) && len > 0) { gap = ((gap % len) + len) % len; if (gap > len / 2) gap -= len; }
      const speedOnly = !fresh && this.lastSpeed != null && this.lastSpeed !== speed && Math.abs(gap) < 0.5;
      this.lastSpeed = speed;
      if (!speedOnly && Math.abs(v.currentTime - at) > 0.04) v.currentTime = at;
      this.lastSeek = performance.now();
      if (pb.playing) this.play(v); else if (!v.paused) v.pause();
      return;
    }
    if (!pb.playing) { if (!v.paused) v.pause(); return; }
    if (v.paused && !this.ended) this.play(v);
    // Correction seulement en cas de vraie dérive (machine qui a calé, mise en veille…).
    const strict = this.stage.state?.settings?.videoSync === 'strict';
    const tol = mon ? 6 : strict ? 0.5 : 4;
    let drift = v.currentTime - target;
    if (loop && isFinite(len) && len > 0) { drift = ((drift % len) + len) % len; if (drift > len / 2) drift -= len; }
    const now = performance.now();
    if (Math.abs(drift) > tol && now - (this.lastSeek || 0) > 6000) { v.currentTime = target; this.lastSeek = now; }
  }

  play(v) {
    v.play().catch((e) => {
      if (e.name === 'NotAllowedError' && !v.muted) { v.muted = true; v.play().catch(() => {}); this.stage.opts.onAutoplayBlocked?.(() => { v.muted = false; }); }
    });
  }

  reportEnd(pb, len) {
    const key = this.desc.cue.id + ':' + pb.startedAt;
    if (!this.stage.opts.reportEnded || this.endedKey === key || !pb.playing) return;
    this.endedKey = key;
    const layerId = this.stage.opts.compLayer;
    if (layerId) this.stage.opts.client?.send({ type: 'comp.ended', layerId, cueId: this.desc.cue.id, duration: len });
  }

  renderCard(d, state) {
    let html = '';
    const cue = d.cue;
    const bg = cue.bgMediaId && state?.media.find((m) => m.id === cue.bgMediaId);
    const bgStyle = bg ? ` style="background-image:url('/media/${esc(bg.file)}')"` : '';
    const tr = cue.transparent ? ' transparent' : '';
    if (d.type === 'title') {
      html = `<div class="card title-card${tr}"${bgStyle}${cue.textColor ? ` data-color="${esc(cue.textColor)}"` : ''}><h1 translate="no">${esc(cue.title || cue.name)}</h1>${cue.subtitle ? `<p translate="no">${esc(cue.subtitle)}</p>` : ''}</div>`;
    } else if (d.type === 'qr') {
      // QR code : lien libre, ou page de vote du public si vide.
      html = `<div class="card qr-card${tr}"${bgStyle}><div class="qr-box"><img data-qr-text="${esc(cue.text || '')}" alt=""></div>${cue.caption ? `<p class="qr-caption" translate="no">${esc(cue.caption)}</p>` : ''}</div>`;
    } else if (d.type === 'poll') {
      const poll = state?.polls.find((p) => p.id === cue.pollId);
      html = poll ? pollCard(poll, state, this) : '<div class="placeholder">Sondage non défini</div>';
    } else if (d.type === 'qa') {
      const q = state?.questions.find((x) => x.status === 'shown');
      html = q
        ? `<div class="card qa-card"${bgStyle}><div class="qa-label">Question du public</div><blockquote>${esc(q.text)}</blockquote>${q.author ? `<div class="qa-author">— ${esc(q.author)}</div>` : ''}</div>`
        : `<div class="card qa-card"${bgStyle}><h1>${esc(cue.title || 'Posez vos questions')}</h1>${joinBlock(this)}</div>`;
    }
    if (this.el.dataset.html !== html) {
      this.el.dataset.html = html;
      this.el.innerHTML = html;
      this.fillJoin(state);
      const qr = this.el.querySelector('[data-qr-text]');
      if (qr) (qr.dataset.qrText ? Promise.resolve(qr.dataset.qrText) : joinUrl(state)).then((t) => { qr.src = '/api/qr.svg?text=' + encodeURIComponent(t); });
      const col = this.el.querySelector('[data-color]');
      if (col) col.style.color = col.dataset.color;
    }
  }

  fillJoin(state) {
    const el = this.el.querySelector('[data-join]');
    if (!el) return;
    joinUrl(state).then((url) => {
      el.querySelector('img').src = '/api/qr.svg?text=' + encodeURIComponent(url);
      el.querySelector('.join-url').textContent = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    });
  }

  // Incrustation (fond vert / bleu / couleur au choix).
  setupKey() {
    this.built = true;
    const k = this.desc.cue?.key;
    if (!k?.on) { if (this.keyer) { this.keyer.stop(); this.keyer = null; } return; }
    const src = this.el.querySelector('video, img, canvas:not(.keyed)');
    if (!src) return;
    if (!this.keyer || this.keyer.src !== src) { this.keyer?.stop(); this.keyer = new Keyer(src, k); }
    this.keyer.params = k;
    this.keyer.canvas.style.objectFit = this.desc.cue.fit === 'cover' ? 'cover' : this.desc.cue.fit === 'fill' ? 'fill' : 'contain';
    applyCrop(this.el, this.desc.cue);
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.startT);
    this.keyer?.stop();
    clearInterval(this.syncTimer);
    clearInterval(this.slideTimer);
    this.webview?.remove();
    for (const m of this.slideMedia || []) { m.pause(); m.removeAttribute('src'); m.load(); }
    for (const ch of this.children?.values() || []) ch.stage.destroy();
    if (this.ndiHandle) window.presenthor?.ndi?.detach(this.ndiHandle);
    if (this.video) { this.video.pause(); this.video.removeAttribute('src'); this.video.srcObject = null; this.video.load(); }
    this.el.remove();
  }
}

function joinBlock() {
  return `<div class="join" data-join><img alt=""><div><div class="join-label">Participez sur</div><div class="join-url"></div></div></div>`;
}

function pollCard(poll, state) {
  const r = poll.results || { total: 0 };
  const showRes = poll.showResults;
  let body = '';
  if (poll.kind === 'words') {
    const max = Math.max(1, ...(r.words || []).map((w) => w[1]));
    body = `<div class="cloud">${(r.words || []).map(([w, n]) => `<span style="font-size:${1 + (n / max) * 2.6}em;opacity:${0.55 + (n / max) * 0.45}">${esc(w)}</span>`).join('') || '<span class="muted">En attente des réponses…</span>'}</div>`;
  } else if (poll.kind === 'rating') {
    const max = Math.max(1, ...(r.counts || [0]));
    body = `<div class="rating-avg">${showRes ? (r.avg || 0).toFixed(1) : '–'}<small>/5</small></div>
      <div class="bars">${[1, 2, 3, 4, 5].map((n) => bar('★'.repeat(n), showRes ? r.counts[n - 1] : 0, max, r.total)).join('')}</div>`;
  } else {
    const max = Math.max(1, ...(r.counts || [0]));
    body = `<div class="bars">${poll.options.map((o, i) => bar(o, showRes ? r.counts?.[i] || 0 : 0, max, r.total, !showRes)).join('')}</div>`;
  }
  const open = state?.activePollId === poll.id;
  return `<div class="card poll-card"><h1>${esc(poll.question)}</h1>${body}
    <div class="poll-foot">${open ? joinBlock() : '<div class="closed">Vote clos</div>'}<div class="total">${r.total || 0} réponse${r.total > 1 ? 's' : ''}</div></div></div>`;
}

function bar(label, n, max, total, hidden = false) {
  const pct = total ? Math.round((n / total) * 100) : 0;
  return `<div class="bar"><div class="bar-label">${esc(label)}</div><div class="bar-track"><div class="bar-fill" style="width:${hidden ? 0 : (n / max) * 100}%"></div></div><div class="bar-val">${hidden ? '' : pct + '%'}</div></div>`;
}

// ---------------------------------------------------------------- navigation (miroir du serveur)
export function slideCount(state, cue) {
  if (cue?.type === 'scene') {
    const main = mainLayerOf(cue, state.cues);
    return main ? slideCount(state, state.cues.find((c) => c.id === main.cueId)) : 1;
  }
  if (cue?.type !== 'slides') return 1;
  return Math.max(1, deckOf(state.media.find((m) => m.id === cue.mediaId), cue).pages);
}
export function stepFrom(state, pos, dir) {
  const cues = state?.cues || [];
  if (!cues.length) return null;
  if (!pos) return { cueId: cues[0].id, slide: 1 };
  const idx = cues.findIndex((c) => c.id === pos.cueId);
  const cue = cues[idx];
  if (dir > 0) {
    if (cue && pos.slide < slideCount(state, cue)) return { cueId: cue.id, slide: pos.slide + 1 };
    return cues[idx + 1] ? { cueId: cues[idx + 1].id, slide: 1 } : null;
  }
  if (cue && pos.slide > 1) return { cueId: cue.id, slide: pos.slide - 1 };
  return cues[idx - 1] ? { cueId: cues[idx - 1].id, slide: slideCount(state, cues[idx - 1]) } : null;
}

// Réglages propres au calque d'une scène (rognage, cadre, effets, cadrage) posés sur
// la source : le calque se rend exactement comme un clip, avec le même moteur.
const cropOn = (c) => !!(c && (c.t || c.r || c.b || c.l));
export function sceneLayerCue(src, l) {
  if (!src) return src;
  return {
    ...src,
    crop: l.cropV === 2 && cropOn(l.crop) ? l.crop : src.crop,
    frame: l.frame?.on ? l.frame : src.frame,
    effects: [...(src.effects || []), ...(l.effects || [])],
    fit: l.fit === 'contain' ? src.fit || '' : l.fit,
  };
}
function sceneLayerState(state, l) {
  if (!state?.cues) return state;
  return { ...state, cues: state.cues.map((c) => (c.id === l.cueId ? sceneLayerCue(c, l) : c)) };
}

export function mainLayerOf(scene, cues) {
  const layers = (scene.layers || []).filter((l) => l.cueId);
  return layers.find((l) => l.main) || layers.find((l) => cues.find((c) => c.id === l.cueId)?.type === 'slides') || null;
}

// ---------------------------------------------------------------- effets / transformations
// Effets appliqués à un clip ou à un calque, traduits en filtres CSS (temps réel, GPU).
// Effets animés au tempo : recalculés à chaque image à partir du nombre de temps écoulés.
export const BEAT_FX = ['strobe', 'flash', 'colorCycle', 'pulse', 'shake', 'beatBW', 'beatInvert'];
export function effectsCss(effects = [], beats = null) {
  const f = [], t = [];
  let animated = false;
  for (const e of effects || []) {
    if (e.on === false) continue;
    const v = +e.value;
    if (BEAT_FX.includes(e.type)) {
      animated = true;
      if (beats == null) continue;
      const cyc = beats / (+e.rate || 1), n = Math.floor(cyc), ph = cyc - n;
      const decay = (1 - ph) ** 3;
      switch (e.type) {
        case 'strobe': if (ph >= 0.5) f.push(`opacity(${1 - v})`); break;
        case 'flash': f.push(`brightness(${1 + 2.5 * v * decay})`); break;
        case 'colorCycle': f.push(`hue-rotate(${Math.round(ph * 360)}deg) saturate(${1 + v})`); break;
        case 'pulse': t.push(`scale(${1 + 0.15 * v * decay})`); break;
        case 'shake': {
          const a = 3 * v * (0.35 + 0.65 * decay);
          t.push(`translate(${(Math.sin(beats * 23.1) * a).toFixed(2)}%, ${(Math.cos(beats * 17.3) * a).toFixed(2)}%)`);
          break;
        }
        case 'beatBW': if (n % 2) f.push(`grayscale(${v})`); break;
        case 'beatInvert': if (n % 2) f.push(`invert(${v})`); break;
      }
      continue;
    }
    switch (e.type) {
      case 'brightness': f.push(`brightness(${v})`); break;
      case 'contrast': f.push(`contrast(${v})`); break;
      case 'saturate': f.push(`saturate(${v})`); break;
      case 'hue': f.push(`hue-rotate(${v}deg)`); break;
      case 'blur': f.push(`blur(calc(${v} * 100cqw / 1920))`); break;
      case 'grayscale': f.push(`grayscale(${v})`); break;
      case 'sepia': f.push(`sepia(${v})`); break;
      case 'invert': f.push(`invert(${v})`); break;
      case 'mirrorX': t.push('scaleX(-1)'); break;
      case 'mirrorY': t.push('scaleY(-1)'); break;
    }
  }
  return { filter: f.join(' '), transform: t.join(' '), animated };
}

// Horloge du tempo, commune à la page : bpm + temps 1, sur l'horloge du serveur.
const beatClock = { bpm: 120, t0: 0, now: () => Date.now() };
export function setBeatClock(state, client) {
  beatClock.bpm = +state?.settings?.bpm || 120;
  beatClock.t0 = state?.live?.beat?.t0 || 0;
  if (client?.now) beatClock.now = () => client.now();
}
export const beatsNow = () => ((beatClock.now() - beatClock.t0) * beatClock.bpm) / 60000;
// Éléments à effets animés : une seule boucle d'affichage pour toute la page.
const animEls = new Map();
let animRaf = 0;
function animTick() {
  animRaf = 0;
  const b = beatsNow();
  for (const [el, fn] of animEls) {
    if (!el.isConnected && el._animSeen) { animEls.delete(el); continue; }
    if (el.isConnected) el._animSeen = true;
    const st = fn(b);
    el.style.filter = st.filter;
    el.style.transform = st.transform;
  }
  if (animEls.size) animRaf = requestAnimationFrame(animTick);
}
export function animateFx(el, fn) {
  if (!fn) { animEls.delete(el); return; }
  animEls.set(el, fn);
  if (!animRaf) animRaf = requestAnimationFrame(animTick);
}

export function transformCss(tr = {}, extra = '') {
  const parts = [];
  if (tr.x || tr.y) parts.push(`translate(${(tr.x || 0) * 100}%, ${(tr.y || 0) * 100}%)`);
  if (tr.scale != null && tr.scale !== 1) parts.push(`scale(${tr.scale})`);
  if (tr.rotate) parts.push(`rotate(${tr.rotate}deg)`);
  if (extra) parts.push(extra);
  return parts.join(' ');
}

export const MASK_CSS = {
  none: '', ellipse: 'ellipse(50% 50% at 50% 50%)', circle: 'circle(min(50cqw, 50cqh) at 50% 50%)',
  rounded: 'inset(0 round 4cqw)', diamond: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
};

function applyClipStyle(el, cue) {
  const fx = effectsCss(cue.effects);
  el.style.transform = transformCss(cue.transform, fx.transform);
  el.style.filter = fx.filter;
  animateFx(el, fx.animated ? (b) => { const f = effectsCss(cue.effects, b); return { filter: f.filter, transform: transformCss(cue.transform, f.transform) }; } : null);
  el.style.clipPath = MASK_CSS[cue.mask] || '';
  applyCrop(el, cue);
}

// Rognage. « Découper » (par défaut) : les bords sont masqués, l'image reste en place
// et à la même taille. « Remplir » : la partie gardée est agrandie pour remplir le cadre.
// Encadrement : bordure, arrondi, ombre, passe-partout et étiquette, calés sur la
// partie réellement visible de l'image (hors bandes noires, après rognage).
const MEDIA_SEL = '.slide-box, canvas.keyed, video, img, canvas.fit, webview, iframe';
function applyCrop(el, cue) {
  el._cropCue = cue;
  const c = cue.crop || {};
  const fr = cue.frame?.on && cue.type !== 'audio' ? cue.frame : null;
  const crop = c.t || c.r || c.b || c.l;
  const fill = crop && c.mode === 'fill';
  const t = ['scene', 'color', 'black', 'title', 'poll', 'qa', 'qr'].includes(cue.type) ? null : el.querySelector(MEDIA_SEL);
  el.style.setProperty('--crop', fill && t ? `inset(${c.t || 0}% ${c.r || 0}% ${c.b || 0}% ${c.l || 0}%)` : 'none');
  // Remise à zéro de ce qu'un passage précédent a pu poser.
  for (const x of [el, el._cropT]) if (x) { x.style.maskImage = x.style.webkitMaskImage = ''; }
  if (el._cropT && el._cropT !== t) el._cropT.style.clipPath = '';
  if (el._frameClip) { el.style.clipPath = el._frameClip === 'none' ? '' : el._frameClip; el._frameClip = null; }
  el._cropT = t;
  if (t) t.style.clipPath = '';

  const W = el.offsetWidth, H = el.offsetHeight;
  let V = null; // partie visible de l'image, en px dans le repère de el
  if (W && H && ((crop && (!fill || !t)) || fr || (fill && t))) {
    let x = 0, y = 0, w = W, h = H;
    if (t) {
      x = t.offsetLeft; y = t.offsetTop; w = t.offsetWidth; h = t.offsetHeight;
      let nw = t.videoWidth || t.naturalWidth || (t.tagName === 'CANVAS' ? t.width : 0);
      let nh = t.videoHeight || t.naturalHeight || (t.tagName === 'CANVAS' ? t.height : 0);
      // Dimensions de l'image pas encore connues : on recalcule dès qu'elles arrivent,
      // pour que le rognage porte sur l'image elle-même (jamais sur les bandes noires).
      if ((t.tagName === 'VIDEO' || t.tagName === 'IMG') && !nw && !t._cropWait) {
        t._cropWait = true;
        const again = () => { t._cropWait = false; applyCrop(el, el._cropCue || cue); };
        t.addEventListener(t.tagName === 'VIDEO' ? 'loadedmetadata' : 'load', again, { once: true });
      }
      if (fill) { nw *= 1 - ((c.l || 0) + (c.r || 0)) / 100; nh *= 1 - ((c.t || 0) + (c.b || 0)) / 100; }
      const fit = getComputedStyle(t).objectFit;
      if (nw && nh && fit === 'contain' && !t.classList.contains('slide-box')) {
        const r = Math.min(w / nw, h / nh);
        x += (w - nw * r) / 2; y += (h - nh * r) / 2; w = nw * r; h = nh * r;
      }
    }
    V = crop && !(fill && t)
      ? { x: x + (w * (c.l || 0)) / 100, y: y + (h * (c.t || 0)) / 100, w: w * (1 - ((c.l || 0) + (c.r || 0)) / 100), h: h * (1 - ((c.t || 0) + (c.b || 0)) / 100) }
      : { x, y, w, h };
  }
  // Masque « découper » : sur l'image elle-même quand elle est encadrée (le cadre et
  // son ombre restent visibles), sinon sur tout le clip.
  const maskOn = V && crop && !(fill && t) ? (fr && t ? t : el) : null;
  if (maskOn) {
    const ox = maskOn === el ? 0 : t.offsetLeft, oy = maskOn === el ? 0 : t.offsetTop;
    const MW = maskOn.offsetWidth, MH = maskOn.offsetHeight;
    const f = ((c.feather || 0) / 100) * Math.min(V.w, V.h);
    const L = V.x - ox, R = ox + MW - (V.x + V.w), T = V.y - oy, B = oy + MH - (V.y + V.h);
    const g = (dir, d) => `linear-gradient(${dir}, transparent ${d.toFixed(1)}px, #000 ${(d + f + 0.5).toFixed(1)}px)`;
    maskOn.style.maskImage = maskOn.style.webkitMaskImage = [g('to right', L), g('to left', R), g('to bottom', T), g('to top', B)].join(', ');
    maskOn.style.maskComposite = 'intersect';
    maskOn.style.webkitMaskComposite = 'source-in';
  }
  if (fill && t && el.querySelector('webview, iframe')) {
    // Pages web : pas de « view box » possible, on agrandit et on découpe.
    const sx = 100 / (100 - (c.l || 0) - (c.r || 0)), sy = 100 / (100 - (c.t || 0) - (c.b || 0));
    el.style.setProperty('--web-crop', `translate(${-(c.l || 0) * sx}%, ${-(c.t || 0) * sy}%) scale(${sx}, ${sy})`);
  } else el.style.removeProperty('--web-crop');
  if (cue.fit) el.dataset.fit = cue.fit; else delete el.dataset.fit;
  drawFrame(el, t, fr, V, W, H, cue);
}

function drawFrame(el, t, fr, V, W, H, cue) {
  let back = el.querySelector(':scope > .clip-frame-bg'), front = el.querySelector(':scope > .clip-frame');
  if (!fr || !V) { back?.remove(); front?.remove(); el.classList.remove('framed'); return; }
  el.classList.add('framed');
  if (!back) { back = document.createElement('div'); back.className = 'clip-frame-bg'; }
  if (!front) { front = document.createElement('div'); front.className = 'clip-frame'; }
  if (el.firstChild !== back) el.prepend(back);
  if (el.lastChild !== front) el.append(front);
  // Épaisseurs en % de l'écran, compensées par l'échelle du clip (un cadre de 1 %
  // reste fin même sur une incrustation réduite).
  const unit = Math.min(W, H) / 100 / Math.max(0.05, cue.transform?.scale || 1);
  const bw = Math.max(0, +fr.width || 0) * unit;
  const pad = Math.max(0, +fr.pad || 0) * unit;
  const outside = fr.place !== 'inside';
  const r = (Math.max(0, +fr.radius || 0) / 100) * Math.min(V.w, V.h);
  const grow = outside ? bw + pad : 0;
  const O = { x: V.x - grow, y: V.y - grow, w: V.w + 2 * grow, h: V.h + 2 * grow };
  const R = r + grow;
  const color = fr.color || '#ffffff';
  const box = (e, b) => Object.assign(e.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px', borderRadius: R + 'px' });
  // Arrondi de l'image elle-même.
  if (r > 0) {
    const tgt = t || el;
    const ox = tgt === el ? 0 : t.offsetLeft, oy = tgt === el ? 0 : t.offsetTop;
    const ins = `inset(${(V.y - oy).toFixed(1)}px ${(ox + tgt.offsetWidth - V.x - V.w).toFixed(1)}px ${(oy + tgt.offsetHeight - V.y - V.h).toFixed(1)}px ${(V.x - ox).toFixed(1)}px round ${r.toFixed(1)}px)`;
    if (tgt === el) { el._frameClip = el.style.clipPath || 'none'; el.style.clipPath = ins; } else t.style.clipPath = ins;
  }
  // Fond (passe-partout) et ombre, sous l'image.
  const sh = Math.max(0, +fr.shadow || 0);
  box(back, O);
  Object.assign(back.style, {
    background: outside && pad > 0 ? fr.matte || '#ffffff' : 'transparent',
    boxShadow: sh ? `0 ${(sh * unit * 0.5).toFixed(1)}px ${(sh * unit * 1.6).toFixed(1)}px rgba(0,0,0,${Math.min(0.85, 0.35 + sh * 0.04).toFixed(2)})` : 'none',
  });
  // Bordure, au-dessus de l'image.
  box(front, outside ? O : V);
  const style = fr.style || 'solid';
  Object.assign(front.style, { border: '', background: '', padding: '', boxShadow: '', webkitMask: '', mask: '', maskComposite: '', webkitMaskComposite: '' });
  if (style === 'gradient') {
    Object.assign(front.style, {
      padding: bw + 'px', background: `linear-gradient(${fr.angle ?? 135}deg, ${color}, ${fr.color2 || '#2563eb'})`,
      webkitMask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)', webkitMaskComposite: 'xor',
      mask: 'linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0)',
    });
  } else if (bw > 0) {
    front.style.border = `${bw.toFixed(1)}px ${style === 'double' ? 'double' : style === 'dashed' ? 'dashed' : 'solid'} ${color}`;
  }
  if (style === 'neon') { const g = (bw * 2 + unit * 1.5).toFixed(1); front.style.boxShadow = `0 0 ${g}px ${color}, inset 0 0 ${g}px ${color}`; }
  // Étiquette (nom de l'intervenant, de la source…).
  let lab = front.querySelector('.clip-frame-label');
  if (fr.label) {
    if (!lab) { lab = document.createElement('span'); lab.className = 'clip-frame-label'; lab.translate = false; front.append(lab); }
    lab.textContent = fr.label;
    const bg = style === 'gradient' ? fr.color2 || '#2563eb' : color;
    Object.assign(lab.style, { background: bg, color: textOn(bg), fontSize: (unit * 2.6).toFixed(1) + 'px', borderRadius: Math.min(R, unit * 1.2).toFixed(1) + 'px',
      [fr.labelPos === 'top' ? 'top' : 'bottom']: (unit * 1.2).toFixed(1) + 'px', [fr.labelPos === 'top' ? 'bottom' : 'top']: 'auto', left: (unit * 1.2 + (outside ? 0 : bw)).toFixed(1) + 'px' });
  } else lab?.remove();
}
// Texte noir ou blanc selon la couleur de fond.
function textOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const n = parseInt(m[1], 16), l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return l > 160 ? '#111' : '#fff';
}

// Rognage d'un calque entier (composition) : masque en % du cadre, et « remplir »
// par un agrandissement centré sur la partie gardée.
export function layerCropCss(c = {}) {
  const any = c.t || c.r || c.b || c.l;
  if (!any) return { mask: '', transform: '' };
  const f = c.feather || 0;
  const g = (dir, d) => `linear-gradient(${dir}, transparent ${d}%, #000 ${d + f + 0.01}%)`;
  const mask = [g('to right', c.l || 0), g('to left', c.r || 0), g('to bottom', c.t || 0), g('to top', c.b || 0)].join(', ');
  if (c.mode !== 'fill') return { mask, transform: '' };
  const sx = 100 / Math.max(1, 100 - (c.l || 0) - (c.r || 0)), sy = 100 / Math.max(1, 100 - (c.t || 0) - (c.b || 0));
  const s = Math.max(sx, sy);
  const cx = ((c.l || 0) + 100 - (c.r || 0)) / 2, cy = ((c.t || 0) + 100 - (c.b || 0)) / 2;
  return { mask, transform: `translate(${(-(cx - 50) * s).toFixed(3)}%, ${(-(cy - 50) * s).toFixed(3)}%) scale(${s.toFixed(4)})` };
}

// ---------------------------------------------------------------- incrustation (chroma key)
// Calcul en WebGL, image par image : distance de couleur en chrominance (Cb/Cr),
// avec similarité, adoucissement et suppression du débordement de couleur (spill).
const KEY_FS = `precision mediump float;
varying vec2 uv; uniform sampler2D t; uniform vec3 key; uniform float sim, smooth, spill;
vec2 cbcr(vec3 c) { return vec2(-0.169 * c.r - 0.331 * c.g + 0.5 * c.b, 0.5 * c.r - 0.419 * c.g - 0.081 * c.b); }
void main() {
  vec4 c = texture2D(t, uv);
  float d = distance(cbcr(c.rgb), cbcr(key));
  float base = d - sim;
  float a = pow(clamp(base / max(smooth, 0.001), 0.0, 1.0), 1.5);
  float sp = pow(clamp(base / max(spill, 0.001), 0.0, 1.0), 1.5);
  float gray = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor = vec4(mix(vec3(gray), c.rgb, sp), a * c.a);
}`;
const KEY_VS = 'attribute vec2 p; varying vec2 uv; void main(){ uv = vec2((p.x+1.0)/2.0, (1.0-p.y)/2.0); gl_Position = vec4(p,0.0,1.0); }';

class Keyer {
  constructor(src, params) {
    this.src = src;
    this.params = params;
    const c = (this.canvas = document.createElement('canvas'));
    c.className = 'keyed';
    src.after(c);
    src.classList.add('key-src');
    const gl = (this.gl = c.getContext('webgl', { premultipliedAlpha: false, alpha: true }));
    if (!gl) { c.remove(); src.classList.remove('key-src'); return; }
    const sh = (type, code) => { const x = gl.createShader(type); gl.shaderSource(x, code); gl.compileShader(x); return x; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, KEY_VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, KEY_FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.u = { key: gl.getUniformLocation(prog, 'key'), sim: gl.getUniformLocation(prog, 'sim'), smooth: gl.getUniformLocation(prog, 'smooth'), spill: gl.getUniformLocation(prog, 'spill') };
    this.alive = true;
    this.tick();
  }

  tick() {
    if (!this.alive) return;
    const s = this.src, gl = this.gl;
    const w = s.videoWidth || s.naturalWidth || s.width, h = s.videoHeight || s.naturalHeight || s.height;
    const ready = s.tagName === 'VIDEO' ? s.readyState >= 2 : s.tagName === 'IMG' ? s.complete : true;
    if (w && h && ready) {
      const scale = Math.min(1, 1920 / w);
      const cw = Math.round(w * scale), ch = Math.round(h * scale);
      if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
      gl.viewport(0, 0, cw, ch);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s); } catch { /* image pas encore prête */ }
      const p = this.params || {};
      const hex = (p.color || '#00ff00').replace('#', '');
      gl.uniform3f(this.u.key, parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255);
      // Réglages exprimés de 0 à 100 dans l'interface.
      gl.uniform1f(this.u.sim, (p.similarity ?? 40) / 250);
      gl.uniform1f(this.u.smooth, (p.smoothness ?? 8) / 250);
      gl.uniform1f(this.u.spill, (p.spill ?? 10) / 250);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (s.requestVideoFrameCallback && s.tagName === 'VIDEO' && !s.paused) s.requestVideoFrameCallback(() => this.tick());
    else requestAnimationFrame(() => this.tick());
  }

  stop() {
    this.alive = false;
    this.canvas.remove();
    this.src.classList.remove('key-src');
  }
}

// ---------------------------------------------------------------- cartes son
// Une carte son est mémorisée par identifiant ET nom (l'identifiant peut changer d'un
// démarrage à l'autre) ; '' = sortie par défaut du système.
let sinkList = null;
export async function audioOutputs(refresh = false) {
  if (!sinkList || refresh) {
    try { sinkList = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch { sinkList = []; }
    setTimeout(() => { sinkList = null; }, 10000);
  }
  return sinkList;
}
// Gain audio : jusqu'à 1 le volume de l'élément suffit ; au-delà (+12 dB max) on passe par
// un petit graphe Web Audio propre à l'élément (gain réel, sans saturation du lecteur).
export const clipGain = (o) => (o?.gainDb != null ? dbToGain(+o.gainDb) : o?.volume ?? 1);
// Son général : niveau en dB (0 par défaut) et coupure ; ancien réglage linéaire repris.
export const masterGain = (st = {}) => (st.masterMute ? 0 : st.masterGainDb != null ? dbToGain(+st.masterGainDb) : st.masterVolume ?? 1);
export const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));
export function setGain(el, g) {
  if (!el) return;
  g = Math.max(0, Math.min(4, Number.isFinite(g) ? g : 1));
  // Vumètres actifs (sortie qui diffuse le son) : tout passe par le graphe audio pour être mesuré.
  // Capture (enregistrement / streaming) : tout le son rejoint le bus de capture commun.
  const cap = window.__ptCapture;
  if (!el._gain && g <= 1 && !window.__ptMeters && !cap) { if (el.volume !== g) el.volume = g; return; }
  if (!el._gain) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = cap ? cap.ctx : new AC({ latencyHint: 'playback' });
      const src = el.srcObject ? ctx.createMediaStreamSource(el.srcObject) : ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      src.connect(gain).connect(cap ? cap.bus : ctx.destination);
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      gain.connect(an);
      el._ctx = ctx; el._gain = gain; el._an = an;
      if (el.srcObject) el.volume = 0; // flux en direct : le son passe par le graphe
      const resume = () => { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); };
      resume(); el.addEventListener('play', resume);
      if (el._sink && !cap) ctx.setSinkId?.(el._sink).catch(() => {});
    } catch { el.volume = Math.min(1, g); return; }
  }
  if (!el.srcObject && el.volume !== 1) el.volume = 1;
  if (Math.abs(el._gain.gain.value - g) > 1e-4) el._gain.gain.value = g;
}
// Carte son d'un élément (avec ou sans graphe de gain).
function setSink(el, id) {
  el._sink = id;
  if (window.__ptCapture) return;
  if (el._ctx?.setSinkId) { if (el._ctx.sinkId !== id) el._ctx.setSinkId(id).catch(() => {}); return; }
  if (el.setSinkId && el.sinkId !== id) el.setSinkId(id).catch(() => {});
}

async function resolveSink(sink) {
  if (!sink || (!sink.id && !sink.label)) return '';
  const list = await audioOutputs();
  const d = list.find((x) => x.deviceId === sink.id) || list.find((x) => sink.label && x.label === sink.label);
  return d ? d.deviceId : '';
}

// Niveau crête (dBFS) d'un élément audio/vidéo passé par le graphe (vumètres).
const meterBuf = new Float32Array(1024);
export function peakDb(el) {
  const an = el?._an;
  if (!an || el.paused || el.muted) return -90;
  an.getFloatTimeDomainData(meterBuf);
  let p = 0;
  for (let i = 0; i < meterBuf.length; i++) { const v = Math.abs(meterBuf[i]); if (v > p) p = v; }
  return p > 0 ? Math.max(-90, 20 * Math.log10(p)) : -90;
}
