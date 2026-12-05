# W5: the map, its list, and the displays' panels

Phase W5 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
the map and its List tab, the displays' text in the world at three
distances, and the Inspect and Read overlay, in all six styles. Run on
2026-12-05 and 6 on the laptop `w1-notes.md` names (Apple M1, Chrome 158,
ANGLE Metal), beside the Godot client's web package v0.0.4 in the same
Chrome and the repository's own captures. **Every feed is a fixture;
nothing here is accepted.**

## What is built

| Web (`src/`) | Godot | What it is |
|---|---|---|
| `core/map/map_model.ts` | `core/map/map_model.gd` | places, projection, filter, search, selection, occupancy, label placement |
| `core/map/map_theme.ts` | `core/map/map_theme.gd` | a style's `map` block over the default |
| `core/map/map_screen.ts`, `.css` | `core/map/map_screen.gd` | the map screen: picture, pins, plates, route, compass, scale bar, you are here, legend, List tab, card, hints, notice |
| `core/ui/panel_screen.ts`, `.css` | `core/ui/panel_screen.gd` | the Inspect and Read overlay |
| `styles/surfaces.ts` | `styles/surfaces.gd` | what a display says far, near and open; and `Label3D`, the 3D packs' text |
| `styles/style_pack.ts` | `style_pack.gd` | `requestMap` (the plain picture), `mapMinutes`, `mapExposure`, `standIn`; `setSurfaces`, `updateSurfaces`, `surfaceText`, `makeSurface`, `showSurface` |
| `styles/pack_3d.ts` | `pack_3d.gd` | `makeSurface`, `displayFace`, `showSurface`, `textSize`; `requestMap`, `hideForMap`, `takeMap`, `restoreAfterMap` |
| `styles/pixel_art/pack.ts` | `pixel_art/pack.gd` | `makeSurface`, `showSurface`, `labelLines`; `requestMap` and the plan's `map*` helpers |
| `core/style_host.ts` | `style_host.gd` | `surfaces`, `updateSurfaces`, `requestMap` with the kept picture, `mapReady` |
| `main.ts` | `main.gd` | `openMap`, `mapOpen`, `onMapIntent`, `you`, `youFacing`, `onMapGo`, `goRoom`, `surfaceFocus`, `readFromMap`; and, until the player's port carries them, `onReadBegan`, `onReadEnded`, `openPanel`, `panelOf`, `sourceOf`, `displays` |

The map's icons are the Godot client's own (`city/godot/core/map/icons/`),
copied to `map/` beside the page by the build (`tools/pack_files.ts`) and
served there by the dev server, and fetched only as the map opens.

## How to reach each thing

- **The map**: `?style=<style>&as=none&map` (or `&place=room:plaza`; an
  unknown place says "No place called …" on the map); M or the left-stick
  press in play; Map in the game menu (Esc or Start); Map & read on the
  title (`?title`).
- **A display far, near and open** (this branch has no walking player):
  the orbit camera is stood where the Godot capture probe stands it
  (`tools/probes/capture_interact.gd`: the board's face, the bearing out
  of the board plus 35°, 8° down, 3.2 m off; far, 12 m out in front, 4 m
  behind), by `tools/capture.mjs --eval` of a script that sets the rig;
  for open it calls `Main.openPanel`. Pixel art's view is set as the
  probe sets it: three screen pixels a pixel, 3.5 m over the board. With
  no player, the level of detail is measured from the camera's ground
  point, as main.gd measures it with none.

## The passes, in the real browser

All in the installed Chrome with its GPU, the built site, driven only
through the DevTools protocol by `tools/capture.mjs --steps`; the page's
state read after each step (`Main.map`, its tab, selection, filter, zoom,
pan, card, picture and whether the main view's 3D is held).

**Keyboard alone** (1280 × 720, `?style=voxel&as=none&crowd=60`): M opened
the map (picture in, 3D held, framed at 1.41×); ↑ ← selected the Park
(from the public view's ground point) and its card showed; 1 filtered to
Workshop and let the selection go, 1 again cleared it; = = zoomed to 1.91,
− to 1.66; the wheel over the map to 1.86, a drag of 120 px panned by
120; Tab went to the List with the focus in the search field; ↓ selected
the first row under the Guild hall, its bookshelf; Enter read it (the
overlay over the map, "Nothing to read here yet"); ↓ scrolled; Esc closed
the overlay back to the list; Tab, Esc closed the map (3D back); Esc
opened the game menu, ↓ to Map, Enter opened the map again; → selected the
Avenue stop, Enter went there: the map and the menu closed, the view
flew. No errors.

**A controller alone** (`--pad`, the synthetic standard pad): the
left-stick press opened the map; up, left selected the Park; X cycled the
filter round all four and back; RT held zoomed to 2; the left stick held
right panned (−326 px, clamped); LT held zoomed out to 1 with no pan; Y
went to the List; down selected the bookshelf; A read it; B closed the
overlay; up selected the Guild hall; A went there and the map closed.

**The title** (`?title`): ↓ to Map & read, Enter opened the map over the
title; → selected the Avenue stop; Enter flew the title camera there and
the title stayed.

**Touch** (390 × 844, a pixel ratio of 2, `--touch`): a tap on the hints
opened the game menu; Map opened the map (the narrow layout: legend under
the tabs, card under the map); List; a tap on the noticeboard's row
selected it; Read opened its overlay; Close; the Map tab; a tap on the
Park's pin selected it; Go went there. `w5-touch-{map,read,card}.jpg`.

## Captures

JPEG side-by-sides, the Godot client on the left, at 1280 × 662:

- `w5-map-<style>-vs-godot-web.jpg`, six: `?style=<style>&as=none&crowd=60&map`
  beside the web package run with the same options. Framing, zoom, plates,
  pins in each style's shape, the route, compass, scale bar (neon), legend
  and hints stand where Godot's do, to a few pixels; pixel art's plan is
  the same picture pixel for pixel by eye.
- `w5-map-selected-vs-godot-web.jpg`, `w5-list-vs-godot-web.jpg`: ← on the
  map (the tram stop and its card, with the next tram each way); Tab ↓ ↓ on
  the List (the Café terrace selected, the rows of displays set in under
  their places).
- `w5-notice-voxel-{far,near}-vs-godot.jpg` and the same for pixel art,
  beside `city/godot/evidence/interact-<style>-notice-*.png`.
- `w5-overlay-<style>-vs-godot.jpg`, six: the noticeboard read, beside
  `interact-<style>-notice-open.png`.
- `w5-kiosk-lowpoly-near-vs-godot.jpg`: the library's kiosk from its stand
  anchor beside `interact-lowpoly_tropical-kiosk-near.png`.
- `w5-plaque-and-shelf-voxel-near.jpg`, `w5-plaque-far-and-shelf-open-voxel.jpg`,
  `w5-kiosk-voxel-far-and-open.jpg`: the plaque, kiosk and a reading-room
  bookshelf in voxel at their three distances (the repository has no Godot
  capture of these in voxel; the web package cannot stand its camera there).
- `w5-keyboard-read-from-list.jpg`: the overlay read from the List, over
  the map, at 1280 × 720 and a pixel ratio of 2.

## What matches

- **Wording**, word for word: the tabs, legend, hints for keys and for a
  controller, "Search places", "No places match", the rows ("Noticeboard
  · Notices from the city · Sample", "Nothing to read here yet", "0
  inside"), the card ("Rooms: …", "2 people inside", "East in 3 s · West
  in 27 s", the fixture line, Go or Read), "No place called …", the
  overlay's lines ("You can: Browse, Inspect", "Shows: …, from the sample
  source") and the displays' chips ("Noticeboard · Sample").
- **The list's order**: places by category then name, each followed by its
  displays in placement order.
- **The thresholds**: far beyond 8 m, near within, open while the overlay
  is; the focus within 1.5 m or the display targeted; pixel art's compact
  label only for the display in focus.
- **Text on a display's face**: mounted on the face its piece draws, the
  same lines wrapped at the same width and fitted by the same rule (32 px
  down to 20, then fewer headlines); the near noticeboard in voxel wraps
  as Godot's does.
- **The map's colours**: the four category colours, each style's
  letterbox, plate fill and ink, pin shape and glow.

## What differs, and why

- **The map's picture is the renderer's.** Drawn by this client's
  renderer (W1, W2): no glow pass, so neon's lit night is darker round its
  lamps; solarpunk's plaza paving reads tan where the web package's reads
  pale. It is drawn on the page's one canvas, which the map covers (the
  main view draws no 3D while the map is open), then copied off; Godot
  draws it in a SubViewport.
- **The List tab is a list box** under its search field, which keeps the
  focus and names the selected row as its active one, so a screen reader
  reads each row as the arrows reach it. The rows and the legend take no
  focus, as in Godot.
- **Glyphs**: the List's hints show "↑ ↓"; the web package's font has no
  glyph for them and draws boxes.
- **Measured from the camera**: with no player, the plaque near the Godot
  far capture's player shows its chip here and its title there, and pixel
  art's noticeboard shows its chip near (no one at its stand is in focus).
- **Card and overlay spacing**: lines are the faces' own height; the card's
  lines are about 2 px closer than Godot's and the search field's
  placeholder a little darker.
- **A phone upright** (below 640 px, as W4's screens): the legend wraps to
  keep to the window, the Go button takes its text's width.
- **Pixel art's plates** draw above its lamps (LABEL_Z); in the Godot
  capture a lamp's head is drawn over the plate.
- **The focus ring** shows on the overlay's Close as it opens (W4's rule);
  Godot draws it only after a key.

## Measurements

The built site served by `python3 -m http.server`, Chrome with its GPU in
the background, a window of 1280 × 800 (1280 × 713 at a pixel ratio of 2);
one other builder used the GPU at the time, so each run is preceded by the
empty canvas in the same window. No baseline fell under 59.

| Run | Query | fps | Median ms | p95 ms | Frames over 33 ms | Draw calls | Page's work, median / p95 ms |
|---|---|---|---|---|---|---|---|
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.6 | 0 | | |
| Day, crowd 60, displays showing their chips | `?style=voxel&as=none&crowd=60` | 59.9 | 16.7 | 18.6 | 1 | 657 | 3.0 / 5.6 |
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.7 | 0 | | |
| The map open | `…&map` | 60.0 | 16.7 | 18.6 | 0 | (none a frame) | 0.3 / 0.5 |
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.6 | 0 | | |
| Day, crowd 60 | as above | 59.9 | 16.7 | 18.7 | 1 | 657 | 3.0 / 5.7 |
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.6 | 0 | | |
| The map open | as above | 60.0 | 16.7 | 18.6 | 0 | (none a frame) | 0.3 / 0.4 |
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.6 | 0 | | |
| Street view, crowd 60, the noticeboard's headlines near | `…&camera=street` | 60.0 | 16.7 | 18.7 | 0 | 472 | 3.8 / 5.8 |

With the map open the main view draws nothing; the draw calls the page
reports then (552) are the map picture's one drawing.

**Fetched before the first frame**, three cold loads of
`?style=voxel&as=none&crowd=60` (`--cold --files`, `tools/sizes.mjs`):
103 files, 9,183,943 bytes as sent, **1,530,381 with brotli** (script
311,406; module 512,730; models 570,310; data 34,292 with the style sheet;
fonts 100,820; one texture, the clock's glyph). The map and the panels add
nothing fetched before the first frame but the script and the style sheet:
no icon, no panel file beyond the three the district already read. The
script is now 1,234,089 bytes as sent with every phase merged (W4's was
886,400); this phase's share of it was not measured apart. First frame:
1,058, 1,155 and 1,044 ms.

## Not done

- The list's "several rows whole, the selected one in view" (a laid-out
  page) is checked by eye in Chrome, not by a test (w5-tests.md).
- The kept map picture across openings was not timed in the browser.
- The player's half of Go and of reading (walking to a room, a refused Go,
  reading at a stand) is held at the boundary here (`playerIntent`,
  `onReadBegan`); the player's own merge connects them.
