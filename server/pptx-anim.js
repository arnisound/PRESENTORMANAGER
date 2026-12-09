// Animations PowerPoint sans PowerPoint.
// On lit la chronologie de chaque diapo (apparitions / disparitions au clic), puis on
// fabrique une copie du .pptx où chaque clic devient une page : la diapo à l'étape 0,
// puis après le 1er clic, etc. Une fois convertie en PDF (LibreOffice, PowerPoint ou
// Keynote), le moteur rejoue l'effet (fondu, entrée, balayage, zoom…) sur la zone de
// l'objet qui apparaît, sans recharger la diapo ni ses vidéos.
import path from 'node:path';
import AdmZip from 'adm-zip';

// ---------------------------------------------------------------- mini-parseur XML
// Suffisant pour la structure des .pptx : éléments, attributs et positions dans le texte.
export function parseXml(xml) {
  const root = { name: '#root', attrs: {}, children: [], start: 0, end: xml.length };
  const stack = [root];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (!m[2]) continue;
    const [all, close, name, rawAttrs, self] = m;
    if (close) {
      // Remonte jusqu'à l'élément ouvert correspondant (tolère un XML imparfait).
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) { stack[i].end = m.index + all.length; stack.length = i; break; }
      }
      continue;
    }
    const attrs = {};
    for (const a of rawAttrs.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = a[2] ?? a[3];
    const node = { name, attrs, children: [], start: m.index, end: m.index + all.length, parent: stack[stack.length - 1] };
    node.parent.children.push(node);
    if (!self) stack.push(node);
  }
  return root;
}
const kids = (n, name) => n.children.filter((c) => c.name === name);
const kid = (n, name) => n.children.find((c) => c.name === name);
function* walk(n) { for (const c of n.children) { yield c; yield* walk(c); } }
const find = (n, name) => { for (const c of walk(n)) if (c.name === name) return c; return null; };

// ---------------------------------------------------------------- effets
// presetID PowerPoint → effet rejoué. Les effets inconnus deviennent un fondu.
const EFFECTS = {
  1: 'appear', 10: 'fade', 2: 'fly', 3: 'blinds', 4: 'box', 5: 'checker', 6: 'circle', 7: 'crawl', 8: 'diamond',
  9: 'dissolve', 12: 'peek', 13: 'plus', 14: 'bars', 16: 'split', 17: 'stretch', 18: 'strips', 21: 'wheel', 22: 'wipe',
  23: 'zoom', 24: 'fade', 25: 'fade', 26: 'zoom', 31: 'zoom', 37: 'fly', 42: 'fly', 47: 'fly', 49: 'zoom', 53: 'zoom', 55: 'zoom',
};
// Les effets proches sont rejoués avec la même animation.
const PLAY = { appear: 'appear', fade: 'fade', dissolve: 'fade', fly: 'fly', crawl: 'fly', peek: 'peek', wipe: 'wipe', bars: 'wipe', strips: 'wipe', blinds: 'wipe', checker: 'wipe',
  split: 'split', box: 'circle', circle: 'circle', diamond: 'circle', plus: 'circle', wheel: 'circle', zoom: 'zoom', stretch: 'zoom' };
// presetSubtype : direction d'arrivée (1 haut, 2 droite, 4 bas, 8 gauche, combinaisons pour les diagonales).
function direction(sub) {
  sub = +sub || 0;
  if (sub & 8) return 'left';
  if (sub & 2) return 'right';
  if (sub & 1) return 'top';
  if (sub & 4) return 'bottom';
  return sub === 16 || sub === 32 ? 'center' : 'bottom';
}

// Transition entre diapositives (p:transition) → transition du moteur.
export function slideTransition(xml) {
  const t = /<p:transition\b([^>]*?)(\/>|>([\s\S]*?)<\/p:transition>)/.exec(xml);
  if (!t) return null;
  const attrs = t[1], body = t[3] || '';
  const dur = /p14:dur="(\d+)"/.exec(attrs)?.[1] || /\bdur="(\d+)"/.exec(attrs)?.[1];
  const spd = /\bspd="(\w+)"/.exec(attrs)?.[1];
  const ms = dur ? +dur : spd === 'slow' ? 1000 : spd === 'fast' ? 500 : 750;
  const el = /<(?:p|p14|p15):(\w+)\b([^>]*)/.exec(body);
  if (!el) return null;
  const [, kind, ea] = el;
  const dir = /\bdir="(\w+)"/.exec(ea)?.[1];
  const slideDir = { l: 'slide-left', r: 'slide-right', u: 'slide-up', d: 'slide-down' };
  let type = 'fade';
  if (kind === 'cut') type = 'cut';
  else if (kind === 'fade') type = /thruBlk="1"/.test(ea) ? 'dip' : 'fade';
  else if (['push', 'cover', 'pull', 'reveal', 'pan', 'conveyor', 'ferris', 'gallery'].includes(kind)) type = slideDir[dir] || 'slide-left';
  else if (['wipe', 'split', 'strips', 'blinds', 'checker', 'comb', 'randomBar', 'flash', 'shape', 'wheel', 'wedge', 'circle', 'diamond', 'plus'].includes(kind)) type = 'wipe';
  else if (['zoom', 'flythrough', 'warp', 'newsflash', 'vortex', 'ripple', 'glitter', 'honeycomb', 'shred', 'switch', 'flip', 'cube', 'doors', 'box', 'window', 'orbit', 'gallery', 'prism'].includes(kind)) type = 'zoom';
  return { type, ms: Math.max(0, Math.min(5000, ms)) };
}

// Chronologie principale : liste des groupes de clic avec leurs effets.
export function slideTimeline(xml) {
  const tree = parseXml(xml);
  const timing = find(tree, 'p:timing');
  const groups = [];
  if (!timing) return groups;
  let main = null;
  for (const n of walk(timing)) if (n.name === 'p:cTn' && n.attrs.nodeType === 'mainSeq') { main = n; break; }
  if (!main) return groups;
  const list = kid(main, 'p:childTnLst');
  if (!list) return groups;
  for (const gpar of kids(list, 'p:par')) {
    const gctn = kid(gpar, 'p:cTn');
    if (!gctn) continue;
    const conds = find(gctn, 'p:stCondLst');
    const auto = !!conds && conds.children.some((c) => c.attrs.evt === 'onBegin' || (c.attrs.delay && c.attrs.delay !== 'indefinite'));
    const effects = [];
    for (const n of walk(gctn)) {
      if (n.name !== 'p:cTn' || !n.attrs.presetClass) continue;
      const cls = n.attrs.presetClass;
      if (cls !== 'entr' && cls !== 'exit') continue; // emphases et trajectoires : image finale inchangée
      const tgt = find(n, 'p:spTgt');
      if (!tgt?.attrs.spid) continue;
      const pRg = find(tgt, 'p:pRg');
      // Début : décalage du sous-groupe (enchaînement « après ») + délai propre.
      const sub = n.parent?.parent?.parent; // p:par > p:cTn (sous-groupe)
      const subDelay = +(sub && sub.name === 'p:cTn' ? find(sub, 'p:cond')?.attrs.delay : 0) || 0;
      const ownDelay = +(find(kid(n, 'p:stCondLst') || { children: [] }, 'p:cond')?.attrs.delay) || 0;
      let dur = 0;
      for (const c of walk(n)) if (c.name === 'p:cTn' && /^\d+$/.test(c.attrs.dur || '')) dur = Math.max(dur, +c.attrs.dur);
      const name = EFFECTS[+n.attrs.presetID] || 'fade';
      effects.push({
        spid: tgt.attrs.spid,
        para: pRg ? [+pRg.attrs.st, +pRg.attrs.end] : null,
        cls: cls === 'entr' ? 'in' : 'out',
        fx: PLAY[name] || 'fade',
        dir: direction(n.attrs.presetSubtype),
        ms: name === 'appear' ? 0 : Math.min(dur || 500, 10000),
        delay: Math.min(subDelay + ownDelay, 30000),
      });
    }
    if (!effects.length) continue;
    groups.push({ auto: auto && !groups.length, effects });
  }
  return groups;
}

// Formes de la diapo : position (fraction de la diapo) et emplacement dans le XML.
function shapesOf(tree, cx, cy) {
  const map = {};
  const spTree = find(tree, 'p:spTree');
  if (!spTree) return map;
  const SHAPES = new Set(['p:sp', 'p:pic', 'p:grpSp', 'p:graphicFrame', 'p:cxnSp', 'mc:AlternateContent']);
  const visit = (node, top) => {
    for (const c of node.children) {
      if (!SHAPES.has(c.name)) continue;
      const pr = find(c, 'p:cNvPr');
      const xf = find(c, 'a:xfrm') || find(c, 'p:xfrm');
      const off = xf && kid(xf, 'a:off'), ext = xf && kid(xf, 'a:ext');
      const box = off && ext ? { x: +off.attrs.x / cx, y: +off.attrs.y / cy, w: +ext.attrs.cx / cx, h: +ext.attrs.cy / cy } : null;
      if (pr?.attrs.id) map[pr.attrs.id] = { node: c, box: box || (top && map[top]?.box) || null, top: top || pr.attrs.id };
      if (c.name === 'p:grpSp') visit(c, top || pr?.attrs.id);
      if (c.name === 'mc:AlternateContent') for (const n of walk(c)) if (SHAPES.has(n.name) && n !== c) { const p2 = find(n, 'p:cNvPr'); if (p2?.attrs.id && !map[p2.attrs.id]) map[p2.attrs.id] = { node: c, box: map[pr?.attrs.id]?.box || box, top: top || p2.attrs.id }; }
    }
  };
  visit(spTree, null);
  return map;
}

// Retire ou rend invisibles des éléments du XML (modifications appliquées de la fin vers le début).
function applyEdits(xml, edits) {
  edits.sort((a, b) => b.start - a.start);
  let out = xml, last = Infinity;
  for (const e of edits) {
    if (e.end > last) continue; // chevauchement (forme déjà retirée)
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    last = e.start;
  }
  return out;
}

// Paragraphes cachés : texte transparent et puce retirée (la mise en page ne bouge pas).
function hideParagraphs(xml, shapeNode, [st, end]) {
  const edits = [];
  const body = find(shapeNode, 'p:txBody');
  if (!body) return edits;
  kids(body, 'a:p').forEach((p, i) => {
    if (i < st || i > end) return;
    const inv = '<a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr></a:solidFill>';
    for (const r of walk(p)) {
      if (r.name !== 'a:rPr' && r.name !== 'a:endParaRPr') continue;
      const tag = xml.slice(r.start, r.end);
      const selfClose = tag.endsWith('/>');
      const head = selfClose ? tag.slice(0, -2).replace(/\s+$/, '') + '>' : tag.slice(0, tag.indexOf('>') + 1);
      const rest = selfClose ? '' : tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('<'));
      edits.push({ start: r.start, end: r.end, text: head + inv + rest.replace(/<a:(solidFill|gradFill|noFill)\b[\s\S]*?(<\/a:\1>|\/>)/g, '') + `</${r.name}>` });
    }
    // Paragraphe sans propriétés de texte : on ajoute la transparence aux runs.
    for (const r of kids(p, 'a:r')) if (!kid(r, 'a:rPr')) {
      const at = r.start + xml.slice(r.start, r.end).indexOf('>') + 1;
      edits.push({ start: at, end: at, text: '<a:rPr>' + inv + '</a:rPr>' });
    }
    const ppr = kid(p, 'a:pPr');
    if (ppr) {
      const tag = xml.slice(ppr.start, ppr.end);
      if (tag.endsWith('/>')) edits.push({ start: ppr.start, end: ppr.end, text: tag.slice(0, -2).replace(/\s+$/, '') + '><a:buNone/></a:pPr>' });
      else {
        const at = ppr.start + tag.indexOf('>') + 1;
        const cleaned = tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('<')).replace(/<a:bu(Char|AutoNum|Blip|None)\b[\s\S]*?(<\/a:bu\1>|\/>)/g, '');
        edits.push({ start: at, end: ppr.end - '</a:pPr>'.length, text: '<a:buNone/>' + cleaned });
      }
    } else {
      const at = p.start + xml.slice(p.start, p.end).indexOf('>') + 1;
      edits.push({ start: at, end: at, text: '<a:pPr><a:buNone/></a:pPr>' });
    }
  });
  return edits;
}

// Visibilité de chaque forme (ou paragraphe) à l'étape k : true = visible.
function visibleAt(groups, k) {
  // Dernier effet connu pour chaque cible avant ou à l'étape k (k = nombre de clics faits).
  const state = new Map(); // clé → 'in' | 'out'
  const first = new Map(); // clé → premier effet (définit l'état initial)
  const key = (e) => e.spid + (e.para ? `:${e.para[0]}-${e.para[1]}` : '');
  groups.forEach((g, gi) => {
    for (const e of g.effects) {
      const kk = key(e);
      if (!first.has(kk)) first.set(kk, e);
      const step = g.auto ? 0 : groups.slice(0, gi + 1).filter((x) => !x.auto).length;
      if (step <= k) state.set(kk, e.cls);
    }
  });
  const hidden = [];
  for (const [kk, e] of first) {
    const st = state.get(kk) || (e.cls === 'in' ? 'out' : 'in');
    if (st === 'out') hidden.push(e);
  }
  return hidden;
}

// Variante d'une diapo à l'étape k : formes non encore apparues (ou déjà sorties) retirées.
function slideAtStep(xml, tree, shapes, groups, k) {
  const edits = [];
  for (const e of visibleAt(groups, k)) {
    const sh = shapes[e.spid];
    if (!sh) continue;
    if (e.para) edits.push(...hideParagraphs(xml, sh.node, e.para));
    else edits.push({ start: sh.node.start, end: sh.node.end, text: '' });
  }
  // Pas de chronologie ni de transition dans les copies (elles ne servent qu'à l'image).
  let out = applyEdits(xml, edits);
  return out;
}

// Analyse d'un .pptx : étapes de chaque diapo visible et transitions.
export function pptxBuilds(file) {
  const zip = new AdmZip(file);
  const read = (p) => zip.getEntry(p)?.getData().toString('utf8') || '';
  const presXml = read('ppt/presentation.xml');
  const relsXml = read('ppt/_rels/presentation.xml.rels');
  const rel = {};
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1], target = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) rel[id] = path.posix.normalize(path.posix.join('ppt', target.replace(/^\//, '../')));
  }
  const size = /<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(presXml);
  const cx = size ? +size[1] : 12192000, cy = size ? +size[2] : 6858000;
  const slides = [];
  for (const m of presXml.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"[^>]*\/?>/g)) {
    const part = rel[m[1]];
    if (!part) continue;
    const xml = read(part);
    if (/<p:sld\b[^>]*\bshow="(0|false)"/.test(xml.slice(0, 2000))) continue; // diapo masquée : absente du PDF
    let groups = [];
    try { groups = slideTimeline(xml); } catch {}
    const clicks = groups.filter((g) => !g.auto).length;
    slides.push({ part, xml, groups, clicks, transition: slideTransition(xml), sldTag: m[0] });
  }
  return { zip, slides, cx, cy, presXml, relsXml, read };
}

// Fabrique le .pptx « une page par clic ». Renvoie null s'il n'y a aucune animation au clic.
export function expandPptx(file, outFile) {
  const info = pptxBuilds(file);
  const { zip, slides, cx, cy, read } = info;
  const transitions = slides.map((s) => s.transition);
  if (!slides.some((s) => s.clicks > 0)) return { file: null, builds: null, transitions };
  let presXml = info.presXml, relsXml = info.relsXml;
  let ct = read('[Content_Types].xml');
  let maxId = Math.max(256, ...[...presXml.matchAll(/<p:sldId\b[^>]*\bid="(\d+)"/g)].map((m) => +m[1]));
  let nPart = 1 + Math.max(0, ...zip.getEntries().map((e) => +(/^ppt\/slides\/slide(\d+)\.xml$/.exec(e.entryName)?.[1] || 0)));
  let nRel = 1;
  const builds = [];
  slides.forEach((s, si) => {
    const tree = parseXml(s.xml);
    const shapes = shapesOf(tree, cx, cy);
    const page = (k) => {
      const fx = [];
      if (k > 0) {
        let g = 0;
        for (const grp of s.groups) {
          if (!grp.auto) g++;
          if (g !== k || grp.auto) continue;
          for (const e of grp.effects) {
            const b = shapes[e.spid]?.box;
            fx.push({ cls: e.cls, fx: e.fx, dir: e.dir, ms: e.ms, delay: e.delay, box: b ? [+b.x.toFixed(4), +b.y.toFixed(4), +b.w.toFixed(4), +b.h.toFixed(4)] : null });
          }
        }
      }
      return { s: si + 1, k, n: s.clicks, fx };
    };
    // Étape 0 : la diapo d'origine, allégée des formes qui apparaissent plus tard.
    zip.updateFile(s.part, Buffer.from(slideAtStep(s.xml, tree, shapes, s.groups, 0), 'utf8'));
    builds.push(page(0));
    if (!s.clicks) return;
    const relPath = path.posix.join(path.posix.dirname(s.part), '_rels', path.posix.basename(s.part) + '.rels');
    // Les copies ne gardent pas le lien vers les notes (une seule diapo par page de notes).
    const relXml = read(relPath).replace(/<Relationship\b[^>]*\/notesSlide"[^>]*\/>/g, '');
    let tags = '';
    for (let k = 1; k <= s.clicks; k++) {
      const name = `slide${nPart++}.xml`;
      const part = 'ppt/slides/' + name;
      const xml = slideAtStep(s.xml, tree, shapes, s.groups, k).replace(/<p:transition\b[\s\S]*?(<\/p:transition>|\/>)/, '');
      zip.addFile(part, Buffer.from(xml, 'utf8'));
      zip.addFile('ppt/slides/_rels/' + name + '.rels', Buffer.from(relXml, 'utf8'));
      ct = ct.replace('</Types>', `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`);
      const rid = `rIdPthr${nRel++}`;
      relsXml = relsXml.replace('</Relationships>', `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/${name}"/></Relationships>`);
      tags += `<p:sldId id="${++maxId}" r:id="${rid}"/>`;
      builds.push(page(k));
    }
    presXml = presXml.replace(s.sldTag, s.sldTag + tags);
  });
  zip.updateFile('ppt/presentation.xml', Buffer.from(presXml, 'utf8'));
  zip.updateFile('ppt/_rels/presentation.xml.rels', Buffer.from(relsXml, 'utf8'));
  zip.updateFile('[Content_Types].xml', Buffer.from(ct, 'utf8'));
  zip.writeZip(outFile);
  return { file: outFile, builds, transitions };
}
