"""Generates the Kyoto rain corner piece: kyoto-corner.png (48x40), a close maple branch reaching in from the
screen's top-left, just turning: mostly dark green with lit edges, a few leaves gone red-orange, rain dripping
off them. It's darker than the canopy behind it so it reads as nearer, and the warm leaves keep it from
vanishing into the green. CSS shows it at 4x along the top bar, above the status card.
Run: python3 pipeline/art/kyoto_corner.py app/public
"""
import math, random, sys
from pixel import Canvas

random.seed(8)
W, H = 48, 40
cv = Canvas(W, H)
BRANCH, BRANCH_LT = "#1a1512", "#3a2c22"
DARK = ["#10201a", "#142a1e", "#183222"]
WARM = ["#a8401e", "#c0522a", "#b84a24"]
RIM, RIM_HI, WARM_RIM, WARM_HI = "#4e8a4a", "#8ac060", "#e8803a", "#f8b060"
MAPLE = [".X.X.", "XXXXX", ".XXX.", "XXXXX", "..X.."]

def maple(x, y, warm, lit):
    body, rim, hi = (WARM, WARM_RIM, WARM_HI) if warm else (DARK, RIM, RIM_HI)
    for j, row in enumerate(MAPLE):
        for i, c in enumerate(row):
            if c == "X":
                cv.set(x + i, y + j, random.choice(body))
    if lit:  # light catching the upper edge
        for i, c in enumerate(MAPLE[0]):
            if c == "X":
                cv.set(x + i, y, rim if random.random() < 0.7 else hi)
        cv.set(x, y + 1, rim)
        cv.set(x + 4, y + 1, rim)

def branch_y(i):
    return 3 + i * 0.16 + 1.5 * math.sin(i / 9)

for i in range(46):
    w = 3 if i < 14 else 2 if i < 32 else 1
    y = int(branch_y(i))
    cv.rect(i, y, 1, w, BRANCH)
    cv.set(i, y, BRANCH_LT)
# a twig dipping down at the screen edge, and one near the tip
for tx, n in ((3, 18), (36, 7)):
    for k in range(n):
        cv.set(tx + k // 5, int(branch_y(tx)) + 2 + k, BRANCH)
spots = [(i + random.randint(-2, 1), int(branch_y(i)) + random.randint(-6, 3)) for i in range(-2, 46, 2)]
spots += [(i + random.randint(-2, 2), int(branch_y(i)) + random.randint(-6, 4)) for i in range(0, 22, 3)]
spots += [(1 + k // 5 + random.randint(-2, 1), int(branch_y(3)) + 4 + k) for k in range(0, 18, 4)]
spots += [(34 + k // 5, int(branch_y(36)) + 3 + k) for k in range(0, 7, 4)]
random.shuffle(spots)
for n, (x, y) in enumerate(spots):
    maple(x, y, warm=n % 5 == 0, lit=random.random() < 0.6)

# drops falling from the leaf tips
for x, y in [(8, 15), (19, 13), (27, 15), (40, 17), (14, 20), (31, 21), (5, 27)]:
    cv.set(x, y, "#a8c0d0")
cv.save(f"{sys.argv[1]}/kyoto-corner.png", alpha=True)
