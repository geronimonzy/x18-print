// Checks that printer.js builds byte-identical jobs to the Python reference
// (reference/catprint.py), whose jobs print correctly on a real X18.
// The fixtures come from reference/fixtures.py.
import { readFileSync } from 'node:fs';
import { buildJob } from '../printer.js';
const dir = new URL('./fixtures/', import.meta.url);
const raw = readFileSync(new URL('card.rows', dir));
const ref = readFileSync(new URL('card.job', dir));
const rows = [];
for (let i = 0; i < raw.length; i += 48) rows.push(new Uint8Array(raw.subarray(i, i + 48)));
const job = buildJob(rows, { energy: 12000, feed: 90 });
const ok = Buffer.compare(Buffer.from(job), ref) === 0;
console.log(`job ${job.length} bytes, identical to the Python reference job: ${ok}`);
process.exit(ok ? 0 : 1);
