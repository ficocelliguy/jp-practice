"""Generates the Sakura night screen-edge strip: sakura-edge.png (seamless vertically, mirrored on the right in CSS)."""
import math, random, struct, sys, zlib

PINKS = ["#ffd3e1", "#ffb7cf", "#ff9eb8", "#e7799d", "#c45d86"]
BARK, BARK_HI = "#2a1a2a", "#4a2f45"

def png(cells, w, h, path):
    def rgba(c):
        return bytes(int(c[i:i + 2], 16) for i in (1, 3, 5)) + b"\xff" if c else b"\x00\x00\x00\x00"
    raw = b"".join(b"\x00" + b"".join(rgba(cells.get((x, y))) for x in range(w)) for y in range(h))
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    open(path, "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
                           + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))

def blossom(cells, w, h, cx, cy, r, n, wrap_y=False):
    for _ in range(n):
        a = random.random() * math.tau
        d = r * math.sqrt(random.random())
        x, y = int(cx + d * math.cos(a)), int(cy + d * 0.8 * math.sin(a))
        rel = (y - (cy - r)) / (2 * r)
        shade = PINKS[min(4, max(0, int(rel * 4 + random.randint(-1, 1))))]
        for dx in range(2):
            for dy in range(2):
                xx, yy = x + dx, y + dy
                if wrap_y:
                    yy %= h
                if 0 <= xx < w and 0 <= yy < h:
                    cells[(xx, yy)] = shade

def edge(dest):
    # left-edge tile; the right edge uses it mirrored in CSS. Branch x is periodic in y so the tile repeats.
    random.seed(11)
    W, H = 48, 200
    c = {}
    def bx(y): return 6 + 4 * math.sin(y / H * math.tau) + 2 * math.sin(y / H * 3 * math.tau)
    for y in range(H):
        x = int(bx(y))
        for k in range(-1, 3):
            c[(x + k, y)] = BARK if k < 2 else BARK_HI
    # twigs reaching inward, each ending in a blossom cluster
    for y0, length, rise in [(40, 22, -0.4), (140, 26, 0.35)]:
        x, y = bx(y0), y0
        for i in range(length):
            c[(int(x), int(y) % H)] = BARK
            if i < length * 0.4:
                c[(int(x), int(y + 1) % H)] = BARK
            x += 1
            y += rise + 0.3 * math.sin(i / 4)
        blossom(c, W, H, x, y, 5, 34, wrap_y=True)
    # blossoms hugging the main branch
    for y0 in (90, 185):
        blossom(c, W, H, bx(y0) + 3, y0, 3, 12, wrap_y=True)
    png(c, W, H, f"{dest}/sakura-edge.png")

edge(sys.argv[1])
