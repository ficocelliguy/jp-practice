"""Generates the Kyoto rain banner scene: kyoto-scene.png (320x180).

A small old wooden shop tucked under a heavy green canopy in the hills, at dusk in the rain: pale fluorescent
light from its shelves (not amber, so it doesn't read as the Start button in front of it), a glowing vending machine, hydrangeas, a stone lantern and a wet stone path catching the light.
Lo-fi and cosy: deep greens and teal shadow against a few warm lights.
The shop stands right of centre so desktop shows it beside the content column; on a phone its window shows
past the right of the status card. Everything sits high in the frame so the canopy, roof and window show through the see-through status card on a
phone. Nothing bright goes in the strip behind the status text (about x 115-195, y 8-44).
Run: python3 pipeline/art/kyoto_scene.py app/public
"""
import math, random, sys
from pixel import Canvas, sky, halo

random.seed(21)
W, H = 320, 180
cv = Canvas(W, H)
LEAF = ["#1c3a2c", "#24482f", "#2e5636", "#1a3326"]
LEAF_LT, LEAF_HI = "#3f6e40", "#5a8a4e"
TRUNK, TRUNK_DK = "#2a241e", "#1c1814"
WOOD, WOOD_DK, WOOD_LT = "#4a3424", "#33241a", "#5e4430"
ROOF, ROOF_DK, ROOF_LT = "#2c3438", "#20262a", "#4a565a"
# the shop light is a pale fluorescent cream, kept apart from the theme's amber Start button
WARM, WARM_HOT, WARM_DIM, WARM_FAINT = "#e4e0b8", "#fbfae8", "#5a5a3c", "#2c3226"
GROUND = 78

# misty green depths behind everything, lighter toward a gap in the trees down the path
sky(cv, ["#13221d", "#162822", "#1a2e27", "#1e342c", "#223a31", "#264036"], GROUND)
for y in range(20, GROUND):
    for x in range(100, 170):
        d = math.hypot((x - 136) / 34, (y - 54) / 22)
        if d < 1 and (x + y) % 2 == 0 and random.random() < 1 - d:
            cv.set(x, y, "#34503f" if d > 0.5 else "#3e5c48")

def trunk(x, w, top, bottom, col=TRUNK):
    for y in range(top, bottom):
        sway = int(1.5 * math.sin(y / 11 + x))
        cv.rect(x + sway, y, w, 1, col)
        cv.set(x + sway, y, TRUNK_DK)

def leaves(cx, cy, rx, ry, n, light=True):
    """A clump of small leaves: dark inside, a few lighter leaves catching the light on top."""
    for _ in range(n):
        a, r = random.random() * 6.283, random.random() ** 0.6
        x, y = int(cx + math.cos(a) * rx * r), int(cy + math.sin(a) * ry * r)
        col = random.choice(LEAF)
        if light and y < cy - ry * 0.2 and random.random() < 0.35:
            col = LEAF_LT if random.random() < 0.8 else LEAF_HI
        cv.rect(x, y, 3, 2, col)
        cv.set(x + 1, y - 1, col)

# far trunks in the mist
for x in (96, 112, 150, 168, 184):
    trunk(x, 2, 10, GROUND - 6, "#223630")
# big framing trees left and right
trunk(14, 9, 0, 120)
trunk(36, 5, 10, 100)
trunk(306, 10, 0, 124)
for bx, by, ex, ey in [(20, 30, 70, 14), (40, 40, 92, 26), (308, 26, 250, 10), (306, 44, 274, 30)]:
    for i in range(41):
        t = i / 40
        cv.rect(int(bx + (ex - bx) * t), int(by + (ey - by) * t - 6 * math.sin(t * 3.14)), 2, 2, TRUNK)

# the shop: deep tiled eave, a sign board, a wide window full of shelves, a glass door
SX0, SX1, SBASE = 216, 300, GROUND - 2
WALL_TOP = 40
cv.rect(SX0, WALL_TOP, SX1 - SX0, SBASE - WALL_TOP, WOOD)
for x in range(SX0, SX1, 4):
    cv.rect(x, WALL_TOP, 1, SBASE - WALL_TOP, WOOD_DK)
# roof: sloping planes up to a ridge, tile rows, a deep shadowed eave
for r in range(16):
    y = WALL_TOP - 2 - r
    inset = r * 2
    for x in range(SX0 - 8 + inset, SX1 + 8 - inset):
        cv.set(x, y, ROOF_DK if r % 3 == 0 else ROOF)
    if r % 3 == 1:
        for x in range(SX0 - 8 + inset, SX1 + 8 - inset, 3):
            cv.set(x, y, ROOF_LT)
cv.rect(SX0 - 10, WALL_TOP - 2, SX1 - SX0 + 20, 2, ROOF_LT)
cv.rect(SX0 - 8, WALL_TOP, SX1 - SX0 + 16, 2, "#141818")
# sign board under the eave: cream, with brush-stroke marks, lit from below
cv.rect(234, WALL_TOP + 3, 48, 7, "#d8c8a0")
cv.rect(234, WALL_TOP + 9, 48, 1, "#a89870")
for gx in range(240, 278, 8):
    cv.rect(gx, WALL_TOP + 5, 4, 1, "#3a4a32")
    cv.rect(gx + 1, WALL_TOP + 4, 1, 4, "#3a4a32")
    cv.set(gx + 3, WALL_TOP + 7, "#3a4a32")
# the window: warm light, shelves, packets in muted colours
WX0, WX1, WY0, WY1 = 222, 272, WALL_TOP + 13, SBASE - 6
cv.rect(WX0, WY0, WX1 - WX0, WY1 - WY0, WARM)
for y in range(WY0, WY1):
    for x in range(WX0, WX1):
        if (x - WX0) < 3 or (WX1 - x) < 3 or y - WY0 < 2:
            cv.set(x, y, "#ccc89c")
for sy in range(WY0 + 5, WY1, 6):
    cv.rect(WX0, sy, WX1 - WX0, 1, WARM_DIM)
    for x in range(WX0 + 1, WX1 - 1):
        if random.random() < 0.6:
            cv.rect(x, sy - 3, 1, 3, random.choice(["#c86a4a", "#e8d8a8", "#7aa86a", "#6a8ab8", "#d89a5a", "#f0e0c0"]))
for mx in (WX0 + 16, WX0 + 33):
    cv.rect(mx, WY0, 1, WY1 - WY0, WOOD_DK)
cv.rect(WX0 - 1, WY0 - 1, WX1 - WX0 + 2, 1, WOOD_DK)
cv.rect(WX0 - 1, WY1, WX1 - WX0 + 2, 1, WOOD_DK)
for x in range(WX0 + 4, WX1 - 4, 9):  # a hanging lamp inside
    cv.set(x + 4, WY0 + 1, WARM_HOT)
# glass door, dimmer
cv.rect(278, WY0, 16, SBASE - WY0, "#b8b488")
cv.rect(285, WY0, 1, SBASE - WY0, WOOD_DK)
cv.rect(278, WY0 + 12, 16, 1, WOOD_DK)
# a small red post box and a crate of bottles by the door
cv.rect(160, SBASE - 12, 5, 12, "#a83a2a")
cv.rect(160, SBASE - 12, 5, 1, "#c85a3a")
# window glow spills onto the eave underside and the ground
glow = [(x, y) for x in range(WX0, WX1) for y in range(WY0, WY1)] + [(x, y) for x in range(278, 294) for y in range(WY0, SBASE)]
halo(cv, glow, WARM_FAINT, 3)
cv.rect(WX0, WY0, WX1 - WX0, 1, "#f4f2d8")

# a vending machine to the right of the shop, cool white-blue
VX, VY = 200, 48
cv.rect(VX, VY, 13, SBASE - VY, "#c8d4dc")
cv.rect(VX + 1, VY + 2, 11, 12, "#e8f0f8")
for row in range(3):
    for k in range(5):
        cv.rect(VX + 2 + k * 2, VY + 3 + row * 4, 1, 3, random.choice(["#c84a3a", "#3a7ac8", "#e8c84a", "#5ab86a", "#f0f0f0"]))
cv.rect(VX + 2, VY + 17, 9, 2, "#6a7a88")
cv.rect(VX + 2, SBASE - 6, 9, 3, "#3a4450")
halo(cv, [(VX + i, VY + j) for i in range(13) for j in range(SBASE - VY)], "#2a4048", 3)

# heavy canopy over the top of the frame, darker in the middle behind the status text
for _ in range(34):
    cx = random.randrange(-10, W + 10)
    mid = 115 < cx < 195
    leaves(cx, random.randrange(-4, 14), random.randint(16, 30), random.randint(6, 12), 140, light=not mid)
for cx, cy, rx, ry in [(30, 30, 34, 16), (70, 18, 30, 12), (290, 34, 34, 18), (250, 16, 30, 12),
                       (20, 56, 22, 14), (304, 60, 20, 16), (220, 22, 26, 8)]:
    leaves(cx, cy, rx, ry, 260)
# leaves hanging down over the shop roof
for _ in range(6):
    x = random.randrange(SX0 - 6, SX1 + 6)
    for y in range(18, 18 + random.randint(6, 16), 2):
        cv.rect(x + random.randint(-1, 1), y, 2, 2, random.choice(LEAF))

# ground: wet stone path from the shop down toward the viewer, mossy edges
for y in range(GROUND - 2, H):
    for x in range(W):
        cv.set(x, y, "#18241f" if (x + y) % 3 else "#1c2a23")
# irregular flagstones set in moss, not rows of bricks, widening toward the viewer
stones = []
y = GROUND
while y < H:
    t = (y - GROUND) / (H - GROUND)
    h = 2 + int(t * 7)
    x0, x1 = int(234 - t * 90), int(290 + t * 30)
    x = x0 + random.randint(0, 2)
    while x < x1:
        w = random.randint(h * 2, h * 4)
        sw = min(w, x1 - x)
        col = random.choice(["#2e3634", "#323a37", "#2a3230"])
        for yy in range(y, y + h):
            for xx in range(x, x + sw):
                corner = (xx in (x, x + sw - 1)) and (yy in (y, y + h - 1))
                if not corner:
                    cv.set(xx, yy, col)
                    stones.append((xx, yy))
        cv.rect(x + 1, y, max(1, sw - 2), 1, "#3e4644")
        x += w + random.randint(1, 2)
    y += h + 1
# reflections of the warm window and the vending machine: thin vertical streaks on the wet stones
stone_set = set(stones)
for x in range(WX0, 294, 2):
    top = GROUND + random.randint(0, 3)
    for y in range(top, top + random.randint(8, 34)):
        if (x, y) in stone_set and random.random() < 0.7:
            cv.set(x, y, WARM_DIM if random.random() < 0.75 else "#8a8a5c")
for x in range(VX + 2, VX + 11, 2):
    for y in range(GROUND, GROUND + random.randint(8, 20)):
        if (x, y) in stone_set:
            cv.set(x, y, "#3e5862")
for _ in range(50):  # rain rings and wet glints
    cv.set(*random.choice(stones), "#56625f")

# a stone lantern and hydrangeas on the left, more hydrangeas along the shop front
LX = 70
cv.rect(LX, 56, 9, 3, "#6a6e66")
cv.rect(LX + 2, 52, 5, 4, "#5a5e58")
cv.rect(LX + 1, 59, 7, 6, "#5e625c")
cv.rect(LX + 3, 60, 3, 3, "#e8b066")
halo(cv, [(LX + 3 + i, 60 + j) for i in range(3) for j in range(3)], WARM_FAINT, 2)
cv.rect(LX + 3, 65, 3, 10, "#585c56")
cv.rect(LX, 75, 9, 3, "#4e524c")

def hydrangea(cx, cy, col, col_lt):
    leaves(cx, cy + 4, 10, 5, 30, light=False)
    for _ in range(random.randint(3, 5)):
        hx, hy = cx + random.randint(-8, 8), cy + random.randint(-2, 3)
        for dx, dy in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1)]:
            cv.set(hx + dx, hy + dy, col if (dx + dy) % 2 else col_lt)

for cx, cy, col, lt in [(50, 70, "#5a6ab8", "#8a9ad8"), (92, 72, "#8a5aa8", "#b08ad0"), (30, 80, "#4a7ab8", "#7aa8d8"), (112, 80, "#5a7ac0", "#8aa8e0"),
                        (188, 80, "#6a6ac0", "#9a9ae0"), (226, 80, "#5a7ac0", "#8aa8e0"), (306, 80, "#9a6ab0", "#c09ad0")]:
    hydrangea(cx, cy, col, lt)
# undergrowth on both sides of the path
for cx, cy in [(30, 84), (60, 96), (14, 108), (300, 92), (290, 112), (110, 92), (130, 110), (320, 130), (0, 130)]:
    leaves(cx, cy, 26, 12, 220)

# a few bright rain streaks in front of the lights
for x, y0 in [(180, 46), (196, 52), (214, 44), (236, 50), (262, 54), (118, 58), (204, 60)]:
    for k in range(5):
        cv.set(x, y0 + k, "#d8c8a8" if 168 < x < 250 else "#9fb3c8")

cv.save(f"{sys.argv[1]}/kyoto-scene.png")
