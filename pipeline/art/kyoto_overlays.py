"""Generates the Kyoto rain overlay tiles: kyoto-rain.png (drift layer) and kyoto-mist.png (sparkle layer).

kyoto-rain.png is 60x240 with sparse, straight-down streaks: CSS moves it by 0 480px at 2x, so it loops.
kyoto-mist.png is 480x120 dithered haze, densest in a band near the bottom; CSS pans it sideways slowly.
Run: python3 pipeline/art/kyoto_overlays.py app/public
"""
import random, sys
from pixel import Canvas

random.seed(12)
rain = Canvas(60, 240)
for _ in range(11):
    x, y = random.randrange(60), random.randrange(240)
    for k in range(9):
        rain.set(x, (y + k) % 240, "#c8d4e0" if k < 6 else "#8a98a8")
rain.save(f"{sys.argv[1]}/kyoto-rain.png", alpha=True)

mist = Canvas(480, 120)
for y in range(120):
    band = max(0.0, 1 - abs(y - 80) / 34)
    for x in range(480):
        if (x + y) % 2 == 0 and random.random() < band * 0.5:
            mist.set(x, y, "#b4ccbe")
mist.save(f"{sys.argv[1]}/kyoto-mist.png", alpha=True)
