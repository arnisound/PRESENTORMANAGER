// Langue de l'interface. Les pages sont écrites en français ; en anglais, chaque texte
// affiché (y compris les infobulles, les champs vides et les boîtes de dialogue) est
// remplacé à la volée grâce au dictionnaire. Les contenus saisis par l'utilisateur
// (noms de clips, diapos, textes à l'écran) sont dans des zones translate="no".
import { EN, EN_PATTERNS } from '/shared/i18n-en.js';

let lang = 'fr';
let dict = null;
const ATTRS = ['title', 'placeholder', 'aria-label'];

export const currentLang = () => lang;

export function t(s) {
  if (!dict || typeof s !== 'string') return s;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  const core = m[2];
  if (!core) return s;
  let out = dict.get(core);
  if (out == null) {
    for (const [re, rep] of EN_PATTERNS) {
      if (re.test(core)) { out = core.replace(re, typeof rep === 'function' ? (...a) => rep(t, ...a) : rep); break; }
    }
  }
  return out == null ? s : m[1] + out + m[3];
}

function skip(node) {
  const el = node.nodeType === 1 ? node : node.parentElement;
  return !el || !!el.closest('[translate="no"], script, style, textarea, code');
}

function translateNode(node) {
  if (node.nodeType === 3) {
    if (skip(node)) return;
    const v = node.nodeValue;
    const n = t(v);
    if (n !== v) node.nodeValue = n;
    return;
  }
  if (node.nodeType !== 1 || node.closest('[translate="no"]')) return;
  for (const a of ATTRS) {
    const v = node.getAttribute(a);
    if (v) { const n = t(v); if (n !== v) node.setAttribute(a, n); }
  }
  const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (w.nextNode()) {
    const c = w.currentNode;
    if (c.nodeType === 1) {
      if (c.closest('[translate="no"]')) continue;
      for (const a of ATTRS) { const v = c.getAttribute(a); if (v) { const n = t(v); if (n !== v) c.setAttribute(a, n); } }
    } else translateNode(c);
  }
}

let observer = null;
// À appeler à chaque nouvel état : change la langue si le réglage a changé.
export function setLang(next) {
  next = next === 'en' ? 'en' : 'fr';
  if (next === lang) return;
  if (lang !== 'fr') { location.reload(); return; } // retour au français : on recharge la page
  lang = next;
  dict = new Map(EN);
  document.documentElement.lang = 'en';
  translateNode(document.body);
  observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') translateNode(m.target);
      else if (m.type === 'attributes') translateNode(m.target.nodeType === 1 ? m.target : m.target.parentNode);
      else for (const n of m.addedNodes) translateNode(n);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  // Boîtes de dialogue du navigateur
  for (const k of ['confirm', 'alert', 'prompt']) {
    const orig = window[k].bind(window);
    window[k] = (msg, ...rest) => orig(t(String(msg ?? '')), ...rest);
  }
}
