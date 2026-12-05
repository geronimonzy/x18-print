// Checks the QR encoder (qr.js) against codes that a QR reader has read back.
// test/fixtures/qr.json holds texts with the squares the encoder drew for each. Every one of
// them was decoded by a separate reader (reference/qrcheck.py, zxing-cpp) and gave its text
// back, so a change in the encoder's output shows up here.
import { readFileSync } from 'node:fs';
import { QrCode } from '../qr.js';

let failed = 0;
const check = (what, ok) => { console.log(`${what}: ${ok}`); if (!ok) failed++; };
const draw = (text) => {
  const code = QrCode.encodeText(text, QrCode.Ecc.MEDIUM);
  const rows = [];
  for (let y = 0; y < code.size; y++) {
    let row = '';
    for (let x = 0; x < code.size; x++) row += code.getModule(x, y) ? '1' : '0';
    rows.push(row);
  }
  return rows;
};

if (process.argv.includes('--write')) {     // node test/qr.test.mjs --write "text" "text" … > test/fixtures/qr.json
  const texts = process.argv.slice(process.argv.indexOf('--write') + 1);
  console.log(JSON.stringify(texts.map((text) => ({ text, rows: draw(text) })), null, 1));
  process.exit(0);
}

const known = JSON.parse(readFileSync(new URL('./fixtures/qr.json', import.meta.url), 'utf8'));
for (const { text, rows } of known) {
  check(`the code for ${JSON.stringify(text.length > 32 ? `${text.slice(0, 32)}…` : text)} (${rows.length} squares a side) matches the one a reader decoded`, draw(text).join() === rows.join());
}

// Every QR code has the same three corner marks: a 7-square ring around a 3-square block.
const mark = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
const rows = draw('https://example.com');
const n = rows.length;
const at = (x0, y0) => mark.every((line, y) => rows[y0 + y].slice(x0, x0 + 7) === line);
check('corner marks sit top left, top right and bottom left', at(0, 0) && at(n - 7, 0) && at(0, n - 7) && !at(n - 7, n - 7));

let thrown = null;
try { QrCode.encodeText('x'.repeat(3000), QrCode.Ecc.MEDIUM); } catch (e) { thrown = e; }
check('text too long for any QR code is refused with a RangeError', thrown instanceof RangeError);

process.exit(failed ? 1 : 0);
