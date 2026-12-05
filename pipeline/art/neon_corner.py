"""Generates the Neon city corner piece: neon-corner.png (24x60), a tall tower at the left screen edge that runs
up past the top of the screen, with lit windows, two neon ledges and a cyan neon strip up its right edge.
CSS shows it at 4x and fades its bottom out behind the dock. Run: python3 pipeline/art/neon_corner.py app/public
"""
import random, sys
from pixel import Canvas, halo

random.seed(14)
W, H = 24, 60
cv = Canvas(W, H)
BODY, EDGE, UNLIT = "#0b0a18", "#1e1a34", "#15132a"
LIT = ["#c9a25a", "#e8d8a8", "#2a5a78", "#7a3a6a", "#8a6a3a"]
CYAN, CYAN_DIM, PINK, PINK_DIM, VIOLET, VIOLET_DIM = "#3df2ff", "#145a66", "#ff2a6d", "#5a1630", "#b14dff", "#3a1a5a"

cv.rect(0, 0, 19, H, BODY)
cv.rect(18, 0, 1, H, EDGE)
for y in range(1, H - 1, 4):
    for x in range(1, 17, 3):
        cv.rect(x, y, 2, 2, random.choice(LIT) if random.random() < 0.45 else UNLIT)
for y, col, dim in [(22, PINK, PINK_DIM), (41, VIOLET, VIOLET_DIM)]:
    ledge = [(x, y) for x in range(0, 19)]
    for p in ledge:
        cv.set(*p, col)
    halo(cv, ledge, dim, 1)
strip = [(19, y) for y in range(H)]
for p in strip:
    cv.set(*p, CYAN)
for y in range(H):
    if y % 2 == 0:
        cv.set(20, y, CYAN_DIM)
    if y % 4 == 1:
        cv.set(21, y, CYAN_DIM)
cv.save(f"{sys.argv[1]}/neon-corner.png", alpha=True)
