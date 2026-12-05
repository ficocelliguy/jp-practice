"""Generates the Sakura night banner scene: sakura-scene.png. Run: python3 pipeline/art/sakura_scene.py app/public"""
import math, random, sys

W, H = 320, 180  # pixel grid; each cell is one "pixel" of the art
random.seed(7)
grid = {}

def px(x, y, c):
    if 0 <= x < W and 0 <= y < H:
        grid[(x, y)] = c

def rect(x0, y0, w, h, c):
    for y in range(y0, y0 + h):
        for x in range(x0, x0 + w):
            px(x, y, c)

# sky: stepped bands with a dithered seam between each, deep indigo down to dusk plum near the horizon
bands = ["#0d0e22", "#111230", "#16163a", "#1c1a42", "#241d4a", "#2e2150", "#3b2554", "#4a2a58", "#5a2f5a"]
horizon = 132
bh = horizon // len(bands) + 1
for y in range(horizon):
    i = min(y // bh, len(bands) - 1)
    c = bands[i]
    if i + 1 < len(bands) and y % bh >= bh - 3:
        for x in range(W):
            px(x, y, bands[i + 1] if (x + y) % 2 == 0 and y % bh >= bh - 2 else c)
    else:
        for x in range(W):
            px(x, y, c)

# static stars
for _ in range(70):
    x, y = random.randrange(W), random.randrange(0, 90)
    px(x, y, random.choice(["#f4ede6", "#cfc8f0", "#ffd9e6"]))
for x, y in [(40, 20), (210, 14), (280, 36), (110, 46), (250, 70)]:
    for dx, dy in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)]:
        px(x + dx, y + dy, "#ffffff" if (dx, dy) == (0, 0) else "#bdb6e6")

# moon with a stepped halo
mx, my, mr = 160, 44, 15
for y in range(my - mr - 10, my + mr + 11):
    for x in range(mx - mr - 10, mx + mr + 11):
        d = math.hypot(x - mx, y - my)
        if d <= mr:
            px(x, y, "#f6e7c8")
        elif d <= mr + 4 and (x + y) % 2 == 0:
            px(x, y, "#5b4d7a")
        elif d <= mr + 9 and (x + y) % 4 == 0:
            px(x, y, "#3a2e62")
for cx, cy, r in [(154, 39, 3), (166, 49, 2), (162, 36, 1), (152, 50, 2)]:
    for y in range(cy - r, cy + r + 1):
        for x in range(cx - r, cx + r + 1):
            if math.hypot(x - cx, y - cy) <= r:
                px(x, y, "#e6d3ae")

# near hills
for x in range(W):
    top = int(horizon - 9 - 6 * math.sin(x / 23) - 3 * math.sin(x / 9))
    for y in range(top, horizon):
        px(x, y, "#1d1838")

# water with moon and lantern reflections
water = ["#1a1636", "#1e1940", "#18142f"]
for y in range(horizon, H):
    for x in range(W):
        px(x, y, water[(y // 3) % 3])
for _ in range(46):
    y = random.randrange(horizon + 2, H)
    rect(random.randrange(0, W - 8), y, random.randint(3, 8), 1, random.choice(["#2e2a52", "#3a2f5e", "#4a3560"]))

# pagoda (left)
def pagoda(bx, base):
    roof, wall, lit = "#120e24", "#1b1532", "#ffcf7a"
    tiers = 5
    y = base
    for t in range(tiers):
        ww = 22 - t * 3
        wh = 7
        rect(bx - ww // 2, y - wh, ww, wh, wall)
        for wx in range(bx - ww // 2 + 2, bx + ww // 2 - 2, 4):
            rect(wx, y - wh + 2, 2, 3, lit)
        y -= wh
        rw = ww + 10
        rect(bx - rw // 2, y - 2, rw, 2, roof)
        rect(bx - rw // 2 - 2, y - 3, 2, 1, roof)
        rect(bx + rw // 2, y - 3, 2, 1, roof)
        y -= 2
    rect(bx - 1, y - 14, 2, 14, roof)
    for k in range(4):
        rect(bx - 3, y - 4 - k * 3, 6, 1, roof)
    rect(bx - ww, base, 2 * ww + 8, 3, roof)
pagoda(40, 140)

# torii (right)
def torii(bx, base):
    red, dark = "#d8443a", "#8f2a2a"
    rect(bx - 11, base - 30, 3, 30, red)
    rect(bx + 8, base - 30, 3, 30, red)
    rect(bx - 16, base - 33, 32, 3, red)
    rect(bx - 18, base - 35, 36, 2, dark)
    rect(bx - 13, base - 25, 26, 2, red)
    rect(bx - 1, base - 31, 2, 6, red)
torii(282, 140)

# cherry trees
pinks = ["#ffd3e1", "#ffb7cf", "#ff9eb8", "#e7799d", "#c45d86"]
def blossom(cx, cy, r, n):
    for _ in range(n):
        a = random.random() * math.tau
        d = r * math.sqrt(random.random())
        x, y = int(cx + d * math.cos(a)), int(cy + d * 0.7 * math.sin(a))
        shade = pinks[min(4, max(0, int((y - (cy - r * 0.7)) / (r * 1.4) * 4 + random.randint(-1, 1))))]
        for dx in range(2):
            for dy in range(2):
                px(x + dx, y + dy, shade)

def tree(bx, base, lean, size):
    trunk = "#2a1a2a"
    x = bx
    for y in range(base, base - size, -1):
        rect(int(x), y, 3, 1, trunk)
        x += lean
    top = (int(x), base - size)
    for dx, dy, r in [(0, 0, size * 0.8), (-size * 0.7, 6, size * 0.6), (size * 0.7, 5, size * 0.6), (0, -size * 0.4, size * 0.55)]:
        blossom(top[0] + dx, top[1] + dy, r, int(r * r * 2.2))

tree(12, 160, 0.15, 26)
tree(78, 168, -0.2, 20)
tree(250, 168, 0.2, 18)
tree(306, 162, -0.15, 26)

# overhanging branches in the top corners
def branch(x0, y0, dx, length):
    x, y = x0, y0
    for i in range(length):
        rect(int(x), int(y), 2, 2, "#2a1a2a")
        x += dx
        y += 0.35 + 0.25 * math.sin(i / 6)
        if i % 9 == 4:
            blossom(int(x), int(y) + 3, 6, 40)
    blossom(int(x), int(y), 7, 60)
branch(-2, 4, 1, 48)
branch(W + 1, 10, -1, 44)

# ground strip under the trees
for x in range(W):
    if x < 100 or x > 230:
        rect(x, 166 + int(2 * math.sin(x / 7)), 1, H, "#120e24")
for _ in range(120):
    x = random.choice([random.randrange(0, 100), random.randrange(230, W)])
    px(x, random.randrange(164, H), random.choice(pinks[1:4]))

dest = sys.argv[1]

import zlib, struct, os
def to_png(cells, w, h, path):
    def hexrgb(c): return bytes(int(c[i:i + 2], 16) for i in (1, 3, 5))
    raw = b"".join(b"\x00" + b"".join(hexrgb(cells.get((x, y), "#000000")) for x in range(w)) for y in range(h))
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    open(path, "wb").write(png)
to_png(grid, W, H, f"{dest}/sakura-scene.png")
