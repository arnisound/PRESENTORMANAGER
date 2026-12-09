#!/usr/bin/env node
// Création des clés de licence PresenThor (outil de l'éditeur, à lancer sur votre ordinateur).
//
//   node tools/license.mjs init
//       Crée la paire de clés : la clé privée reste dans ~/.presenthor-license/
//       (à sauvegarder précieusement, ne jamais la publier) ; la clé publique est
//       écrite dans server/license-key.js (à committer : elle active les licences).
//
//   node tools/license.mjs issue --name "Société X" [--days 365] [--edition pro]
//       Affiche une clé à envoyer au client (sans --days : licence permanente).
//
//   node tools/license.mjs check <clé>
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { signKey, verifyKey } from '../server/license.js';

const DIR = process.env.PRESENTHOR_LICENSE_DIR || path.join(os.homedir(), '.presenthor-license');
const PRIV = path.join(DIR, 'private.pem');
const PUB_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'license-key.js');
const [cmd, ...rest] = process.argv.slice(2);
const opt = (k, d) => { const i = rest.indexOf('--' + k); return i >= 0 ? rest[i + 1] : d; };

if (cmd === 'init') {
  if (fs.existsSync(PRIV)) { console.error(`Une clé privée existe déjà : ${PRIV} (supprimez-la d'abord pour en créer une autre, les anciennes licences ne marcheront plus).`); process.exit(1); }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(PRIV, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  fs.writeFileSync(PUB_FILE, `// Clé publique de vérification des licences (créée par « node tools/license.mjs init »).\n// Vide : licences désactivées, toutes les fonctions sont disponibles sans limite.\nexport const PUBLIC_KEY = ${JSON.stringify(pub)};\n`);
  console.log(`Clé privée : ${PRIV}  (À SAUVEGARDER, ne jamais la partager)`);
  console.log(`Clé publique écrite dans ${PUB_FILE} : committez ce fichier.`);
} else if (cmd === 'issue') {
  const name = opt('name');
  if (!name) { console.error('Indiquez --name "Nom du client"'); process.exit(1); }
  const days = Number(opt('days', 0));
  const payload = { n: name, e: opt('edition', 'pro'), i: crypto.randomBytes(4).toString('hex'), d: Date.now(), x: days > 0 ? Date.now() + days * 86400000 : 0 };
  console.log(signKey(payload, fs.readFileSync(PRIV, 'utf8')));
} else if (cmd === 'check') {
  const pub = (await import(pathToFileURL(PUB_FILE).href)).PUBLIC_KEY;
  const p = verifyKey(rest[0], pub);
  console.log(p ? { ...p, d: new Date(p.d).toISOString(), x: p.x ? new Date(p.x).toISOString() : 'permanente' } : 'Clé invalide');
} else {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
}
