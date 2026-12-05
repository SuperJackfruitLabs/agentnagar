# W8: the build, its notices, CI, the README, and the budgets measured again

The last phase of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
what makes the web client a thing someone else can build, check and ship.
Everything here was run on 2026-12-05 and 2026-12-06 on the laptop
`w1-notes.md` names (Apple M1, Chrome 158.0.8127.108, ANGLE Metal). **Every
feed is a fixture; nothing here is accepted.**

## What is built

- **The split.** Each style's own code is a file of the build of its own,
  loaded when the style is first prepared. `main.ts` registers every pack
  behind a dynamic `import()` (`StyleHost.registerLoader`, added beside
  `register`, which the tests keep using); `StyleHost.prepare` loads a pack's
  code before its files, and a pack whose code cannot be loaded is reported
  as a file that did not load, the style shown staying
  (`tests/style_loader.test.ts`). The build names each style's file after
  its folder (`assets/style-<dir>-<hash>.js`).
- **The notices.** `city/scripts/third_party_notices.py --web` writes
  `city/web/THIRD-PARTY-NOTICES.txt`; the build copies it and the
  repository's `LICENSE` into `dist/licenses/`, where the About screen reads
  them, and carries its version. Below.
- **CI.** A fourth job in `.github/workflows/ci.yml`, and the same steps in
  `city/scripts/check.sh`. Below.
- **Quiet tests.** `tests/setup_network.ts`. Below.
- **`tools/measure.mjs`**: every budget, every style, one command. Below.
- **The README** (`city/web/README.md`), a section in `city/README.md`, and
  the design's Status section.
- **Leftovers.** `core/args.ts`'s header and `notSupported`'s comment said
  options were still "not acted on" (the developer keys' notice W1 added had
  already gone with the merge); they now say what is true. `core/paths.ts`'s
  "licence texts ... in a later phase" now says where they are read.

## The split, and what it saved

Before, the client, Three.js, all six packs, the map and the station
computer were one script: 1,274,842 bytes as sent, 361,811 with gzip -9,
322,763 with brotli -q 9 (built from the same source with only the
registration put back). Now the main script is 1,175,376 bytes (328,813 gzip,
294,757 brotli), and each style adds its own:

| Style | Script fetched before the first frame (files) | As sent | brotli -q 9 | Saved against one script, as sent / brotli |
|---|---|---|---|---|
| Voxel | 2 | 1,182,934 | 297,827 | 91,908 (7.2%) / 24,936 (7.7%) |
| Low-poly tropical | 3 | 1,183,289 | 298,120 | 91,553 (7.2%) / 24,643 (7.6%) |
| Cel-shaded anime | 4 | 1,194,006 | 302,757 | 80,836 (6.3%) / 20,006 (6.2%) |
| Neon noir | 5 | 1,193,142 | 302,384 | 81,700 (6.4%) / 20,379 (6.3%) |
| Solarpunk | 5 | 1,193,071 | 302,347 | 81,771 (6.4%) / 20,416 (6.3%) |
| Pixel art | 2 | 1,244,157 | 318,649 | 30,685 (2.4%) / 4,114 (1.3%) |

The split saves 6 to 8% of the script for the 3D styles and 1 to 2% for pixel art, little of the whole download: the
packs' own code is small. What stays shared is Three.js (about 650 kB of the
main script) and `Pack3D` with what it builds on (the lit materials, the
kit town, the viewport, the batching), which every 3D style needs; `main.ts`
tests `instanceof Pack3D` in five places, so it is in the main script.
Starting in pixel art therefore still downloads `Pack3D`; making it lazy
would need those five tests changed to something that does not need the
class, in parts of `main.ts` other builders are changing.

Three small shared files (19 kB in all) hold code the styles share as their
GDScript does: low-poly's townscape (loaded by low-poly, anime, solarpunk and
neon noir), anime's townscape (anime and the two lit styles) and the lit
kit's pieces (solarpunk and neon noir). No style's file is loaded by another.

**The map and the station computer were left in the main script.** Measured
by building them as chunks of their own: the station computer and its seven
apps are 147,576 bytes (42,591 with brotli) and 8,510 of CSS (2,011); the map
somewhat less. Loading them when first opened is not clean: `openComputer`
and `openMap` return their screen at once and callers and tests use it,
`ComputerScreen.mayWatch` is asked synchronously each time the prompt is
worked out, and the map's part of `main.ts` is being changed by another
builder. The saving would be about 3% of a style's download with brotli, and
less of the time to the first frame on a local server; it is left.

## How the notices are made

`city/scripts/third_party_notices.py` already wrote the Godot packages'
`THIRD-PARTY-NOTICES.txt` from `Cargo.lock` (`cargo tree`, `cargo metadata`),
the licence files pinned in `city/packaging/licenses/` and the fonts beside
their OFL texts, with `--check`. Its `--web` target writes
`city/web/THIRD-PARTY-NOTICES.txt` the same way, for what the web build
ships and nothing else:

1. **Three.js 0.187.0**: the version from `package-lock.json`, its MIT
   licence pinned in `city/packaging/licenses/three/LICENSE` and checked
   against `node_modules/three/LICENSE` when it is installed. Every package
   the lock file does not mark `dev` must be named, or the script stops;
   today that is `three` alone. Vite, Vitest, TypeScript, happy-dom and the
   type packages are development dependencies and are not listed.
2. **The Rust crates in `city_web.wasm`**: `cargo tree -p city-web -e
   normal,build --target wasm32-unknown-unknown`, 25 crates (serde,
   serde_json, vt100, vte, rand_chacha, schemars and what they need), every
   licence file each publishes, identical texts printed once, and the Rust
   standard library's MIT and Apache licences. No Godot and no godot-rust.
3. **The fonts the registered styles load**: each style's `ui.font_display`
   and `ui.font_body` from its `style.json`, a `.tres` followed to its font
   file, as `tools/pack_files.ts` copies them: Fredoka, Baloo 2, M PLUS
   Rounded 1c, Rajdhani, Josefin Sans, Pixelify Sans and Press Start 2P, each
   with its OFL text. A font without its licence beside it stops the script.

The header names the project's licence (AGPL-3.0-only, `licenses/LICENSE.txt`
beside the page) and its art's (CC BY-SA 4.0). The packs are read from
`main.ts`'s `registerLoader` calls, so a pack added there is in the notices
or the check fails. `tests/licences.test.ts` holds the build to it: the site
copies both texts to `licenses/`, the notices name the locked Three.js and no
build tool, and every font file the build copies is named. The Godot
packages' file is byte for byte as before (its `--check` passes).
`REUSE.toml` and `COPYING.md` name the new licence file and notices.

**The version** is taken where `city/scripts/package.sh` takes the Godot
packages': `CITY_VERSION`, else `git describe --tags --always --dirty` of the
checkout, "/" made "-". `vite.config.ts` gives it to a build only; the dev
server and the tests are a "Development build", as a run from the Godot
editor is. About shows it (`git describe` of this checkout, "v0.0.4-…-g<commit>",
or "0b2d19a" in a shallow clone with no tags), links the source at that commit, and shows the notices and the licence from `licenses/`.

## What CI runs

The job "Web client (module, type-check, tests, build, notices)" in
`.github/workflows/ci.yml`, beside the three that were there (unchanged but
for the header comment's count), pinning what they pin
(`actions/checkout@v4`, `dtolnay/rust-toolchain@stable` with the wasm32
target, `Swatinem/rust-cache@v2` with its own key, Python 3.12, Node 22 with
the npm cache on `city/web/package-lock.json`):

1. `city/scripts/build-web.sh` (the module, checked to import nothing);
2. `npm ci`; 3. `npm run typecheck`;
4. `npm test -- --silent=passed-only` (the timing tests' figures shown only
   for a failure);
5. `npm run build`;
6. `python3 city/scripts/third_party_notices.py --web --check`.

`city/scripts/check.sh` runs the same after the style kits' tests, and the
web notices check beside the packages'. The workflow has not run (it is not
pushed); each step was run here by hand, and the YAML parses.

**The noise was a test document's network.** A happy-dom document is a page
at `http://localhost:3000/`, and its `fetch` goes to the network. Traced by
the connections opened during a run: 83 came from `main.test.ts`'s "error
screen when extension missing", whose boot was still fetching the voxel
pack's 83 models when the test put back the `fetch` it had stubbed (each
waiting out a connection and printing `AggregateError ... ECONNREFUSED
127.0.0.1:3000`), and 2 from `first_person.test.ts`, reading a skin's font
resources. `tests/setup_network.ts`, the set-up of every test file, gives a
test document no network: a fetch over http or https fails at once, as an
unreachable file does, so nothing waits, prints, or reads whatever might be
listening on that port. Blob and data addresses (a model's textures) pass.
No test changed. A full run now prints nothing but its result.

**Not made deterministic:** the station apps' timing tests (Godot's budgets
times four). In one run of the whole suite on this laptop, busy with another
builder's tests, "board events stay cheap with many cards" took 53.9 ms
against its 16 ms budget; it passed in the next two runs. A CI runner is a
quieter machine, but the budgets are wall-clock times. They were left as
ported.

## The budgets, measured with `tools/measure.mjs`

Method: `npm run build`, `dist/` served by `python3 -m http.server` on this
machine; Chrome with its GPU in the background, a window of 1280 × 800 (a
viewport of 1280 × 713 at a pixel ratio of 2, 2,560 × 1,426 drawn);
`node tools/measure.mjs http://127.0.0.1:8788/ --port=9348`: for each style
the empty canvas for 20 s, one cold load sized by `sizes.mjs`, five cold loads
to the first frame, 20 s of frames at `crowd=60` and at
`crowd=240&ticks=200`, all with `as=none` (the public view).

| Style | Baseline fps | Files | As sent | gzip -9 | **brotli -q 9** | Other styles' files | First frame, five cold loads (ms) | **fps, crowd 60** | fps, afternoon crowd 240 | Budgets |
|---|---|---|---|---|---|---|---|---|---|---|
| Voxel | 60 | 104 | 9.11 MB | 1.93 MB | **1.52 MB** | none | 1,036, 1,051, 1,066, 1,145, 1,177 | **59.8** | 60 | all three met |
| Low-poly tropical | 60 | 98 | 8.47 MB | 2.16 MB | **1.81 MB** | none | 1,139, 1,183, 1,187, 1,195, 1,204 | **59.7** | 60 | all three met |
| Cel-shaded anime | 60 | 111 | 10.35 MB | 3.21 MB | **2.88 MB** | none | 1,262, 1,279, 1,296, 1,341, 1,357 | **58.6** | 60.1 | all three met |
| Neon noir | 60 | 113 | 11.12 MB | 3.59 MB | **3.20 MB** | none | 1,298, 1,300, 1,308, 1,318, 1,328 | **59.1** | 60 | all three met |
| Solarpunk | 60 | 113 | 9.90 MB | 3.26 MB | **2.93 MB** | none | 1,276, 1,284, 1,295, 1,307, 1,310 | **60** | 60 | all three met |
| Pixel art | 60 | 322 | 5.25 MB | 2.05 MB | **1.85 MB** | none | 1,382, 1,432, 1,445, 1,460, 1,495 | **60** | 60 | all three met |

"Other styles' files" counts what a load fetched under another style's
folder or as another style's script; their `style.json` are counted apart:
the page reads every registered style's `style.json` to list the styles (as
Godot reads every pack's), 2 to 11 kB each. Every baseline was 60.0, so no run was discarded. Every run of every style showed that style (the page's own `packDir`, read in each frame run) and logged no error. The runs at a crowd of 60 below 60.0 each hold one or two long frames in their 20 s (voxel one of 67 ms, low-poly one of 118 ms, anime one of 483 ms, neon noir two, the longest 317 ms); the afternoon runs at 240 have none over 19 ms. Those long frames come early in the run, three seconds after the first frame; their cause was not found (a style that draws through a viewport of its own compiles programs as new things first come into view, which is likely). The full output, its table and its JSON lines, is [`w8-measure.txt`](w8-measure.txt).

## A clean build from a fresh clone

In a scratch folder, a shallow, sparse clone of this branch from the
repository (`git clone --depth 1 --branch web/build --sparse`, then
`git sparse-checkout set city .github`: 444 MB with its history of one
commit), then `city/web/README.md` followed from the top:

1. `city/scripts/build-web.sh` (with `CARGO_TARGET_DIR` set to a scratch
   folder): built in 26 s, 2,449,112 bytes, no imports.
2. `npm ci`; `npm run typecheck`: passed.
3. `npx vitest run --maxWorkers=2`: 82 files, 755 tests passed, nothing
   printed but the result.
4. `npm run build`; `third_party_notices.py --web --check`: current.
5. `dist/` copied to `site/city/` and served by `python3 -m http.server`, so
   the page is at `/city/`, a subfolder; Chrome opened
   `/city/?style=solarpunk&as=none` on a cleared cache: the first frame at
   1,274 ms, solarpunk drawn ([`w8-fresh-solarpunk.jpg`](w8-fresh-solarpunk.jpg)),
   no error logged; it fetched the main script, solarpunk's file and the three
   shared files, and no other style's script.
6. About, opened in that page: "Version 0b2d19a" (the clone has no tags, so
   `git describe` gives the commit), the source linked at
   `/tree/0b2d19a`, the third-party notices read from `licenses/`
   (136,943 characters, naming Three.js 0.187.0 and the crates) and the
   licence, the GNU AGPL v3 ([`w8-fresh-about.jpg`](w8-fresh-about.jpg), on
   its Licence tab).
7. A switch: `/city/?style=voxel&as=none`, then `switchStyle("pixel_art")`:
   pixel art shown, no error; before it only voxel's script had come, and the
   switch fetched pixel art's script and its 147 files
   ([`w8-fresh-switch.png`](w8-fresh-switch.png)).

What the README got wrong, now mended: it did not say that the notices check
needs cargo, that `build-web.sh` honours `CARGO_TARGET_DIR`, that `npm ci`
names `fsevents`' install scripts (harmless), or that a shallow clone's
version is its commit. The clone was deleted afterwards.

## What is not done, across the whole client

Gathered from every phase's notes, as things stand after the merges (a
phase's "not done" that a later phase built is left out).

**By design (section 10)**

- Live mode of the station computer: sign-in and Disconnect say the desktop
  app is needed, as the Godot client's web package does (W6b).
- A room server, live agents, hosting, an installed or mobile app.

**Not built**

- The map and the station computer are not loaded when first opened (above).
- The models and pictures come as separate files (83 to 300 a style), not
  packed; the module is the release build as `build-web.sh` makes it,
  not trimmed (W1, W7).
- The Godot tests each phase lists as not ported, with its reason, in
  `w1-tests.md` to `w7-tests.md` (those that test Godot itself: the scene
  tree, resource import, the editor).
- Stale comments in other builders' files still speak of "a later phase"
  (`styles/lowpoly_tropical/pack.ts`, `neon_noir/pack.ts`,
  `solarpunk/pack.ts`, `pixel_art/pack.ts`, `main.ts`'s `FPV_2D_NOTE`); not
  changed here.

**Not checked or not measured**

- Any machine but one laptop: no phone, no other browser, no other GPU (the
  design's risk "phones"). A touch tap on a seat (W3).
- The pointer lock in a window in front; every run was in a background
  window, where it is never granted (W3).
- The Godot desktop client was never run; every desktop reference is a
  picture in the repository, older than the client in places (W1, W2).
- Captures not taken: low graphics quality and calm mode in the 3D styles
  (W2); the computer's fixed sizes at 800 × 900 and Godot's 14 px terminal
  (W6b).
- Not measured: the GPU's own time a frame (only the page's work is timed);
  the Godot web package's walking speed and camera lag (W3).
- Godot tests that leave something of this client unheld: pixel art is not in
  the collision audit, its 2D solids not being ported (W3); the station
  computer's tests of a player the core walks to a desk, moves or releases
  stand a watcher there by hand or are not ported (W6b); one ride test counts
  the view's follow of the tram from the frame it starts (W3); one sample
  point of pixel art's map plan is left out (W5).
- The single long frame (35 to 70 ms) once in some 20 s runs since W1: its
  cause was not found.
- The CI job has not run on a runner.

## After the last merges

The map's phase finished after these notes were first written (its captures,
its controller and touch passes and its measurements are in `w5-notes.md`),
and the list above was brought up to date then. The whole client was measured
once more with `tools/measure.mjs` on the fully merged branch, with nothing
else running on the laptop; every baseline was 60:

| Style | brotli | First frame, median and slowest of five cold loads | fps crowd 60 | fps afternoon 240 |
|---|---|---|---|---|
| voxel | 1.52 MB | 1.07 s, 1.08 s | 59.9 | 60 |
| low-poly | 1.81 MB | 1.07 s, 1.08 s | 59.7 | 60 |
| anime | 2.88 MB | 1.19 s, 1.21 s | 59.9 | 60 |
| neon noir | 3.20 MB | 1.21 s, 1.23 s | 60 | 60 |
| solarpunk | 2.93 MB | 1.19 s, 1.23 s | 59.9 | 60 |
| pixel art | 1.85 MB | 1.38 s, 1.40 s | 60 | 60 |

On that tree `npm run typecheck`, the tests (85 files, 839 tests) and
`npm run build` pass. The test "board events stay cheap with many cards"
holds the middle event to its budget where Godot holds the worst: it failed
twice on a busy machine on a single slow event.

## Tests

`npm run typecheck`, `npx vitest run --maxWorkers=2` (82 files, 755 tests) and
`npm run build` pass; `third_party_notices.py --check` and `--web --check`
pass. New: `tests/style_loader.test.ts` (2), `tests/licences.test.ts` (3).
No Rust was changed.

## Dependencies

None added, at run time or for development.
