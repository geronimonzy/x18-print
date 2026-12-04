// Simulated browser: checks restoring a remembered printer after a reload, waiting to hear it
// before connecting, and giving up cleanly when it isn't there.
import { Printer } from '../printer.js';
let failed = false;
const check = (label, ok) => { console.log(`${label}: ${ok}`); if (!ok) failed = true; };

function fakeDevice({ id = 'abc', advertises = true, connects = true, canWatch = true } = {}) {
  const listeners = {}; const d = {
    id, name: 'X18-FAKE', calls: [], written: [],
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    fire: (type) => (listeners[type] || []).forEach((fn) => fn({})),
    listenerCount: (type) => (listeners[type] || []).length,
    forget: async () => { d.calls.push('forget'); },
    gatt: {
      connected: false,
      connect: () => { d.calls.push('connect'); return connects ? (d.gatt.connected = true, Promise.resolve(server)) : new Promise(() => {}); },
      disconnect: () => { d.calls.push('disconnect'); d.gatt.connected = false; },
    },
  };
  if (canWatch) d.watchAdvertisements = async () => { d.calls.push('watch'); if (advertises) setTimeout(() => d.fire('advertisementreceived'), 5); };
  const tx = { writeValueWithoutResponse: async (b) => { d.written.push(...b); } };
  const rx = { startNotifications: async () => {} };
  const server = { getPrimaryService: async () => ({ getCharacteristic: async (u) => (u === 0xae01 ? tx : rx) }) };
  return d;
}
const browser = (devices, withGetDevices = true) => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { bluetooth: withGetDevices ? { getDevices: async () => devices } : {} } });
};

{ const d = fakeDevice(); browser([fakeDevice({ id: 'other' }), d]);
  const p = new Printer(); const states = []; p.onStatus = (s) => states.push(s);
  check('restore finds the remembered printer by id', (await p.restore('abc')) === true && p.device === d && p.unseen === true);
  await p.reconnect({ timeout: 200, watchFor: 200 });
  check('a restored printer is listened for first, then connected', d.calls.join() === 'watch,connect' && p.connected && p.unseen === false);
  check('connecting asks the printer for its status', Buffer.from(d.written).toString('hex') === '5178a30001000000ff' && states.join() === 'connected');
  d.calls.length = 0; d.gatt.connected = false; await p.reconnect({ timeout: 200, watchFor: 200 });
  check('later reconnects skip the listening step', d.calls.join() === 'connect');
  await p.forget();
  check('forget drops the printer and its permission', p.device === null && d.calls.includes('forget') && !p.connected); }

{ browser([fakeDevice()]); const p = new Printer();
  check('restore says no for an unknown id', (await p.restore('nope')) === false && p.device === null); }

{ browser([], false); const p = new Printer();
  check('restore says no when the browser has no getDevices', (await p.restore('abc')) === false); }

{ const d = fakeDevice({ advertises: false }); browser([d]); const p = new Printer(); await p.restore('abc');
  const e = await p.reconnect({ timeout: 100, watchFor: 40 }).catch((x) => x);
  check('gives up when the printer is not heard', e.notNearby === true && !d.calls.includes('connect') && p.unseen === true); }

{ const d = fakeDevice({ connects: false, canWatch: false }); browser([d]); const p = new Printer(); await p.restore('abc');
  const e = await p.reconnect({ timeout: 40 }).catch((x) => x);
  check('gives up and cancels when the connection hangs', /did not answer/.test(e.message) && d.calls.join() === 'connect,disconnect'); }

{ const d = fakeDevice(); browser([d]); const p = new Printer(); let n = 0; p.onStatus = (s) => { if (s === 'disconnected') n++; };
  await p.restore('abc'); await p.forget(); await p.restore('abc');
  d.fire('gattserverdisconnected');
  check('a printer picked twice reports one disconnect, not two', d.listenerCount('gattserverdisconnected') === 1 && n === 1); }

process.exit(failed ? 1 : 0);
