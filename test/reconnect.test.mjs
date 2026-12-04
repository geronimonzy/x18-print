// Simulated browser: checks restoring a remembered printer after a reload, waiting to hear it
// before connecting, and giving up cleanly when it isn't there.
import { Printer, buildJob, errorText } from '../printer.js';
let failed = false;
const check = (label, ok) => { console.log(`${label}: ${ok}`); if (!ok) failed = true; };

// maxWrite: writes longer than this vanish without an error, as on a link with a small packet size.
function fakeDevice({ id = 'abc', advertises = true, connects = true, canWatch = true, maxWrite = Infinity, answers = true } = {}) {
  const listeners = {}; const d = {
    id, name: 'X18-FAKE', calls: [], written: [], writes: [], sliced: false,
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
  let heard = null; const stream = [];
  const reply = new DataView(Uint8Array.from([0x51, 0x78, 0xa3, 0x01, 0x03, 0x00, 0x00, 0x0a, 0x28, 0x5a, 0xff]).buffer);
  const tx = { writeValueWithoutResponse: async (b) => {
    d.writes.push(b.length);
    if (b.byteLength !== b.buffer.byteLength) d.sliced = true;        // a slice of a bigger buffer was handed over
    if (b.length > maxWrite) return;
    d.written.push(...b);
    if (!answers) return;
    // Like the printer, read the bytes as one stream: a status query split across two writes still counts.
    stream.push(...b);
    for (let i = 0; i + 9 <= stream.length;) {
      if (stream[i] === 0x51 && stream[i + 1] === 0x78 && stream[i + 2] === 0xa3) { setTimeout(() => heard?.({ target: { value: reply } }), 0); i += 9; stream.splice(0, i); i = 0; }
      else i++;
    }
    if (stream.length > 8) stream.splice(0, stream.length - 8);
  } };
  const rx = { startNotifications: async () => {}, addEventListener(_, f) { heard = f; }, removeEventListener() {} };
  const server = { getPrimaryService: async () => ({ getCharacteristic: async (u) => (String(u).includes('ae01') ? tx : rx) }) };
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
  check('connecting asks the printer for its status', Buffer.from(d.written).toString('hex').startsWith('5178a30001000000ff') && states[0] === 'connected' && states.includes('ready'));
  check('a link that carries big writes keeps the 180-byte chunk', p.chunk === 180 && d.writes.join() === '9,180');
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

// Links that silently drop long writes: the chunk size is measured, and a print then arrives whole.
for (const [maxWrite, want] of [[20, 18], [60, 54], [182, 180], [9, 9]]) {
  const d = fakeDevice({ canWatch: false, maxWrite }); browser([d]); const p = new Printer(); await p.restore('abc');
  await p.reconnect({ timeout: 500 });
  const rows = Array.from({ length: 30 }, () => new Uint8Array(48).fill(0x55));
  d.written.length = 0; d.writes.length = 0;
  const done = await p.print(rows, { pullBack: 28 });
  const expect = '5178bd0001000838ff5178a00002001c00abff' + Buffer.from(buildJob(rows, {})).toString('hex');
  check(`a link that drops writes over ${maxWrite} bytes sends ${want} at a time and the job arrives whole`,
    p.chunk === want && done && !p.unanswered && Math.max(...d.writes) <= maxWrite && !d.sliced && Buffer.from(d.written).toString('hex') === expect);
}
{ const d = fakeDevice({ canWatch: false }); browser([d]); const p = new Printer(); await p.restore('abc'); await p.reconnect({ timeout: 500 });
  p.chunk = 180; d.writes.length = 0;                                   // pretend the link shrank after measuring
  const realWrite = p.tx.writeValueWithoutResponse; p.tx.writeValueWithoutResponse = async () => {};
  await p.print([new Uint8Array(48)], {});
  check('a print that brings no reply is flagged as not delivered', p.unanswered === true);
  p.tx.writeValueWithoutResponse = realWrite; }
{ const d = fakeDevice({ canWatch: false, answers: false }); browser([d]); const p = new Printer(); p.log = (l) => (p.lines ||= []).push(l); await p.restore('abc');
  const t0 = Date.now(); await p.reconnect({ timeout: 500 });
  await p.print([new Uint8Array(48)], {});
  check('a printer that never replies keeps the default chunk and is not flagged', p.chunk === 180 && p.unanswered === false && Date.now() - t0 < 4000); }

// The end of a job gets lost on the way: the closing commands are sent again, so the paper still comes out.
{ const d = fakeDevice({ canWatch: false }); browser([d]); const p = new Printer(); p.lines = []; p.log = (l) => p.lines.push(l); p.rate = Infinity;
  await p.restore('abc'); await p.reconnect({ timeout: 500 });
  const rows = Array.from({ length: 30 }, () => new Uint8Array(48).fill(0x55));
  const job = buildJob(rows, {}); const tail = Buffer.from(job.slice(job.length - 47)).toString('hex');
  const real = p.tx.writeValueWithoutResponse; let n = 0; const total = Math.ceil(job.length / 180);
  p.tx.writeValueWithoutResponse = async (b) => { if (++n === total) return; return real(b); };   // the last write of the job vanishes
  p.finishWait = () => 0; d.written.length = 0;
  const t0 = Date.now(); await p.print(rows, {});
  const hex = Buffer.from(d.written).toString('hex');
  check('a lost end of job is sent again and then confirmed', !p.unanswered && !p.unfinished && hex.endsWith(tail) && p.lines.some((l) => /closing commands again/.test(l)) && Date.now() - t0 < 9000); }
{ const d = fakeDevice({ canWatch: false }); browser([d]); const p = new Printer(); p.rate = Infinity; await p.restore('abc'); await p.reconnect({ timeout: 500 });
  const rows = Array.from({ length: 30 }, () => new Uint8Array(48).fill(0x55)); d.written.length = 0;
  const t0 = Date.now(); await p.print(rows, {});
  check('a job that arrives whole is confirmed without a second ending', !p.unfinished && Buffer.from(d.written).toString('hex') === Buffer.from(buildJob(rows, {})).toString('hex') && Date.now() - t0 < 2000); }

// Browsers that reject with a bare string (seen as "undefined: undefined" in Bluefy) still give a readable reason.
{ const d = fakeDevice({ canWatch: false }); d.gatt.connect = () => Promise.reject('Timed out connecting'); browser([d]); const p = new Printer(); await p.restore('abc');
  const e = await p.reconnect({ timeout: 100 }).catch((x) => x);
  check('a string rejection names the step and the reason', e.message === 'connecting failed: Timed out connecting'); }
check('errorText reads strings, Errors, DOM-style errors and plain objects',
  errorText('nope') === 'nope' && errorText(new Error('bad')) === 'bad' && errorText({ name: 'NotFoundError', message: 'gone' }) === 'NotFoundError: gone' && errorText({ code: 3 }) === '{"code":3}' && errorText(undefined) === 'unknown error');

// The picker: a filter the browser can't handle falls back to the full list; a cancel does not.
{ const d = fakeDevice({ canWatch: false }); const asked = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { bluetooth: { requestDevice: async (o) => { asked.push(o.acceptAllDevices ? 'all' : 'filtered'); if (!o.acceptAllDevices) throw 'Invalid filter'; return d; } } } });
  const p = new Printer(); await p.connect();
  check('a failing filter falls back to the full device list', asked.join() === 'filtered,all' && p.connected); }
{ const asked = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { bluetooth: { requestDevice: async (o) => { asked.push(o.acceptAllDevices ? 'all' : 'filtered'); throw 'User cancelled'; } } } });
  const e = await new Printer().connect().catch((x) => x);
  check('cancelling the list does not reopen it', asked.join() === 'filtered' && e === 'User cancelled'); }

{ const d = fakeDevice(); browser([d]); const p = new Printer(); let n = 0; p.onStatus = (s) => { if (s === 'disconnected') n++; };
  await p.restore('abc'); await p.forget(); await p.restore('abc');
  d.fire('gattserverdisconnected');
  check('a printer picked twice reports one disconnect, not two', d.listenerCount('gattserverdisconnected') === 1 && n === 1); }

process.exit(failed ? 1 : 0);
