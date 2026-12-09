// Fiabilité du spectacle : annuler / rétablir, mode spectacle verrouillé, sauvegardes
// horodatées, paquet de spectacle (show + médias) et vérification avant le direct.
import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------- historique
// Actions qui modifient la préparation (annulables, bloquées en mode spectacle).
const EDIT = /^(lt\.(add|update|remove|move)|runlist\.(add|update|remove|move)|cue\.(add|update|remove|move|duplicate)|output\.(add|update|remove)|settings\.(update|regenerate)|show\.rename|poll\.(create|update|remove)|media\.remove|comp\.(layer\.(add|update|remove|move)|column\.(add|update|remove)|cell\.(set|create|move)|settings))$/;
export const isEdit = (type) => EDIT.test(type || '');

// Ce qui est restauré par « annuler » (pas le direct, ni les votes du public).
const DOC_KEYS = ['show', 'cues', 'comp', 'outputs', 'settings', 'polls', 'media', 'runlist', 'lowerThirds'];
export const docSnapshot = (s) => JSON.stringify(DOC_KEYS.map((k) => s[k]));

const LABELS = {
  'cue.add': 'ajout d\'un clip', 'cue.update': 'réglage du clip', 'cue.remove': 'suppression du clip', 'cue.move': 'déplacement', 'cue.duplicate': 'duplication',
  'output.add': 'ajout d\'une sortie', 'output.update': 'réglage de sortie', 'output.remove': 'suppression de sortie',
  'settings.update': 'préférences', 'settings.regenerate': 'préférences', 'show.rename': 'nom du show',
  'poll.create': 'nouveau sondage', 'poll.update': 'sondage', 'poll.remove': 'suppression du sondage', 'media.remove': 'suppression du média',
  'comp.layer.add': 'ajout de calque', 'comp.layer.update': 'réglage du calque', 'comp.layer.remove': 'suppression de calque', 'comp.layer.move': 'ordre des calques',
  'comp.column.add': 'ajout de colonne', 'comp.column.update': 'colonne', 'comp.column.remove': 'suppression de colonne',
  'runlist.add': 'nouvelle étape', 'runlist.update': 'étape du conducteur', 'runlist.remove': 'suppression d\'étape', 'runlist.move': 'ordre du conducteur',
  'lt.add': 'nouveau bandeau', 'lt.update': 'bandeau', 'lt.remove': 'suppression de bandeau', 'lt.move': 'ordre des bandeaux',
  'comp.cell.set': 'case de la grille', 'comp.cell.create': 'nouveau clip', 'comp.cell.move': 'déplacement de clip', 'comp.settings': 'composition',
};

// Réglages autorisés en mode spectacle : niveaux, opacités, mute (le direct doit rester jouable).
function allowedWhenLocked(a) {
  const only = (obj, keys) => obj && Object.keys(obj).every((k) => keys.includes(k));
  if (a.type === 'settings.update') return only(a.patch, ['masterGainDb', 'masterMute']);
  if (a.type === 'comp.layer.update') return only(a.patch, ['opacity', 'volume', 'gainDb', 'bypass', 'solo']);
  return false;
}

export class History {
  constructor(store) {
    this.store = store;
    this.undo = [];
    this.redo = [];
    this.depth = 0;
    this.last = null;
  }

  // Enveloppe une action : refus en mode verrouillé, instantané avant / après.
  run(a, role, fn) {
    const s = this.store.state;
    const edit = isEdit(a?.type) && role === 'control';
    if (edit && this.depth === 0 && s.live.locked && !allowedWhenLocked(a)) return { error: 'Régie verrouillée (mode spectacle) : déverrouillez pour modifier.' };
    if (!edit || this.depth > 0) {
      this.depth++;
      try { return fn(); } finally { this.depth--; }
    }
    const before = docSnapshot(s);
    this.depth++;
    let r;
    try { r = fn(); } finally { this.depth--; }
    if (r && !r.error) {
      const after = docSnapshot(this.store.state);
      if (after !== before) this.push(before, a);
    }
    return r;
  }

  push(before, a) {
    const now = Date.now();
    const target = a.id || a.cueId || a.layerId || (a.col != null ? 'c' + a.col : '');
    const key = a.type + ':' + target + ':' + Object.keys(a.patch || {}).join(',');
    // Curseur glissé ou frappe continue : un seul pas d'annulation.
    if (this.last && this.last.key === key && now - this.last.at < 1500) { this.last.at = now; this.redo = []; this.publish(); return; }
    this.undo.push({ snap: before, label: LABELS[a.type] || 'modification', at: now });
    if (this.undo.length > 150) this.undo.shift();
    this.redo = [];
    this.last = { key, at: now };
    this.publish();
  }

  restore(snap) {
    const s = this.store.state;
    const vals = JSON.parse(snap);
    DOC_KEYS.forEach((k, i) => { if (vals[i] !== undefined) s[k] = vals[i]; });
    // Le direct ne doit pas pointer vers un clip qui n'existe plus.
    const ids = new Set(s.cues.map((c) => c.id));
    const lc = s.live.comp;
    for (const [lid, cid] of Object.entries(lc.active || {})) if (!ids.has(cid)) delete lc.active[lid];
    if (s.live.program && !ids.has(s.live.program.cueId)) s.live.program = null;
    if (s.live.preview && !ids.has(s.live.preview.cueId)) s.live.preview = null;
    s.live.overlayScenes = (s.live.overlayScenes || []).filter((id) => ids.has(id));
  }

  step(dir) {
    const s = this.store.state;
    if (s.live.locked) return { error: 'Régie verrouillée (mode spectacle)' };
    const from = dir < 0 ? this.undo : this.redo, to = dir < 0 ? this.redo : this.undo;
    const e = from.pop();
    if (!e) return { error: dir < 0 ? 'Rien à annuler' : 'Rien à rétablir' };
    to.push({ snap: docSnapshot(s), label: e.label, at: Date.now() });
    this.restore(e.snap);
    this.last = null;
    this.publish(false);
    this.store.afterRestore?.();
    this.store.emit();
    return { ok: true, label: e.label };
  }

  publish(emit = false) {
    this.store.state.history = {
      undo: this.undo.length, redo: this.redo.length,
      undoLabel: this.undo.at(-1)?.label || '', redoLabel: this.redo.at(-1)?.label || '',
    };
    if (emit) this.store.emit();
  }
}

// ---------------------------------------------------------------- sauvegardes horodatées
const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};

export class Backups {
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'backups');
    fs.mkdirSync(this.dir, { recursive: true });
    this.lastAt = 0;
    this.lastSnap = null;
  }

  list() {
    try {
      return fs.readdirSync(this.dir).filter((f) => /^show-.*\.json$/.test(f)).sort().reverse().map((name) => {
        const st = fs.statSync(path.join(this.dir, name));
        const tag = /_(\w+)\.json$/.exec(name.replace(/^show-[\d-]+_[\d-]+/, ''))?.[1] || '';
        return { name, size: st.size, at: st.mtimeMs, tag };
      });
    } catch { return []; }
  }

  // Copie le show (au plus toutes les `everyMin` minutes, et seulement s'il a changé).
  maybe(state, everyMin = 5, keep = 60) {
    const now = Date.now();
    if (now - this.lastAt < everyMin * 60000) return null;
    const snap = docSnapshot(state);
    if (snap === this.lastSnap) return null;
    this.lastSnap = snap;
    return this.write(state, '', keep);
  }

  write(state, tag = '', keep = 60) {
    this.lastAt = Date.now();
    const name = `show-${stamp()}${tag ? '_' + tag : ''}.json`;
    const tmp = path.join(this.dir, name + '.tmp');
    fs.writeFileSync(tmp, JSON.stringify({ ...state, history: undefined }));
    fs.renameSync(tmp, path.join(this.dir, name));
    // Rotation : les plus anciennes automatiques disparaissent (les manuelles restent).
    const auto = this.list().filter((b) => !b.tag);
    for (const b of auto.slice(keep)) try { fs.unlinkSync(path.join(this.dir, b.name)); } catch {}
    return name;
  }

  read(name) {
    if (!/^show-[\w-]+\.json$/.test(name)) throw new Error('nom de sauvegarde invalide');
    return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'));
  }

  // Dernière sauvegarde lisible (show.json abîmé au démarrage).
  latestValid() {
    for (const b of this.list()) {
      try { const d = this.read(b.name); if (Array.isArray(d.cues)) return { name: b.name, data: d }; } catch {}
    }
    return null;
  }
}

// ---------------------------------------------------------------- paquet de spectacle (.tar)
// Archive tar simple et sans dépendance : show.json + dossier media/. Lecture en flux,
// sans limite de taille (vidéos de plusieurs Go).
function tarHeader(name, size, mtime) {
  const h = Buffer.alloc(512, 0);
  h.write(name.slice(0, 100), 0, 'utf8');
  h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  if (size < 8 ** 11) h.write(size.toString(8).padStart(11, '0') + '\0', 124);
  else { // très gros fichiers : taille en base 256 (extension GNU)
    h[124] = 0x80;
    let v = BigInt(size);
    for (let i = 135; i > 124; i--) { h[i] = Number(v & 0xffn); v >>= 8n; }
  }
  h.write(Math.floor(mtime / 1000).toString(8).padStart(11, '0') + '\0', 136);
  h.write('        ', 148);
  h.write('0', 156);
  h.write('ustar\0', 257); h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}

export async function writePackage(res, state, mediaDir) {
  const write = (buf) => new Promise((r) => (res.write(buf) ? r() : res.once('drain', r)));
  const json = Buffer.from(JSON.stringify({ ...state, history: undefined, live: undefined, guests: [] }), 'utf8');
  await write(tarHeader('show.json', json.length, Date.now()));
  await write(json);
  await write(Buffer.alloc((512 - (json.length % 512)) % 512));
  const files = new Set();
  for (const m of state.media) {
    for (const f of [m.file, m.source, m.original, m.proxy, m.thumb, m.buildFile, ...(m.videos || []).map((v) => v.file)]) if (f) files.add(f);
  }
  for (const f of files) {
    const p = path.join(mediaDir, path.basename(f));
    let st;
    try { st = fs.statSync(p); } catch { continue; }
    await write(tarHeader('media/' + path.basename(f), st.size, st.mtimeMs));
    for await (const chunk of fs.createReadStream(p)) await write(chunk);
    await write(Buffer.alloc((512 - (st.size % 512)) % 512));
  }
  await write(Buffer.alloc(1024));
  res.end();
}

// Lecture d'un paquet reçu en flux : médias écrits dans mediaDir, show renvoyé.
export function readPackage(req, mediaDir) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    let cur = null; // { name, left, pad, out, json }
    let show = null;
    let files = 0;
    const writing = [];
    const pump = () => {
      for (;;) {
        if (cur) {
          if (!buf.length) return;
          const n = Math.min(buf.length, cur.left);
          if (n) {
            const part = buf.subarray(0, n);
            if (cur.out) cur.out.write(part); else if (cur.json) cur.json.push(Buffer.from(part));
            cur.left -= n; buf = buf.subarray(n);
          }
          if (cur.left > 0) return;
          if (buf.length < cur.pad) return;
          buf = buf.subarray(cur.pad);
          if (cur.out) { const o = cur.out; writing.push(new Promise((r) => o.on('close', r))); o.end(); files++; }
          if (cur.json) { try { show = JSON.parse(Buffer.concat(cur.json).toString('utf8')); } catch { reject(new Error('show.json illisible')); } }
          cur = null;
          continue;
        }
        if (buf.length < 512) return;
        const h = buf.subarray(0, 512);
        buf = buf.subarray(512);
        if (h.every((b) => b === 0)) continue; // fin d'archive
        const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
        let size;
        if (h[124] & 0x80) { let v = 0n; for (let i = 125; i < 136; i++) v = (v << 8n) | BigInt(h[i]); size = Number(v); }
        else size = parseInt(h.subarray(124, 136).toString('ascii').replace(/\0.*$/s, '').trim() || '0', 8);
        const type = String.fromCharCode(h[156] || 48);
        const pad = (512 - (size % 512)) % 512;
        cur = { name, left: size, pad };
        if (type === '0' && name === 'show.json') cur.json = [];
        else if (type === '0' && /^media\/[^/\\]+$/.test(name) && !name.includes('..')) cur.out = fs.createWriteStream(path.join(mediaDir, path.basename(name)));
      }
    };
    req.on('data', (d) => { buf = buf.length ? Buffer.concat([buf, d]) : d; pump(); });
    req.on('end', async () => {
      pump();
      await Promise.all(writing);
      if (!show) reject(new Error('paquet invalide (show.json absent)')); else resolve({ show, files });
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- vérification avant spectacle
export async function preShowCheck(store, { mediaDir, screens, officeConverters, ffmpegOk, backups, pin }) {
  const s = store.state;
  const items = [];
  const add = (level, title, detail = '', fix = null) => items.push({ level, title, detail, fix });
  const used = new Set();
  for (const l of s.comp.layers) for (const id of l.clips) if (id) used.add(id);
  const cuesUsed = s.cues.filter((c) => used.has(c.id));

  // Médias
  const missing = [], errors = [], converting = [], heavy = [];
  for (const m of s.media) {
    if (m.status === 'error') errors.push(m.name + (m.error ? ' — ' + m.error : ''));
    else if (m.status !== 'ready') converting.push(m.name);
    if (m.file && !fs.existsSync(path.join(mediaDir, m.file))) missing.push(m.name);
    if (m.needsOptimize && !m.optimizedAt && m.kind === 'video') heavy.push(m.name);
  }
  if (missing.length) add('error', `${missing.length} fichier(s) média introuvable(s)`, missing.join(', '));
  if (errors.length) add('error', `${errors.length} média(s) en erreur`, errors.join(' · '));
  if (converting.length) add('warn', `${converting.length} média(s) encore en préparation`, converting.join(', '));
  if (heavy.length) add('warn', `${heavy.length} vidéo(s) dans un format lourd`, heavy.join(', ') + ' — bouton ⚡ dans les médias pour les optimiser.');
  if (!missing.length && !errors.length && !converting.length) add('ok', `Médias prêts (${s.media.length})`);

  // Clips de la grille
  const broken = cuesUsed.filter((c) => ['slides', 'video', 'image', 'audio'].includes(c.type) && !s.media.some((m) => m.id === c.mediaId));
  if (broken.length) add('error', `${broken.length} clip(s) sans média`, broken.map((c) => c.name || c.type).join(', '));
  const noUrl = cuesUsed.filter((c) => c.type === 'web' && !c.url);
  if (noUrl.length) add('warn', `${noUrl.length} page(s) web sans adresse`, noUrl.map((c) => c.name).join(', '));
  const ndiList = (s.ndi?.sources || []).map((x) => x.name);
  const ndiMissing = cuesUsed.filter((c) => c.type === 'ndi' && c.source?.name && ndiList.length && !ndiList.includes(c.source.name));
  if (ndiMissing.length) add('warn', `${ndiMissing.length} source(s) NDI non trouvée(s) sur le réseau`, ndiMissing.map((c) => c.source.name).join(', '));
  if (!broken.length) add('ok', `Grille : ${cuesUsed.length} clip(s), ${s.comp.layers.length} calque(s)`);

  // Écrans
  for (const o of s.outputs) {
    const n = screens[o.id] || 0;
    if (o.source === 'program' || o.audio) {
      if (!n) add('warn', `Sortie « ${o.name} » : aucun écran connecté`, 'Ouvrez la sortie sur l\'ordinateur relié à l\'écran (onglet Sorties).');
      else add('ok', `Sortie « ${o.name} » : ${n} écran(s)`);
    }
  }

  // Son
  if (s.settings.masterMute) add('warn', 'Son général coupé (mute)', 'Bouton 🔊 en haut de la régie.');
  else if ((s.settings.masterGainDb ?? 0) <= -30) add('warn', `Son général très bas (${s.settings.masterGainDb} dB)`);
  else add('ok', 'Son général actif');

  // Logiciels et machine
  const hasPpt = s.media.some((m) => /\.(pptx?|ppsx|key|odp)$/i.test(m.name));
  const conv = await officeConverters().catch(() => []);
  if (hasPpt && !conv.length) add('warn', 'Aucun convertisseur PowerPoint', 'Installez LibreOffice (gratuit) pour réimporter ou modifier des présentations.');
  if (!ffmpegOk) add('warn', 'ffmpeg indisponible', 'Vignettes et optimisation des vidéos désactivées.');
  try {
    const st = fs.statfsSync?.(mediaDir);
    if (st) {
      const free = st.bavail * st.bsize;
      const gb = free / 1024 ** 3;
      if (gb < 2) add('error', `Disque presque plein (${gb.toFixed(1)} Go libres)`, 'Les sauvegardes et l\'enregistrement peuvent échouer.');
      else if (gb < 10) add('warn', `Espace disque limité (${gb.toFixed(1)} Go libres)`);
      else add('ok', `Espace disque : ${gb.toFixed(0)} Go libres`);
    }
  } catch {}

  // Sécurité du direct
  const last = backups.list()[0];
  add(last ? 'ok' : 'warn', last ? `Dernière sauvegarde : ${new Date(last.at).toLocaleTimeString('fr-FR')}` : 'Aucune sauvegarde horodatée', last ? '' : 'Une sauvegarde est créée automatiquement toutes les quelques minutes.', last ? null : 'backup');
  if (!pin) add('warn', 'Régie sans code PIN', 'Toute personne sur le réseau peut piloter le show (Préférences → Régie et télécommande).');
  if (!s.live.locked) add('info', 'Mode spectacle non verrouillé', 'Verrouillez la régie pendant le direct pour éviter une fausse manipulation.', 'lock');
  if (s.live.blackout) add('info', 'Écran noir actif');

  const order = { error: 0, warn: 1, info: 2, ok: 3 };
  items.sort((a, b) => order[a.level] - order[b.level]);
  return { at: Date.now(), items, errors: items.filter((i) => i.level === 'error').length, warnings: items.filter((i) => i.level === 'warn').length };
}
