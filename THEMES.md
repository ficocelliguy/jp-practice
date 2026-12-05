# Themes

Settings → Display → Theme picks one of:

- **Dark** (`dark`): the plain default, with a faint seigaiha wave pattern and a soft blue glow at the top that
  fade into the background, and a hairline under the dock. The orb has a faint ripple of rings in every state; idle is deep blue with a slow glow. It doesn't use the scenic layout.
- **Sakura night** (`sakura`): a pixel-art night with a moon, pagoda, cherry trees and the Miyajima floating torii.
- **Neon city** (`neon`): a rainy cyberpunk night with dense neon towers, signs and flying traffic.
- **Kyoto rain** (`kyoto`): a small wooden shop glowing under a heavy green canopy in gentle rain, with hydrangeas and wet flagstones.

`settings.theme` sets `<html data-theme>`. Every theme except Dark also sets `data-scenic`, which switches on the
shared layout at the end of `app/src/style.css`. A scenic theme only fills in variables and adds a few rules of
its own.

## Layout preferences

Michael worked these out by hand on Sakura night, one round of feedback at a time. Start any new theme from
them.

- **Readable transcript first.** The conversation sits on a solid panel, about 88% opaque, behind the text. The
  panel fades out softly on every side and never ends on a hard border. The fade is short (14px on a phone, 40px
  wider) so the Partner/You labels stay on solid background. The fade applies to the background only, never the
  text.
- **Decoration goes up top.** A pixel-art scene is a banner behind the top of the page. The sticky dock paints
  the same scene at the same size and offset, so the scene runs unbroken behind the status card and Start
  button, and the dock still hides transcript text that scrolls under it.
- **The status card either has its own small, detailed scene or lets the banner show through.** Sakura night
  shows the Miyajima torii on the card's right, darkened toward the left for the text. A scene like this should
  be detailed enough to read as the real thing and big enough to fill the card's height. Neon city and Kyoto
  rain have no card scene: the card is 60% opaque, with no blur, so the banner shows through it
  (`--status-bg`, `--status-glass: none`).
- **When the banner shows through the card, fill the whole width.** On a phone only the middle third of the
  banner shows, so a dense city works better there than detail at the sides. Keep bright signs out of the
  strip right behind the status text. Neon city and Kyoto rain also use a taller banner
  (`--banner: min(560px, 72vh)`).
- **Put the interesting part high in the frame.** On a phone the whole scene height fits the banner, so art rows
  0-45 sit behind the status card, 47-65 behind Start, and 71-113 behind the lesson card. Kyoto rain's first
  draft had its town behind Start and the lesson card, which left plain sky in the status card. Its second
  draft (a stone lane of machiya) read as too urban, with paving like brick; the user wanted it rural. The
  current one, a warm-lit shop under a green canopy, stands right of centre for desktop and uses `--scene-x: 80%`
  on phones to pan it into view. Raise the focal
  objects, and set `--scene-anchor` low (0.1) so desktop, which crops the top and bottom, shows them too.
- **Keep scene lights apart from the accent.** A bright patch of the banner that sits right behind the Start
  button shouldn't share its colour. Kyoto rain's shop window was amber like the button, so the window and the
  button blurred together; the window is now pale cream.
- **Keep the bottom calm.** The banner fades into the plain background. Animated overlays (stars, petals, rain,
  traffic) move only inside the banner.
- **Subtle screen edges.** Sparse decoration runs down both sides, dimmed to 70%. On a phone it shows in a 44px
  strip at half size. Busy edges were turned down.
- **A small corner piece** reaches in from the screen's top-left corner, over the empty left side of the top bar,
  clear of the status text. Keep it to one piece, not a row of objects. It can run off the screen edge and
  behind the see-through status card. Neon city uses a tall tower rising past the top of the screen, whose
  bottom fades out before the Start button. A big hanging カラオケ sign was tried there and dropped: it
  competed with the UI however it was dimmed or placed. Make the piece contrast with the banner behind it:
  Kyoto rain's first leafy branch used the canopy's greens and vanished; its replacement is darker, with lit
  leaf edges and a few red-orange leaves. A wind chime hung from it was dropped: at 4x it hung right under
  the mic orb and read as part of it.
- **Nothing important behind the centre column.** The content column covers the middle of the banner. Put the
  focal objects at the sides and keep the middle to sky, haze or far skyline. A half-hidden mountain looked odd.
- **Original pixel art.** Scripts in `pipeline/art/` generate all of it: crisp pixels, scaled up with
  `image-rendering: pixelated`. Don't copy another site's or game's artwork.

## Variables a scenic theme sets

Put them on `:root[data-theme="<name>"]` (see the two existing blocks).

| Variable | What it is |
| --- | --- |
| `--bg`, `--text`, `--muted`, `--line`, `--chip`, `--field`, `--group`, `--panel`, `--paused` | base colours, as in Dark |
| `--partner`, `--teacher`, `--repeat`, `--you` | transcript speaker colours |
| `--listening`, `--thinking`, `--speaking` | orb state colours |
| `--accent`, `--on-accent` | Start button and selected chips |
| `--glow` | accent as bare RGB numbers (`255 42 109`), used for glows at several opacities |
| `--glass` | backdrop filter for panels |
| `--radius` | panel corner radius (default 14px) |
| `--rule`, `--rule-anim` | gradient for the glowing line under the dock; optional animation |
| `--banner` | banner height (default `min(440px, 58vh)`) |
| `--scene-img`, `--scene-anchor`, `--scene-x` | 320x180 banner image; vertical anchor (default 0.72); horizontal position (default `center`), e.g. panned right on phones so a side focal object shows |
| `--sparkle`, `--sparkle-anim`, `--sparkle-to`, `--sparkle-height`, `--sparkle-opacity` | upper-banner overlay (stars, traffic, mist); `cruise` pans it to `--sparkle-to`; height as a fraction of the banner (default 0.45) |
| `--drift`, `--drift-anim`, `--drift-to`, `--drift-opacity` | whole-banner overlay (petals, rain); `drift` moves it by `--drift-to`, a whole number of tiles so it loops |
| `--status-img`, `--status-tint` | status-card scene (or `none`); tint as bare RGB for the left-side darkening |
| `--status-bg`, `--status-glass` | replace the card's whole background and its backdrop filter (for a see-through card) |
| `--edge-img` | 48x200 strip, seamless vertically, mirrored on the right |
| `--corner-img`, `--corner-w`, `--corner-h`, `--corner-x`, `--corner-y`, `--corner-filter`, `--corner-mask`, `--corner-anim` | corner piece size (default 128x44, 2x a 64x22 image), offset from the screen's top-left (negative pushes it off the edge), and optional filter, mask and animation |
| `--sheet`, `--sheet-card`, `--sheet-dialog` | transcript panel, wrap-up cards inside it, dialogs and the lookup sheet |
| `--orb-idle`, `--orb-glow` | idle orb background and its glow colour |

## Adding a theme

1. Write the art scripts in `pipeline/art/<name>_*.py` using `pixel.py` (a small canvas that saves PNGs). Name
   the outputs `app/public/<name>-*.png`, then run each script with `app/public` as its argument.
2. Add the variable block, plus any theme-only touches, to the end of `app/src/style.css`.
3. Add the theme to `Theme` and `THEME_COLOR` in `app/src/main.ts`, and an `<option>` in `app/index.html`.
4. Preview it with `npx vite` and Chrome at phone width and desktop width. Check that the transcript is readable,
   that nothing important sits behind the centre column, and that the status-card scene fills the card.

## Art scripts

| Script | Output |
| --- | --- |
| `sakura_scene.py` | `sakura-scene.png` banner |
| `sakura_status.py` | `sakura-status.png` floating torii |
| `sakura_edge.py` | `sakura-edge.png` cherry branch strip |
| `sakura_corner.py` | `sakura-corner.png` corner branch |
| `neon_scene.py` | `neon-scene.png` banner |
| `neon_edge.py` | `neon-edge.png` conduit, cables and LEDs |
| `neon_corner.py` | `neon-corner.png` tall tower at the left edge (24x60, shown at 96x240, bottom faded) |
| `neon_overlays.py` | `neon-rain.png`, `neon-traffic.png` |

| `kyoto_scene.py` | `kyoto-scene.png` banner |
| `kyoto_edge.py` | `kyoto-edge.png` bamboo |
| `kyoto_corner.py` | `kyoto-corner.png` close maple branch with a few red leaves (48x40, shown at 192x160) |
| `kyoto_overlays.py` | `kyoto-rain.png` (straight-down rain), `kyoto-mist.png` (green-grey) |

`neon_glyphs.py` holds 7x7 katakana for the neon signs, set for vertical text. `sakura-stars.svg` and
`sakura-petals.svg` are hand-edited SVGs. `dark-waves.svg` is Dark's 40x20 seigaiha tile.
