import asyncio, sys
from bleak import BleakScanner, BleakClient

MAC = sys.argv[1]
U = lambda s: f"0000{s}-0000-1000-8000-00805f9b34fb"

def crc8(data):
    c = 0
    for b in data:
        c ^= b
        for _ in range(8):
            c = ((c << 1) ^ 0x07) & 0xFF if c & 0x80 else (c << 1) & 0xFF
    return c

def pkt(head, cmd, data):
    return bytes(head) + bytes([cmd, 0, len(data) & 0xFF, len(data) >> 8]) + bytes(data) + bytes([crc8(data), 0xFF])

async def main():
    dev = await BleakScanner.find_device_by_address(MAC, timeout=20)
    async with BleakClient(dev, timeout=30) as c:
        for ch in ("ae02", "ae04", "ae05", "ae3c"):
            def cb(sender, data, ch=ch):
                print(f"<- {ch}: {data.hex(' ')}  {bytes(data)!r}")
            try:
                await c.start_notify(U(ch), cb)
            except Exception as e:
                print("notify fail", ch, e)
        tests = [
            ("classic get-state", pkt([0x51, 0x78], 0xA3, [0x00])),
            ("classic dev-info", pkt([0x51, 0x78], 0xA8, [0x00])),
            ("mxw01 status", pkt([0x22, 0x21], 0xA1, [0x00])),
            ("mxw01 battery", pkt([0x22, 0x21], 0xAB, [0x00])),
            ("mxw01 version", pkt([0x22, 0x21], 0xB1, [0x00])),
        ]
        for name, p in tests:
            print(f"-> ae01 {name}: {p.hex(' ')}")
            await c.write_gatt_char(U("ae01"), p, response=False)
            await asyncio.sleep(1.5)
        await asyncio.sleep(2)

asyncio.run(main())
