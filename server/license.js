// Licences et version d'essai. Une clé est un petit texte signé (Ed25519) :
// l'app la vérifie hors ligne avec la clé publique ci-dessous, sans serveur.
// Les clés se créent avec tools/license.mjs (clé privée gardée par l'éditeur).
// Sans clé publique configurée, la gestion des licences est désactivée.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC_KEY } from './license-key.js';

export const TRIAL_DAYS = 30;
const DAY = 86400000;
const b64u = (b) => Buffer.from(b).toString('base64url');

// Clé : PT1-<données en base64url>.<signature en base64url>
export function verifyKey(key, publicKey = PUBLIC_KEY) {
  const m = /^PT1-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(key || '').replace(/\s+/g, ''));
  if (!m || !publicKey) return null;
  try {
    if (!crypto.verify(null, Buffer.from(m[1]), publicKey, Buffer.from(m[2], 'base64url'))) return null;
    const p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    return p && typeof p === 'object' ? p : null;
  } catch { return null; }
}

export function signKey(payload, privateKey) {
  const data = b64u(JSON.stringify(payload));
  return `PT1-${data}.${b64u(crypto.sign(null, Buffer.from(data), privateKey))}`;
}

export class License {
  constructor(dataDir, { publicKey = PUBLIC_KEY, now = () => Date.now() } = {}) {
    this.file = path.join(dataDir, 'license.json');
    this.publicKey = publicKey;
    this.now = now;
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.data = {}; }
    if (!this.data.firstRun) { this.data.firstRun = now(); this.save(); }
  }

  save() { try { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 1)); } catch {} }

  // État affiché par la régie et les sorties (filigrane en fin d'essai).
  status() {
    if (!this.publicKey) return { status: 'off' };
    const p = this.data.key ? verifyKey(this.data.key, this.publicKey) : null;
    const now = this.now();
    if (p && (!p.x || p.x > now)) return { status: 'licensed', name: p.n || '', edition: p.e || 'pro', expiresAt: p.x || 0, daysLeft: p.x ? Math.ceil((p.x - now) / DAY) : null };
    const trialEnd = this.data.firstRun + TRIAL_DAYS * DAY;
    const left = Math.ceil((trialEnd - now) / DAY);
    if (p) return { status: 'expired', name: p.n || '', reason: 'licence expirée' };
    return left > 0 ? { status: 'trial', daysLeft: left, trialEnd } : { status: 'expired', reason: 'essai terminé' };
  }

  activate(key) {
    const p = verifyKey(key, this.publicKey);
    if (!p) return { error: 'Clé de licence invalide' };
    if (p.x && p.x <= this.now()) return { error: 'Cette licence a expiré' };
    this.data.key = String(key).replace(/\s+/g, '');
    this.save();
    return { ok: true };
  }

  remove() { delete this.data.key; this.save(); return { ok: true }; }
}
