"""Rebuild test/fixtures/card.rows and card.job from card.png with the Python reference code.

    python reference/fixtures.py            # write the fixtures
    python reference/fixtures.py --check    # only report whether they are up to date

`npm test` then checks that printer.js builds the same bytes.
"""
import sys
from pathlib import Path
from catprint import build_job, image_lines

fixtures = Path(__file__).resolve().parent.parent / "test" / "fixtures"
png = str(fixtures / "card.png")
made = {"card.rows": b"".join(image_lines(png)), "card.job": build_job(png, 12000)[0]}

for name, data in made.items():
    path = fixtures / name
    if "--check" in sys.argv:
        print(name, "up to date" if path.exists() and path.read_bytes() == data else "DIFFERS")
    else:
        path.write_bytes(data)
        print("wrote", name, len(data), "bytes")
