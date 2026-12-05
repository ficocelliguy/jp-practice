"""Generates app/public/sakura-status.png: the Itsukushima floating torii standing in water, for the status card."""
import math, random, struct, sys, zlib

random.seed(3)
W, H, HZ = 320, 80, 40
c = {}
def px(x, y, col):
    if 0 <= x < W and 0 <= y < H:
        c[(x, y)] = col
def rect(x0, y0, w, h, col):
    for y in range(y0, y0 + h):
        for x in range(x0, x0 + w):
            px(x, y, col)

sky = ["#15152f", "#17163a", "#1b1940", "#211b47", "#291e4d", "#322152"]
bh = HZ // len(sky) + 1
for y in range(HZ):
    i = min(y // bh, len(sky) - 1)
    nxt = sky[min(i + 1, len(sky) - 1)]
    for x in range(W):
        px(x, y, nxt if y % bh >= bh - 2 and (x + y) % 2 == 0 else sky[i])
for _ in range(30):
    px(random.randrange(80, W), random.randrange(0, 30), random.choice(["#f4ede6", "#cfc8f0", "#ffd9e6"]))

for x in range(W):
    top = int(HZ - 5 - 4 * math.sin(x / 24) - 2 * math.sin(x / 9))
    for y in range(top, HZ):
        px(x, y, "#1d1838")

water = ["#1a1636", "#1d1940", "#18142f"]
for y in range(HZ, H):
    for x in range(W):
        px(x, y, water[(y // 2) % 3])

RED, RED_LT, RED_DK, CAP, CAP_LT, PLAQUE, GOLD = "#d8443a", "#ef6a55", "#a3302b", "#18101a", "#3a2a38", "#241821", "#d9b25a"
tor = {}
def t(x0, y0, w, h, col):
    for y in range(y0, y0 + h):
        for x in range(x0, x0 + w):
            tor[(x, y)] = col

bx, top, base = 262, 8, 62
# kasagi: a thick black cap whose ends sweep upward (sori), with a red shimaki beam under it
half = 36
for x in range(bx - half, bx + half + 1):
    r = abs(x - bx) / half
    lift = round(6 * r ** 3)
    y0 = top + 4 - lift
    t(x, y0, 1, 4, CAP)
    tor[(x, y0)] = CAP_LT
    if abs(x - bx) <= half - 5:
        t(x, y0 + 4, 1, 4, RED)
        tor[(x, y0 + 7)] = RED_DK
# the cap's cut ends angle back underneath
for side in (-1, 1):
    tor[(bx + side * half, top + 4 - 6 + 3)] = None
# gakuzuka: centre post with a gold-edged plaque
t(bx - 2, top + 11, 5, 9, RED_DK)
t(bx - 5, top + 11, 11, 9, GOLD)
t(bx - 4, top + 12, 9, 7, PLAQUE)
t(bx - 1, top + 14, 3, 1, GOLD)
t(bx - 1, top + 16, 3, 1, GOLD)
# nuki: lower crossbeam running out past the pillars, with dark wedges where it passes through them
t(bx - 28, top + 20, 57, 3, RED)
t(bx - 28, top + 22, 57, 1, RED_DK)
# main pillars, splayed slightly, lit on the left and shaded on the right, black band at the waterline
for y in range(top + 6, base):
    lean = (y - top) // 18
    for side in (-1, 1):
        x0 = bx + side * 18 - 2 + side * lean
        t(x0, y, 5, 1, RED)
        tor[(x0, y)] = RED_LT
        tor[(x0 + 4, y)] = RED_DK
        if y >= base - 4:
            t(x0, y, 5, 1, CAP)
for side in (-1, 1):
    t(bx + side * 18 - 3, top + 20, 7, 3, RED_DK)
# support posts (sode-bashira) either side of each pillar, each with a little black roof, tied to the pillar
for side in (-1, 1):
    for off in (-8, 8):
        x0 = bx + side * 18 + off - 1 + side
        t(x0, top + 30, 3, base - top - 30, RED)
        t(x0 + 2, top + 30, 1, base - top - 30, RED_DK)
        t(x0 - 1, top + 28, 5, 2, CAP)
        t(x0, base - 3, 3, 3, CAP)
    lo = bx + side * 18 - 7 + side
    t(lo - 1, top + 38, 18, 2, RED)

for (x, yy), col in tor.items():
    if col is None:
        continue
    px(x, yy, col)
    ry = 2 * base - yy - 1
    if base <= ry < H and (ry - base) % 4 != 3:
        shade = "#141029" if col in (CAP, CAP_LT) else "#7a2e3a" if col != GOLD else "#8a7040"
        px(x + (1 if (ry // 4) % 2 else 0), ry, shade)
# light ripples where the posts meet the water
for x in range(bx - 32, bx + 33):
    if (x, base - 1) in tor:
        px(x, base, "#4a3f70")
for _ in range(26):
    y = random.randrange(HZ + 1, H)
    rect(random.randrange(0, W - 6), y, random.randint(2, 7), 1, random.choice(["#2e2a52", "#3a2f5e"]))

def rgb(col): return bytes(int(col[i:i + 2], 16) for i in (1, 3, 5))
raw = b"".join(b"\0" + b"".join(rgb(c[(x, y)]) for x in range(W)) for y in range(H))
def chunk(t_, d): return struct.pack(">I", len(d)) + t_ + d + struct.pack(">I", zlib.crc32(t_ + d))
open(f"{sys.argv[1]}/sakura-status.png", "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))
