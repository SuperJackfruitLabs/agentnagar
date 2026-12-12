# The city in a browser

A second client for the Agentnagar city, drawn with Three.js in a browser over
the same Rust world core the Godot client at [`city/godot/`](../godot/) uses.
It reads the same manifest, feed, `style.json` files, models, textures and
fonts, takes the same launch options, and has the same screens, controls and
words on screen. It is a test on a branch: **nothing here is accepted, and
nothing here retires the Godot client.** The
[design](../../docs/superpowers/specs/2026-12-05-city-web-client-design.md)
binds it; each phase's notes are in [`evidence/`](evidence/). The tools there
take and compare captures as PNG; a capture over 300 KB is kept as JPEG to
keep the repository small, so a command in the notes can name a `.png` that
is stored as `.jpg`. The pixel-art captures (`w7-*`) stay PNG, since what
they show is single pixels.

**Every feed is a fixture.** The notice "Fixture data — not real agent state"
is on every screen. No real agent state is read.

What is in it: the district in all six styles (voxel, low-poly tropical,
cel-shaded anime, neon noir, solarpunk, pixel art) with live switching; the
player (join, look, walking, prediction, first person, riding the tram, sit,
read, inspect, use); the title, HUD, game menu, settings, rebinding, the join
and look steps, About, the style picker and the developer panel, skinned per
style; the map and its list; the displays' panels; and the station computer
on the sample station, with its seven apps and the monitor's feed.

## Run it

Needs Rust with the `wasm32-unknown-unknown` target
(`rustup target add wasm32-unknown-unknown`), Node 22.12 or later, and
Python 3 and cargo for the notices check. A checkout needs `city/` only (a
sparse clone of `city` and `.github` is enough). From the repository's root:

```sh
city/scripts/build-web.sh     # the world's module, into city/web/wasm/ (not committed)
cd city/web
npm ci                        # three at run time; Vite, Vitest, TypeScript to build and test
npm run dev                   # http://localhost:5273/?style=voxel&as=none&crowd=60
```

`build-web.sh` honours `CARGO_TARGET_DIR`. `npm ci` may say that `fsevents`
(a macOS file watcher the dev server can use) has install scripts it did not
run; nothing here needs them. The dev server reads the styles, fixtures and the
sample station from where the Godot client keeps them; nothing is copied into
this folder.

## Build it

```sh
npm run typecheck
npm test
npm run build                 # dist/: a static folder
npm run notices               # the build's third-party notices are current
```

`dist/` runs from any path on any static server with no set-up: no headers, no
threads, no rewrites (the page's addresses are relative, `base: "./"`). For
example, from a subfolder:

```sh
mkdir -p /tmp/site/city && cp -R dist/. /tmp/site/city/
python3 -m http.server 8788 --directory /tmp/site
# http://127.0.0.1:8788/city/?style=solarpunk&as=none
```

What the build holds:

- `index.html`, one CSS file, and the script: the client, Three.js and the
  code every style shares in one file (`assets/index-<hash>.js`), and **each
  style's own code in a file of its own** (`assets/style-<dir>-<hash>.js`; the
  styles built on low-poly's townscape also load the small files of the
  townscapes and kit pieces they build on, as their GDScript does). `main.ts` registers every pack behind
  a dynamic `import()` (`StyleHost.registerLoader`), so a page downloads the
  code of the style it starts in and another's only when it is switched to.
- `wasm/city_web.wasm`: the world core (`city/crates/city-web`).
- `styles/`, `fixtures/`, `glyphs/`, `map/`, `sample_station/`: only the files
  the page loads at run time, copied by `tools/pack_files.ts` from where the
  Godot client keeps them (never the `.import`, `.uid`, `.gd` or `.md` files).
  The sample station's recording is fetched when a computer first opens, the
  map's icons when the map opens.
- `licenses/LICENSE.txt` (the repository's `LICENSE`, the GNU AGPL v3) and
  `licenses/THIRD-PARTY-NOTICES.txt`, which the About screen shows.

The build's version is taken where the Godot packages take theirs
(`city/scripts/package.sh`): `CITY_VERSION` when it is set, else
`git describe --tags --always --dirty` (in a shallow clone, which has no tags,
that is the commit, as "Version 0b2d19a"). About shows it and links the source
at that tag or commit; the dev server and the tests are a "Development build".

### Third-party notices

`city/web/THIRD-PARTY-NOTICES.txt` is written by
`city/scripts/third_party_notices.py --web` (and checked with `--web --check`,
which CI runs), as the Godot packages' are by the same script without `--web`.
It lists what the build ships and nothing else:

1. **Three.js**, the one run-time dependency: its version from
   `package-lock.json`, its licence pinned in
   `city/packaging/licenses/three/LICENSE` (checked against the installed
   package's). Any other package the lock file does not mark as a development
   dependency stops the script, so a new run-time dependency cannot ship
   unlisted. Vite, Vitest, TypeScript, happy-dom and the type packages build
   and test the site and are not in it.
2. **The Rust crates compiled into `city_web.wasm`** (`cargo tree -p city-web
   --target wasm32-unknown-unknown`, normal and build dependencies) with every
   licence file each publishes, and the Rust standard library's licences. No
   Godot, no godot-rust.
3. **The fonts** the registered styles load for the interface (each
   `style.json`'s `ui.font_display` and `ui.font_body`), with their OFL texts.

The header names the project's own licence (AGPL-3.0-only) and its art's
(CC BY-SA 4.0, see `COPYING.md`). `tests/licences.test.ts` holds the build's
copied files to the notices.

## Launch options

The query string takes the options `core/args.gd` takes after `--`, with the
same names and meanings. A flag is given bare: `?dev`, `?open-all`.

| Option | Meaning |
|---|---|
| `style=<dir>` | The style to start in: `voxel`, `lowpoly_tropical`, `anime_cel`, `neon_noir`, `solarpunk`, `pixel_art`. Without it, the first by each `style.json`'s `order` |
| `as=registered\|observer\|none` | Who joins: a player (the default), an observer, or nobody (the public view) |
| `look=OUTFIT,HAIR` | The player's look |
| `viewer=<id>` | Whose view is shown (default the player's own; public without a player) |
| `operator` | Join as an operator |
| `seed=N`, `crowd=N` | The district's seed (7) and generated crowd (60) |
| `ticks=N` | Start the world this many ticks on (120 is 11:48, 200 is 15:00, 330 is 20:12) |
| `speed=N` | World speed |
| `camera=topdown\|diagonal\|street\|fpv` | The camera preset |
| `fpv`, `fpv-in-2d=offer\|...` | First person; what a 2D style does when asked for it |
| `open-all` | Every building opened (the cut-away) |
| `no-hud` | Only the fixture notice |
| `fps=N` | Cap the frames drawn |
| `dev` | The developer panel and its keys |
| `title`, `open-menu`, `map`, `place=<id>` | Open on the title, with the game menu open, with the map open, or with the map on a place |

Any of `as`, `look`, `style`, `camera`, `fpv` or `viewer` skips the title, as
in Godot. `capture` is not a browser option (the capture tool drives the page),
and the page says so; a name no option has is said too.

## Layout: the folder mirrors `city/godot/`

File for file, so the two can be read side by side. Each ported file opens with
a comment naming the GDScript file it follows; a file with no counterpart says
so, and why, at its head.

| Godot (`city/godot/`) | Web (`city/web/`) |
|---|---|
| `main.gd` | `src/main.ts`, function for function in the same order |
| `core/*.gd` | `src/core/*.ts`, same names (`args`, `motion`, `player`, `style_host`, ...) |
| `core/ui/**`, `core/map/**`, `core/station/**` | the same paths under `src/core/`; screens are HTML elements and CSS |
| `styles/style_pack.gd`, `pack_3d.gd`, `kit_town.gd`, `surfaces.gd` | `src/styles/`, same names |
| `styles/<pack>/pack.gd`, `townscape.gd`, `look.gd` | `src/styles/<pack>/`, same names |
| `styles/<pack>/style.json`, `assets/` | **not copied**: read from `city/godot/styles/` |
| `tests/test_<name>.gd` | `tests/<name>.test.ts`, the test names kept |
| `tools/`, `evidence/` | `tools/`, `evidence/` |

Files of the browser alone include `core/city_world.ts` (the only file that
touches the module's memory), `core/gd.ts` (Vector2, Rect2, Godot's hashes),
`core/assets.ts` and `core/nodes.ts` (Godot's loader and scene tree), and the
renderer's helpers (`core/lit.ts`, `core/sky.ts`, `core/static_batch.ts`,
`core/merge.ts`, `styles/viewport.ts`). `tools/pack_files.ts` says what the
site serves and the build copies.

## Test it

```sh
npm run typecheck
npm test                      # or: npx vitest run --maxWorkers=2 on a small machine
```

The Godot tests of every ported file are ported under the same names; what is
not, with its reason, is in each phase's `evidence/w*-tests.md`. Most tests run
in plain Node; those that make elements run in a happy-dom document (a comment
at their head says so). A test document has no network (`tests/setup_network.ts`):
a fetch over http fails at once, so a test that needs a file gives its own
`fetch` or reads the repository. Tests that boot the client use the real world
module from `wasm/`, so build it first. The timing tests print their figures;
CI shows them only for a failing test (`--silent=passed-only`).

CI (`.github/workflows/ci.yml`, job "Web client") and `city/scripts/check.sh`
run the same: build the module, `npm ci`, type-check, the unit tests, build the
site, and the notices check.

## Captures and measurements

Captures and frame rates come only from the installed Chrome with its GPU,
never a headless or software renderer. Start Chrome in the background on a
scratch profile with a debugging port:

```sh
open -g -na "Google Chrome" --args --user-data-dir=<a scratch folder> \
  --remote-debugging-port=9333 --no-first-run --no-default-browser-check \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-background-timer-throttling --force-color-profile=srgb \
  --window-size=1280,800 about:blank
```

- `tools/capture.mjs <url>` drives one page: a screenshot (`--shot`, `--size`,
  `--hold` to stop the world at the first frame), frame times (`--measure=MS`),
  what was fetched before the first frame (`--cold --files`), keys, controller
  and touch steps (`--steps`). It prints one line of JSON. Its options are at
  its head.
- `tools/sizes.mjs dist` sizes a `--files` list as sent, with `gzip -9` and
  `brotli -q 9`.
- `tools/compare.mjs` sets a capture beside a Godot one.
- **`tools/measure.mjs <url of the served dist/>`** (`npm run measure --`)
  measures every budget for all six styles in one command: for each, the
  empty-canvas baseline (`tools/baseline.html`, 20 s), the download before the
  first frame (as sent, gzip, brotli, and any other style's files), the time to
  the first frame over five cold loads, and frames a second over 20 s at a
  crowd of 60 and at an afternoon crowd of 240. A run whose baseline is under
  59 is discarded, said, and tried again. It prints a Markdown table and one
  line of JSON a style:

  ```sh
  npm run build
  python3 -m http.server 8788 --directory dist &
  node tools/measure.mjs http://127.0.0.1:8788/ --port=9333
  ```

## Budgets, and the last measured figures

The design's targets, against the Godot client's own web package v0.0.4 on the
same laptop (Apple M1, Chrome 158, a 1280 × 800 window drawn at a pixel ratio
of 2):

| | Godot web package v0.0.4 | Target |
|---|---|---|
| Download before the first frame | 65.8 MB; 23.1 MB with brotli | 6 MB or less with brotli, one style |
| Time to the first frame, no network delay | 5.1 to 13.5 s | 3 s or less |
| Frames a second, public view, crowd of 60 | 41.5 (voxel) | 55 or more |
| Needs from the host | two isolation headers, eight threads | nothing |

Measured 2026-12-06 with `tools/measure.mjs` on the built site of the fully merged client, with nothing else running on the laptop: the public view (`as=none`), each style started on its own. An earlier run, before the last merges and with other work on the machine, is in [`evidence/w8-notes.md`](evidence/w8-notes.md).

| Style | Baseline fps | Files | As sent | gzip -9 | **brotli -q 9** | Other styles' files | First frame, five cold loads: median, slowest (ms) | **fps, crowd 60** | fps, afternoon crowd 240 | Budgets |
|---|---|---|---|---|---|---|---|---|---|---|
| Voxel | 60 | 104 | 9.11 MB | 1.93 MB | **1.52 MB** | none | 1,070, 1,075 | **59.9** | 60 | all three met |
| Low-poly tropical | 60 | 98 | 8.47 MB | 2.16 MB | **1.81 MB** | none | 1,067, 1,076 | **59.7** | 60 | all three met |
| Cel-shaded anime | 60 | 111 | 10.35 MB | 3.21 MB | **2.88 MB** | none | 1,190, 1,212 | **59.9** | 60 | all three met |
| Neon noir | 60 | 113 | 11.12 MB | 3.59 MB | **3.20 MB** | none | 1,207, 1,226 | **60** | 60 | all three met |
| Solarpunk | 60 | 113 | 9.90 MB | 3.26 MB | **2.93 MB** | none | 1,194, 1,226 | **59.9** | 60 | all three met |
| Pixel art | 60 | 322 | 5.26 MB | 2.06 MB | **1.85 MB** | none | 1,376, 1,397 | **60** | 60 | all three met |

Every style also reads the other five styles' `style.json` at the start (the
style picker and the skins need them); no other file of another style is
fetched.

The frame rate is the display's own 60 Hz in every run: these figures say the
client keeps up, not how much it has in hand. The server and browser were on the
same machine, so there is no network delay in the first-frame times.

## What differs from the Godot client, and why

The design allows three kinds of difference; each phase's notes give the
detail.

**The renderer (WebGL, not Forward+).** No ambient occlusion; no screen-space
reflections, so neon noir's wet paving shows gloss and lamp streaks but not
the lit windows mirrored in it; glow fitted to the Godot captures where a
style has it (anime and neon noir), and none in voxel and low-poly;
one shadow map fitted to the view where Godot splits four ways; the sky's
reflection worked out rather than sampled; lamps sorted into a grid of cells
(at most twelve to a cell) where Forward+ clusters them; the near plane moves
with the view; rain drawn as lines; fades in sixteen steps; still things merged
into few meshes; world text (name tags, glyphs) in the browser's sans-serif.
The three styles with a look of their own (anime, solarpunk, neon noir) draw
through a viewport of their own and compile its programs on their first frame.
Pixel art's lamp pools are fitted to the web package's picture, within one
count. (W1, W2, W7.)

**The interface is HTML.** Screens are laid out and behave as Godot's and take
each style's skin from its `ui` block, but a screen reader can read every one:
dialogs named by their heading, real buttons, switches, sliders, lists, tabs,
a polite live region for notices; the station computer's terminal is text a
reader selects and copies. A list opens the browser's own menu; the focus ring
hides after a click; below 640 px panels keep to the window. The monitor's feed
is painted from the computer's layout, since a page cannot draw its own
elements into a texture. (W4, W6b.)

**What a browser decides.** No Quit, no display, vsync or frame-cap rows (the
settings are still kept, and `fps` still caps); settings live in
`localStorage` under `agentnagar.city.settings`, in the same sections and keys
as Godot's `settings.cfg`; calm mode also follows `prefers-reduced-motion`;
first person asks for the pointer lock, which a browser grants only after a key
or click in a window in front, and Esc while locked is the browser's. (W3, W4.)

**What the Godot client's own web package already lacks.** Live mode of the
station computer: its sign-in is desktop only, and the AgentPod hub no longer
issues its tokens. The computer shows the sample station and says sign-in needs
the desktop app. (W6b.)

**Structure.** Packs are registered by name, not found by scanning a folder,
and a pack's code, `style.json` and files are fetched before it is shown
(`StyleHost.prepare`), where Godot loads each piece as it is asked for. A page
left in the background picks up where it was, a frame never taking more than
half a second of the world's time.

## What is not done

The whole client's list, gathered from every phase's notes
([`evidence/w8-notes.md`](evidence/w8-notes.md) has it with where each comes
from):

- **Live mode** of the station computer (by design), and any room server.
- **Not checked on any machine but one laptop**: no phone, no other browser,
  no other GPU. The design names phones as the risk to the targets.
- **The pointer lock** in a window in front, a tap on a seat on a touch
  screen, a hardware controller and a screen reader were not checked: the
  controller and touch passes used synthetic input, and only the pages'
  semantics were read.
- **The Godot desktop client was not run** on the laptop this was built on.
  Desktop references are the repository's captures, which are older than the
  client in places; the Godot web package v0.0.4 is the reference for what
  stands where.
- **Captures not taken**: low graphics quality and calm mode in the 3D
  styles; the station computer at its fixed sizes (800 × 900, and Godot's
  14 px terminal).
- **Not measured**: the GPU's own time a frame; the Godot web package's
  walking speed and camera lag.
- **Some Godot tests are not ported**, each listed with its reason in the
  phases' `w*-tests.md`. Those that leave something of this client unheld:
  pixel art is not in the collision audit (its 2D solids are not ported);
  the station computer's tests of a player the core walks to a desk, moves or
  releases stand a watcher there by hand or are not ported; one ride test
  counts the view's follow of the tram from the frame it starts; one sample
  point of pixel art's map plan is left out.
- **The CI job has not run on a runner**: each of its steps was run by hand.
- **The single long frame** (35 to 70 ms) seen once in some 20 s runs since W1
  is unexplained.
- **The models and pictures** are fetched as separate files (83 to 300 a
  style), neither packed nor trimmed; the world's module is the release build
  as `build-web.sh` makes it.
- **The map and the station computer are in the main script**, not loaded when
  first opened (see `evidence/w8-notes.md` for why and what it would save).
