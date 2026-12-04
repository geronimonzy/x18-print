import asyncio, sys
from bleak import BleakScanner, BleakClient

MAC = sys.argv[1]

async def main():
    dev = await BleakScanner.find_device_by_address(MAC, timeout=20)
    if not dev:
        print("not found"); return
    print("found", dev)
    async with BleakClient(dev, timeout=30) as c:
        print("connected", c.is_connected, "mtu", c.mtu_size)
        for s in c.services:
            print(f"service {s.uuid} ({s.description})")
            for ch in s.characteristics:
                val = ""
                if "read" in ch.properties:
                    try:
                        v = await c.read_gatt_char(ch)
                        val = f" = {v.hex()} {v!r}"
                    except Exception as e:
                        val = f" read-err {e}"
                print(f"  char {ch.uuid} h={ch.handle} {ch.properties}{val}")

asyncio.run(main())
