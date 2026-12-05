"""Generates app/public/sakura-corner.png: a sparse sakura branch reaching in from the top-left corner."""
import math, random, struct, sys, zlib

random.seed(21)
W, H = 64, 22
PINKS = ["#ffd3e1", "#ffb7cf", "#ff9eb8", "#e7799d"]
BARK = "#2a1a2a"
c = {}
def blossom(cx, cy, r, n):
    for _ in range(n):
        a = random.random() * math.tau
        d = r * math.sqrt(random.random())
        x, y = int(cx + d * math.cos(a)), int(cy + d * 0.8 * math.sin(a))
        col = PINKS[min(3, max(0, int((y - cy + r) / (2 * r) * 3 + random.randint(0, 1))))]
        for dx in range(2):
            for dy in range(2):
                if 0 <= x + dx < W and 0 <= y + dy < H:
                    c[(x + dx, y + dy)] = col
x, y = 0.0, 1.0
pts = []
for i in range(52):
    c[(int(x), int(y))] = BARK
    if i < 20:
        c[(int(x), int(y) + 1)] = BARK
    pts.append((x, y))
    x += 1
    y += 0.22 + 0.12 * math.sin(i / 6)
twig = pts[18]
tx, ty = twig
for i in range(9):
    c[(int(tx), int(ty))] = BARK
    tx += 1
    ty -= 0.6
blossom(tx, ty, 3, 14)
blossom(pts[30][0], pts[30][1] + 2, 4, 20)
blossom(x, y, 4, 22)
for fx, fy in [(44, 18), (56, 20), (30, 15)]:
    c[(fx, fy)] = PINKS[1]
def rgba(col): return bytes(int(col[i:i + 2], 16) for i in (1, 3, 5)) + b"\xff" if col else b"\0\0\0\0"
raw = b"".join(b"\0" + b"".join(rgba(c.get((x_, y_))) for x_ in range(W)) for y_ in range(H))
def chunk(t_, d): return struct.pack(">I", len(d)) + t_ + d + struct.pack(">I", zlib.crc32(t_ + d))
open(f"{sys.argv[1]}/sakura-corner.png", "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))
