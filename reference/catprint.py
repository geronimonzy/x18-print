"""Print an image on an X18 / classic "cat printer" (51 78 protocol) over Bluetooth LE.

    python catprint.py AA:BB:CC:DD:EE:FF image.png [energy]

Needs `bleak` and `Pillow`. The image is scaled to 384 dots wide and dithered.
build_job() also made test/fixtures/card.job, which printer.js is tested against.
"""
import asyncio, sys
from PIL import Image

U = lambda s: f"0000{s}-0000-1000-8000-00805f9b34fb"
WIDTH = 384

def crc8(data):
    c = 0
    for b in data:
        c ^= b
        for _ in range(8):
            c = ((c << 1) ^ 0x07) & 0xFF if c & 0x80 else (c << 1) & 0xFF
    return c

def cmd(op, data):
    data = bytes(data)
    return bytes([0x51, 0x78, op, 0, len(data) & 0xFF, len(data) >> 8]) + data + bytes([crc8(data), 0xFF])

def image_lines(path):
    im = Image.open(path).convert("1")
    if im.width != WIDTH:
        im = im.resize((WIDTH, round(im.height * WIDTH / im.width))).convert("1")
    px = im.load()
    for y in range(im.height):
        row = bytearray(WIDTH // 8)
        for x in range(WIDTH):
            if px[x, y] == 0:               # black pixel -> burn
                row[x // 8] |= 1 << (x % 8)  # LSB = leftmost
        yield bytes(row)

def build_job(path, energy=12000):
    """All bytes for one print, and the number of lines in it."""
    buf = bytearray()
    buf += cmd(0xA3, [0x00])                       # get state
    buf += cmd(0xA4, [50])                         # quality / 200 dpi
    buf += cmd(0xAF, [energy & 0xFF, energy >> 8]) # energy
    buf += cmd(0xBE, [0x01])                       # apply energy
    buf += cmd(0xBD, [32])                         # speed
    buf += cmd(0xA9, [0x00])                       # update device
    buf += cmd(0xA6, [0xAA, 0x55, 0x17, 0x38, 0x44, 0x5F, 0x5F, 0x5F, 0x44, 0x38, 0x2C])  # lattice start
    n = 0
    for row in image_lines(path):
        buf += cmd(0xA2, row); n += 1
    buf += cmd(0xA1, [90, 0])                      # feed paper
    buf += cmd(0xBD, [8])
    buf += cmd(0xA6, [0xAA, 0x55, 0x17, 0, 0, 0, 0, 0, 0, 0, 0x17])  # lattice end
    buf += cmd(0xA3, [0x00])
    return bytes(buf), n

async def main(mac, path, energy):
    from bleak import BleakScanner, BleakClient

    paused = asyncio.Event(); paused.set()
    def on_note(_, data):
        data = bytes(data)
        if data[:3] == b"\x51\x78\xae":       # flow control
            (paused.clear() if data[6] == 0x10 else paused.set())
        else:
            print("<-", data.hex(" "))

    dev = await BleakScanner.find_device_by_address(mac, timeout=20)
    async with BleakClient(dev, timeout=30) as c:
        try:
            await c._backend._acquire_mtu()
        except Exception:
            pass
        chunk = max(20, c.mtu_size - 3)
        print("mtu", c.mtu_size, "chunk", chunk)
        await c.start_notify(U("ae02"), on_note)

        buf, n = build_job(path, energy)
        print("lines", n, "bytes", len(buf))

        for i in range(0, len(buf), chunk):
            await paused.wait()
            await c.write_gatt_char(U("ae01"), buf[i:i + chunk], response=False)
            await asyncio.sleep(0.02 if chunk > 20 else 0.01)
            if i % (chunk * 200) == 0:
                print(f"sent {i}/{len(buf)}", flush=True)
        await asyncio.sleep(6)
        print("done")

if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    asyncio.run(main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 12000))
