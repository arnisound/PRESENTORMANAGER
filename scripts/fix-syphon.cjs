// Après « npm install » : le paquet npm du module Syphon (Mac) remplace les liens
// symboliques de Syphon.framework par des copies, ce que la signature macOS
// refuse (« bundle format is ambiguous »). On rétablit la structure standard :
// Versions/Current -> A, et Syphon, Resources -> Versions/Current/… (sans les en-têtes).
const fs = require('node:fs');
const path = require('node:path');

const root = process.argv[2] || path.join(__dirname, '..', 'node_modules', '@napolab');
let dirs = [];
try { dirs = fs.readdirSync(root).filter((d) => d.startsWith('texture-bridge-darwin')); } catch { process.exit(0); }
for (const d of dirs) {
  const fw = path.join(root, d, 'Syphon.framework');
  if (!fs.existsSync(path.join(fw, 'Versions', 'A'))) continue;
  const relink = (name, target) => {
    const p = path.join(fw, name);
    let st = null;
    try { st = fs.lstatSync(p); } catch {}
    if (st?.isSymbolicLink()) return;
    if (st) fs.rmSync(p, { recursive: true, force: true });
    if (fs.existsSync(path.join(path.dirname(p), target))) fs.symlinkSync(target, p);
  };
  // En-têtes et modules : utiles seulement pour compiler (et non copiés par electron-builder).
  for (const n of ['Headers', 'Modules']) for (const p of [path.join(fw, n), path.join(fw, 'Versions', 'A', n), path.join(fw, 'Versions', 'Current', n)]) {
    try { fs.lstatSync(p); fs.rmSync(p, { recursive: true, force: true }); } catch {}
  }
  relink(path.join('Versions', 'Current'), 'A');
  for (const n of ['Syphon', 'Resources']) relink(n, path.join('Versions', 'Current', n));
  console.log('Syphon.framework réparé :', d);
}
