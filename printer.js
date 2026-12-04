// X18 / "cat printer" protocol over Web Bluetooth.
// Packet: 51 78 CMD 00 LEN_lo LEN_hi DATA... CRC8(DATA, poly 0x07) FF
// Written to characteristic AE01 of service AE30; replies on AE02 (notify).

export const WIDTH = 384;               // dots per line (48 bytes)
// Full UUID strings rather than 16-bit numbers: every Web Bluetooth layer accepts these,
// including the script-based ones in iOS browsers such as Bluefy.
const uuid = (short) => `0000${short}-0000-1000-8000-00805f9b34fb`;
const SERVICE = uuid('ae30');
const ADVERTISED = uuid('af30');   // what the printer announces; the real service is AE30
const TX_CHAR = uuid('ae01');
const RX_CHAR = uuid('ae02');

// Some browsers reject with a plain string or object instead of an Error. Always get readable text.
export function errorText(e) {
  if (e == null) return 'unknown error';
  if (typeof e === 'string') return e;
  const text = e.message || e.name;
  if (text) return e.name && e.message && e.name !== 'Error' ? `${e.name}: ${e.message}` : text;
  try { return JSON.stringify(e); } catch { return String(e); }
}
const cancelled = (e) => e?.name === 'NotFoundError' || /cancel/i.test(errorText(e));

export function crc8(data) {
  let c = 0;
  for (const b of data) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  }
  return c;
}

export function cmd(op, data = []) {
  const d = Uint8Array.from(data);
  const out = new Uint8Array(8 + d.length);
  out.set([0x51, 0x78, op, 0x00, d.length & 0xff, d.length >> 8]);
  out.set(d, 6);
  out[6 + d.length] = crc8(d);
  out[7 + d.length] = 0xff;
  return out;
}

const LATTICE_START = [0xaa, 0x55, 0x17, 0x38, 0x44, 0x5f, 0x5f, 0x5f, 0x44, 0x38, 0x2c];
const LATTICE_END = [0xaa, 0x55, 0x17, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x17];

// The fixed commands around the bitmap lines.
function jobEnds({ energy = 12000, feed = 90 } = {}) {
  return {
    head: [
      cmd(0xa3, [0x00]),                       // get state
      cmd(0xa4, [50]),                         // quality
      cmd(0xaf, [energy & 0xff, energy >> 8]), // darkness / heat
      cmd(0xbe, [0x01]),                       // apply energy
      cmd(0xbd, [32]),                         // speed
      cmd(0xa9, [0x00]),                       // update device
      cmd(0xa6, LATTICE_START),
    ],
    tail: [
      cmd(0xa1, [feed & 0xff, feed >> 8]),     // feed paper
      cmd(0xbd, [8]),
      cmd(0xa6, LATTICE_END),
      cmd(0xa3, [0x00]),
    ],
  };
}

const size = (parts) => parts.reduce((n, p) => n + p.length, 0);

// rows: array of Uint8Array(48), bit (x % 8) of byte (x / 8) = dot x, 1 = black.
export function buildJob(rows, opts) {
  const { head, tail } = jobEnds(opts);
  const parts = [...head, ...rows.map((r) => cmd(0xa2, r)), ...tail]; // one bitmap line per row
  const job = new Uint8Array(size(parts));
  let o = 0;
  for (const p of parts) { job.set(p, o); o += p.length; }
  return job;
}

// bits: Uint8Array(WIDTH * height), 1 = black. Returns rows for buildJob.
export function packRows(bits, height) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = new Uint8Array(WIDTH / 8);
    for (let x = 0; x < WIDTH; x++) if (bits[y * WIDTH + x]) row[x >> 3] |= 1 << (x & 7);
    rows.push(row);
  }
  return rows;
}

// Bytes that move the paper without printing: positive dots feed it out, negative pull it back.
// Speed 8 first, the same speed the end of a print job uses for its feed.
function paperMove(dots) {
  const n = Math.min(Math.abs(Math.round(dots)), 0xffff);
  const speed = cmd(0xbd, [8]), move = cmd(dots < 0 ? 0xa0 : 0xa1, [n & 0xff, n >> 8]);
  const both = new Uint8Array(speed.length + move.length);
  both.set(speed); both.set(move, speed.length);
  return both;
}

const hex = (d) => Array.from(d, (b) => b.toString(16).padStart(2, '0')).join(' ');

export class Printer {
  constructor(log = () => {}) {
    this.log = log;
    this.device = null;
    this.tx = null;
    this.paused = false;
    this.chunk = 180;        // largest write that has worked so far
    this.slow = false;       // smaller, slower writes for links that drop data
    this.stopping = false;
    this.unseen = false;     // true for a printer restored after a page reload and not yet connected
    this.answers = 0;        // status replies heard on this connection
    this.unanswered = false; // true when the last print brought no reply at all: nothing reached the printer
    this.unfinished = false; // true when the end of the last print was never confirmed, even after a retry
    // Bytes per second while printing. The printer prints about 40 lines (2.3 kB) a second and
    // buffers the rest, so sending much faster gains nothing, and a phone that can't keep up drops
    // data without saying so (seen in Bluefy on iOS at about 11 kB a second).
    this.rate = 4000;
    this.onStatus = () => {};
    this._adopted = new WeakSet();
  }

  _adopt(device) {
    if (this.device === device) return;
    this.disconnect();
    this.device = device;
    this.unseen = false;
    if (this._adopted.has(device)) return;
    this._adopted.add(device);
    device.addEventListener('gattserverdisconnected', () => {
      if (this.device !== device) return;
      this.log('disconnected');
      this.onStatus('disconnected');
    });
  }

  // Finds a printer this browser was already allowed to use, without the picker.
  // Resolves to false when the browser can't do that or no longer knows the printer.
  async restore(id) {
    if (!navigator.bluetooth.getDevices) return false;
    const device = (await navigator.bluetooth.getDevices()).find((d) => d.id === id);
    if (!device) return false;
    this._adopt(device);
    this.unseen = true;
    return true;
  }

  // Drops the printer and, where the browser allows, its permission.
  async forget() {
    const device = this.device;
    this.disconnect();
    this.device = null;
    this.tx = null;
    try { await device?.forget?.(); } catch {}
  }

  get connected() { return !!(this.device && this.device.gatt.connected); }

  // Opens the browser's device picker. Must be called from a tap or click.
  async connect(showAll = false) {
    const all = { acceptAllDevices: true, optionalServices: [SERVICE] };
    const filtered = { filters: [{ namePrefix: 'X18' }, { services: [ADVERTISED] }, { services: [SERVICE] }], optionalServices: [SERVICE] };
    let device;
    try {
      this.log(showAll ? 'asking for any nearby device' : 'asking for an X18');
      device = await navigator.bluetooth.requestDevice(showAll ? all : filtered);
    } catch (e) {
      // A browser that can't handle the filter gets the full list instead. A cancel or a
      // missing tap (SecurityError) is passed on as it is.
      if (showAll || cancelled(e) || e?.name === 'SecurityError') throw e;
      this.log(`the filtered list failed (${errorText(e)}), showing every device`);
      device = await navigator.bluetooth.requestDevice(all);
    }
    this.log(`chosen: ${device.name || '(no name)'}`);
    this._adopt(device);
    this.unseen = false;
    await this.reconnect();
  }

  // Connects to the printer picked earlier, without showing the picker again.
  // A printer restored after a reload has to be heard advertising first (Chrome's rule),
  // so that case waits up to `watchFor` ms for it; `timeout` limits the connection itself.
  async reconnect({ timeout = 20000, watchFor = 10000 } = {}) {
    const device = this.device;
    if (!device) throw new Error('no printer chosen yet');
    this.log(`connecting to ${device.name || device.id}…`);
    if (this.unseen && device.watchAdvertisements) {
      try {
        await heard(device, watchFor);
      } catch (e) {
        if (e.notNearby) throw e;
        this.log(`can't listen for the printer (${errorText(e)}), connecting anyway`);
      }
    }
    await withTimeout(this._open(device), timeout, () => device.gatt.disconnect());
    this.unseen = false;
    await this._measure();
  }

  // Each step is named, so a failure in the log says where it happened.
  async _open(device) {
    const step = async (name, promise) => {
      try { return await promise; }
      catch (e) { throw new Error(`${name} failed: ${errorText(e)}`); }
    };
    const server = await step('connecting', device.gatt.connect());
    const svc = await step('finding the print service', server.getPrimaryService(SERVICE));
    this.tx = await step('finding the write channel', svc.getCharacteristic(TX_CHAR));
    const rx = await step('finding the reply channel', svc.getCharacteristic(RX_CHAR));
    // addEventListener, not the on… property: script-based Bluetooth layers only have the former.
    if (this._rx) this._rx.removeEventListener('characteristicvaluechanged', this._onRx);
    this._onRx = (e) => {
      const v = (e.target || rx).value;
      if (v) this._onNotify(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    };
    this._rx = rx;
    rx.addEventListener('characteristicvaluechanged', this._onRx);
    try { await rx.startNotifications(); }
    catch (e) { this.log(`no replies from the printer (${errorText(e)}); printing can still work`); }
    this.paused = false;
    this.answers = 0;
    this.log(`connected, ${this.tx.writeValueWithoutResponse ? 'write without response' : 'writeValue only'}`);
    this.onStatus('connected');
    await step('the first write', this._write(cmd(0xa3, [0x00])));
  }

  disconnect() { if (this.connected) this.device.gatt.disconnect(); }

  // How many of n status queries, sent as ONE write, are answered within `wait` ms.
  async _answered(n, wait = 700) {
    const one = cmd(0xa3, [0x00]);
    const all = new Uint8Array(one.length * n);
    for (let i = 0; i < n; i++) all.set(one, i * one.length);
    const before = this.answers;
    await this._write(all);
    for (let t = 0; t < wait && this.answers - before < n; t += 20) await sleep(20);
    return this.answers - before;
  }

  // Finds the largest write the link really delivers. Some browsers silently drop a write that
  // is longer than the link allows: no error, and nothing prints (seen in Bluefy on iOS).
  // A status query is 9 bytes and always answered, so one write holding n of them should bring
  // n replies. The largest size that arrives whole becomes the chunk size.
  async _measure() {
    try {
      for (let t = 0; t < 1500 && !this.answers; t += 20) await sleep(20);   // the reply to the first query
      if (!this.answers) { this.log('no replies from the printer, so the write size was not measured'); return; }
      const sizes = [180, 99, 54, 18];
      this.chunk = 9;
      for (const bytes of sizes) {
        const n = bytes / 9, got = await this._answered(n);
        this.log(`one write of ${bytes} bytes: ${got} of ${n} answered`);
        if (got >= n) { this.chunk = bytes; break; }
        await sleep(300);          // let stragglers arrive so they don't count for the next size
      }
      if (this.chunk < sizes[0]) await this._answered(1);   // leave the printer on a clean packet boundary
      this.log(`sending ${this.chunk} bytes at a time`);
    } catch (e) {
      this.log(`couldn't measure the write size (${errorText(e)})`);
    }
  }

  _onNotify(d) {
    this.log(`← ${hex(d)}`);
    for (let i = 0; i + 2 < d.length; i++) if (d[i] === 0x51 && d[i + 1] === 0x78 && d[i + 2] === 0xa3) this.answers++;
    if (d[0] === 0x51 && d[1] === 0x78 && d[2] === 0xae) { this.paused = d[6] === 0x10; return; }
    if (d[0] === 0x51 && d[1] === 0x78 && d[2] === 0xa3) {
      const s = d[6];
      const msg = s === 0 ? 'ready' : [s & 1 && 'out of paper', s & 2 && 'cover open', s & 4 && 'overheated', s & 8 && 'battery low'].filter(Boolean).join(', ') || `status 0x${s.toString(16)}`;
      this.onStatus(msg);
    }
  }

  async _write(bytes) {
    // Hand over a buffer that holds exactly these bytes. A slice of a bigger buffer could be
    // sent whole by a Bluetooth layer that ignores the slice's offset and length.
    const own = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
    const w = this.tx.writeValueWithoutResponse ? (b) => this.tx.writeValueWithoutResponse(b) : (b) => this.tx.writeValue(b);
    await w(own);
  }

  // Prints rows (from packRows). Resolves to false if stop() cut it short.
  // opts.pullBack: dots to pull the paper back first, to shorten the blank gap above the print.
  async print(rows, opts = {}, onProgress) {
    const { head, tail } = jobEnds(opts);
    const pre = opts.pullBack > 0 ? paperMove(-opts.pullBack) : new Uint8Array(0);
    const main = buildJob(rows, opts);
    const job = new Uint8Array(pre.length + main.length);
    job.set(pre); job.set(main, pre.length);
    this.stopping = false;
    this.unanswered = this.unfinished = false;
    const started = Date.now(), before = this.answers, hears = this.answers > 0;
    const tailStart = job.length - size(tail);
    const done = await this.send(job, onProgress, { bodyStart: pre.length + size(head), tailStart });
    if (!hears || this.stopping) return done;   // no replies on this link, or the user stopped: nothing to wait for

    // The job opens and closes with a status query. The printer answers the first at once, and
    // the last only when it has printed everything before it. So the replies say what arrived.
    const heard = async (count, deadline) => {
      while (this.answers < count && Date.now() < deadline && !this.stopping && this.connected) await sleep(50);
      return this.answers >= count;
    };
    if (!(await heard(before + 1, Date.now() + 1500))) {
      this.unanswered = true;
      this.log('the printer did not answer during the job: the data did not arrive');
      return done;
    }
    if (await heard(before + 2, Math.max(Date.now() + 5000, started + this.finishWait(rows.length))) || this.stopping) return done;
    // The end of the job got lost, so the paper was never fed out. Send the closing commands again.
    this.log('no reply at the end of the job: sending the closing commands again');
    const mark = this.answers;
    await this.send(job.slice(tailStart));
    this.unfinished = !(await heard(mark + 1, Date.now() + 6000));
    if (this.unfinished) this.log('still no reply: the print may be incomplete');
    return done;
  }

  // Longest a job of this many lines should take to print, in ms. Measured: 501 lines in 12 s.
  finishWait(lines) { return lines * 34 + 4000; }

  // Moves the paper without printing: positive dots feed it out, negative pull it back in.
  async movePaper(dots) { await this.send(paperMove(dots)); }

  // Ends the running print early: the current line is finished, then the
  // closing commands (feed, lattice end) are sent so the printer isn't left mid-job.
  stop() { this.stopping = true; }

  // job: bytes from buildJob. `cut` says where the bitmap lines sit, so stop() can skip the rest.
  async send(job, onProgress = () => {}, cut = null) {
    if (!this.connected) throw new Error('not connected');
    const ROW = 8 + WIDTH / 8;
    let i = 0, limit = job.length, cutShort = false;
    while (i < job.length) {
      if (cut && this.stopping && !cutShort && i < cut.tailStart) {
        cutShort = true;
        limit = i <= cut.bodyStart ? cut.bodyStart : cut.bodyStart + Math.ceil((i - cut.bodyStart) / ROW) * ROW;
        this.log('stopping early');
      }
      if (cutShort && i === limit) { i = cut.tailStart; limit = job.length; }
      while (this.paused) await sleep(20);
      const max = this.slow ? Math.min(this.chunk, 60) : this.chunk;
      const part = job.subarray(i, Math.min(i + max, limit));
      try {
        await this._write(part);
      } catch (e) {
        if (!this.connected) throw new Error('the printer disconnected');
        if (this.chunk > 20) { this.chunk = this.chunk > 100 ? 100 : 20; this.log(`write failed (${errorText(e)}), chunk → ${this.chunk}`); continue; }
        throw e;
      }
      i += part.length;
      onProgress(i / job.length);
      await sleep(this.slow ? 30 : Math.round(max * 1000 / this.rate));
    }
    return !cutShort;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Resolves once the device is heard advertising; rejects with .notNearby after ms.
function heard(device, ms) {
  return new Promise((resolve, reject) => {
    const stop = new AbortController();
    const timer = setTimeout(() => {
      stop.abort();
      reject(Object.assign(new Error('the printer was not found nearby'), { notNearby: true }));
    }, ms);
    device.addEventListener('advertisementreceived', () => { clearTimeout(timer); stop.abort(); resolve(); }, { once: true });
    device.watchAdvertisements({ signal: stop.signal }).catch((e) => { clearTimeout(timer); reject(e); });
  });
}

function withTimeout(promise, ms, onTimeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { onTimeout(); reject(new Error('the printer did not answer')); }, ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}
