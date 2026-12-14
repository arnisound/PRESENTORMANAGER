// Réseau : interfaces de la machine (Wi-Fi, Ethernet, VPN…), adresse utilisée
// pour les QR codes et liens, et accès Internet. Relu à chaque « Rafraîchir ».
import os from 'node:os';
import dns from 'node:dns';
import { execFile } from 'node:child_process';

// Mac : nom réel des ports (« Wi-Fi », « Thunderbolt Ethernet »…) via networksetup.
function macPorts() {
  if (process.platform !== 'darwin') return Promise.resolve({});
  return new Promise((resolve) => {
    execFile('networksetup', ['-listallhardwareports'], { timeout: 2500 }, (err, out) => {
      if (err) return resolve({});
      const map = {};
      for (const block of String(out).split(/\n\s*\n/)) {
        const port = /Hardware Port:\s*(.+)/.exec(block)?.[1]?.trim();
        const dev = /Device:\s*(\S+)/.exec(block)?.[1];
        if (port && dev) map[dev] = port;
      }
      resolve(map);
    });
  });
}

function kindOf(name, label) {
  const n = `${name} ${label || ''}`.toLowerCase();
  if (/wi-?fi|wlan|wlp|airport|wireless/.test(n)) return 'wifi';
  if (/utun|tun|tap|wg|vpn|tailscale|zerotier|ppp|ipsec/.test(n)) return 'vpn';
  if (/docker|veth|vmnet|vbox|virtual|bridge|hyper-v|vethernet|awdl|llw|anpi/.test(n)) return 'virtual';
  if (/eth|enp|eno|ens|ethernet|thunderbolt|usb|lan|en\d/.test(n)) return 'ethernet';
  return 'other';
}

// Adresses IPv4 joignables, l'adresse préférée (Préférences → Réseau) en premier.
export function lanAddresses(preferred = '') {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  if (preferred && out.includes(preferred)) out.sort((a, b) => (b === preferred) - (a === preferred));
  return out;
}

function internetCheck() {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 2500);
    dns.promises.lookup('one.one.one.one').then(() => { clearTimeout(t); resolve(true); }, () => { clearTimeout(t); resolve(false); });
  });
}

export async function networkInfo({ port, preferred = '' }) {
  const [ports, internet] = await Promise.all([macPorts(), internetCheck()]);
  const interfaces = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      const label = ports[name] || (process.platform === 'win32' ? name : '');
      interfaces.push({ name, label: label || name, kind: kindOf(name, label), address: i.address, netmask: i.netmask, cidr: i.cidr, mac: i.mac, url: `http://${i.address}:${port}`, preferred: i.address === preferred });
    }
  }
  const rank = { ethernet: 0, wifi: 1, other: 2, vpn: 3, virtual: 4 };
  interfaces.sort((a, b) => (b.preferred - a.preferred) || rank[a.kind] - rank[b.kind]);
  return { interfaces, port, hostname: os.hostname(), internet, preferred, checkedAt: Date.now() };
}
