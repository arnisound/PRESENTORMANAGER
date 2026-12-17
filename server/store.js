// État du show (conducteur, médias, sorties, interactions) + logique de régie.
// Toute modification passe par dispatch(action) : un seul point de vérité,
// diffusé ensuite à tous les clients (régie, sorties, télécommandes, public).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { defaultComp, defaultLiveComp, normalizeComp, compDispatch, compStep, cleanCrop, cleanFrame, sanitizeEffects, beatDispatch, cleanLiveFx } from './comp.js';
import { History, Backups } from './safety.js';
import { License } from './license.js';
import { toAction } from '../public/shared/commands.js';

export const uid = (p = '') => p + crypto.randomBytes(5).toString('hex');

const CUE_TYPES = ['slides', 'video', 'image', 'audio', 'web', 'camera', 'ndi', 'scene', 'poll', 'qa', 'title', 'black', 'color', 'qr', 'window', 'guest'];

// Une adresse tapée sans protocole ("www.site.fr") serait lue comme un chemin local.
export function normalizeUrl(u) {
  const v = String(u || '').trim();
  if (!v || /^[a-z][a-z0-9+.-]*:/i.test(v)) return v;
  return 'https://' + v.replace(/^\/+/, '');
}
const SOURCES = ['program', 'preview', 'presenter', 'multiview', 'clean', 'aux'];

function defaultState() {
  return {
    show: { name: 'Nouvel événement' },
    settings: {
      transition: 'fade', // 'fade' | 'cut'
      transitionMs: 400,
      background: '#000000',
      logoMediaId: null, // affiché quand le programme est vide / en "logo"
      publicUrl: '', // URL publique pour le vote (mode en ligne)
      accent: '#c48626',
      // Personnalisation entreprise
      companyName: '',
      companyLogoMediaId: null,
      brandOnRegie: true, brandOnRemote: true, brandOnVote: true, brandOnPresenter: true,
      // Lecture
      defaultLayerTransitionMs: 0,
      defaultLayerTransition: 'fade',
      defaultLoopMode: 'loop',
      defaultAutoplay: true,
      masterVolume: 1, // ancien réglage linéaire (repris si masterGainDb absent)
      masterGainDb: 0, // son général en dB (−60 = coupé … +12)
      masterMute: false,
      // Vidéo et performances
      videoSync: 'smooth', // 'smooth' (lecture libre, recommandé) | 'strict' (écrans recalés de près)
      monitorVideo: 'proxy', // écrans de contrôle : 'proxy' (vidéo légère) | 'still' (image fixe) | 'off'
      autoOptimize: false, // réencoder automatiquement HEVC / ProRes à l'import
      gpuAcceleration: true,
      gpuForce: false,
      // Audio
      audioDevice: null, // { id, label } carte son par défaut des sorties
      regieListen: false, // pré-écoute du moniteur de sortie dans la régie
      regieAudioDevice: null,
      // Grille / régie
      cellSize: 132,
      confirmDelete: true,
      // Télécommande / clavier
      clickerDebounceMs: 120,
      blackoutKey: true,
      spaceNext: false,
      // Sorties
      hideCursor: true,
      showOfflineBanner: true,
      outputBackground: '#000000',
      keepAwake: true,
      renderScale: 2,
      preloadSlides: 2,
      pptAnimations: true,
      oscEnabled: false,
      oscPort: 8000,
      midiMap: [],
      tcEnabled: false,
      tcSource: 'mtc',
      tcCues: [],
      backupEveryMin: 5,
      backupKeep: 60,
      pptTransitions: true,
      // Enregistrement / streaming du programme (app Mac/PC)
      recOutput: 'out_public', recWidth: 1920, recHeight: 1080, recFps: 30, recBitrate: 8000, recFolder: '',
      streamUrl: '', streamKey: '', streamBitrate: 6000,
      autoUpdate: true, // rechercher les nouvelles versions de l'app
      language: 'fr', // langue de l'interface : 'fr' ou 'en'
      // Bandeau (lower-third)
      lowerThirdPosition: 'left',
      lowerThirdStyle: 'dark',
      lowerThirdLogo: false,
      lowerThirdAutoHide: 0, // secondes avant de retirer le bandeau tout seul (0 = jamais)
      fadeAll: false, // fondu général : même fondu pour tous les calques
      fadeAllMs: 500,
      bpm: 120, // tempo des effets live
      liveFx: cleanLiveFx([]),
      // Public / présentateur
      voteChange: true,
      voteResultsDefault: true,
      timerWarnSec: 120,
      // Chronomètre : 'always' | 'running' (seulement quand il est lancé) | 'never'
      timerShow: 'running',
      timerOnRegie: true,
      timerOnPresenter: true,
      timerOnRemote: true,
      // NDI
      ndiExtraIps: '',
      lanPreferred: '', // adresse IP utilisée pour les QR codes et liens (Préférences → Réseau)
      ndiFps: 30,
      ndiWidth: 1920,
      ndiHeight: 1080,
      // Visio intégrée (invités à distance)
      stunServers: 'stun:stun.l.google.com:19302',
      turnUrl: '',
      turnUser: '',
      turnPass: '',
      guestToken: uid(),
      guestMaxKbps: 2500,
      guestHeight: 720,
      // Commandes à distance (API HTTP)
      apiToken: uid('api_'),
    },
    media: [],
    cues: [],
    outputs: [
      { id: 'out_public', name: 'Grand écran public', source: 'program', audio: true },
      { id: 'out_presenter', name: 'Retour présentateur', source: 'presenter', audio: false },
      { id: 'out_regie', name: 'Multiview régie', source: 'multiview', audio: false },
    ],
    live: {
      program: null, // { cueId, slide }
      locked: false, // mode spectacle : préparation verrouillée
      run: { standby: 0, last: -1, firedAt: 0, autoAt: 0 }, // conducteur : étape suivante / dernière jouée
      preview: null,
      blackout: false,
      logo: false,
      playback: null, // { cueId, playing, startedAt, offset }
      overlay: null, // { text, sub } bandeau / lower-third
      overlayScenes: [], // scènes d'habillage affichées par-dessus le programme
      cueAt: 0, // horloge serveur : passage à l'antenne de l'élément (synchro vidéos des scènes)
      slideAt: 0, // horloge serveur : dernier changement de diapo (vidéos intégrées aux diapos)
      comp: defaultLiveComp(), // clips actifs de la composition
      rec: null, // enregistrement en cours { on, file, startedAt, kbps, error }
      stream: null, // diffusion en direct { on, startedAt, kbps, error }
      beat: { t0: 0 }, // temps 1 du tempo (horloge serveur)
      fxOn: {}, // effets live allumés sur toute la composition
    },
    comp: defaultComp(), // grille calques × colonnes
    runlist: [], // conducteur façon QLab : étapes déclenchées par GO
    lowerThirds: [], // bandeaux préparés : { id, text, sub, style, position }
    timer: { mode: 'down', duration: 20 * 60 * 1000, running: false, startedAt: 0, elapsed: 0 },
    message: null, // { text, at } message au présentateur
    polls: [],
    questions: [],
    qa: { open: false },
    activePollId: null, // sondage ouvert côté public
  };
}

const LT_STYLES = ['', 'dark', 'news', 'minimal', 'glass', 'card', 'band', 'neon', 'accent', 'light'];
const LT_POS = ['', 'left', 'center', 'right'];
function cleanLt(x, keep = false) {
  if (!x || typeof x !== 'object') return null;
  return {
    id: keep && x.id ? x.id : uid('lt_'),
    text: String(x.text ?? '').slice(0, 200),
    sub: String(x.sub ?? '').slice(0, 300),
    style: LT_STYLES.includes(x.style) ? x.style : '',
    position: LT_POS.includes(x.position) ? x.position : '',
  };
}
const ltOverlay = (it) => ({ id: it.id, text: it.text, sub: it.sub, ...(it.style ? { style: it.style } : {}), ...(it.position ? { position: it.position } : {}) });

// ------------------------------------------------------------ index des projets
// projects.json à la racine des données. Le premier projet (shows d'avant les
// projets) reste à la racine ; les suivants vivent dans projects/<id>/.
const DEFAULT_PROJECT = 'default';
class Projects {
  constructor(root) {
    this.root = root;
    this.file = path.join(root, 'projects.json');
    fs.mkdirSync(root, { recursive: true });
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.data = null; }
    if (!this.data || !Array.isArray(this.data.list)) this.data = { current: DEFAULT_PROJECT, list: [{ id: DEFAULT_PROJECT, createdAt: Date.now() }] };
    if (!this.has(this.data.current)) this.data.current = this.data.list[0]?.id || DEFAULT_PROJECT;
    this.save();
  }
  get current() { return this.data.current; }
  has(id) { return this.data.list.some((p) => p.id === id); }
  dirOf(id) { return id === DEFAULT_PROJECT ? this.root : path.join(this.root, 'projects', id); }
  list() { return this.data.list.map((p) => ({ ...p })); }
  add() {
    const id = uid('prj_');
    fs.mkdirSync(path.join(this.dirOf(id), 'media'), { recursive: true });
    this.data.list.push({ id, createdAt: Date.now() });
    this.save();
    return id;
  }
  setCurrent(id) { this.data.current = id; const p = this.data.list.find((x) => x.id === id); if (p) p.openedAt = Date.now(); this.save(); }
  trash(id) {
    const dst = path.join(this.root, 'corbeille', id + '-' + Date.now());
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(this.dirOf(id), dst);
    this.data.list = this.data.list.filter((p) => p.id !== id);
    this.save();
  }
  save() { const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1)); fs.renameSync(tmp, this.file); }
}

// Copie d'un média et de ses fichiers (miniature, version légère, source…) d'un projet à l'autre.
function copyMedia(m, fromDir, toDir) {
  const out = structuredClone(m);
  const files = new Set();
  JSON.stringify(m, (k, v) => { if (typeof v === 'string' && v.length < 200 && /^[\w.-]+\.\w{2,5}$/.test(v)) files.add(v); return v; });
  for (const f of files) { try { fs.copyFileSync(path.join(fromDir, f), path.join(toDir, f)); } catch {} }
  return out;
}

// Réglages propres à la machine (cartes son, GPU, réseau, jetons…) : ils suivent
// l'opérateur d'un projet à l'autre au lieu d'être pris dans chaque projet.
const MACHINE_KEYS = ['videoSync', 'monitorVideo', 'autoOptimize', 'gpuAcceleration', 'gpuForce', 'audioDevice', 'regieListen', 'regieAudioDevice',
  'cellSize', 'confirmDelete', 'clickerDebounceMs', 'blackoutKey', 'spaceNext', 'renderScale', 'preloadSlides', 'oscEnabled', 'oscPort', 'midiMap',
  'backupEveryMin', 'backupKeep', 'recFolder', 'autoUpdate', 'language', 'ndiExtraIps', 'lanPreferred', 'stunServers', 'turnUrl', 'turnUser', 'turnPass',
  'guestToken', 'apiToken', 'apiRequireToken'];

export class Store {
  constructor(dataDir) {
    this.root = dataDir;
    this.listeners = new Set();
    this.endedSeen = new Set();
    this.projects = new Projects(dataDir);
    this._saveTimer = null;
    this._load(this.projects.dirOf(this.projects.current));
    // Reprise après arrêt brutal : le direct en cours (clips actifs, diapo) est restauré.
    const lc = this.state.live.comp;
    const wasLive = this.state.live.program || Object.keys(lc?.active || {}).length;
    this.state.recovery = this.recoveredFrom || wasLive ? { at: Date.now(), from: this.recoveredFrom || null, live: !!wasLive } : null;
    this.license = new License(dataDir);
    this.state.license = this.license.status();
    this.history.publish();
  }

  // Dossier du projet ouvert : show.json, médias, sauvegardes.
  get dataDir() { return this.dir; }
  get mediaDir() { return path.join(this.dir, 'media'); }

  _load(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'show.json');
    fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
    this.state = defaultState();
    this.backups = new Backups(dir);
    this.history = new History(this);
    this.recoveredFrom = null;
    try {
      let saved;
      try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) {
        // show.json absent ou abîmé (coupure pendant l'écriture…) : dernière sauvegarde valide.
        if (e.code === 'ENOENT') throw e;
        const b = this.backups.latestValid();
        try { fs.renameSync(this.file, this.file + '.abime-' + Date.now()); } catch {}
        if (!b) throw e;
        saved = b.data;
        this.recoveredFrom = b.name;
      }
      const def = defaultState();
      this.state = {
        ...def,
        ...saved,
        settings: { ...def.settings, ...saved.settings },
        live: { ...def.live, ...saved.live, blackout: false, rec: null, stream: null, fxOn: {}, beat: { t0: 0 }, comp: { ...defaultLiveComp(), ...saved.live?.comp } },
        guests: [],
        timer: { ...def.timer, ...saved.timer },
      };
    } catch { /* premier lancement */ }
    this.state.comp = normalizeComp(this.state.comp, this.state.cues);
    // Un média resté "converting" après un crash ne finira jamais.
    for (const m of this.state.media) if (m.status === 'converting') m.status = 'error', m.error = 'Conversion interrompue';
    this.state.project = { id: this.projects.current };
  }

  // ------------------------------------------------------------ projets
  // Chaque projet a son dossier (show, médias, sauvegardes). Changer de projet
  // garde ce qui vit au-delà du show : réglages machine, enregistrement en cours,
  // invités connectés, sources NDI, licence…
  listProjects() {
    return this.projects.list().map((p) => {
      const cur = p.id === this.projects.current;
      let name = cur ? this.state.show.name : '', media = cur ? this.state.media.length : 0, cues = cur ? this.state.cues.length : 0, updatedAt = 0;
      const file = path.join(this.projects.dirOf(p.id), 'show.json');
      try { updatedAt = fs.statSync(file).mtimeMs; } catch {}
      if (!cur) {
        try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); name = d.show?.name || ''; media = d.media?.length || 0; cues = d.cues?.length || 0; } catch {}
      }
      return { ...p, name: name || 'Sans titre', media, cues, updatedAt, current: cur };
    });
  }

  _switch(id, prepare) {
    clearTimeout(this._saveTimer);
    try { this.save(); } catch {}
    const prev = this.state;
    if (prepare) prepare(this.projects.dirOf(id));
    this.projects.setCurrent(id);
    this._load(this.projects.dirOf(id));
    const s = this.state;
    for (const k of MACHINE_KEYS) if (k in prev.settings) s.settings[k] = prev.settings[k];
    // Rien n'arrive à l'antenne tout seul en ouvrant un projet.
    s.live = { ...s.live, program: null, preview: null, blackout: false, overlay: null, overlayScenes: [], playback: null, locked: false,
      comp: defaultLiveComp(), rec: prev.live.rec, stream: prev.live.stream };
    Object.assign(s, { guests: prev.guests || [], ndi: prev.ndi, nativeInfo: prev.nativeInfo, license: prev.license, appUpdate: prev.appUpdate, ptzNdi: prev.ptzNdi, recovery: null });
    this.endedSeen.clear();
    this.history.publish();
    this.emit('project');
    this.save();
    return { ok: true, id };
  }

  newProject(name = '') {
    const prev = this.state;
    const id = this.projects.add();
    return this._switch(id, (dir) => {
      const st = defaultState();
      st.show.name = String(name || '').trim().slice(0, 120) || 'Nouveau projet';
      st.settings = { ...st.settings, ...prev.settings };
      st.outputs = structuredClone(prev.outputs);
      for (const o of st.outputs) { if (o.logoMediaId) o.logoMediaId = null; }
      // Logos de l'entreprise : repris dans le nouveau projet (fichiers copiés).
      fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
      const keep = new Set([prev.settings.companyLogoMediaId, prev.settings.logoMediaId].filter(Boolean));
      st.settings.companyLogoMediaId = null; st.settings.logoMediaId = null;
      for (const m of prev.media.filter((x) => keep.has(x.id))) {
        st.media.push(copyMedia(m, this.mediaDir, path.join(dir, 'media')));
        if (m.id === prev.settings.companyLogoMediaId) st.settings.companyLogoMediaId = m.id;
        if (m.id === prev.settings.logoMediaId) st.settings.logoMediaId = m.id;
      }
      fs.writeFileSync(path.join(dir, 'show.json'), JSON.stringify(st, null, 1));
    });
  }

  openProject(id) {
    if (!this.projects.has(id)) return { error: 'projet introuvable' };
    if (id === this.projects.current) return { ok: true, id };
    return this._switch(id);
  }

  duplicateProject(id, name) {
    if (!this.projects.has(id)) return { error: 'projet introuvable' };
    if (id === this.projects.current) { clearTimeout(this._saveTimer); this.save(); }
    const src = this.projects.dirOf(id);
    const nid = this.projects.add();
    const dst = this.projects.dirOf(nid);
    fs.cpSync(path.join(src, 'media'), path.join(dst, 'media'), { recursive: true });
    const d = JSON.parse(fs.readFileSync(path.join(src, 'show.json'), 'utf8'));
    d.show = { ...d.show, name: String(name || '').trim().slice(0, 120) || (d.show?.name || 'Projet') + ' (copie)' };
    d.live = { ...d.live, program: null, comp: defaultLiveComp() };
    fs.writeFileSync(path.join(dst, 'show.json'), JSON.stringify(d, null, 1));
    this.emit('projects');
    return { ok: true, id: nid };
  }

  renameProject(id, name) {
    name = String(name || '').trim().slice(0, 120);
    if (!name) return { error: 'nom vide' };
    if (id === this.projects.current) { this.state.show.name = name; this.emit(); return { ok: true }; }
    const file = path.join(this.projects.dirOf(id), 'show.json');
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); d.show = { ...d.show, name }; fs.writeFileSync(file, JSON.stringify(d, null, 1)); } catch { return { error: 'projet illisible' }; }
    this.emit('projects');
    return { ok: true };
  }

  // Projet supprimé : déplacé dans la corbeille du dossier de données (récupérable).
  deleteProject(id) {
    if (!this.projects.has(id)) return { error: 'projet introuvable' };
    if (id === this.projects.current) return { error: 'ouvrez un autre projet avant de supprimer celui-ci' };
    if (id === DEFAULT_PROJECT) return { error: 'le premier projet ne peut pas être supprimé' };
    this.projects.trash(id);
    this.emit('projects');
    return { ok: true };
  }

  // Bandeau à l'antenne ; retiré tout seul après la durée réglée (Préférences → Bandeau).
  setOverlay(o, keepTimer = false) {
    const s = this.state;
    s.live.overlay = o;
    if (o?.id) s.live.lastLt = o.id;
    if (keepTimer) return;
    clearTimeout(this.ltTimer);
    const sec = +s.settings.lowerThirdAutoHide || 0;
    if (o && sec > 0) {
      this.ltTimer = setTimeout(() => {
        if (s.live.overlay === o) { s.live.overlay = null; this.emit(); }
      }, sec * 1000);
    }
  }

  refreshLicense() {
    const st = this.license.status();
    if (JSON.stringify(st) !== JSON.stringify(this.state.license)) { this.state.license = st; this.emit(); }
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  importShow(data) {
    if (!data || !Array.isArray(data.cues) || !data.settings) return { error: 'fichier de show invalide' };
    try { this.backups.write(this.state, 'avant-import'); } catch {}
    const def = defaultState();
    const keep = { guestToken: this.state.settings.guestToken, apiToken: this.state.settings.apiToken };
    this.state = {
      ...def, ...data,
      settings: { ...def.settings, ...data.settings, ...keep },
      live: { ...def.live, comp: defaultLiveComp() },
      timer: { ...def.timer, ...data.timer, running: false },
      guests: this.state.guests || [], ndi: this.state.ndi, nativeInfo: this.state.nativeInfo, license: this.state.license, appUpdate: this.state.appUpdate, project: this.state.project,
    };
    this.state.comp = normalizeComp(this.state.comp, this.state.cues);
    this.history = new History(this);
    this.history.publish();
    this.emit();
    return { ok: true };
  }

  emit(kind = 'full') {
    for (const fn of this.listeners) fn(this.state, kind);
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.save(), 500);
  }

  save() {
    const tmp = this.file + '.tmp';
    const { history, recovery, appUpdate, license, project, ...rest } = this.state;
    fs.writeFileSync(tmp, JSON.stringify(rest, null, 1));
    fs.renameSync(tmp, this.file);
    // Sauvegarde horodatée régulière (Préférences → Système et sauvegarde).
    try { this.backups.maybe(this.state, this.state.settings.backupEveryMin ?? 5, this.state.settings.backupKeep ?? 60); } catch {}
  }

  cue(id) { return this.state.cues.find((c) => c.id === id); }
  mediaOf(cue) { return cue && cue.mediaId ? this.state.media.find((m) => m.id === cue.mediaId) : null; }

  slideCount(cue) {
    if (!cue) return 1;
    if (cue.type === 'slides') {
      // Animations au clic (sans PowerPoint) : une page par étape.
      const m = this.mediaOf(cue);
      if (m?.buildFile && m.builds?.length && !['flat', 'powerpoint'].includes(cue.engine)) return m.builds.length;
      return Math.max(1, m?.pages || 1);
    }
    if (cue.type === 'scene') {
      // Dans une scène, suivant/précédent pilote le calque principal (une présentation).
      const main = mainLayer(cue, this.state.cues);
      const target = main && this.cue(main.cueId);
      return target && target.type === 'slides' ? this.slideCount(target) : 1;
    }
    return 1;
  }

  // --- navigation -------------------------------------------------------
  stepFrom(pos, dir) {
    const { cues } = this.state;
    if (!cues.length) return null;
    if (!pos) return { cueId: cues[0].id, slide: 1 };
    const cue = this.cue(pos.cueId);
    const idx = cues.findIndex((c) => c.id === pos.cueId);
    if (dir > 0) {
      if (cue && pos.slide < this.slideCount(cue)) return { cueId: cue.id, slide: pos.slide + 1 };
      const nxt = cues[idx + 1];
      return nxt ? { cueId: nxt.id, slide: 1 } : null;
    }
    if (cue && pos.slide > 1) return { cueId: cue.id, slide: pos.slide - 1 };
    const prv = cues[idx - 1];
    return prv ? { cueId: prv.id, slide: this.slideCount(prv) } : null;
  }

  setProgram(pos) {
    const { live } = this.state;
    const prevCue = live.program?.cueId;
    live.program = pos;
    live.blackout = false;
    live.logo = false;
    live.slideAt = Date.now() + 150;
    if (pos && pos.cueId !== prevCue) {
      live.cueAt = live.slideAt;
      const cue = this.cue(pos.cueId);
      if (cue && (cue.type === 'video' || cue.type === 'audio')) {
        const auto = cue.autoplay !== false;
        live.playback = { cueId: cue.id, playing: auto, startedAt: Date.now() + 150, offset: 0 };
      } else {
        live.playback = null;
      }
      // La régie prépare automatiquement l'élément suivant en preview.
      const after = this.state.cues[this.state.cues.findIndex((c) => c.id === pos.cueId) + 1];
      live.preview = after ? { cueId: after.id, slide: 1 } : live.preview;
    }
    if (!pos) live.playback = null;
    // Prévient le pilote PowerPoint natif (ouverture / positionnement du diaporama).
    const target = pos && this.nativeTarget(this.cue(pos.cueId));
    if (target && pos.cueId !== prevCue) this.native.show(target, pos.slide);
  }

  // Présentation pilotée par PowerPoint natif : l'élément lui-même, ou le calque principal d'une scène.
  nativeTarget(cue) {
    if (!cue || !this.native) return null;
    if (cue.type === 'scene') {
      const main = mainLayer(cue, this.state.cues);
      cue = main && this.cue(main.cueId);
    }
    return cue && this.native.handles(cue) ? cue : null;
  }

  // --- actions ----------------------------------------------------------
  dispatch(a, role = 'control') {
    if (role === 'control' && (a?.type === 'undo' || a?.type === 'redo')) return this.history.step(a.type === 'undo' ? -1 : 1);
    if (a?.type === 'lock.set') {
      if (role !== 'control') return { error: 'forbidden' };
      this.state.live.locked = a.value ?? !this.state.live.locked;
      this.emit();
      return { ok: true };
    }
    // Tempo et effets live : jouables pendant le spectacle (verrouillé ou non), sans historique.
    if (/^(beat|livefx)\./.test(a?.type || '')) {
      if (role === 'audience') return { error: 'forbidden' };
      const r = beatDispatch(this.state, a);
      if (r.ok) this.emit();
      return r;
    }
    if (a?.type === 'recovery.dismiss') { this.state.recovery = null; this.emit(); return { ok: true }; }
    if (a?.type?.startsWith('run.') && role !== 'audience') return this.runDispatch(a);
    if (a?.type === 'license.activate' || a?.type === 'license.remove') {
      if (role !== 'control') return { error: 'forbidden' };
      const r = a.type === 'license.activate' ? this.license.activate(a.key) : this.license.remove();
      this.refreshLicense();
      return r;
    }
    if (a?.type === 'app.update.check' || a?.type === 'app.update.install') {
      if (role !== 'control') return { error: 'forbidden' };
      if (!this.updater) return { error: 'Mises à jour : disponibles dans l’app Mac/PC installée' };
      if (a.type === 'app.update.install') return this.updater.install();
      return this.updater.check().catch((e) => ({ error: e.message }));
    }
    if (/^(rec|stream)\.(start|stop)$/.test(a?.type || '')) {
      if (role !== 'control') return { error: 'forbidden' };
      const [kind, op] = a.type.split('.');
      if (!this.recorder) return { error: 'Enregistrement et streaming : disponibles dans l’app Mac/PC' };
      if (kind === 'stream' && op === 'start' && !String(this.state.settings.streamUrl || '').trim()) return { error: 'Renseignez l’adresse du serveur (Préférences → Enregistrement et streaming)' };
      try { return this.recorder[op](kind) || { ok: true }; } catch (e) { return { error: e.message }; }
    }
    return this.history.run(a, role, () => this._dispatch(a, role));
  }

  _dispatch(a, role = 'control') {
    const s = this.state;
    const audienceActions = ['vote', 'qa.ask'];
    const outputActions = ['next', 'prev', 'video.ended', 'blackout.toggle', 'output.report', 'comp.ended'];
    if (role === 'audience' && !audienceActions.includes(a.type)) return { error: 'forbidden' };
    if (role === 'output' && !outputActions.includes(a.type)) return { error: 'forbidden' };
    // Action déjà reçue par une autre voie (télécommande : liaison temps réel + secours HTTP).
    if (a.nonce) {
      this.nonces ||= new Map();
      const now = Date.now();
      for (const [k, t] of this.nonces) if (now - t > 30000) this.nonces.delete(k);
      if (this.nonces.has(a.nonce)) return { ok: true, duplicate: true };
      this.nonces.set(String(a.nonce).slice(0, 40), now);
    }
    if (a.type?.startsWith('comp.')) return compDispatch(this, a);
    // Caméra PTZ : commande directe, rien n'est enregistré (sauf les réglages du clip).
    if (a.type === 'ptz') {
      const cue = this.cue(a.cueId);
      if (!cue) return { error: 'clip introuvable' };
      if (!this.ptz) return { error: 'pilotage PTZ indisponible' };
      try { return this.ptz.command(cue, a); } catch (e) { return { error: e.message }; }
    }

    switch (a.type) {
      // conducteur
      case 'cue.add': {
        if (!CUE_TYPES.includes(a.cue?.type)) return { error: 'type inconnu' };
        const cue = { id: uid('cue_'), name: '', notes: '', ...a.cue };
        if ((cue.type === 'video' || cue.type === 'audio') && !cue.loopMode) {
          cue.loopMode = s.settings.defaultLoopMode || 'loop';
          if (s.settings.defaultAutoplay === false && cue.autoplay == null) cue.autoplay = false;
        }
        if (cue.type === 'web' && cue.url) cue.url = normalizeUrl(cue.url);
        if (cue.type === 'scene') { cue.layers = sanitizeLayers(cue.layers, s.cues, cue.id); cue.background ||= '#000000'; }
        if (!cue.name) cue.name = defaultName(cue, this.mediaOf(cue));
        const at = a.index ?? s.cues.length;
        s.cues.splice(at, 0, cue);
        if (!s.live.preview) s.live.preview = { cueId: cue.id, slide: 1 };
        this.emit();
        return { ok: true, id: cue.id };
      }
      case 'cue.update': {
        const cue = this.cue(a.id);
        if (!cue) return { error: 'cue introuvable' };
        const { id, type, ...patch } = a.patch || {};
        if (patch.layers) patch.layers = sanitizeLayers(patch.layers, s.cues, cue.id);
        if (typeof patch.url === 'string') patch.url = normalizeUrl(patch.url);
        if (patch.gainDb != null) patch.gainDb = Math.max(-60, Math.min(12, +patch.gainDb || 0));
        if (patch.ptz) patch.ptz = sanitizePtz({ ...cue.ptz, ...patch.ptz });
        if (patch.crop) patch.crop = cleanCrop({ ...cue.crop, ...patch.crop });
        if (patch.frame) patch.frame = cleanFrame({ ...cue.frame, ...patch.frame });
        if (patch.effects) patch.effects = sanitizeEffects(patch.effects);
        if (patch.speed != null) {
          // Changement de vitesse en cours de lecture : on garde la position du clip
          // (temps de lecture recalé), la vidéo accélère ou ralentit sans sauter.
          const ns = Math.max(0.1, Math.min(4, +patch.speed || 1)), os = Math.max(0.1, Math.min(4, +cue.speed || 1));
          patch.speed = ns;
          const now = Date.now();
          const own = Object.entries(s.live.comp?.pb || {}).filter(([lid]) => s.live.comp.active?.[lid] === cue.id).map(([, p]) => p);
          for (const p of new Set([...own, ...(s.live.playback?.cueId === cue.id ? [s.live.playback] : [])])) {
            if (ns === os) continue;
            if (p.playing) p.startedAt = now - ((now - p.startedAt) * os) / ns;
            else p.offset = ((+p.offset || 0) * os) / ns;
          }
        }
        Object.assign(cue, patch);
        break;
      }
      case 'cue.remove': {
        s.cues = s.cues.filter((c) => c.id !== a.id);
        for (const c of s.cues) if (c.layers) c.layers = c.layers.filter((l) => l.cueId !== a.id);
        s.live.overlayScenes = s.live.overlayScenes.filter((id) => id !== a.id);
        for (const l of s.comp.layers) l.clips = l.clips.map((c) => (c === a.id ? null : c));
        for (const [lid, cid] of Object.entries(s.live.comp.active)) if (cid === a.id) delete s.live.comp.active[lid];
        if (s.live.program?.cueId === a.id) this.setProgram(null);
        if (s.live.preview?.cueId === a.id) s.live.preview = null;
        break;
      }
      case 'cue.move': {
        const from = s.cues.findIndex((c) => c.id === a.id);
        if (from < 0) return { error: 'cue introuvable' };
        const [c] = s.cues.splice(from, 1);
        s.cues.splice(Math.max(0, Math.min(a.index, s.cues.length)), 0, c);
        break;
      }
      case 'cue.duplicate': {
        const i = s.cues.findIndex((c) => c.id === a.id);
        if (i < 0) return { error: 'cue introuvable' };
        s.cues.splice(i + 1, 0, { ...structuredClone(s.cues[i]), id: uid('cue_'), name: s.cues[i].name + ' (copie)' });
        break;
      }

      // diffusion
      case 'preview.set':
        s.live.preview = a.cueId ? { cueId: a.cueId, slide: clampSlide(this, a.cueId, a.slide) } : null;
        break;
      case 'take': {
        if (!s.live.preview) return { error: 'preview vide' };
        this.setProgram({ ...s.live.preview });
        break;
      }
      case 'program.set':
        this.setProgram(a.cueId ? { cueId: a.cueId, slide: clampSlide(this, a.cueId, a.slide) } : null);
        break;
      case 'program.clear':
        this.setProgram(null);
        break;
      case 'next':
      case 'prev': {
        // Anti-rebond : certaines télécommandes envoient 2 événements par appui.
        const now = Date.now();
        if (this._lastNav && now - this._lastNav < (s.settings.clickerDebounceMs ?? 120)) return { ok: true };
        this._lastNav = now;
        if (s.live.blackout) { s.live.blackout = false; break; }
        // Composition : diapo de la présentation active, sinon colonne suivante.
        if (compStep(this, a.type === 'next' ? 1 : -1)) break;
        // PowerPoint natif : c'est PowerPoint qui avance (animations, builds, transitions).
        const nat = this.nativeTarget(this.cue(s.live.program?.cueId));
        if (nat) { this.native.step(nat, a.type === 'next' ? 1 : -1); return { ok: true }; }
        const pos = this.stepFrom(s.live.program, a.type === 'next' ? 1 : -1);
        if (pos) this.setProgram(pos);
        break;
      }
      case 'slide.goto': {
        if (!s.live.program) return { error: 'rien au programme' };
        s.live.program = { ...s.live.program, slide: clampSlide(this, s.live.program.cueId, a.slide) };
        s.live.slideAt = Date.now() + 150;
        const nat = this.nativeTarget(this.cue(s.live.program.cueId));
        if (nat) this.native.goto(nat, s.live.program.slide);
        break;
      }
      case 'native.status': {
        // Retour du pilote PowerPoint (app desktop) : position réelle du diaporama.
        if (role !== 'system') return { error: 'forbidden' };
        const cue = this.cue(a.cueId);
        s.live.native = { cueId: a.cueId, sourceId: a.sourceId ?? (s.live.native?.cueId === a.cueId ? s.live.native.sourceId : null),
          slide: a.slide || 1, click: a.click ?? 0, clicks: a.clicks ?? 0, total: a.total || 0, error: a.error || null };
        const lc = s.live.comp;
        if (cue && lc.deck === a.cueId) {
          if (a.slide) { lc.slides[a.cueId] = a.slide; lc.slideAt[a.cueId] = Date.now() + 150; }
          if (a.ended && s.comp.clickerColumns) {
            // Fin du diaporama : colonne suivante.
            const deck = lc.deck; lc.deck = null;
            if (!compStep(this, 1)) lc.deck = deck;
          }
          break;
        }
        const p = s.live.program;
        const progCue = this.cue(p?.cueId);
        if (!cue || this.nativeTarget(progCue)?.id !== a.cueId) break;
        if (a.ended) { const nx = this.stepFrom({ cueId: progCue.id, slide: this.slideCount(progCue) }, 1); if (nx) this.setProgram(nx); }
        else if (a.begin) { const pv = this.stepFrom({ cueId: progCue.id, slide: 1 }, -1); if (pv) this.setProgram(pv); }
        else if (a.slide && a.slide !== p.slide) { s.live.program = { ...p, slide: a.slide }; s.live.slideAt = Date.now() + 150; }
        break;
      }
      case 'blackout.toggle':
        s.live.blackout = a.value ?? !s.live.blackout;
        break;
      case 'logo.toggle':
        s.live.logo = a.value ?? !s.live.logo;
        break;
      case 'overlay.scene': {
        const cue = this.cue(a.cueId);
        if (!cue || cue.type !== 'scene') return { error: 'scène introuvable' };
        const on = a.value ?? !s.live.overlayScenes.includes(cue.id);
        s.live.overlayScenes = s.live.overlayScenes.filter((id) => id !== cue.id);
        if (on) s.live.overlayScenes.push(cue.id);
        break;
      }
      case 'overlay.set':
        this.setOverlay(a.overlay && a.overlay.text ? { text: String(a.overlay.text), sub: String(a.overlay.sub || '') } : null);
        break;
      // Bandeaux préparés (liste d'intervenants)
      case 'lt.add': {
        const items = (Array.isArray(a.items) ? a.items : [a.item || {}]).map(cleanLt).filter(Boolean);
        if (a.replace) s.lowerThirds = [];
        const at = Number.isInteger(a.index) ? Math.max(0, Math.min(s.lowerThirds.length, a.index)) : s.lowerThirds.length;
        s.lowerThirds.splice(at, 0, ...items);
        this.emit();
        return { ok: true, ids: items.map((x) => x.id) };
      }
      case 'lt.update': {
        const it = s.lowerThirds.find((x) => x.id === a.id);
        if (!it) return { error: 'bandeau introuvable' };
        const c = cleanLt({ ...it, ...(a.patch || {}), id: it.id }, true);
        Object.assign(it, c);
        if (s.live.overlay?.id === it.id) this.setOverlay(ltOverlay(it), true);
        break;
      }
      case 'lt.remove':
        s.lowerThirds = s.lowerThirds.filter((x) => x.id !== a.id);
        break;
      case 'lt.move': {
        const i = s.lowerThirds.findIndex((x) => x.id === a.id);
        if (i < 0) return { error: 'bandeau introuvable' };
        const [it] = s.lowerThirds.splice(i, 1);
        s.lowerThirds.splice(Math.max(0, Math.min(s.lowerThirds.length, a.to)), 0, it);
        break;
      }
      case 'lt.show': {
        const list = s.lowerThirds;
        if (!list.length) return { error: 'aucun bandeau préparé' };
        const cur = list.findIndex((x) => x.id === (s.live.overlay?.id || s.live.lastLt));
        let i = a.id ? list.findIndex((x) => x.id === a.id) : Number.isInteger(a.index) ? a.index : a.step ? cur + a.step : cur;
        if (a.step && cur < 0) i = a.step > 0 ? 0 : list.length - 1;
        if (i < 0 || i >= list.length) return { error: 'fin de la liste des bandeaux' };
        if (a.toggle && s.live.overlay?.id === list[i].id) this.setOverlay(null);
        else this.setOverlay(ltOverlay(list[i]));
        break;
      }
        break;

      // lecture vidéo/audio (synchronisée sur l'horloge serveur)
      case 'video.play': {
        const p = s.live.playback;
        if (!p || p.playing) break;
        p.playing = true;
        p.startedAt = Date.now() + 100 - p.offset * 1000;
        break;
      }
      case 'video.pause': {
        const p = s.live.playback;
        if (!p || !p.playing) break;
        p.offset = (Date.now() - p.startedAt) / 1000;
        p.playing = false;
        break;
      }
      case 'video.seek': {
        const p = s.live.playback;
        if (!p) break;
        p.offset = Math.max(0, a.time || 0);
        if (p.playing) p.startedAt = Date.now() + 100 - p.offset * 1000;
        break;
      }
      case 'video.ended': {
        const p = s.live.playback;
        if (!p || p.cueId !== a.cueId) return { ok: true };
        const key = p.cueId + ':' + p.startedAt;
        if (this.endedSeen.has(key)) return { ok: true };
        this.endedSeen.add(key);
        const cue = this.cue(p.cueId);
        if (cue?.loop) return { ok: true };
        if (cue?.autoNext) {
          const pos = this.stepFrom(s.live.program, 1);
          if (pos) { this.setProgram(pos); break; }
        }
        p.playing = false;
        p.offset = a.duration || 0;
        break;
      }

      // sorties vidéo
      case 'output.add':
        s.outputs.push({ id: uid('out_'), name: a.name || 'Nouvelle sortie', source: 'program', audio: false });
        break;
      case 'output.update': {
        const o = s.outputs.find((x) => x.id === a.id);
        if (!o) return { error: 'sortie introuvable' };
        const { id, ...patch } = a.patch || {};
        if (patch.source && !SOURCES.includes(patch.source) && !/^(cue|layer):/.test(patch.source)) return { error: 'source invalide' };
        if (patch.zones) patch.zones = sanitizeZones(patch.zones);
        Object.assign(o, patch);
        break;
      }
      case 'output.report': {
        // Résolution réelle de l'écran, utile à l'éditeur de mapping.
        const o = s.outputs.find((x) => x.id === a.id);
        if (!o || !(a.w > 0 && a.h > 0)) return { ok: true };
        if (o.resolution?.w === a.w && o.resolution?.h === a.h) return { ok: true };
        o.resolution = { w: Math.round(a.w), h: Math.round(a.h) };
        break;
      }
      case 'output.remove':
        s.outputs = s.outputs.filter((o) => o.id !== a.id);
        break;

      // réglages
      case 'settings.update': {
        const { guestToken, apiToken, ...p } = a.patch || {};
        if (p.masterGainDb != null) p.masterGainDb = Math.max(-60, Math.min(12, +p.masterGainDb || 0));
        if (p.masterMute != null) p.masterMute = !!p.masterMute;
        Object.assign(s.settings, p);
        break;
      }
      case 'settings.regenerate':
        // Nouveau lien invité / nouveau jeton d'API (révoque les anciens).
        if (a.key === 'guestToken') s.settings.guestToken = uid();
        if (a.key === 'apiToken') s.settings.apiToken = uid('api_');
        break;
      case 'show.rename':
        s.show.name = String(a.name || '').slice(0, 120) || s.show.name;
        break;

      // chrono + message présentateur
      case 'timer.set': {
        const t = s.timer;
        if (a.mode) t.mode = a.mode;
        if (a.duration != null) t.duration = Math.max(0, a.duration);
        t.elapsed = 0; t.running = false;
        break;
      }
      case 'timer.start': {
        const t = s.timer;
        if (!t.running) { t.running = true; t.startedAt = Date.now(); }
        break;
      }
      case 'timer.pause': {
        const t = s.timer;
        if (t.running) { t.elapsed += Date.now() - t.startedAt; t.running = false; }
        break;
      }
      case 'timer.reset':
        Object.assign(s.timer, { running: false, elapsed: 0 });
        break;
      case 'message.send':
        s.message = a.text ? { text: String(a.text).slice(0, 300), at: Date.now() } : null;
        break;

      // sondages / questionnaires
      case 'poll.create': {
        const poll = {
          id: uid('poll_'),
          question: a.poll?.question || 'Nouvelle question',
          kind: a.poll?.kind || 'choice', // choice | multi | rating | words
          options: a.poll?.options?.length ? a.poll.options : ['Oui', 'Non'],
          showResults: s.settings.voteResultsDefault !== false,
          votes: {}, // voterId -> réponse
        };
        s.polls.push(poll);
        this.emit();
        return { ok: true, id: poll.id };
      }
      case 'poll.update': {
        const p = s.polls.find((x) => x.id === a.id);
        if (!p) return { error: 'sondage introuvable' };
        const { id, votes, ...patch } = a.patch || {};
        Object.assign(p, patch);
        break;
      }
      case 'poll.remove':
        s.polls = s.polls.filter((p) => p.id !== a.id);
        if (s.activePollId === a.id) s.activePollId = null;
        break;
      case 'poll.open':
        s.activePollId = a.id || null;
        break;
      case 'poll.reset': {
        const p = s.polls.find((x) => x.id === a.id);
        if (p) p.votes = {};
        break;
      }
      case 'vote': {
        const p = s.polls.find((x) => x.id === a.pollId);
        if (!p || s.activePollId !== p.id || !a.voterId) return { error: 'vote fermé' };
        if (s.settings.voteChange === false && p.votes[String(a.voterId).slice(0, 40)] != null) return { error: 'vous avez déjà voté' };
        p.votes[String(a.voterId).slice(0, 40)] = sanitizeVote(p, a.answer);
        this.emit('votes');
        return { ok: true };
      }

      // questions du public
      case 'qa.toggle':
        s.qa.open = a.value ?? !s.qa.open;
        break;
      case 'qa.ask': {
        if (!s.qa.open) return { error: 'questions fermées' };
        const text = String(a.text || '').trim().slice(0, 280);
        if (!text) return { error: 'vide' };
        s.questions.push({ id: uid('q_'), text, author: String(a.author || '').slice(0, 40), status: 'pending', at: Date.now() });
        break;
      }
      case 'qa.update': {
        const q = s.questions.find((x) => x.id === a.id);
        if (!q) return { error: 'question introuvable' };
        if (a.status) q.status = a.status; // pending | approved | shown | done | rejected
        if (a.status === 'shown') for (const o of s.questions) if (o !== q && o.status === 'shown') o.status = 'done';
        break;
      }
      case 'qa.clear':
        s.questions = [];
        break;

      case 'media.optimize': {
        const m = s.media.find((x) => x.id === a.id);
        if (!m || m.kind !== 'video') return { error: 'vidéo introuvable' };
        if (!this.mediaTasks?.optimize) return { error: 'optimisation indisponible' };
        this.mediaTasks.optimize(m, { maxHeight: Math.max(360, Math.min(2160, +a.height || 2160)) });
        break;
      }
      // conducteur : préparation des étapes
      case 'runlist.add': {
        const step = { id: uid('st_'), name: String(a.step?.name || 'Étape').slice(0, 80), column: a.step?.column ?? null, actions: Array.isArray(a.step?.actions) ? a.step.actions.slice(0, 20) : [], notes: '', follow: false, followSec: 0 };
        const at = a.after ? s.runlist.findIndex((x) => x.id === a.after) + 1 : s.runlist.length;
        s.runlist.splice(at > 0 ? at : s.runlist.length, 0, step);
        this.emit();
        return { ok: true, id: step.id };
      }
      case 'runlist.update': {
        const st = s.runlist.find((x) => x.id === a.id);
        if (!st) return { error: 'étape introuvable' };
        const p = a.patch || {};
        if (p.name != null) st.name = String(p.name).slice(0, 80);
        if (p.notes != null) st.notes = String(p.notes).slice(0, 2000);
        if ('column' in p) st.column = p.column === '' || p.column == null ? null : Math.max(1, +p.column | 0);
        if (Array.isArray(p.actions)) st.actions = p.actions.slice(0, 20).map((c) => ({ act: String(c.act || ''), arg: c.arg != null ? String(c.arg).slice(0, 200) : undefined }));
        if (p.follow != null) st.follow = !!p.follow;
        if (p.followSec != null) st.followSec = Math.max(0, Math.min(3600, +p.followSec || 0));
        if (p.color != null) st.color = String(p.color).slice(0, 20);
        break;
      }
      case 'runlist.remove':
        s.runlist = s.runlist.filter((x) => x.id !== a.id);
        if (s.live.run) s.live.run.standby = Math.min(s.live.run.standby, s.runlist.length);
        break;
      case 'runlist.move': {
        const i = s.runlist.findIndex((x) => x.id === a.id);
        if (i < 0) return { error: 'étape introuvable' };
        const [st] = s.runlist.splice(i, 1);
        s.runlist.splice(Math.max(0, Math.min(s.runlist.length, +a.to || 0)), 0, st);
        break;
      }

      case 'media.remove': {
        s.media = s.media.filter((m) => m.id !== a.id);
        for (const c of s.cues) if (c.mediaId === a.id) c.mediaId = null;
        break;
      }

      default:
        return { error: 'action inconnue: ' + a.type };
    }
    this.emit();
    return { ok: true };
  }

  // ---------------------------------------------------------------- conducteur (GO)
  runDispatch(a) {
    const s = this.state;
    const list = s.runlist || (s.runlist = []);
    const run = (s.live.run ||= { standby: 0, last: -1, firedAt: 0, autoAt: 0 });
    const clampIdx = (i) => Math.max(0, Math.min(list.length, i | 0));
    clearTimeout(this._runTimer);
    run.autoAt = 0;
    switch (a.type) {
      case 'run.go': {
        const i = a.index != null ? clampIdx(a.index) : run.standby;
        const step = list[i];
        if (!step) { this.emit(); return { error: 'Fin du conducteur' }; }
        this.fireStep(step);
        run.last = i; run.firedAt = Date.now();
        run.standby = Math.min(list.length, i + 1);
        // Enchaînement automatique : l'étape suivante part après le délai choisi.
        if (step.follow && list[i + 1]) {
          const ms = Math.max(0, (+step.followSec || 0) * 1000);
          run.autoAt = Date.now() + ms;
          this._runTimer = setTimeout(() => this.dispatch({ type: 'run.go', index: i + 1 }), ms);
        }
        break;
      }
      case 'run.back': run.standby = clampIdx(run.standby - 1); break;
      case 'run.skip': run.standby = clampIdx(run.standby + 1); break;
      case 'run.standby': run.standby = clampIdx(a.index); break;
      case 'run.reset': run.standby = 0; run.last = -1; break;
      default: return { error: 'action inconnue: ' + a.type };
    }
    this.emit();
    return { ok: true };
  }

  fireStep(step) {
    if (step.column != null && step.column !== '') this.dispatch({ type: 'comp.column.trigger', col: (+step.column || 1) - 1 });
    for (const c of step.actions || []) {
      const act = toAction(this.state, c);
      if (act) try { this.dispatch(act); } catch {}
    }
  }

  // Vue réduite et anonymisée pour le public (pas de conducteur, pas de notes).
  publicState() {
    const s = this.state;
    const poll = s.polls.find((p) => p.id === s.activePollId);
    return {
      show: s.show,
      accent: s.settings.accent,
      language: s.settings.language || 'fr',
      brand: brandOf(s, 'brandOnVote'),
      qaOpen: s.qa.open,
      poll: poll ? { id: poll.id, question: poll.question, kind: poll.kind, options: poll.options,
        results: poll.showResults ? pollResults(poll) : null } : null,
    };
  }
}

// Logo et nom de l'entreprise (personnalisation), si affichés à cet endroit.
export function brandOf(s, where) {
  if (s.settings[where] === false) return null;
  const m = s.media.find((x) => x.id === s.settings.companyLogoMediaId);
  const name = s.settings.companyName || '';
  if (!m && !name) return null;
  return { name, logo: m ? '/media/' + m.file : null };
}

// Une scène ne peut pas contenir de scène (évite les boucles infinies de rendu).
function sanitizeLayers(layers, cues, selfId) {
  const num = (v, d, min = -1, max = 2) => (Number.isFinite(+v) ? Math.max(min, Math.min(max, +v)) : d);
  return (Array.isArray(layers) ? layers : []).slice(0, 32).filter((l) => {
    const c = cues.find((x) => x.id === l.cueId);
    return !l.cueId || (c && c.type !== 'scene' && c.id !== selfId);
  }).map((l) => ({
    id: String(l.id || uid('ly_')),
    name: String(l.name || '').slice(0, 60),
    cueId: l.cueId || null,
    x: num(l.x, 0), y: num(l.y, 0), w: num(l.w, 1, 0.01, 3), h: num(l.h, 1, 0.01, 3),
    opacity: num(l.opacity, 1, 0, 1),
    fit: ['contain', 'cover', 'fill'].includes(l.fit) ? l.fit : 'contain',
    // Rognage en % comme sur les clips (anciennes scènes : fractions 0 à 0,9, converties).
    crop: cleanCrop(l.cropV === 2 ? l.crop : Object.fromEntries(['l', 't', 'r', 'b'].map((k) => [k, Math.min(49, (+l.crop?.[k] || 0) * 100)]))),
    cropV: 2,
    frame: cleanFrame(l.frame),
    effects: sanitizeEffects(l.effects),
    radius: num(l.radius, 0, 0, 0.5),
    visible: l.visible !== false,
    main: !!l.main,
    slide: Math.max(1, Math.round(+l.slide || 1)),
  }));
}

const ZONE_SOURCES = ['', 'program', 'clean', 'preview', 'aux'];
const zoneSourceOk = (v) => ZONE_SOURCES.includes(v) || /^(cue|layer):/.test(String(v || ''));
// Grille de déformation : décalage de chaque point par rapport à la grille régulière.
function sanitizeMesh(m) {
  if (!m || !m.cols || !m.rows) return null;
  const cols = Math.max(1, Math.min(8, m.cols | 0)), rows = Math.max(1, Math.min(8, m.rows | 0));
  const n = (cols + 1) * (rows + 1);
  const pts = Array.from({ length: n }, (_, i) => {
    const p = m.points?.[i] || [0, 0];
    return [Math.max(-1, Math.min(1, +p[0] || 0)), Math.max(-1, Math.min(1, +p[1] || 0))];
  });
  return { cols, rows, points: pts };
}
// Masques : polygones dans le repère de la zone (0 à 1), à masquer ou à garder.
function sanitizeMasks(list) {
  return (Array.isArray(list) ? list : []).slice(0, 16).map((m) => ({
    id: String(m.id || uid('mk_')),
    points: (Array.isArray(m.points) ? m.points : []).slice(0, 64).map((p) => [Math.max(-1, Math.min(2, +p[0] || 0)), Math.max(-1, Math.min(2, +p[1] || 0))]),
    invert: !!m.invert,
    feather: Math.max(0, Math.min(20, +m.feather || 0)),
  })).filter((m) => m.points.length >= 3);
}
function sanitizePtz(p = {}) {
  const host = String(p.host || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[/:].*$/, '').slice(0, 64);
  return {
    enabled: p.enabled !== false,
    via: ['ndi', 'visca'].includes(p.via) ? p.via : undefined,
    host, port: Math.max(0, Math.min(65535, parseInt(p.port, 10) || 0)) || '',
    protocol: ['sony', 'udp', 'tcp'].includes(p.protocol) ? p.protocol : 'sony',
    speed: Math.max(0.05, Math.min(1, +p.speed || 0.5)),
    invertPan: !!p.invertPan, invertTilt: !!p.invertTilt,
    presets: (Array.isArray(p.presets) ? p.presets : []).slice(0, 16).map((x) => String(x || '').slice(0, 24)),
  };
}

function sanitizeZones(zones) {
  const num = (v, d, min, max) => (Number.isFinite(+v) ? Math.max(min, Math.min(max, +v)) : d);
  const def = [[0, 0], [1, 0], [1, 1], [0, 1]];
  return (Array.isArray(zones) ? zones : []).slice(0, 16).map((z, i) => ({
    id: String(z.id || uid('zn_')),
    name: String(z.name || `Zone ${i + 1}`).slice(0, 40),
    source: zoneSourceOk(z.source) ? z.source || '' : '',
    corners: def.map((d, k) => [num(z.corners?.[k]?.[0], d[0], -2, 3), num(z.corners?.[k]?.[1], d[1], -2, 3)]),
    crop: { x: num(z.crop?.x, 0, 0, 0.99), y: num(z.crop?.y, 0, 0, 0.99), w: num(z.crop?.w, 1, 0.01, 1), h: num(z.crop?.h, 1, 0.01, 1) },
    blend: { l: num(z.blend?.l, 0, 0, 0.5), r: num(z.blend?.r, 0, 0, 0.5), t: num(z.blend?.t, 0, 0, 0.5), b: num(z.blend?.b, 0, 0, 0.5) },
    gamma: num(z.gamma, 2.2, 1, 3),
    mesh: sanitizeMesh(z.mesh),
    masks: sanitizeMasks(z.masks),
    lock: !!z.lock,
    opacity: num(z.opacity, 1, 0, 1),
    visible: z.visible !== false,
  }));
}

export function mainLayer(scene, cues) {
  const layers = scene.layers || [];
  return layers.find((l) => l.main) || layers.find((l) => cues.find((c) => c.id === l.cueId)?.type === 'slides') || null;
}

function clampSlide(store, cueId, slide) {
  const n = store.slideCount(store.cue(cueId));
  return Math.max(1, Math.min(n, slide || 1));
}

function defaultName(cue, media) {
  if (media) return media.name.replace(/\.[^.]+$/, '');
  return { web: 'Page web / visio', camera: 'Caméra / capture', poll: 'Sondage', qa: 'Questions du public',
    title: 'Titre', black: 'Noir', color: 'Couleur', qr: 'QR code', window: 'Fenêtre', guest: 'Invité', scene: 'Scène', ndi: 'Source NDI', slides: 'Présentation', video: 'Vidéo', image: 'Image', audio: 'Audio' }[cue.type];
}

function sanitizeVote(poll, answer) {
  if (poll.kind === 'multi') return [].concat(answer).map(Number).filter((n) => n >= 0 && n < poll.options.length).slice(0, poll.options.length);
  if (poll.kind === 'rating') return Math.max(1, Math.min(5, Number(answer) || 1));
  if (poll.kind === 'words') return String(answer || '').trim().toLowerCase().slice(0, 30);
  const n = Number(answer);
  return n >= 0 && n < poll.options.length ? n : 0;
}

export function pollResults(poll) {
  const votes = Object.values(poll.votes || {});
  const total = votes.length;
  if (poll.kind === 'rating') {
    const counts = [0, 0, 0, 0, 0];
    for (const v of votes) counts[v - 1]++;
    const avg = total ? votes.reduce((a, b) => a + b, 0) / total : 0;
    return { total, counts, avg };
  }
  if (poll.kind === 'words') {
    const map = {};
    for (const v of votes) if (v) map[v] = (map[v] || 0) + 1;
    const words = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 40);
    return { total, words };
  }
  const counts = poll.options.map(() => 0);
  for (const v of votes) for (const i of [].concat(v)) if (counts[i] != null) counts[i]++;
  return { total, counts };
}
