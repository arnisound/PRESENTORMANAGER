import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { decodeOsc, encodeOsc, OscServer } from '../server/osc.js';

test('OSC : encodage / décodage', () => {
  const [m] = decodeOsc(encodeOsc('/presenthor/clip/2/4', [1, 0.5, 'x', true]));
  assert.equal(m.address, '/presenthor/clip/2/4');
  assert.equal(m.args[0], 1);
  assert.ok(Math.abs(m.args[1] - 0.5) < 1e-6);
  assert.deepEqual(m.args.slice(2), ['x', true]);
});

test('OSC : bundle', () => {
  const a = encodeOsc('/a', [1]), b = encodeOsc('/b', []);
  const size = (x) => { const s = Buffer.alloc(4); s.writeInt32BE(x.length); return s; };
  const bundle = Buffer.concat([Buffer.from('#bundle\0'), Buffer.alloc(8), size(a), a, size(b), b]);
  assert.deepEqual(decodeOsc(bundle).map((m) => m.address), ['/a', '/b']);
});

test('OSC : serveur UDP', async () => {
  const got = [];
  const srv = new OscServer({ handle: (addr, args) => got.push([addr, args]) });
  srv.configure(true, 47391);
  await new Promise((r) => setTimeout(r, 100));
  const c = dgram.createSocket('udp4');
  await new Promise((r) => c.send(encodeOsc('/presenthor/column', [3]), 47391, '127.0.0.1', r));
  await new Promise((r) => setTimeout(r, 150));
  c.close(); srv.stop();
  assert.deepEqual(got, [['/presenthor/column', [3]]]);
});
