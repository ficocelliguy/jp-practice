"""Tiny pixel-art canvas shared by the theme art scripts: draw into a dict of (x, y) -> "#rrggbb", save as PNG."""
import struct, zlib


class Canvas:
    def __init__(self, w, h):
        self.w, self.h, self.px = w, h, {}

    def set(self, x, y, col):
        x, y = int(x), int(y)
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[(x, y)] = col

    def rect(self, x0, y0, w, h, col):
        for y in range(int(y0), int(y0) + int(h)):
            for x in range(int(x0), int(x0) + int(w)):
                self.set(x, y, col)

    def get(self, x, y):
        return self.px.get((int(x), int(y)))

    def save(self, path, alpha=False):
        """Writes a PNG. Unset pixels are transparent with alpha=True, black otherwise."""
        def pixel(c):
            if c is None:
                return b"\0\0\0\0" if alpha else b"\0\0\0"
            rgb = bytes(int(c[i:i + 2], 16) for i in (1, 3, 5))
            return rgb + b"\xff" if alpha else rgb
        raw = b"".join(b"\0" + b"".join(pixel(self.px.get((x, y))) for x in range(self.w)) for y in range(self.h))
        def chunk(t, d):
            return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
        ihdr = struct.pack(">IIBBBBB", self.w, self.h, 8, 6 if alpha else 2, 0, 0, 0)
        with open(path, "wb") as f:
            f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def sky(cv, bands, bottom):
    """Stepped sky bands down to `bottom`, with a checker-dithered seam between each pair."""
    bh = bottom // len(bands) + 1
    for y in range(bottom):
        i = min(y // bh, len(bands) - 1)
        nxt = bands[min(i + 1, len(bands) - 1)]
        for x in range(cv.w):
            cv.set(x, y, nxt if y % bh >= bh - 2 and (x + y) % 2 == 0 else bands[i])


def halo(cv, pts, col, reach=2):
    """Dithered glow around a set of lit pixels, only over pixels that aren't part of the light itself."""
    lit = set(pts)
    for (x, y) in pts:
        for dy in range(-reach, reach + 1):
            for dx in range(-reach, reach + 1):
                q = (x + dx, y + dy)
                if q not in lit and (q[0] + q[1]) % 2 == 0 and abs(dx) + abs(dy) <= reach:
                    cv.set(q[0], q[1], col)
