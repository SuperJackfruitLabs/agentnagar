# W1: the voxel district in a browser

Phase W1 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
the voxel district, public view, drawn with Three.js 0.187 over the Rust world
core built for the browser. Everything here was run on 2026-12-05 on one laptop:
an Apple M1 MacBook, Chrome 158.0.8127.108, whose WebGL renderer reports
`ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)`. Nothing
below comes from a headless or software renderer. **Every feed is a fixture;
nothing here is accepted.**

## Run it

```sh
city/scripts/build-web.sh          # the world's module, into city/web/wasm/ (not committed)
cd city/web
npm ci
npm run dev                        # http://localhost:5273/?style=voxel&as=none&crowd=60
npm run typecheck && npm test && npm run build      # dist/ is a static folder
```

The launch options are those of `core/args.gd`, in the query string:
`?style=voxel&as=none&crowd=60&camera=street&ticks=330&no-hud`, with
`viewer`, `operator`, `seed`, `speed` and `open-all`. An option this phase does not
act on yet (`as=registered`, `look`, `fpv`, `title`, `open-menu`, `map`, `place`,
`fps`, `capture`, another style) and a name no option has are each said in a
notice on screen. With `dev` the developer panel's keys act, though the panel is
not drawn: P pause, `.` step, `+`/`-` speed, T G Y cameras, X open all, C roofs,
N name tags, V viewer.

## The three targets

| | Godot web package v0.0.4 (the design's figures) | Target | This client, measured |
|---|---|---|---|
| Download before the first frame | 65.8 MB; 23.1 MB with brotli | 6 MB or less with brotli | 8.56 MB as sent; **1.37 MB with brotli**: **met** |
| Time to the first frame, no network delay | 5.1 to 13.5 s | 3 s or less | **0.99 to 1.04 s**: **met** |
| Frames a second, public view, crowd of 60, voxel | 41.5 | 55 or more | **59.8** beside an empty canvas at 60.0: **met** |
| Needs from the host | two headers, eight threads | nothing | a static folder; no headers, no threads |

The frame rate is the display's own: every run below sits at the 60 Hz the empty
canvas shows, so these figures say the client keeps up, not how much it has in
hand. The page's own work a frame (the scene's upkeep and the draw calls, timed
round them) was 3.9 to 4.4 ms at the median and 4.7 to 5.7 ms at the 95th
percentile over the last 240 frames of each run, of the 16.7 ms a frame has.
The time the GPU takes is not measured.

### Frames

Method: the built site (`npm run build`) served by `python3 -m http.server` on
this machine; Chrome started with its GPU in the background (command below), one
window of 1280 × 800, a viewport of 1280 × 713 at a pixel ratio of 2, so
2560 × 1426 pixels drawn; `tools/capture.mjs` waits three seconds after the first
frame, then records `requestAnimationFrame` intervals for 20 s. Draw calls and
triangles are Three.js's own count for one frame at the end of the run, the
shadow pass included. "Present" is how many occupants the projection held then.

| Run | Query after `?style=voxel&as=none` | fps | Median ms | p95 ms | Frames over 33 ms | Draw calls | Triangles | Present |
|---|---|---|---|---|---|---|---|---|
| Empty canvas (`tools/baseline.html`) | | 60.0 | 16.7 | 18.6 | 0 | | | |
| Day, crowd 60 (07:00 on) | `&crowd=60` | 59.8 | 16.7 | 18.7 | 1 (69 ms) | 650 | 1,345,506 | 9 |
| Day, crowd 240 (07:00 on) | `&crowd=240` | 59.9 | 16.7 | 18.6 | 1 (65 ms) | 650 | 1,345,506 | 11 |
| Afternoon, crowd 60 (15:00 on) | `&crowd=60&ticks=200` | 60.0 | 16.7 | 18.7 | 1 (35 ms) | 785 | 1,374,524 | 29 |
| Afternoon, crowd 240 | `&crowd=240&ticks=200` | 60.0 | 16.7 | 18.6 | 0 | 909 | 1,398,370 | 61 |
| Night, crowd 60 (23:00 on) | `&crowd=60&ticks=400` | 60.0 | 16.7 | 18.6 | 0 | 678 | 1,356,076 | 15 |
| Night, crowd 240 | `&crowd=240&ticks=400` | 60.0 | 16.7 | 18.6 | 0 | 912 | 1,399,478 | 83 |
| Night in the rain, crowd 60 (20:12 on) | `&crowd=60&ticks=330` | 59.9 | 16.7 | 18.7 | 1 (49 ms) | 753 | 1,362,824 | 16 |
| Street view, afternoon, crowd 240 | `&crowd=240&ticks=200&camera=street` | 60.0 | 16.7 | 18.6 | 0 | 630 | 1,177,784 | 61 |
| Godot web package, day, crowd 60, same window | `--as=none --crowd=60 --style=voxel` | 54.1 | 16.7 | 33.3 | 24 | | | |

The first two rows are the design's own measurement (the public view from the
start of the day), when few of the crowd have arrived; the afternoon and night
rows are there because a crowd of 240 only shows once the day is under way. The
whole table was run twice, once on an earlier build of the day and again on the
last; the rows above are the second run, and no row moved by more than 0.1
frames a second. The frames over 33 ms in the client's runs were single frames;
their cause was not found (a tram arriving builds its meshes on that frame,
which is a likely one). The Godot web package ran at 54.1 and 55.2 frames a
second in this window on its two runs, against the 41.5 the design records from
earlier the same day; all are given as measured, and the difference is not
explained here.

### The first frame, and what is fetched before it

Method: the built site, the cache cleared before each load (`--cold`); the page
notes `performance.now()` at the first animation frame after the district has
been drawn once. Nine loads of the last builds: 988, 989, 990, 990, 991, 1,001,
1,004, 1,014 and 1,043 ms. The server and the browser are on the same machine,
so there is no network delay in these.

Chrome's own transfer sizes for that load come to 8,580,147 bytes with headers.
The files themselves, with `gzip -9` and `brotli -q 9` run on each
(`tools/sizes.mjs`):

| Kind | Files | As sent | gzip -9 | brotli -q 9 |
|---|---|---|---|---|
| Script (the client and Three.js, one file) | 1 | 795,772 | 211,975 | 191,563 |
| Module (the world core) | 1 | 2,372,700 | 647,061 | 492,885 |
| Models (the voxel kit's GLBs) | 83 | 5,000,032 | 781,824 | 570,310 |
| Textures (the clock's weather glyph, an SVG) | 1 | 501 | 219 | 179 |
| Fonts (Fredoka, variable) | 1 | 159,184 | 102,127 | 100,820 |
| Data (the manifest, the feed, three panels, style.json, the tram layout, a font resource) | 8 | 230,601 | 16,554 | 15,093 |
| The page | 1 | 2,576 | 1,237 | 1,028 |
| **All** | **96** | **8,561,366** | **1,760,997** | **1,371,878** |

The models are fetched as 83 separate files and the module is the release build
as `city/scripts/build-web.sh` makes it, neither packed nor trimmed; both are
left as they are for W8.

### The core is the same core

The district's final public projection (seed 7, a crowd of 60, 600 ticks) hashes
to `961fefa7bf467d8afdbc7d364154b4957ce051aea8d57e045eb9ad65df608830` (13,838
bytes) in all three: the native build (`cargo run -q -p city-web --example
projection | shasum -a 256`, run today), the module under Node
(`tests/projection.test.ts`), and the module in Chrome 158 through
`core/city_world.ts`, hashed there with `crypto.subtle`.

## The captures

`w1-{day,diagonal,topdown,open}.jpg` and `w1-{street,night}.png` are the built site at
1280 × 662 (the size of the Godot captures) and a pixel ratio of 1, with the
options the Godot evidence used: tick 120 (11:48) by day and tick 330 (20:12) by
night, crowd 60, the public view, `no-hud` for all but `day`. The world is paused
the moment the district is first drawn (`--hold`), so each is of that tick.

Each stands beside two references, the Godot client on the left:

- `w1-<view>-vs-godot.jpg`: the repository's own capture,
  `city/godot/evidence/voxel-<view>.png`, from the desktop client (Forward+).
  These are the pictures to judge the light and colour by. They are older than
  the client, though: they show the district before the second track, the
  catenary, the fountain, the noticeboard, the great tree's roots and the river's
  railing were built, an earlier HUD, and (`voxel-day.png`) the stage-one
  placeholders. They cannot be matched object for object.
- `w1-<view>-vs-godot-web.jpg`: the Godot client's web package v0.0.4, run in the
  same Chrome with the same options and captured as its engine starts. This is
  today's client, object for object. Its renderer (Godot's Compatibility
  renderer) draws the scene much paler than the desktop client does, so it is the
  reference for what stands where, not for colour.

Chrome was started for the captures and the measurements with:

```sh
open -g -na "Google Chrome" --args --user-data-dir=<a scratch folder> \
  --remote-debugging-port=9333 --no-first-run --no-default-browser-check \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-background-timer-throttling --force-color-profile=srgb \
  --window-size=1280,800 about:blank
node tools/capture.mjs "http://127.0.0.1:8773/?style=voxel&as=none&crowd=60&ticks=120&camera=street&no-hud" \
  --size=1280x662 --hold --settle=900 --shot=evidence/w1-street.png
node tools/compare.mjs ../godot/evidence/voxel-street.png evidence/w1-street.png evidence/w1-street-vs-godot.png
```

`--force-color-profile=srgb` matters for the captures: without it Chrome's
screenshot is in the display's own colours (Display P3 on this laptop), and every
saturated colour reads paler than it was drawn. It makes no difference to what a
visitor sees.

## What matches, and what differs

Compared by eye in all twelve side-by-sides, and by colour at matching points of
the street view against the desktop capture.

**Matches**

- What stands where, against the web package at every preset: the workshop and
  the library module for module (walls, glazed bays, door bays as wide as their
  doors, corner piers, name boards, sawtooth and vault), the cut-away with low
  walls on the sides facing the camera, both tracks, the catenary poles and their
  arms, shelters with their perch seats, the fountain, noticeboard, plaque, kiosk
  and steps, benches, lamps, bollards, planters, flowerbeds, meadows, the river,
  its quays and railing, the bridge, streets with kerbs and dashes, the blocks'
  houses, shops and towers in their walled lots, and the lawn.
- Which tree, house or tower stands on each lot, how each tree is turned and
  sized, the paving's pattern and the meadows' clumps: these are chosen by
  Godot's hashes, which `core/gd.ts` reproduces.
- The camera presets: top-down, diagonal and street frame the district as
  Godot's do, to the pixel against the web package.
- The people: the same occupants at the same places at tick 120 and tick 330,
  in the same outfits, skin and hair (the palette rule), the pilot's robots by
  agent, seated on benches, at desks and on perches, walking in step with their
  replayed trail, the presence glyph over agents, name tags behind the same
  switch.
- The tram: on its track where the core has it, its glass see-through, its doors,
  its riders at their slots, its roof cut away from close overhead, faded at the
  portals, lit inside by night.
- Day and night from the projection's minute: the sun's turn, colour and
  strength, the sky, the ambient light and the haze from `day_night`'s keys; lamps
  and windows lit from 18:30 to 06:30; rain greying the sky and dimming the sun.
- The sky: `#7cb3ec` here and `#7cb4ec` in the desktop capture at the same point.
- Sunlit colours, at matching points of the street view (desktop Godot, then
  this client): the great tree's leaves `#3aad3b` / `#39ad40`, its trunk
  `#462215` / `#442015`, the library's blue `#1f62b0` / `#2364ae`, the workshop's
  yellow `#cbaf36` / `#c6a930`.
- The HUD's clock chip with its sun, moon or rain glyph, and the fixture notice,
  placed and skinned as the Godot HUD's chips are (the panel colour at 85%, the
  style's body font and text size).
- The sway: a meadow's clumps lean away from a body and spring back, with the
  style's tint on a bent blade (checked in the browser by standing a body in a
  meadow; `tests/sway.test.ts` holds the arithmetic).

**Differs: renderer**

- **No ambient occlusion.** Godot darkens corners and the undersides of tree
  crowns (SSAO); WebGL has no such pass here. Shaded foliage is lighter:
  `#005717` in the desktop capture, `#057422` here.
- **No glow pass.** Godot blooms what is brighter than its threshold and lays it
  back softly, which lifts sunlit paving a little (`#eeece6` against `#e9e6e0`
  here) and puts a halo round lamps and lit windows at night. Here lamps and
  windows are lit and have no halo.
- **One shadow map, fitted to the view**, where Godot splits its shadows four
  ways out to 220 m. The map follows the point the camera looks at, 60 m either
  way from the street and up to 190 m from above. From the street, things further
  than that from the square's centre cast no shadow; and the shadows' edges are
  evenly soft, where Godot's sharpen near what casts them.
- **The sky's reflection is worked out, not sampled.** Godot blurs a picture of
  the sky for reflections; here each lit surface asks the sky's four colours the
  way its mirrored ray goes. Dull surfaces come within a few counts; glass is a
  little darker (`#599edb` in the desktop capture, `#4f97d4` here).
- **Lamps go through a grid.** Forward+ sorts its lights into clusters; here the
  lamps are sorted into cells of about 3 m on the ground, eight to a cell, with
  Godot's falloff. More than eight lamps reaching one cell would lose the rest;
  at night the district lights 31, in cells of 3.27 m, and at most three reach
  any one cell (a tram brings three of its own).
- **Lamp light on the ground at night** matches the web package (warm pools
  under each lamp). The repository's desktop night capture shows none; whether
  today's desktop client does was not checked (there is no Godot on this
  machine).
- **The near plane moves with the view** (from 10 cm at the street to 2.8 m from
  above), since WebGL's depth is coarser than Godot's and the streets otherwise
  flicker through the lawn from above.
- **Rain is drawn as lines**, 6,000 at full rain, falling as Godot's streaks do;
  Godot draws each as a narrow quad from a particle system.
- **Fades step.** A roof, a tram at a portal and an offline person fade in
  sixteen steps of opacity, and blend over what is behind them.
- **World text is the browser's sans-serif.** Name tags and presence glyphs are
  drawn with the system font where Godot uses its own default font.
- **Still things are drawn merged.** What stands still is folded into one mesh a
  material, a person into one or two, and surfaces that differ only in colour
  carry it on their vertices. The picture is the same; a person's small parts
  (belt, eyes, mouth) cast a shadow here, and do not in Godot.
- **No multisampling**, as in Godot: the voxel pack draws at the project's
  setting, which is none.

**Differs: not done**

- **The displays show no text.** The noticeboard, plaque, kiosk and bookshelves
  are drawn, without their chip or headlines (W5).
- **`no-hud` hides the clock for good.** In Godot the clock chip comes back at
  the next tick (`PlayHud.set_clock` shows it again), though the option is
  described as leaving only the fixture notice; here it stays hidden.
- **Notices stay until dismissed**; Godot's fade after four seconds. They are
  used here only to say what is not built.
- **The input hints** ("Esc Menu · M Map", bottom right) are not shown (W4).
- **Workstation screens** show idle or in use, never a live feed (W6).
- **Nothing follows a walker with the view** (`keepInView` is ported, and has no
  player to follow), and there is no first person, player, title, menu, map or
  touch control: none is in W1.
- **Only the voxel style.**

## Tests

`npm run typecheck`, `npm test` (31 files, 180 tests) and `npm run build` pass.
The Godot tests of the ported files are ported under the same names
(`tests/test_motion.gd` is `tests/motion.test.ts`); what is ported, and each
Godot test that is not with its reason, is in [`w1-tests.md`](w1-tests.md).
Porting them found two mistakes in the port, both mended: a cell's centre taken
as 12.5 cm where the core has 12 (`CityGeometry.drawnRect`), and a far tram's
riders keeping the shoes and backpacks Godot sheds.

## What the design did not settle

- **Type definitions.** `@types/three` and `@types/node` are development
  dependencies beside the four the design names: strict TypeScript needs both.
- **Files with no GDScript counterpart**, each saying so at its head: `core/gd.ts`
  (Vector2, Rect2, Godot's hashes), `core/city_world.ts` (the module's memory),
  `core/catalogue.ts`, `core/assets.ts` and `core/nodes.ts` (Godot's loader and
  scene tree), `core/xf.ts`, `core/lit.ts`, `core/sky.ts`, `core/static_batch.ts`,
  `core/merge.ts` and `core/text_sprite.ts` (the renderer), `styles/pack_files.ts`
  and `styles/voxel/pieces.ts` (which files a pack loads).
- **Packs are registered, not found.** A page cannot list a folder, so `main.ts`
  names the packs this build has, and a pack's files are fetched before it is
  built (`StyleHost.prepare`), where Godot loads each as it is asked for.
- **A page left in the background** picks up where it was: a frame never takes
  more than half a second of the world's time.
- **`Main` can be made without a page.** Its `startWorld` is the part of `boot`
  that needs no fetch and no canvas, so the tests of how a tick lands over
  several frames run against the real thing.
- **The asset list is the pack's own.** `styles/pack_files.ts` works out which
  GLBs a pack loads from its `style.json`, for the page to fetch and for the build
  to copy; `tests/pack_files.test.ts` holds the two to each other.
