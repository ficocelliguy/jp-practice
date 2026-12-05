"""Generates the Kyoto rain screen-edge strip: kyoto-edge.png (48x200, repeats vertically, mirrored on the right).

Two bamboo culms with nodes and a few sprays of leaves: sparse on purpose.
Run: python3 pipeline/art/kyoto_edge.py app/public
"""
import random, sys
from pixel import Canvas

random.seed(4)
W, H = 48, 200
cv = Canvas(W, H)
for x0, w, node_gap, shade in [(2, 4, 34, ("#4a5a3a", "#6a7a52", "#33402a")), (10, 3, 41, ("#3f4e33", "#5a6a46", "#2d3824"))]:
    body, hi, dark = shade
    for y in range(H):
        cv.rect(x0, y, w, 1, body)
        cv.set(x0 + 1, y, hi)
    for y in range(node_gap // 2, H, node_gap):
        cv.rect(x0 - 1, y, w + 2, 1, dark)
        cv.rect(x0, y + 1, w, 1, hi)
# a few sprays of narrow leaves angling inward
for y0, x0 in [(30, 13), (104, 6), (150, 13)]:
    for k in range(3):
        ly = y0 + k * 4
        for i in range(9 - k):
            cv.set(x0 + 1 + i, ly + i // 3, "#56683e" if i < 5 else "#3e4e30")
for _ in range(14):  # raindrops caught on the culms
    cv.set(random.choice([3, 4, 11]), random.randrange(H), "#9fb3c8")
cv.save(f"{sys.argv[1]}/kyoto-edge.png", alpha=True)
