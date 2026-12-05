# W7: the pixel-art district in a browser

Phase W7 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
the pixel-art style, the one pack not built on `Pack3D`, drawn with Three.js
0.187 over the Rust world core. Run on 2026-12-05 on the laptop of
`w1-notes.md` (Apple M1, Chrome 158, `ANGLE Metal Renderer: Apple M1`).
Nothing below comes from a headless or software renderer. **Every feed is a
fixture; nothing here is accepted.**

## Run it

```sh
cd city/web
npm run dev        # http://localhost:5273/?style=pixel_art&as=none&crowd=60
npm run typecheck && npm test && npm run build
```

`?style=pixel_art` starts in it, with the launch options W1 honours
(`crowd`, `ticks`, `camera=topdown|diagonal|street`, `open-all`, `no-hud`,
`viewer`, `seed`, `speed`, `dev`). The wheel zooms by whole steps (1 to 3)
and a right-drag pans, as `pack.gd`'s `_unhandled_input` does.

## How it is built

`city/godot/styles/pixel_art/` is ported file for file: `pack.gd`,
`townscape.gd`, `rain_overlay.gd` and `palette_swap.gdshader` are
`src/styles/pixel_art/pack.ts`, `townscape.ts`, `rain_overlay.ts` and
`palette_swap.ts`. Four files follow no GDScript file, each saying why at
its head:

- `canvas.ts`: Godot's Node2D, Sprite2D, AnimatedSprite2D, Polygon2D,
  Line2D, Label and PointLight2D, as far as the pack uses them, and the
  canvas renderer's order: each item in the list of its z index (ground -10,
  roads and rails -9, the world 0, name tags 10), lists drawn lowest first;
  under a y-sorted node its descendants sorted by the y of their origin, a
  y-sorted child's children among them, any other child drawn whole at its
  origin; two units Godot holds level (`Math::is_equal_approx`) in tree
  order. So the façade slices, the roof at the wall ring's corner, the
  tram's halves with riders between, the fountain's halves with the
  sub-pixel nudge, and the label layer sort as they do in Godot. The nodes
  are three.js `Object3D`s, so the shared `StylePack` bookkeeping holds them
  as it holds a 3D pack's; the tree itself is never put in the three.js
  scene.
- `draw.ts`: draws that tree. Every quad is written each frame, in that
  order, into one vertex buffer, drawn in as many calls as textures follow
  one another (the kit's atlas page, then each baked ground chunk: 204 calls,
  3,100 to 3,300 quads in the public view). A frame's writing takes under a
  millisecond.
- `pixel_kit.ts` and `png.ts`: the kit's pictures, decoded when the pack
  asks for them (a synchronous decoder, as Godot's loader is) into palette
  indices, one byte a pixel, packed into one 4096 x 4096 atlas page.
- `files.ts`: which files the pack loads, for the page to fetch and the build
  to copy.

**The pixel grid.** Quads are in world pixels; the camera sits on a whole
world pixel, as `pack.gd` keeps it; a world pixel is a whole number of
device pixels (the zoom times the pixel ratio, rounded), and the view's
middle falls on a whole device pixel; textures are read with `texelFetch`.
So nothing is blurred and nothing shimmers as the view moves. Checked at a
pixel ratio of 1, of 2 (the measurements) and of 1.5 (a street view at
1000 x 600: every run of one colour along three rows is a multiple of 3
device pixels). The top-down framing's half scale is below one device pixel
a world pixel at a ratio of 1, as it is in Godot (`pack.gd` calls it "the
one framing that is not pixel-exact").

**Night twins.** Every picture of the kit is in the 32 colours of
`palette.json`, fully opaque or fully clear, and every sprite's night twin
is its day picture mapped through the palette's night colours, pixel for
pixel (all 291 twins; the 12 status icons have none). `pixel_pack.test.ts`
holds the kit to all of that. So a night twin is drawn from its day
picture's indices through the palette-swap shader, which is how `pack.gd`
already draws the baked ground, and the twins are never fetched. The pack
still swaps each sprite's texture to the twin's (`assets/..._night.png`)
exactly when Godot does, and a picture with no twin keeps its day colours.

**Lamps and night.** Godot lights the pixel district with `PointLight2D`
lamps in add mode, a radial `GradientTexture2D` 128 x 64 scaled 1.5 (2.2
times that indoors), energy 0.85 from 19:00 to 06:00; there is no
`CanvasModulate`: the darkness is the night twins'. Godot's add mode adds
the light times the lit item's colour. Here the canvas is drawn into a
target of its own, then laid on the page: each pixel the canvas drew is its
colour times one plus the lamps' light there, the light being each lamp's
gradient (a texel's offset from `x / (w - 1)`, its alpha a byte) sampled
with linear filtering, as fitted to the Godot web package's own night
picture; the clear colour round the district is not lit, as Godot's is not.
Lit windows, shelters and the tram's interior are the night twins'
(windows map to lamp colours in the palette).

**Rain** (`rain_overlay.ts`) is drawn over the lit picture, as its
CanvasLayer is over the world: the shade, then four-pixel streaks on the
world's pixel grid, 700 a million screen pixels at full rain (a quarter in
calm mode), falling 420 world pixels a second.

**Name tags** are drawn by the page's 2D canvas, outlined, at the device
pixels they show at (Godot draws a label's glyphs at the canvas's scale),
in the browser's sans-serif where Godot uses its default font.

**Sway.** `core/soft_contacts.ts` now binds a 2D pack's clumps (the
`sprites` sets of `soft_contacts.gd`) and plays their rustle frames: pushed,
swinging back, at rest.

## The three targets

| | Target | This client, measured |
|---|---|---|
| Download before the first frame | 6 MB or less with brotli | 4.74 MB as sent; **1.69 MB with brotli**: **met** |
| Time to the first frame, no network delay | 3 s or less | **1.22 to 1.35 s**: **met** |
| Frames a second, public view, crowd of 60 | 55 or more | **60.0** beside an empty canvas at 60.0: **met** |

### What is fetched before the first frame

Method as `w1-notes.md`: the built site served by `python3 -m http.server`,
the cache cleared (`tools/capture.mjs --cold --files | node tools/sizes.mjs dist`),
`?style=pixel_art&as=none&crowd=60`. Chrome's transfer sizes come to
4,744,869 bytes with headers, 315 requests.

| Kind | Files | As sent | gzip -9 | brotli -q 9 |
|---|---|---|---|---|
| Script (the client and Three.js, one file) | 1 | 865,061 | 235,801 | 212,004 |
| Module (the world core) | 1 | 2,449,112 | 671,395 | 512,730 |
| Textures (the kit's day pictures) | 300 | 916,889 | 912,589 | 907,360 |
| Fonts (Pixelify Sans, the HUD's body face) | 1 | 79,160 | 30,037 | 28,188 |
| Data (the manifest, the feed, three panels, both packs' style.json, anchors, kit, palette, the tram layout) | 11 | 373,246 | 28,791 | 25,888 |
| The page | 1 | 2,576 | 1,237 | 1,025 |
| **All** | **315** | **4,686,044** | **1,879,850** | **1,687,195** |

Starting in pixel art fetches nothing of the voxel style's but its
`style.json`, and starting in voxel nothing of pixel art's but its
`style.json` (checked from the same `--files` lists): `main.ts` reads every
registered pack's `style.json` to list the styles, as Godot reads every
pack's. The pictures are fetched as 300 small files; they are PNGs already
and pack no further.

### The first frame

Nine loads of the built site, the cache cleared each time: 1,216, 1,220,
1,220, 1,235, 1,251, 1,265, 1,272, 1,273 and 1,350 ms. The server and the
browser are on the same machine.

### Frames

Method as `w1-notes.md`: Chrome with its GPU in the background, one window
of 1280 x 800, a viewport of 1280 x 713 at a pixel ratio of 2 (2560 x 1426
drawn), three seconds after the first frame, then `requestAnimationFrame`
intervals for 20 s. Another client was using the GPU at the same time, so
the empty canvas (`tools/baseline.html`) was measured in the same window
immediately before every run; every baseline was 60.0 or 60.1, so every run
counts. "Work" is the page's own work a frame (the scene's upkeep and the
draw calls) over the last 240 frames.

| Run | Query after `?style=pixel_art&as=none` | Baseline fps | fps | Median ms | p95 ms | Over 33 ms | Work median / p95 ms | Calls | Present |
|---|---|---|---|---|---|---|---|---|---|
| Public view, crowd 60 (07:00 on) | `&crowd=60` | 60.0 | **60.0** | 16.7 | 18.3 | 0 | 3.0 / 3.9 | 204 | 9 |
| Afternoon, crowd 240 | `&crowd=240&ticks=200` | 60.0 | **60.0** | 16.7 | 18.3 | 0 | 3.1 / 4.1 | 204 | 61 |
| Night, crowd 240 (lamps lit) | `&crowd=240&ticks=400` | 60.0 | 60.0 | 16.7 | 18.3 | 0 | 3.2 / 4.2 | 204 | 83 |
| Night in the rain, crowd 60 | `&crowd=60&ticks=330` | 60.1 | 60.0 | 16.7 | 18.3 | 0 | 3.4 / 4.9 | 205 | 16 |
| Street view, afternoon, crowd 240 | `&crowd=240&ticks=200&camera=street` | 60.0 | 60.0 | 16.7 | 18.5 | 0 | 3.2 / 5.2 | 204 | 61 |

As in W1 the frame rate is the display's own; these say the client keeps
up, not how much it has in hand.

## The captures

Each at 1280 x 662 and a pixel ratio of 1, the world paused the moment the
district is first drawn (`--hold`), at the options the Godot evidence used:

| Capture | Options | Godot desktop capture | Godot web package |
|---|---|---|---|
| `w7-day.png` | `crowd=60&ticks=120` | `pixel-day.png` | same options |
| `w7-night.png` | `crowd=60&ticks=330` (20:12, raining) | `pixel-night.png` | same options |
| `w7-diagonal.png` | `crowd=40&ticks=30&no-hud`, view on (0, 6) m at zoom 1 | `placement-pixel_art-diagonal.png` | same, view moved there |
| `w7-street.png` | `crowd=40&ticks=30&no-hud`, view on (0, 12) m at zoom 3 | `placement-pixel_art-street.png` | same, view moved there |
| `w7-seated.png` | `crowd=60&ticks=150&no-hud&open-all`, view on (-29, -2) m at zoom 3 | `placement-pixel_art-seated.png` | same, view moved there |
| `w7-monitor-idle.png`, `w7-monitor-in-use.png` | `crowd=0&no-hud&open-all`, 10:30, view on seat w3's screen at zoom 3, every screen idle or in use | `workstation-monitor-{idle,in-use}-pixel_art.png` | (needs a player) |
| `w7-sway.png` | `crowd=0&no-hud`: someone walked down the middle of `park-meadow-1`, a frame every 0.25 s, the middle enlarged five times (`tools/w7_sway.mjs`) | `interact-pixel_art-sway.png` | (needs a player) |

Beside each: `w7-<view>-vs-godot.png` (the repository's desktop capture on
the left) and `w7-<view>-vs-godot-web.png` (the Godot web package v0.0.4
running `--style=pixel_art` with the same options on the left), and a crop
of each pair enlarged four times, `-vs-godot-zoom.png` and
`-vs-godot-web-zoom.png`, to compare pixel for pixel. The views the
placement probe sets by script are set on the web package from outside, by
the wheel and a right-drag (`tools/w7_godot_view.mjs`). `tools/w7_diff.mjs`
counts the pixels two captures share exactly and draws where they differ.

**The Godot web package is the reference for this style**, pixel for pixel:
it is today's client and draws 2D as the desktop one does. The repository's
desktop captures are older than the layout (`pixel-day.png` and
`pixel-night.png` are of the first pixel pack, before the kit; the placement
views show the square before the noticeboard and fountain, and the street
view at zoom 2), so they can be compared only by eye.

## What matches, and what differs

Compared in every side-by-side and enlarged crop, and by exact pixel counts
(`tools/w7_diff.mjs`) against the web package.

**Matches, to the pixel**

- **Everything that stands still, by day.** At the diagonal and street
  framings and the street preset, every pixel of the ground, streets,
  kerbs, dashes and crossings, the tracks, the river and its quays,
  buildings and their roofs, the blocks and their garden walls, trees,
  palms, meadows, benches, lamps, poles and arms, shelters, railings and
  the bridge is the web package's: the only pixels that differ are where
  the package shows something this phase does not draw or that has moved
  (its trams, its people a few ticks on, the displays' chips, its clock and
  hints). In the day capture, 91% of all pixels are identical; at the
  diagonal placement view 93%; at the street preset with no crowd 93%.
- **People, seated and at work.** At the seated view (tick 150, the
  workshop open) the sitters, their desks, frames of their typing and
  sitting and their presence glyphs are identical to the web package's: in
  a run where the package was caught at the same tick, every pixel but the
  HUD, the chips and one robot's animation frame was the same. The web
  package cannot be held at a tick, so the capture kept here
  (`w7-seated-vs-godot-web.png`, 89% identical) has a few people moved on.
- **The workstation monitor**, idle and in use: the same screens lit on the
  same desks as the desktop capture, pixel for pixel but for the player
  sitting at its own desk there (W3).
- **The cut-away**, roofs off and near walls dropped to their low twins,
  partitions with their doorways, at `open-all`.
- **Night, out of the lamps' pools**: every night twin, the ground's night
  palette, lit windows, shelters and the clear colour, identical. Held at a
  dry night (`crowd=60&ticks=400`, 23:00; 92% of all pixels identical, the
  rest the pools, the package's tram, people and chips); the night capture
  kept here is at the evidence's tick 330, in rain, whose shade the two
  clients ease to different strengths at different moments, so nearly every
  pixel of `w7-night-vs-godot-web.png` differs by the shade.
- **Name tags** stand where Godot's stand.

**Differs: renderer**

- **The lamps' pools are within one count.** Godot's own lighting maths is
  not exposed; the light here is fitted to the web package's night picture
  (the gradient's texels, linear filtering, a byte of alpha), and 91% of
  the pixels in a pool are identical, the rest one count off in one
  channel.
- **The half-scale top-down framing** samples its pictures at half a pixel
  a texel, where Godot's sampler and this one round the other way on some
  sprites: 87% of the pixels agree.
- **Name tags** are in the browser's sans-serif, not Godot's default font:
  a little narrower, the outline a little heavier.
- **Rain** is random in both clients; drop for drop they differ.

**Differs: as Godot does it, written down**

- A tram that appears after dark draws its day pictures until the next
  nightfall, as Godot's does: `pack.gd` swaps the textures of what exists at
  dusk and draws anything new from its day picture.

**Differs: not done**

- **The displays show no chip or label** (W5: `makeSurface`, `showSurface`
  and `labelLines` are stubs; `displayFace` is ported, the workstation's
  screen needs it). The map's plan of the district (W5) is a stub.
- **The monitor's live feed and the screen overlay** (W6: `screenOverlay`
  is a stub; the glow's pulse is drawn when given).
- **The player's marker** (W3: `makePlayerMarker` is a stub), and anything a
  joined player does. The sway strip walks a stand-in occupant where the
  Godot probe walks the player; the grass parts the same way, the figure
  differs.
- **`keepInView`, `shiftView`, `flyTo` and the title's drift** are ported
  and held by `title.pixel.test.ts`, but no screen of this build uses them
  yet (the title, W4; a player to follow, W3).

## Tests

`npm run typecheck`, `npm test` (45 files, 276 tests) and `npm run build`
pass. What is ported, and each Godot test that is not with its reason, is in
[`w7-tests.md`](w7-tests.md). No ported test found a fault in the port.

## What the design did not settle

- **Shared files, changed by addition.** `core/assets.ts` keeps a file that
  is not a model as its bytes for its pack (the pictures); `core/soft_contacts.ts`
  binds a 2D pack's sprite clumps; `styles/style_pack.ts`'s `softInstances`
  may return them; `main.ts` registers the pack and loads a body font a
  style names directly (pixel art names a `.ttf`, voxel a font resource);
  `tools/pack_files.ts` copies a 2D pack's files and the licence beside a
  font named directly. Nothing in `main.ts` or `core/style_host.ts` assumed
  a 3D pack in a way that needed a switch: the pack gives the host an
  orthographic camera to render with and draws its canvas in its own
  render pass; its right-drag listens to the page itself, as the pack's own
  `_unhandled_input` does in Godot, since `main.ts` hands the mouse to a
  `Pack3D` only.
- **The pack's name tags** are `tags` (pack.gd's `labels`), since the shared
  base types `labels` as the 3D packs' text sprites.
- **Tools of this phase**: `tools/w7_diff.mjs` (pixel counts and difference
  pictures), `tools/w7_godot_view.mjs` (moving the web package's view from
  outside) and `tools/w7_sway.mjs` (the sway strip).
