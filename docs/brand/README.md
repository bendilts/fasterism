# The name and the mark

**Fasterism** is *fast* and *asterism*: an asterism is a pattern of stars that is not one of the constellations, and
the app's workflows are patterns of steps. The name mark is written **f/asterism**: `f/` is how a lens's aperture
is written (f/4, f/5.6), a nod to photography, and it sets *asterism* apart as the core of the name. In running
text the name is plain *Fasterism*.

| File | What it is |
| --- | --- |
| `icon.svg` | The icon: an asterism of five stars drawn as an italic *f* with a flat top, its slanted stem the slash of `f/`, the brightest star gold, on a night-sky tile. The same file is the app's `web/public/icon.svg`. |
| `icon-512.png` | The icon as a picture, for where SVG is not taken. `web/public/favicon.ico` (16, 32, 48 px) and `apple-touch-icon.png` (180 px) are made from `icon.svg` with `rsvg-convert`. |
| `logo.svg`, `logo-dark.svg` | The icon beside the name mark, for light and for dark backgrounds. |

Colours: the gold of the bright star and of `f/` is `#ffd27a` in the icon and `#d9a43c` (dark backgrounds) or
`#a87418` (light) in text, the `--brand-gold` token of `web/src/styles/_tokens.scss`; the sky runs from `#1b2a4c`
to `#080c17`; the lines between the stars are `#9fb8e8`. The header of the app shows the icon and the name mark
(`web/src/app/app.html`, `.wordmark`).
