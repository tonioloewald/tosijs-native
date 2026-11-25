# Makes the page's media: tones nobody can hear (25 Hz at -74 dBFS, 8 kHz mono 16-bit), a
# tiny PNG for the media session artwork, and a local JSON file.
import math, struct, wave, zlib, sys
out = sys.argv[1]
def tone(name, seconds, amp=6, hz=25, rate=8000):
    w = wave.open(f"{out}/{name}", "wb")
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
    w.writeframes(b"".join(struct.pack("<h", int(round(amp * math.sin(2 * math.pi * hz * i / rate)))) for i in range(int(seconds * rate))))
    w.close()
tone("tone.wav", 12)
tone("short.wav", 4)
tone("short2.wav", 5)
def png(name, size=64, rgb=(0x22, 0x11, 0x44)):
    raw = b"".join(b"\x00" + bytes(rgb) * size for _ in range(size))
    def chunk(kind, data):
        c = kind + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)
    open(f"{out}/{name}", "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))
png("art.png")
open(f"{out}/data.json", "w").write('{"ok": true}\n')
