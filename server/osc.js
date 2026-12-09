// OSC (Open Sound Control) sur UDP : pilotage depuis Companion / Stream Deck, QLab,
// une console lumière ou son, TouchOSC…  Adresses : /presenthor/<commande>[/a][/b] [args]
// (mêmes commandes que l'API HTTP /api/go/…). Réponse /presenthor/pong à /presenthor/ping.
import dgram from 'node:dgram';

const pad4 = (n) => (n + 3) & ~3;

function readString(buf, off) {
  let end = off;
  while (end < buf.length && buf[end] !== 0) end++;
  return [buf.toString('utf8', off, end), pad4(end + 1)];
}

// Décode un message ou un bundle OSC en liste de { address, args }.
export function decodeOsc(buf) {
  if (buf.length >= 8 && buf.toString('ascii', 0, 8) === '#bundle\0') {
    const out = [];
    let off = 16;
    while (off + 4 <= buf.length) {
      const size = buf.readInt32BE(off);
      off += 4;
      if (size <= 0 || off + size > buf.length) break;
      out.push(...decodeOsc(buf.subarray(off, off + size)));
      off += size;
    }
    return out;
  }
  let [address, off] = readString(buf, 0);
  if (!address.startsWith('/')) return [];
  const args = [];
  if (off < buf.length && buf[off] === 0x2c) {
    let tags;
    [tags, off] = readString(buf, off);
    for (const t of tags.slice(1)) {
      if (t === 'i') { args.push(buf.readInt32BE(off)); off += 4; }
      else if (t === 'f') { args.push(buf.readFloatBE(off)); off += 4; }
      else if (t === 'd') { args.push(buf.readDoubleBE(off)); off += 8; }
      else if (t === 'h') { args.push(Number(buf.readBigInt64BE(off))); off += 8; }
      else if (t === 's' || t === 'S') { let v; [v, off] = readString(buf, off); args.push(v); }
      else if (t === 'b') { const n = buf.readInt32BE(off); off += 4 + pad4(n); }
      else if (t === 'T') args.push(true);
      else if (t === 'F') args.push(false);
      else if (t === 'N' || t === 'I') args.push(null);
    }
  }
  return [{ address, args }];
}

export function encodeOsc(address, args = []) {
  const str = (s) => { const b = Buffer.from(s + '\0', 'utf8'); return Buffer.concat([b, Buffer.alloc(pad4(b.length) - b.length)]); };
  let tags = ',';
  const parts = [];
  for (const a of args) {
    if (typeof a === 'number' && Number.isInteger(a)) { tags += 'i'; const b = Buffer.alloc(4); b.writeInt32BE(a); parts.push(b); }
    else if (typeof a === 'number') { tags += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(a); parts.push(b); }
    else if (typeof a === 'boolean') tags += a ? 'T' : 'F';
    else { tags += 's'; parts.push(str(String(a))); }
  }
  return Buffer.concat([str(address), str(tags), ...parts]);
}

// Serveur OSC : chaque message est traduit en commande. Redémarre si le port change.
export class OscServer {
  constructor({ handle, log }) {
    this.handle = handle;
    this.log = log || (() => {});
    this.sock = null;
    this.port = 0;
    this.last = null;
  }

  configure(enabled, port) {
    port = Math.max(1024, Math.min(65535, +port || 8000));
    if (!enabled) return this.stop();
    if (this.sock && this.port === port) return;
    this.stop();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', (e) => { this.error = e.message; this.log('OSC : ' + e.message); this.stop(); });
    sock.on('message', (buf, rinfo) => {
      let msgs;
      try { msgs = decodeOsc(buf); } catch { return; }
      for (const m of msgs) {
        this.last = { address: m.address, args: m.args, from: rinfo.address, at: Date.now() };
        if (/\/ping$/.test(m.address)) { sock.send(encodeOsc('/presenthor/pong', [Date.now() % 1e9]), rinfo.port, rinfo.address); continue; }
        try { this.handle(m.address, m.args); } catch (e) { this.log('OSC ' + m.address + ' : ' + e.message); }
      }
    });
    sock.bind(port, () => { this.error = null; });
    this.sock = sock;
    this.port = port;
  }

  stop() {
    try { this.sock?.close(); } catch {}
    this.sock = null;
    this.port = 0;
  }

  status() { return { listening: !!this.sock, port: this.port, error: this.error || null, last: this.last }; }
}
