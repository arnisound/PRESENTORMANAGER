// Rendu de la composition : les calques actifs sont empilés (calque 1 en bas)
// et mélangés en temps réel — opacité, mode de fusion, transformation, effets,
// masque. Chaque calque garde le rendu "sans coupure" (préparation puis fondu).
import { deckOf, origSlide, slideLabel } from './client.js';
import { Stage, describe, effectsCss, transformCss, MASK_CSS, clipGain, masterGain, layerCropCss, animateFx, setBeatClock } from './renderer.js';

export class CompositionView {
  /**
   * opts : client, audio, monitor, reportEnded,
   *        only (id d'un calque à isoler), overlays (bandeau + habillages),
   *        outputId (sortie affichée : reçoit aussi les calques routés vers elle),
   *        aux (n'affiche QUE les calques routés vers cette sortie)
   */
  constructor(root, opts = {}) {
    this.root = root;
    this.opts = opts;
    root.classList.add('comp');
    this.layersEl = document.createElement('div');
    this.layersEl.className = 'comp-layers';
    this.black = document.createElement('div');
    this.black.className = 'comp-black';
    root.append(this.layersEl);
    this.layers = new Map(); // layerId -> { el, stage }
    if (opts.overlays) {
      const ov = document.createElement('div');
      ov.className = 'comp-overlay';
      root.append(ov);
      this.overlay = new Stage(ov, { ...opts, transparent: true, reportEnded: false });
    }
    root.append(this.black);
  }

  update(state) {
    this.state = state;
    const comp = state.comp;
    if (!comp) return;
    setBeatClock(state, this.opts.client);
    // Effets live (tempo) sur toute la composition, sous les bandeaux et habillages.
    const on = this.opts.only ? {} : state.live.fxOn || {};
    const liveFx = (state.settings?.liveFx || []).filter((e) => on[e.type]);
    if (liveFx.length) animateFx(this.layersEl, (b) => effectsCss(liveFx, b));
    else { animateFx(this.layersEl, null); this.layersEl.style.filter = ''; this.layersEl.style.transform = ''; }
    const live = state.live.comp || { active: {} };
    const solo = comp.layers.some((l) => l.solo);
    // Routage : un calque va dans la composition principale et/ou sur des sorties précises (AUX).
    const routed = (l) => (l.auxOutputs || []).includes(this.opts.outputId);
    const list = this.opts.only ? comp.layers.filter((l) => l.id === this.opts.only)
      : this.opts.aux ? comp.layers.filter(routed)
      : comp.layers.filter((l) => l.mainOut !== false || routed(l));
    for (const [id, l] of this.layers) if (!list.some((x) => x.id === id)) { l.stage.destroy(); l.el.remove(); this.layers.delete(id); }
    list.forEach((layer, i) => {
      let L = this.layers.get(layer.id);
      if (!L) {
        const el = document.createElement('div');
        el.className = 'comp-layer';
        el.dataset.layerId = layer.id;
        this.layersEl.append(el);
        const id = layer.id;
        const cur = () => this.state.comp.layers.find((x) => x.id === id) || layer;
        const lc = () => this.state.live.comp || {};
        L = {
          el,
          stage: new Stage(el, {
            ...this.opts,
            transparent: true,
            clipStyle: true,
            compLayer: id,
            // Fondu général (bandeau de la régie) : même fondu pour tous les calques.
            transitionMs: () => (this.state.settings?.fadeAll ? +this.state.settings.fadeAllMs || 0 : cur().transitionMs || 0),
            transitionSpec: () => (this.state.settings?.fadeAll ? { ...(cur().transition || {}), type: 'fade', curve: 'ease-in-out' } : cur().transition),
            volumeFor: () => clipGain(cur()) * masterGain(this.state.settings),
            playbackFor: () => lc().pb?.[id] || null,
            slideAtFor: (cueId) => lc().slideAt?.[cueId],
          }),
        };
        this.layers.set(layer.id, L);
      }
      const hidden = !this.opts.only && (layer.bypass || (solo && !layer.solo));
      const fx = effectsCss(layer.effects);
      const lcrop = layerCropCss(layer.crop);
      Object.assign(L.el.style, {
        zIndex: i + 1,
        opacity: hidden ? 0 : (layer.opacity ?? 1) * (this.opts.only ? 1 : comp.master ?? 1),
        mixBlendMode: layer.blend || 'normal',
        transform: [transformCss(layer.transform, fx.transform), lcrop.transform].filter(Boolean).join(' '),
        filter: fx.filter,
        clipPath: MASK_CSS[layer.mask] || '',
        maskImage: lcrop.mask, webkitMaskImage: lcrop.mask,
        maskComposite: lcrop.mask ? 'intersect' : '', webkitMaskComposite: lcrop.mask ? 'source-in' : '',
      });
      const lfx = layer.effects, ltr = layer.transform;
      animateFx(L.el, fx.animated ? (b) => { const f = effectsCss(lfx, b); return { filter: f.filter, transform: [transformCss(ltr, f.transform), lcrop.transform].filter(Boolean).join(' ') }; } : null);
      const cueId = live.active?.[layer.id];
      const desc = cueId ? describe(state, { cueId, slide: live.slides?.[cueId] || 1 }) : { key: 'none', type: 'black' };
      L.stage.update(state, desc);
    });
    // L'ordre DOM suit l'ordre des calques (le mode de fusion dépend de ce qui est dessous).
    // Ne déplace les éléments que si l'ordre a changé : déplacer une page web ou une
    // visio intégrée dans le document la recharge.
    const want = list.map((l) => this.layers.get(l.id).el);
    const have = [...this.layersEl.children];
    if (want.some((el, i) => have[i] !== el)) want.forEach((el, i) => { if (this.layersEl.children[i] !== el) this.layersEl.insertBefore(el, this.layersEl.children[i] || null); });
    if (this.overlay) this.overlay.update(state, { key: 'none', type: 'black' }, state.live.overlay, state.live.blackout ? null : state.live.overlayScenes);
    const st = state.settings || {};
    const bms = st.fadeAll ? Math.max(0, +st.fadeAllMs || 0) : 350;
    if (this.black.dataset.ms !== String(bms)) { this.black.dataset.ms = bms; this.black.style.transitionDuration = bms + 'ms'; }
    this.black.classList.toggle('on', !!state.live.blackout && !this.opts.only);
  }

  destroy() { for (const l of this.layers.values()) l.stage.destroy(); this.overlay?.destroy(); }
}

// Présentation pilotée par la télécommande : diapo en cours, suivante, notes.
export function deckInfo(state) {
  const lc = state?.live?.comp;
  if (!lc?.deck || !Object.values(lc.active || {}).includes(lc.deck)) return null;
  const cue = state.cues.find((c) => c.id === lc.deck);
  if (!cue) return null;
  const media = cue.mediaId ? state.media.find((m) => m.id === cue.mediaId) : null;
  const slide = lc.slides?.[cue.id] || 1;
  const dk = deckOf(media, cue);
  const pages = dk.pages;
  const notes = [cue.notes, media?.notes?.[origSlide(dk, slide) - 1]].filter(Boolean).join('\n\n');
  return { cue, slide, pages, next: slide < pages ? slide + 1 : null, notes, label: slideLabel(dk, slide), nextLabel: slide < pages ? slideLabel(dk, slide + 1) : '', dk };
}
