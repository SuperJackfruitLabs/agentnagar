# W2: the other four 3D styles in a browser, and switching between them

Phase W2 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
the low-poly tropical, cel-shaded anime, solarpunk and neon noir styles, each
drawn from its own `style.json`, kit and looks under `city/godot/styles/`, and
switching style while the world runs. Everything here was run on 2026-12-05 on
the laptop of [`w1-notes.md`](w1-notes.md): an Apple M1 MacBook, Chrome
158.0.8127.108, `ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified
Version)`. Nothing below comes from a headless or software renderer. **Every
feed is a fixture; nothing here is accepted.**

## Run it

```sh
city/scripts/build-web.sh          # the world's module, into city/web/wasm/ (not committed)
cd city/web
npm ci
npm run dev                        # http://localhost:5273/?style=anime_cel&as=none&crowd=60
npm run typecheck && npm test && npm run build      # dist/ is a static folder
```

`?style=` takes `lowpoly_tropical`, `voxel`, `anime_cel`, `solarpunk` or
`neon_noir`. With `?dev`, the keys 1 to 9 show the style of that number, by the
styles' `order`, as the Godot developer panel's do: here 1 low-poly, 2 voxel,
3 anime, 4 solarpunk, 5 neon noir. (In the Godot client pixel art is 2 and the
rest follow; it joins this list with its pack, W7.) The developer panel itself,
its style menu, the controller's style buttons and the style picker are W4's.

## The three targets, for each style

| | Target | Low-poly | Anime | Solarpunk | Neon noir |
|---|---|---|---|---|---|
| Fetched before the first frame, as sent | | 7.97 MB | 9.72 MB | 9.40 MB | 10.22 MB |
| The same with brotli | 6 MB or less | **1.68 MB: met** | **2.69 MB: met** | **2.79 MB: met** | **2.94 MB: met** |
| Time to the first frame, cache cleared | 3 s or less | **1.03 to 1.25 s: met** | **1.21 to 1.31 s: met** | **1.15 to 1.25 s: met** | **1.15 to 1.42 s: met** |
| Frames a second, public view, crowd 60 | 55 or more | **59.3 and 59.8: met** | **59.9 and 58.6: met** | **59.2 and 59.3: met** | **59.9 and 59.9: met** |
| Frames a second, afternoon, crowd 240 | 55 or more | **60.0 and 60.0: met** | **60.0 and 59.9: met** | **60.0 and 59.9: met** | **60.0 and 59.9: met** |
| Another style's files fetched | none | none | none | none | none |

As in W1 the frame rate is the display's own: every run sits at the 60 Hz of
the empty canvas, so the figures say each style keeps up, not how much it has
in hand. The page's own work a frame (the scene's upkeep and the draw calls)
is the better measure of that, and is in the table below: 3.4 to 6.3 ms at the
median with a crowd of 60 and 5.5 to 10.6 ms with 240 present, of the 16.7 ms
a frame has. The anime style costs the most (its ink hulls double a person's
draws). The time the GPU takes is not measured.

### Frames

Method, as W1's: the built site (`npm run build`) served by
`python3 -m http.server 8781` on this machine; Chrome started with its GPU in
the background (the command in `w1-notes.md`, on its own profile and port); one
window of 1280 × 800, a viewport of 1280 × 713 at a pixel ratio of 2, so
2560 × 1426 pixels drawn; `tools/capture.mjs` waits three seconds after the
first frame, then records `requestAnimationFrame` intervals for 20 s. **The
empty canvas (`tools/baseline.html`, copied beside the built page) was measured
for 10 s immediately before every run**, since other work was using the same
GPU that day; a run would not have counted under a baseline of 59, and none
was. Draw calls and triangles are Three.js's own count for one frame at the
end of the run, the shadow pass and the grading passes included.

| Run | URL after `http://127.0.0.1:8781/?` | Baseline fps | fps | Median ms | p95 ms | Frames over 33 ms | Draw calls | Triangles | Present | Work ms (median, p95) |
|---|---|---|---|---|---|---|---|---|---|---|
| Voxel, day, 60 (checked again) | `style=voxel&as=none&crowd=60` | 60.0 | 60.0 | 16.7 | 17.6 | 0 | 650 | 1,345,506 | 9 | 3.5, 5.0 |
| Low-poly, day, 60 | `style=lowpoly_tropical&as=none&crowd=60` | 60.0 | 59.8 | 16.7 | 17.6 | 1 (83 ms) | 798 | 1,316,414 | 9 | 3.4, 5.4 |
| Anime, day, 60 | `style=anime_cel&as=none&crowd=60` | 60.0 | 58.6 | 16.7 | 17.6 | 2 (382 ms the longer) | 896 | 1,295,057 | 9 | 6.3, 7.6 |
| Solarpunk, day, 60 | `style=solarpunk&as=none&crowd=60` | 60.1 | 59.3 | 16.7 | 17.6 | 1 (249 ms) | 1,014 | 1,288,295 | 9 | 4.7, 6.7 |
| Neon noir, day, 60 | `style=neon_noir&as=none&crowd=60` | 60.1 | 59.9 | 16.7 | 17.6 | 1 (50 ms) | 1,091 | 1,287,335 | 9 | 5.4, 8.2 |
| Low-poly, afternoon, 240 | `style=lowpoly_tropical&as=none&crowd=240&ticks=200` | 60.1 | 60.0 | 16.7 | 17.6 | 0 | 1,096 | 1,545,106 | 61 | 5.5, 7.8 |
| Anime, afternoon, 240 | `style=anime_cel&as=none&crowd=240&ticks=200` | 60.0 | 59.9 | 16.7 | 17.5 | 0 | 1,216 | 1,357,715 | 61 | 10.6, 13.5 |
| Solarpunk, afternoon, 240 | `style=solarpunk&as=none&crowd=240&ticks=200` | 60.0 | 59.9 | 16.7 | 17.6 | 0 | 1,285 | 1,338,721 | 61 | 8.4, 10.8 |
| Neon noir, afternoon, 240 | `style=neon_noir&as=none&crowd=240&ticks=200` | 60.1 | 59.9 | 16.7 | 17.6 | 0 | 1,374 | 1,341,059 | 61 | 9.4, 12.9 |

The table is the second of two runs, on the build of the last source of the
phase. The first, an hour earlier on the build of the commit "switching style
while the world runs", gave 59.3, 59.9, 59.2 and 59.9 frames a second for the
four styles at a crowd of 60 and 60.0 for all four at 240, under baselines of
60.0 to 60.1. The laptop was short of memory during the second.

Every day run but voxel's last had a long frame or two in its 20 seconds, as
W1's had, and some were long ones: 250 ms (low-poly, first run), 283 and
249 ms (solarpunk, both runs), 382 ms (anime, second run). They are what pull
those rows under 60. Their cause was not found. The first tram arrives in
those seconds and its meshes and programs are made on that frame, which is the
likely one; nothing warms a tram before it comes, in the Godot client either.
The afternoon runs, with the trams already in, had none.

### The first frame, and what is fetched before it

Method, as W1's: the built site, the cache cleared before each load
(`--cold`), server and browser on the same machine. Eight loads a style, four
on each of the two builds, in milliseconds: low-poly 1,033, 1,037, 1,060,
1,076, then 1,095, 1,142, 1,218, 1,251; anime 1,213, 1,225, 1,236, 1,312, then
1,231, 1,234, 1,247, 1,275; solarpunk 1,145, 1,147, 1,177, 1,184, then 1,204,
1,207, 1,223, 1,250; neon noir 1,153, 1,154, 1,210, 1,215, then 1,256, 1,262,
1,288, 1,416. A style drawn through a viewport of its own (the three
with a look) compiles its programs on the first frame it is drawn, not
beforehand: the page's own warm-up compiles them for the page, and they are
needed for the picture the viewport draws to. That is the 0.1 to 0.2 s over
low-poly.

The files, with `gzip -9` and `brotli -q 9` run on each (`tools/sizes.mjs`):

| Style | Kind | Files | As sent | gzip -9 | brotli -q 9 |
|---|---|---|---|---|---|
| Low-poly | Models | 66 | 3,824,136 | 855,802 | 740,753 |
| | Pictures (10 presence icons, the clock's glyph) | 11 | 6,048 | 6,105 | 5,776 |
| | Font (Baloo 2, variable) | 1 | 683,200 | 254,784 | 218,938 |
| | **All** | **89** | **7,972,733** | **2,011,425** | **1,681,240** |
| Anime | Models | 72 | 5,914,640 | 1,833,215 | 1,703,779 |
| | Pictures (the face atlas, icons, glyph) | 12 | 229,034 | 222,018 | 221,508 |
| | Font (M PLUS Rounded 1c) | 1 | 119,420 | 53,262 | 50,149 |
| | **All** | **95** | **9,722,468** | **3,003,152** | **2,691,188** |
| Solarpunk | Models | 73 | 5,284,264 | 1,625,316 | 1,493,062 |
| | Pictures (face and eye atlases, icons, glyph) | 13 | 536,475 | 528,293 | 528,056 |
| | Font (Josefin Sans, variable) | 1 | 118,588 | 58,760 | 55,537 |
| | **All** | **98** | **9,399,475** | **3,107,356** | **2,792,673** |
| Neon noir | Models | 72 | 5,889,168 | 1,768,279 | 1,619,183 |
| | Pictures (face and eye atlases, icons, glyph) | 13 | 483,990 | 474,252 | 473,879 |
| | Font (Rajdhani) | 1 | 384,348 | 147,916 | 128,094 |
| | **All** | **96** | **10,217,628** | **3,285,300** | **2,937,078** |

Every style also fetches the page (2,576 bytes; 1,025 with brotli), the script
(853,769; 206,810: the client, all five packs and Three.js in one file), the
world's module (2,372,700; 492,885) and about 230,000 bytes of data (the
manifest, the feed, three panels, its `style.json`, the tram layout; 15,000
with brotli); these are in each style's total.

**Starting in one style fetches no other style's files.** Checked for each of
the four from the list of what Chrome fetched: under `styles/` only that
style's folder and the shared tram layout. A page asked for a style
(`?style=`) reads that style's `style.json` alone; the others' are read when
another style is first asked for. A page given no style reads all five (11 KB
each), since the first by `order` is the one shown, as the Godot client finds
it.

## The captures

Each capture is the built site with the world paused the moment the district
is first drawn (`--hold`), so it is of the tick asked for; crowd 60, the public
view, no HUD. For each style there are four views (top-down, diagonal and
street by day, and the street at tick 330, 20:12, in the evening's rain), each
beside two references, the Godot client on the left:

- `w2-<style>-<view>-vs-godot.png`: the repository's desktop capture
  (Forward+). For low-poly these are `city/godot/evidence/lowpoly-<view>.png`
  (tick 120 by day; 1280 × 662); they are older than the client, as W1's voxel
  ones are (one track, no fountain or noticeboard, the library's roof in the
  palette of the day, a dry night). For the other three the desktop captures
  the repository holds at these views are the right-hand panels of
  `<style>-vs-sheet.png` (tick 150, 13:00, by day; neon noir's city views at
  tick 370, 21:48, a dry night, as its notes say), cut out of that picture at
  742 × 432; the web capture was taken at 1280 × 720 and is set beside them at
  their size.
- `w2-<style>-<view>-vs-godot-web.png`: the Godot client's web package v0.0.4
  in the same Chrome with the same options, captured as its engine starts (its
  clock is a few ticks on). Kept at half size. It is today's client, object for
  object; its renderer (Compatibility) draws paler by day and darker by night
  than the desktop client, and cannot compile the anime style's line shader, so
  it is the reference for what stands where, not for the look.
- `w2-<style>-placement-{street,diagonal}-vs-godot.png`: the views of
  `city/godot/evidence/placement-<style>-*.png`, the most recent full-size
  desktop captures of these styles (`tools/probes/capture_views.gd`: crowd 40,
  tick 30, 08:12, the orbit camera at `4,12,-40,-10,16` and `2,8,-35,-38,34`),
  with the web client's camera set to the same numbers. **These are the
  pictures to judge the looks by.**
- `w2-switch-lowpoly-to-anime.jpg` and `w2-switch-solarpunk-to-neon.jpg`: one
  page each, captured before and about 2.5 s after the developer key was
  pressed (3, then 5), the world running. The same people are on screen (the
  page was asked: the same set of occupants, the camera's preset kept, the
  viewer kept), three ticks on, and the HUD has taken the new style's font and
  colours.

The standalone web captures are not kept apart: each is the right half of its
side-by-sides. The fps and first-frame runs used the command of
`w1-notes.md`; a capture is, for example:

```sh
node tools/capture.mjs "http://127.0.0.1:8781/?style=anime_cel&as=none&crowd=60&ticks=150&camera=street&no-hud" \
  --port=9341 --size=1280x720 --hold --settle=900 --shot=street.png
node tools/capture.mjs "http://127.0.0.1:8791/index.html?args=--%20--as%3Dnone%20--crowd%3D60%20--style%3Danime_cel%20--no-hud%20--ticks%3D150%20--camera%3Dstreet" \
  --godot --port=9341 --size=1280x720 --settle=2500 --shot=godot-web.png
node tools/compare.mjs godot-web.png street.png side-by-side.png
```

## What matches, and what differs

Compared by eye in every side-by-side, and by colour at matching points where
the pictures line up.

### All four

**Matches**

- What stands where, against the web package at every preset and against the
  desktop captures at the placement views: each style's own townscape (the
  bays along each side with a door bay as wide as its door, the sawtooth
  workshop, the library under its dome, vault or planted roof, blocks on their
  walled lots with the styles' third house and second tower where their hashes
  choose them, the river at each style's height with its quays, the arched
  bridge and its landing, streets with kerbs, sidewalks and dashes, the tracks
  and the catenary wire), the planting, lamps, benches and shelters, and the
  people at their places.
- Clouds stand where Godot has them: they are scattered by a seeded generator,
  and Godot's own (PCG32) is written out in `styles/random.ts`. The five boats
  are moored where Godot moors them, clear of the bridge, and bob.
- Presence icons over agents (each style's own pictures), in place of the
  glyphs the voxel style has.
- Far bodies beyond 45 m and far trees beyond 90 m (the three kits that have
  them), umbrellas outdoors in rain and none indoors, seated or aboard, paving
  that darkens and turns glossy as it wets, a streak under every lamp turned
  toward the camera, stronger after dark.
- The interface's skin and body font change with the style.

**Differs: renderer** (as W1, and besides)

- **No ambient occlusion**, in any style. Solarpunk's shadowed corners and the
  ground under planting are lighter than in its desktop captures.
- **Glow is laid as the captures show it, not as Godot's settings read.** A
  style with a look of its own is drawn to a picture and graded in one pass
  (`styles/viewport.ts`): Godot's tonemappers, exposure, contrast and
  saturation are its own arithmetic, taken from the engine's shaders. Its glow
  is not: the desktop captures show no glow from a lit window or a neon tube
  beyond a soft edge, where the settings read literally would flood the night.
  Here only the bloom's share of the picture is laid, over the two finest blur
  levels. For anime (no bloom) that is no glow at all, for solarpunk next to
  none, for neon noir a soft edge on what is lit. How Godot's desktop renderer
  comes to its result was not read (there is no Godot on this machine); the
  low-poly and voxel styles, drawn straight to the page, have no glow pass, as
  in W1.
- **What a surface mirrors of the sky is dimmed with the ambient light**, as
  Godot's specular occlusion does (taken from the engine's shader). This is
  new for the voxel style too, and darkens its glass a little at night; its
  frame rate was checked again (above), its captures were not retaken.
- **One shadow map fitted to the view**, at the size the style asks
  (`shadow_atlas`); the styles' shadow splits and reach are kept as numbers and
  not drawn. Anime's hard shadows are the map's own texels, with no blur
  beyond the map's own filtering.
- **Lamps fade with distance in sixteen steps** (the lit styles'
  `lamp_fade_m`), and up to twelve lamps may reach one cell of the lamp grid
  (eight in W1): in neon noir at night, with its 12 m lamps and three trams
  in, nine reached one cell at tick 330.
- **Multisampling is the picture's**, 2× for the three styles that ask for it;
  the lit styles' FXAA is Godot's own, in the grading pass. Low-poly and voxel
  draw without, as the project does.
- **A person's small parts cast a shadow** (they are folded into one mesh), as
  in W1.

**Differs: not done**

- First person, the player's marker, the map's picture, the displays' text and
  the station computer's live feed, each with its phase, as in W1.
- The frame cost tests' budgets (`style.json`'s `budget`) are Godot's own and
  are not held here.

### Low-poly tropical

Matches the web package object for object at all four views, and the desktop
placement captures in light and colour (the same pipeline as voxel: Pack3D's
own look, straight to the page). The lit night matches the web package: lamp
pools, lit windows, lanterns, rain. Differs: no glow halo round lamp heads at
night (the web package shows a faint one), and the old desktop night capture
is dry and shows no lamp light on the ground, as W1 found for voxel.

### Cel-shaded anime

Matches the desktop captures closely. At the placement view the paving, its
warm highlight toward the sun, the lavender shadows, the leaf-card crowns, the
dotted ink along roof and kerb edges and the lit library panes are the desktop
picture's. At matching points of the sheet's top-down panel (desktop, then
here): paving `#fffcdd` / `#fffcdb`, lawn `#78b549` / `#7caf4a`, river
`#3194e8` / `#3596e7`; of its diagonal panel: paving `#e1c6c0` / `#dfc4bc`,
a terracotta roof `#d05f3b` / `#ce5e3b`. The toon light is Godot's arithmetic
(the step eased over the roughness, the highlight written to the diffuse light
at the light's full strength, the rim, and only metal mirroring the sky), and
those colours are what it gives. People have their faces from the atlas, the
right way up, blinking; agents are the uniformed guides with a hair style and
skin of their own, A1 with navy hair; an ink hull runs round each person's
silhouette parts and round the far body.

Differs:

- **The ink lines are a stage of the grading pass**, after everything; Godot
  draws them among the see-through things. Name tags and presence icons are
  kept free of ink here, which Godot's order may not do. The surfaces'
  directions the pass reads are averaged over the two samples of a pixel, so
  the dotting along an edge is not dot for dot the desktop's.
- **A person's ink hull is one mesh** over the parts folded together, each
  vertex in its part's ink, where Godot draws a hull a part; a faded person
  (offline, or a rider at a portal) is drawn without it.
- **Each face plate has a material of its own** over the one atlas and the one
  program; Godot gives one material the choices as instance uniforms.
- The crown of the great tree is a little darker and crisper than the
  desktop's from the street.
- The web package cannot be compared for the look: it draws no ink (its
  renderer refuses the line shader) and blows the paving out to white.

### Solarpunk

Matches the desktop placement captures in colour and light: the cream paving,
the grass-bed track, solar roofs, the planted library, blonde timber. Robots
are the white ceramic ones with brass ear discs, cyan eyes on a dark visor
that blink and glow brighter at night, and the scarf of their kind; people
wear aprons by outfit and have the lit faces. At night: warm lamp pools, lit
rooms behind glass that is clear by day, fairy lights in the great tree,
streaks and glossy paving in rain.

Differs: shadowed ground is lighter and greyer (no ambient occlusion); the
great tree's shadow is dappled where the desktop's is whole (the leaf cards
cast as they are cut here); soft shadows are evenly soft.

### Neon noir

Matches by day closely (the placement street view: slate and glass, dark neon,
lamp globes). By night the windows (a lit and dark mix), the magenta and cyan
neon lit with the lamps, the lit drum and dome, the fairy lights and the lamp
under them, the lamp pools and the glossy black robots with a cyan ring eye
match the desktop sheet's street view.

Differs, and these are the largest differences of the phase:

- **No screen-space reflections.** In rain at night the desktop client mirrors
  the lit windows in the wet paving; here the paving is darker and glossier
  with a streak under each lamp, and no mirrored windows. Not done.
- **The night reads a little brighter and bluer** than the desktop sheet
  (which may be older than today's `style.json`): on unlit lawn `#000f13`
  there against `#00131a` here, on the river `#00013b` against `#000859`. The
  web package is darker than both. The light's numbers were checked in the
  page (moon 0.3, ambient 0.85, filmic at 1.1 and 5) and are the style's; the
  difference was not traced further.
- **The great tree's crown is darker** than the desktop's at night (there it
  is lit bright green from below); the web package's is as dark as here.

## Tests

`npm run typecheck`, `npm test` and `npm run build` pass. The Godot tests of
the files this phase ports are ported under the same names, and the tests that
loop over the styles now run over all five 3D styles; what is ported and what
is not, with its reason, is in [`w2-tests.md`](w2-tests.md).

## What the design did not settle

- **A pack's look reaches the frame through the scene it is shown in.** The
  page's frame loop is another phase's file, so a pack with a look of its own
  hooks the scene it is added to (`Viewport.attach`: the scene's before and
  after hooks), draws it to its own picture and grades that onto the page, and
  gives the scene back when it goes. Nothing in `main.ts` knows of it.
- **`main.ts` changed in four small places**: the list of registered packs,
  the body font a style names as a font file (anime and neon noir name `.ttf`
  files, where voxel names a font resource), the keys 1 to 9 with `?dev`, and
  reading one style's `style.json` when one is asked for.
- **Files with no GDScript counterpart**, each saying so at its head:
  `styles/viewport.ts` (Godot's Environment and Viewport effects),
  `styles/random.ts` (Godot's seeded generator), each pack's `pieces.ts`
  (which files it loads; the far versions of planting are named there, since a
  page cannot ask whether a file exists, and a test holds the list to the
  kit).
- **Rain wets only what stands in the world node**, as in Godot: the square's
  paving, not the streets, which are scenery.
- **No new dependency.**

## Not checked

- The Godot desktop client was not run; every desktop reference is a picture
  in the repository.
- The captures were not retaken on the last build: it differs from theirs by
  the lamp grid's twelve to a cell (looked at once in the page at night in
  neon noir, voxel and anime, with no error) and by three small mendings the
  tests asked for, none of which changes what is drawn.
- Low graphics quality and calm mode in these styles were not looked at in a
  browser (their arithmetic is ported and tested).
- A phone, or any machine but this laptop.
