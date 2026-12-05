"""Generates the Neon city banner scene: neon-scene.png (320x180).

A dense city that fills the whole width, because on a phone only the middle third shows (behind the top bar,
the see-through status card, and around the lesson card). Towers rise to the top of the frame. Bright signs are
kept out of the strip behind the status text (about x 115-195, y 8-44) so the label stays readable.
Run: python3 pipeline/art/neon_scene.py app/public
"""
import math, random, sys
from pixel import Canvas, sky, halo
from neon_glyphs import draw

random.seed(42)
W, H, HZ = 320, 180, 142
cv = Canvas(W, H)
PINK, PINK_DIM, CYAN, CYAN_DIM, VIOLET, VIOLET_DIM, AMBER, AMBER_DIM = (
    "#ff2a6d", "#6a1838", "#3df2ff", "#145a66", "#b14dff", "#3a1a5a", "#ffb347", "#4a3010")
DIM = {PINK: PINK_DIM, CYAN: CYAN_DIM, VIOLET: VIOLET_DIM, AMBER: AMBER_DIM}
QUIET = (115, 195, 8, 44)  # x0, x1, y0, y1: no bright signs here, the status text sits over it on a phone

def quiet(x, y):
    return QUIET[0] <= x <= QUIET[1] and QUIET[2] <= y <= QUIET[3]

sky(cv, ["#07080f", "#0a0a18", "#0e0b20", "#140c28", "#1c0d30", "#270f38", "#33113e", "#431444"], HZ)
for _ in range(10):
    cv.set(random.randrange(W), random.randrange(0, 30), random.choice(["#8a8fb8", "#5d6290"]))

def windows(x0, y0, w, h, density, palette, step=(3, 4)):
    for y in range(y0 + 2, y0 + h - 1, step[1]):
        for x in range(x0 + 2, x0 + w - 1, step[0]):
            if random.random() < density:
                cv.rect(x, y, 1, 2, random.choice(palette))

def strip(x0, x1, y, col):
    pts = [(x, y) for x in range(x0, x1)]
    for p in pts:
        cv.set(*p, col)
    halo(cv, pts, DIM[col], 1)

def vsign(sx, sy, text, frame_col, glyph_col):
    hgt = len(text) * 9 + 2
    cv.rect(sx, sy, 11, hgt, "#0a0714")
    frame = [(sx + i, sy) for i in range(11)] + [(sx + i, sy + hgt - 1) for i in range(11)]
    frame += [(sx, sy + j) for j in range(hgt)] + [(sx + 10, sy + j) for j in range(hgt)]
    for p in frame:
        cv.set(*p, frame_col)
    for i, ch in enumerate(text):
        draw(cv, ch, sx + 2, sy + 2 + i * 9, glyph_col)
    halo(cv, frame, DIM[frame_col], 2)

def billboard(bx0, by0, w, h, frame_col, art_col):
    cv.rect(bx0, by0, w, h, "#0a0714")
    frame = [(bx0 + i, by0) for i in range(w)] + [(bx0 + i, by0 + h - 1) for i in range(w)]
    frame += [(bx0, by0 + j) for j in range(h)] + [(bx0 + w - 1, by0 + j) for j in range(h)]
    for p in frame:
        cv.set(*p, frame_col)
    for i in range(w - 4):
        y = by0 + h // 2 + int((h // 4) * math.sin(i / 3.2))
        cv.set(bx0 + 2 + i, y, art_col)
        cv.set(bx0 + 2 + i, y + 1, DIM[art_col])
    halo(cv, frame, DIM[frame_col], 1)

# back layer: tall dim towers across the whole width
x = -4
while x < W:
    w = random.randint(10, 22)
    top = random.randint(18, 70)
    cv.rect(x, top, w, HZ - top, "#130e26")
    windows(x, top, w, HZ - top, 0.14, ["#2c2556", "#3a2a5e", "#24365a"])
    if random.random() < 0.5:
        cv.rect(x + w // 2, top - 6, 1, 6, "#130e26")
        cv.set(x + w // 2, top - 7, "#ff3b3b")
    x += w + random.randint(-2, 1)

# front layer: darker towers with brighter windows, reaching to the top of the frame at the sides
fronts = [(-2, 30, 4), (30, 22, 36), (54, 26, 18), (82, 24, 50), (108, 20, 40), (130, 26, 58), (158, 22, 46),
          (182, 28, 30), (212, 24, 54), (238, 30, 8), (270, 22, 42), (294, 28, 2)]
for fx, fw, ftop in fronts:
    cv.rect(fx, ftop, fw, HZ - ftop, "#0b0a18")
    cv.rect(fx, ftop, 1, HZ - ftop, "#1b1832")
    dens = 0.22 if quiet(fx + fw // 2, ftop + 10) else 0.42
    windows(fx, ftop, fw, HZ - ftop, dens, ["#2a5a78", "#3a2f6a", "#8a6a3a", CYAN_DIM, "#7a3a6a", "#c9a25a"])
    # neon strips on a couple of floors, skipping the quiet strip
    for _ in range(2):
        sy = random.randint(ftop + 8, HZ - 24)
        if not quiet(fx + fw // 2, sy):
            strip(fx + 1, fx + fw - 1, sy, random.choice([PINK, CYAN, VIOLET]))

# signs and billboards spread across the width (none inside the quiet strip)
vsign(26, 30, "ラーメン", PINK, CYAN)
vsign(102, 60, "バー", CYAN, PINK)
vsign(178, 52, "ラーメン", VIOLET, CYAN)
vsign(262, 26, "バー", CYAN, PINK)
vsign(302, 58, "ラーメン", PINK, CYAN)
billboard(58, 64, 24, 14, VIOLET, CYAN)
billboard(140, 70, 30, 16, PINK, CYAN)
billboard(214, 36, 22, 14, CYAN, PINK)
# amber shop signs low down
for ax in (12, 86, 196, 282):
    strip(ax, ax + 14, 118, AMBER)

# elevated rail across the scene with a train in the middle
for x in range(W):
    cv.set(x, HZ - 16, "#1a1530")
    cv.set(x, HZ - 15, "#0c0a18")
for px_ in range(8, W, 46):
    cv.rect(px_, HZ - 14, 3, 14, "#0c0a18")
cv.rect(120, HZ - 23, 70, 7, "#141228")
for wx in range(123, 188, 4):
    cv.rect(wx, HZ - 21, 2, 2, "#d9e8ff")
cv.set(189, HZ - 20, "#ffe6b0")

# a few flying cars: light and a short trail
for x0, y0, col in [(70, 14, "#ffe6b0"), (250, 10, "#ff5a5a"), (14, 22, "#ffe6b0"), (300, 18, "#ff5a5a")]:
    cv.set(x0, y0, col)
    for k in range(1, 7):
        if k % 2:
            cv.set(x0 + (k if col == "#ff5a5a" else -k), y0, "#3a3050")

# wet street: dark, with smeared reflections of the neon above
for y in range(HZ, H):
    for x in range(W):
        cv.set(x, y, "#09080f" if (y // 2) % 2 else "#0b0a14")
for x in range(W):
    col = None
    for y in range(HZ - 70, HZ - 1):
        c = cv.get(x, y)
        if c in DIM:
            col = c
    if col:
        for y in range(HZ + 1, H, 2):
            if random.random() < 0.4 - (y - HZ) / 120:
                cv.set(x + random.randint(-1, 1), y, DIM[col])
for _ in range(40):
    cv.rect(random.randrange(0, W - 8), random.randrange(HZ + 2, H), random.randint(3, 9), 1, "#161528")

cv.save(f"{sys.argv[1]}/neon-scene.png")
