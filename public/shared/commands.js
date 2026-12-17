// Catalogue des commandes « simples » (MIDI, timecode, conducteur GO, OSC) et leur
// traduction en actions de la régie. Module pur : utilisé par la régie et le serveur.
export const EXT_ACTIONS = [
  ['next', 'Suivant (diapo / colonne)'], ['prev', 'Précédent'], ['take', 'Prendre l\'aperçu'], ['blackout', 'Écran noir (bascule)'], ['logo', 'Logo (bascule)'],
  ['clear', 'Tout vider'], ['column', 'Déclencher la colonne n°'], ['clip', 'Déclencher le clip (calque n°, colonne n°)'],
  ['layer-clear', 'Vider le calque n°'], ['layer-opacity', 'Opacité du calque n° (fader)'], ['layer-volume', 'Volume du calque n° (fader)'],
  ['master', 'Master image (fader)'], ['volume', 'Son général (fader)'], ['mute', 'Couper le son (bascule)'],
  ['lower-third', 'Bandeau (titre | sous-titre)'], ['lower-third-off', 'Retirer le bandeau'],
  ['lt-item', 'Bandeau préparé n°'], ['lt-next', 'Bandeau préparé suivant'], ['lt-prev', 'Bandeau préparé précédent'],
  ['timer-start', 'Chrono : démarrer'], ['timer-pause', 'Chrono : pause'], ['timer-reset', 'Chrono : remise à zéro'], ['message', 'Message au présentateur'],
  ['tap', 'Tempo : taper'], ['beat-sync', 'Tempo : temps 1'], ['bpm', 'Tempo : régler (BPM)'],
  ['livefx', 'Effet live (bascule) : strobe, flash, couleurs, pulse, secousse, nb, negatif'], ['livefx-off', 'Effets live : tout couper'],
];
// Noms courts des effets live (OSC, MIDI, API) → identifiants.
const LIVEFX_NAMES = { strobe: 'strobe', stroboscope: 'strobe', flash: 'flash', couleurs: 'colorCycle', colors: 'colorCycle', colorcycle: 'colorCycle',
  pulse: 'pulse', pulsation: 'pulse', secousse: 'shake', shake: 'shake', nb: 'beatBW', bw: 'beatBW', beatbw: 'beatBW', negatif: 'beatInvert', invert: 'beatInvert', beatinvert: 'beatInvert' };
const FADERS = new Set(['layer-opacity', 'layer-volume', 'master', 'volume']);
export const isFader = (act) => FADERS.has(act);
export const needsArg = (act) => ['column', 'clip', 'layer-clear', 'layer-opacity', 'layer-volume', 'message', 'lower-third', 'lt-item', 'bpm', 'livefx'].includes(act);

// Action de la régie pour une commande ; v = 0…1 pour un fader.
export function toAction(state, m, v = 1) {
  const L = state.comp.layers;
  const [a1, a2] = String(m.arg ?? '').split(/[,;\s]+/);
  // Fader réglé à une valeur fixe (conducteur, timecode) : « calque, valeur ».
  if (FADERS.has(m.act) && m.value != null) v = +m.value;
  else if (FADERS.has(m.act) && !['master', 'volume'].includes(m.act) && a2 != null && a2 !== '' && v === 1) v = +a2;
  else if (['master', 'volume'].includes(m.act) && a1 != null && a1 !== '' && v === 1) v = +a1;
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
    case 'lower-third': { const [text, sub] = String(m.arg || '').split('|').map((x) => x.trim()); return text ? { type: 'overlay.set', overlay: { text, sub: sub || '' } } : null; }
    case 'lower-third-off': return { type: 'overlay.set', overlay: null };
    case 'lt-item': return { type: 'lt.show', index: (parseInt(a1, 10) || 1) - 1 };
    case 'lt-next': return { type: 'lt.show', step: 1 };
    case 'lt-prev': return { type: 'lt.show', step: -1 };
    case 'tap': return { type: 'beat.tap' };
    case 'beat-sync': return { type: 'beat.sync' };
    case 'bpm': return +a1 ? { type: 'beat.set', bpm: +a1 } : null;
    case 'livefx': { const fx = LIVEFX_NAMES[String(a1 || '').toLowerCase()]; return fx ? { type: 'livefx.toggle', fx } : null; }
    case 'livefx-off': return { type: 'livefx.clear' };
    default: return null;
  }
}
// Fader MIDI → dB : course de console (−60 dB en bas, 0 dB aux ¾, +12 dB en haut).
export const faderDb = (v) => Math.round((v <= 0 ? -60 : v < 0.75 ? -60 + (v / 0.75) * 60 : ((v - 0.75) / 0.25) * 12) * 2) / 2;
