"""Generates the Neon city screen-edge strip: neon-edge.png (48x200, repeats vertically, mirrored on the right).

A conduit with brackets, two loose cables and a few status LEDs: sparse on purpose.
Run: python3 pipeline/art/neon_edge.py app/public
"""
import math, sys
from pixel import Canvas, halo

W, H = 48, 200
cv = Canvas(W, H)
for y in range(H):
    cv.rect(2, y, 4, 1, "#1a1b2e")
    cv.set(3, y, "#2c2f4c")
for by in (30, 130):
    cv.rect(0, by, 9, 3, "#24263c")
    cv.set(8, by + 1, "#3a3d5c")
for y in range(H):
    a = y / H * math.tau
    cv.set(8 + 3 * math.sin(a), y, "#121322")
    cv.set(11 + 4 * math.sin(a * 2 + 1), y, "#0e0f1c")
for x, y, col, dim in [(4, 62, "#3df2ff", "#12505a"), (4, 66, "#3df2ff", "#12505a"), (4, 168, "#ff2a6d", "#5a1630")]:
    cv.set(x, y, col)
    halo(cv, [(x, y)], dim, 1)
# a short vertical neon tube on a bracket
for y in range(92, 112):
    cv.set(16, y, "#ff2a6d")
halo(cv, [(16, y) for y in range(92, 112)], "#4a1228", 1)
cv.rect(9, 94, 7, 1, "#24263c")
cv.rect(9, 109, 7, 1, "#24263c")
cv.save(f"{sys.argv[1]}/neon-edge.png", alpha=True)
