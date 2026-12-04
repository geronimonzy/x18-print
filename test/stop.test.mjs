// Simulated transport: checks print() sends the exact job, and that stop() still
// leaves a well-formed job (whole lines only, then the normal closing commands).
let failed = false;
const check = (label, ok) => { console.log(`${label}: ${ok}`); if (!ok) failed = true; };
import { Printer, buildJob } from '../printer.js';
const rows = Array.from({ length: 200 }, (_, y) => Uint8Array.from({ length: 48 }, (_, x) => (x * 7 + y) & 255));
function fake(stopAfter) {
  const p = new Printer(); const got = []; p.rate = Infinity;   // no pacing in tests
  p.device = { gatt: { connected: true } };
  p.tx = { writeValueWithoutResponse: async (b) => { got.push(...b); if (stopAfter && got.length >= stopAfter) p.stop(); } };
  return { p, got };
}
const full = buildJob(rows, { energy: 9000, feed: 40 });
{ const { p, got } = fake(); const ok = await p.print(rows, { energy: 9000, feed: 40 });
  check('print() sends the same bytes as buildJob', ok === true && Buffer.compare(Buffer.from(got), Buffer.from(full)) === 0); }
for (const at of [1, 30, 71, 72, 500, 5000, full.length - 40, full.length]) {
  const { p, got } = fake(at); const ok = await p.print(rows, { energy: 9000, feed: 40 });
  const n = (got.length - buildJob([], {}).length) / 56;
  const expect = buildJob(rows.slice(0, n), { energy: 9000, feed: 40 });
  check(`stop after ${at} bytes (${n} lines sent, finished=${ok}) is well-formed`, Number.isInteger(n) && ok === (n === rows.length) && Buffer.compare(Buffer.from(got), Buffer.from(expect)) === 0);
}
{ const { p, got } = fake(); p.slow = true; await p.print(rows, {}); check('slow sending sends the same bytes', Buffer.compare(Buffer.from(got), Buffer.from(buildJob(rows, {}))) === 0); }
{ const { p, got } = fake(); await p.print(rows, { energy: 9000, feed: 100, pullBack: 28 });
  const pre = '5178bd0001000838ff5178a00002001c00abff';
  check('print() with pullBack sends speed 8 + A0 retract, then the normal job',
    Buffer.from(got).toString('hex') === pre + Buffer.from(buildJob(rows, { energy: 9000, feed: 100 })).toString('hex')); }
{ const { p, got } = fake(60); const ok = await p.print(rows, { feed: 100, pullBack: 28 });
  const n = (got.length - 19 - buildJob([], {}).length) / 56;
  check(`stop during a print with pullBack is well-formed (${n} lines)`, !ok && Number.isInteger(n) &&
    Buffer.compare(Buffer.from(got.slice(19)), Buffer.from(buildJob(rows.slice(0, n), { feed: 100 }))) === 0); }
for (const [dots, want] of [[-16, '5178bd0001000838ff5178a0000200100057ff'], [16, '5178bd0001000838ff5178a1000200100057ff']]) {
  const { p, got } = fake(); await p.movePaper(dots);
  check(`movePaper(${dots}) sends speed 8 then ${dots < 0 ? 'A0 retract' : 'A1 feed'}`, Buffer.from(got).toString('hex') === want);
}
process.exit(failed ? 1 : 0);
