# City web client: design

Date: 2026-12-05. A second client for the city, drawn with Three.js in a browser, over
the same Rust world core the Godot client uses. It starts as a test on a branch
(`feat/city-web-three`). Nothing here is accepted, and nothing here retires the Godot
client.

## 1. Goal and success

Rakesh asked on 2026-12-05 for a Three.js build "just to test how it works", and, if it
works, for that build to be brought level with the Godot client as it stands at
`11cc68b9`.

The reason to try is what was measured that day on one laptop (Apple M1, Chrome 158,
2560 × 1426 pixels drawn):

| | Godot web package v0.0.4 | Target for this client |
|---|---|---|
| Download before the first frame | 65.8 MB; 23.1 MB with brotli | 6 MB or less with brotli, one style |
| Time to the first frame, no network delay | 5.1 to 13.5 s | 3 s or less |
| Frames a second, public view, crowd of 60, voxel | 41.5 | 55 or more |
| Needs from the host | two cross-origin isolation headers, eight threads | nothing |

The world core is not in question. It already builds for `wasm32-unknown-unknown`, and a
throwaway viewer that day got the same final projection from it in a browser as the
native command line gives, byte for byte.

**The test passes** (phase W1 below) when the voxel district runs in a browser from the
same manifest, feed, `style.json` and models the Godot client uses, meets the three
targets above on the same laptop, and stands beside the Godot client's own captures
without a difference a visitor would call a fault.

## 2. What "level with the Godot client" means

The same session logic, fixtures, style files and models. The same launch options, the
same screens, controls and words on screen. The same tests wherever a test is about
behaviour and not about Godot. Three kinds of difference are allowed, and each is
written down where it occurs:

1. **The renderer.** Godot draws with Forward+ on a desktop. A browser draws with WebGL.
   Each style's evidence notes say what differs.
2. **The interface is HTML.** Screens are laid out and behave as the Godot ones do, and
   take each style's skin from the same `ui` block of its `style.json`, but they are
   elements in the page. A screen reader can read them, which the Godot client's web
   package cannot offer.
3. **What the Godot client's own web package already lacks.** Live mode's sign-in is
   desktop only (`city/README.md`, "Station computer"), and since 2026-10-07 the AgentPod
   hub no longer issues the tokens it signs in for. The web client shows the sample
   station and the same notice. Quit, display mode and window settings follow the
   browser.

## 3. Structure

Two new crates, one new folder.

| Path | What it is |
|---|---|
| `city/crates/city-client` | `Session`, moved out of `city-godot` with its tests: the engine-free logic both clients drive |
| `city/crates/city-web` | The session as plain exported functions for `wasm32-unknown-unknown`; no JavaScript glue generator, no imports from the host |
| `city/web` | The client: TypeScript, Vite and Three.js, with no interface framework |

`city-godot` keeps `CityWorld` and `TermGrid` and calls `city-client`. Nothing the
GDScript side calls changes name or behaviour.

**The web folder mirrors the Godot project file for file**, so the two can be read side
by side and checked one against the other:

| Godot (`city/godot/`) | Web (`city/web/src/`) |
|---|---|
| `main.gd` | `main.ts` |
| `core/*.gd` | `core/*.ts`, same file names |
| `core/ui/**`, `core/map/**`, `core/station/**` | the same paths; screens are HTML |
| `styles/style_pack.gd`, `pack_3d.gd`, `kit_town.gd`, `surfaces.gd` | `styles/` with the same names |
| `styles/<pack>/pack.gd`, `townscape.gd`, `look.gd` | `styles/<pack>/` with the same names |
| `styles/<pack>/style.json` and `assets/` | **not copied**: read from `city/godot/styles/` |
| `tests/test_*.gd` | `tests/*.test.ts`, same names |
| `tools/`, `evidence/` | `tools/`, `evidence/` |

Every ported file opens with a comment naming the GDScript file it follows. Function
names stay recognisable (`keep_in_view` becomes `keepInView`).

**One copy of every asset.** The client reads `style.json`, models, textures and fonts
from `city/godot/styles/<pack>/`, and fixtures from `city/fixtures/`. In development the
dev server serves those folders. A build copies only what a pack loads at run time, and
never the `.import`, `.uid`, `.gd` or `.md` files beside them.

## 4. The core in the browser

`city/scripts/build-web.sh` builds `city-web` and puts the module at
`city/web/wasm/city_web.wasm`, which is not committed. `city/crates/city-web/README.md`
is the contract: every export, its arguments, what it returns and who frees it.
`core/city_world.ts` is the only file that touches the module's memory; the rest of the
client sees the same methods `CityWorld` has in Godot.

The core runs in the page. That keeps the client whole on a bare machine: open the
page and the fixture city runs, with no server. A city served from a room server comes
later and is not part of this work.

## 5. Drawing

- Three.js, `WebGLRenderer`. The WebGPU renderer is not used until Three.js calls it
  stable.
- A pack draws only what it is given: the viewer's projection, never the world. That
  rule of `style_pack.gd` holds here.
- Kinds drawn many at a time use instancing, as `mesh_batch.gd` does with MultiMesh.
- The one custom shader, `styles/shaders/sway.gdshader`, is rewritten in GLSL with the
  same inputs and the same budget (0.3 ms a frame on the bench scene).
- Light, sky, lamps and shadow length follow `day_night` in `style.json`, as they do in
  `pack_3d.gd`.
- Order of work on styles: voxel first, then the others built on `Pack3D` (low-poly
  tropical, anime, neon noir, solarpunk), then pixel art, which is its own pack.

## 6. Interface

HTML and CSS over the canvas. One layout and one behaviour, skinned per style from the
`ui` block (fonts, colours, panel, button, focus, frame, bezel), as `ui_theme.gd` does.
Every screen works with the keyboard alone, the mouse, a controller (the Gamepad API)
or touch. Text size, calm mode and the fixture notice carry over. The fixture notice is
on every screen.

## 7. Launch options

The page's query string takes the options `core/args.gd` takes after `--`, with the same
names and meanings: `?style=voxel&as=none&crowd=60&camera=street&ticks=330`. A flag
with no value is given as `?dev` or `?open-all`. `capture` is not a browser option; the
capture tool drives the page instead.

## 8. Phases and gates

Each phase ends with its tests green and its evidence written. Phases are commits on
one branch.

| Phase | What | Gate |
|---|---|---|
| W0 | `city-client`, `city-web`, the loader | The final projection of the district fixture (seed 7, crowd 60, 600 ticks) is identical in native Rust, the Godot wrapper's path and the browser |
| W1 | **The test.** Voxel district, public view: ground, buildings, placements, occupants moving and seated, the tram, day and night, camera presets, orbit and zoom, the clock and the fixture notice | Section 1's targets, measured; captures beside the Godot ones |
| W2 | The other `Pack3D` styles; switching style live | Each style's contract test and captures |
| W3 | The player: join, look, walking, prediction, first person, riding the tram, sit, read, inspect, use; sway and soft contacts | The Godot client's player, input and interaction tests, ported |
| W4 | Title, HUD, game menu, settings, rebinding, join and look, about, style picker, developer panel, in six skins | The screen tests, ported; keyboard-only and controller passes |
| W5 | The map and its list; displays and their panels at three distances | The map and panel tests, ported |
| W6 | The station computer on the sample station: seven apps | The sample-station and app tests, ported; the terminal fed the same bytes shows the same cells |
| W7 | The pixel-art pack | Its contract test and captures |
| W8 | The build, third-party notices, the CI job, the README | A clean build from a fresh clone; budgets measured again |

W1 is the decision point. If it fails its gate, work stops there and the reasons are
written up.

## 9. Testing and evidence

- **Unit tests** in Vitest for every ported file that has a Godot test, under the same
  name. A test that exercises Godot itself (scene tree, resource import) is listed as
  not ported, with the reason.
- **The core** is tested where it lives. `city-web` proves its exported functions give
  what `Session` gives.
- **Captures** come from the installed Chrome with its GPU, driven over the DevTools
  protocol, at the tick and camera the Godot evidence used. `city/web/evidence/` holds
  them with a notes file per phase, in the manner of `city/godot/evidence/`.
- **Measurements** use `requestAnimationFrame` intervals over 20 seconds beside an
  empty-canvas baseline in the same window, and Chrome's own transfer sizes. A headless
  or software-rendered frame rate is never reported as a result.
- **CI** gains one job: build the module, type-check, unit tests, build the site.

## 10. Not in this spec

- A room server, live agents, or any call to an SJL product.
- Live mode of the station computer.
- Retiring or changing the Godot client. `city/godot/` is read, not edited.
- Hosting. The build is a static folder; where it is served is a later decision.
- An installed or mobile app.

## 11. Risks

- **Looks drift.** Forward+ and WebGL light a scene differently. The captures exist to
  catch it early, on one style, before five more are built on the same base.
- **Phones.** Every number so far is from one laptop. The first measurement on a phone
  may move the targets.
- **Two clients.** While both exist, a change to a style or a rule has two places to
  land. The file-for-file layout is there to keep that cheap, not to make it free.
- **Three.js moves.** It releases every five to six weeks and any release may break.
  The version is pinned exactly and raised on purpose.

## Status

Added 2026-12-06, after W8. Every phase landed on the branch, each with its
tests green and its notes in `city/web/evidence/`. The test (W1) passed its
gate, so the work went on.

| Phase | Landed | Notes |
|---|---|---|
| W0 | `city-client` and `city-web`; the district's final projection hashes the same natively, under Node and in Chrome | `city/crates/city-web/README.md`, and `w1-notes.md` ("The core is the same core") |
| W1 | The voxel district, public view; the three targets met | `w1-notes.md`, `w1-tests.md` |
| W2 | Low-poly tropical, anime, solarpunk and neon noir; switching live | `w2-notes.md`, `w2-tests.md` |
| W3 | The player | `w3-notes.md`, `w3-tests.md` |
| W4 | The interface in six skins | `w4-notes.md`, `w4-tests.md` |
| W5 | The map, its list, the displays' panels | `w5-notes.md`, `w5-tests.md` |
| W6 | The terminal grid and sample station (W6a); the station computer, its seven apps and the monitor's feed (W6b) | `w6a-notes.md`, `w6b-notes.md` and their tests files |
| W7 | The pixel-art pack | `w7-notes.md`, `w7-tests.md` |
| W8 | Each style's code loaded with it; the build's licence, notices and version; the CI job; `tools/measure.mjs`; `city/web/README.md`; a clean build from a fresh clone | `w8-notes.md` |

Section 1's targets, measured on the built site of the fully merged branch,
with nothing else running, with
`city/web/tools/measure.mjs` on the same laptop (Apple M1, Chrome 158, 2,560 ×
1,426 pixels drawn), each style started on its own:

| Style | Download before the first frame, brotli (target 6 MB) | First frame, slowest of five cold loads (target 3 s) | fps, crowd 60 (target 55) |
|---|---|---|---|
| Voxel | 1.52 MB | 1.08 s | 59.9 |
| Low-poly tropical | 1.81 MB | 1.08 s | 59.7 |
| Cel-shaded anime | 2.88 MB | 1.21 s | 59.9 |
| Neon noir | 3.20 MB | 1.23 s | 60 |
| Solarpunk | 2.93 MB | 1.23 s | 59.9 |
| Pixel art | 1.85 MB | 1.40 s | 60 |

All three targets are met in every style; a static folder needs nothing from its host.

Not done across the whole client, and what was not checked (phones above all),
is listed in `w8-notes.md` and in `city/web/README.md`.
