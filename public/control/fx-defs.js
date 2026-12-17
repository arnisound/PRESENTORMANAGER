// Effets et modèles d'encadrement, partagés par l'inspecteur et l'éditeur de scène.
export const FX = {
  brightness: { label: 'Luminosité', min: 0, max: 3, step: 0.05, def: 1.3 },
  contrast: { label: 'Contraste', min: 0, max: 3, step: 0.05, def: 1.3 },
  saturate: { label: 'Saturation', min: 0, max: 3, step: 0.05, def: 1.6 },
  hue: { label: 'Teinte', min: 0, max: 360, step: 1, def: 90 },
  blur: { label: 'Flou', min: 0, max: 40, step: 0.5, def: 6 },
  grayscale: { label: 'Noir & blanc', min: 0, max: 1, step: 0.05, def: 1 },
  sepia: { label: 'Sépia', min: 0, max: 1, step: 0.05, def: 1 },
  invert: { label: 'Négatif', min: 0, max: 1, step: 0.05, def: 1 },
  mirrorX: { label: 'Miroir horizontal' },
  mirrorY: { label: 'Miroir vertical' },
};

// Encadrement : modèles prêts à l'emploi (color: null = couleur d'accent de l'entreprise).
export const FRAME_PRESETS = {
  fin: ['Fin blanc', { style: 'solid', width: 0.4, radius: 0, shadow: 3, pad: 0, color: '#ffffff', place: 'outside' }],
  epais: ['Épais couleur', { style: 'solid', width: 1.2, radius: 2, shadow: 4, pad: 0, color: null, place: 'outside' }],
  arrondi: ['Arrondi ombré', { style: 'solid', width: 0.3, radius: 6, shadow: 6, pad: 0, color: '#ffffff', place: 'outside' }],
  double: ['Double', { style: 'double', width: 1, radius: 0, shadow: 2, pad: 0, color: '#ffffff', place: 'outside' }],
  degrade: ['Dégradé', { style: 'gradient', width: 0.8, radius: 3, shadow: 4, pad: 0, color: null, color2: '#2563eb', place: 'outside' }],
  neon: ['Néon', { style: 'neon', width: 0.35, radius: 3, shadow: 0, pad: 0, color: '#22d3ee', place: 'outside' }],
  polaroid: ['Photo (passe-partout)', { style: 'solid', width: 0, radius: 0.5, shadow: 5, pad: 1.4, matte: '#ffffff', place: 'outside' }],
  tv: ['Écran TV', { style: 'solid', width: 1.4, radius: 4, shadow: 6, pad: 0, color: '#18181b', place: 'outside' }],
};
