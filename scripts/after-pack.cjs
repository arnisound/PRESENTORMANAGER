// electron-builder (afterPack, avant la signature) : copie le module Syphon pour Mac
// en conservant les liens symboliques de Syphon.framework, qu'electron-builder ne sait
// pas recopier correctement. Il est exclu de la copie normale (voir "files").
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const arch = { 1: 'x64', 3: 'arm64' }[context.arch] || 'arm64';
  const src = path.join(context.packager.projectDir, 'node_modules', '@napolab', `texture-bridge-darwin-${arch}`);
  if (!fs.existsSync(src)) return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'app', 'node_modules', '@napolab');
  fs.mkdirSync(app, { recursive: true });
  execFileSync('cp', ['-R', src, app]); // -R sans -L : les liens restent des liens
  console.log(`  • Syphon copié (${arch})`);
};
