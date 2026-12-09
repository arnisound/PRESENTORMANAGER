// Moniteur de performance et rapport de diagnostic.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';

// Journal : dernières erreurs et avertissements (pour le rapport de diagnostic).
const LOG = [];
let hooked = false;
export function hookLogs() {
  if (hooked) return;
  hooked = true;
  for (const level of ['error', 'warn']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      LOG.push({ at: Date.now(), level, msg: args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : safeJson(a))).join(' ').slice(0, 2000) });
      if (LOG.length > 400) LOG.shift();
      orig(...args);
    };
  }
}
export const logEntries = () => LOG.slice();
const safeJson = (v) => { try { return JSON.stringify(v); } catch { return String(v); } };

// Charge du serveur : processeur, mémoire, réactivité (retard de la boucle d'événements).
export class ServerStats {
  constructor() {
    this.h = monitorEventLoopDelay({ resolution: 20 });
    this.h.enable();
    this.lastCpu = process.cpuUsage();
    this.lastAt = process.hrtime.bigint();
  }

  sample() {
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage(this.lastCpu);
    const elapsedUs = Number(now - this.lastAt) / 1000;
    this.lastCpu = process.cpuUsage();
    this.lastAt = now;
    const lagMs = this.h.max / 1e6;
    this.h.reset();
    const mem = process.memoryUsage();
    return {
      cpu: Math.round(((cpu.user + cpu.system) / Math.max(1, elapsedUs)) * 100), // % d'un cœur
      lag: Math.round(lagMs),
      rss: Math.round(mem.rss / 1048576),
      heap: Math.round(mem.heapUsed / 1048576),
      load: os.loadavg()[0],
      cores: os.cpus().length,
      freeMem: Math.round(os.freemem() / 1048576),
      totalMem: Math.round(os.totalmem() / 1048576),
      uptime: Math.round(process.uptime()),
    };
  }
}

// Rapport complet à joindre à une demande d'assistance (sans jetons ni code PIN).
export function diagnosticReport({ store, version, dataDir, screens, perf, osc, check }) {
  const s = store.state;
  const { guestToken, apiToken, streamKey, ...settings } = s.settings;
  let disk = null;
  try { const st = fs.statfsSync?.(dataDir); if (st) disk = { freeGB: +(st.bavail * st.bsize / 1024 ** 3).toFixed(1) }; } catch {}
  return {
    generated: new Date().toISOString(),
    app: { name: 'PresenThor', version, node: process.version, electron: process.versions.electron || null },
    system: { platform: process.platform, release: os.release(), arch: process.arch, cpus: os.cpus()[0]?.model, cores: os.cpus().length, memGB: +(os.totalmem() / 1024 ** 3).toFixed(1), disk },
    show: {
      name: s.show?.name, cues: s.cues.length, layers: s.comp.layers.length, columns: s.comp.columns.length, outputs: s.outputs.map((o) => ({ id: o.id, name: o.name, source: o.source, screens: screens[o.id] || 0, resolution: o.resolution || null })),
      locked: !!s.live.locked,
    },
    media: s.media.map((m) => ({ name: m.name, kind: m.kind, status: m.status, error: m.error || null, size: m.size, codec: m.codec || null, width: m.width || null, height: m.height || null, pages: m.pages || null, steps: m.builds?.length || null, exists: m.file ? fs.existsSync(path.join(dataDir, 'media', m.file)) : null })),
    settings,
    performance: perf,
    osc,
    check,
    log: logEntries(),
  };
}
