"""Read back every QR code in test/fixtures/qr.json with a separate QR reader.

    pip install zxing-cpp pillow
    python reference/qrcheck.py

The fixture holds the squares that qr.js drew for each text. This draws them as an image and
decodes it; each one must give its text back. Run it after regenerating the fixture
(node test/qr.test.mjs --write "text" … > test/fixtures/qr.json).
"""
import json
import sys
from pathlib import Path

import zxingcpp
from PIL import Image

MARGIN, DOTS = 4, 4   # blank squares around the code, and pixels per square

fixture = Path(__file__).resolve().parent.parent / "test" / "fixtures" / "qr.json"
bad = 0
for code in json.loads(fixture.read_text(encoding="utf-8")):
    rows = code["rows"]
    side = (len(rows) + 2 * MARGIN) * DOTS
    image = Image.new("L", (side, side), 255)
    for y, row in enumerate(rows):
        for x, square in enumerate(row):
            if square == "1":
                left, top = (x + MARGIN) * DOTS, (y + MARGIN) * DOTS
                image.paste(0, (left, top, left + DOTS, top + DOTS))
    found = zxingcpp.read_barcodes(image)
    ok = len(found) == 1 and found[0].text == code["text"]
    bad += not ok
    print(f'{"reads back" if ok else "DOES NOT READ BACK"}: {len(rows)} squares a side, {code["text"][:40]!r}')
sys.exit(1 if bad else 0)
