"""Generates the Neon city overlay tiles: neon-rain.png (drift layer) and neon-traffic.png (sparkle layer).

neon-rain.png is 60x240: drops slant 1 across per 4 down, matching the CSS drift of -60px 240px so the tile loops.
neon-traffic.png is 480x90: a few distant flying cars (light plus trail), panned sideways by CSS.
Run: python3 pipeline/art/neon_overlays.py app/public
"""
import random, sys
from pixel import Canvas

random.seed(5)
rain = Canvas(60, 240)
for _ in range(16):
    x, y = random.randrange(60), random.randrange(240)
    for k in range(6):
        rain.set((x - k // 4) % 60, (y + k) % 240, "#8fb0ff" if k < 4 else "#4a5a8a")
rain.save(f"{sys.argv[1]}/neon-rain.png", alpha=True)

traffic = Canvas(480, 90)
for x0, y0, head, tail in [(40, 20, "#ffe6b0", "#5a4a3a"), (210, 52, "#ff5a5a", "#4a2030"), (350, 34, "#ffe6b0", "#5a4a3a"), (430, 70, "#9ff8ff", "#1f4a55")]:
    traffic.set(x0, y0, head)
    for k in range(1, 9):
        if k % 2:
            traffic.set(x0 - k, y0, tail)
traffic.save(f"{sys.argv[1]}/neon-traffic.png", alpha=True)
