# W6b: the station computer, its seven apps and the monitor's feed

The second half of phase W6 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
the station computer as a screen of the interface, its seven apps on the
sample station, and the in-world monitor's live feed, on top of W6a's
terminal grid and sample station. Everything here was run on 2026-12-05 on
the laptop `w1-notes.md` names (Apple M1, Chrome 158, ANGLE Metal), beside
the Godot client's own captures. **Every station here is the bundled
sample; nothing reaches a real one.**

## What is built

File for file with `city/godot/core/station/`:

| Web (`src/core/station/`) | Godot | What it is |
|---|---|---|
| `computer_screen.ts` | `computer_screen.gd` | the screen: the bezel, the chooser, the desktop, the dock, the footer, leaving (F10, Esc, the B hold, Stand up), computer mode |
| `app.ts` | `app.gd` | what every app shares: requests, the failure line, the question before a real operation, text placed a slice a frame; and, for the page, a read-only text view, a tree and a popup menu (Godot's TextEdit, Tree, MenuButton and OptionButton) |
| `apps/terminal_app.ts` | `apps/terminal_app.gd` | the terminal drawn from `TermGrid`, keys encoded as xterm does, paste, resize, scrollback |
| `apps/chat_app.ts`, `apps/chat/chat_rows.ts` | `apps/chat_app.gd`, `apps/chat/chat_rows.gd` | the console session and its rows |
| `apps/work_app.ts`, `apps/work/work_card_row.ts` | `apps/work_app.gd`, `apps/work/work_card_row.gd` | the agent's cards, gates, questions, moves and activity |
| `apps/files_app.ts`, `logs_app.ts`, `health_app.ts`, `changes_app.ts` | the same | the workspace, the log tail, the readings, the changeset |
| `monitor.ts` | `monitor.gd` | idle, in use, the player's own desk's feed at 10 Hz, watching within 4 m, the pulse |
| `station.css` | (Godot's containers and Theme) | the layout, skinned only by the interface's properties |

In `main.ts`, under `main.gd`'s own names and in its order, in a section
of their own: `stationSource` (the sample only; `_station_source`),
`stationSourceReady`, `onUseBegan`, `onUseEnded`, `onWatchRequested`,
`mayWatch`, `followWatch`, `openComputer`, `onComputerLeft`,
`onComputerClosed`, `occupiedDesks`, `occupantAt`, `showScreens`,
`computerOpen`, `chairOf`; two stubs in the player's section (`deskOf`,
`stopUsingAt`) that the player's phase fills; and a `station` block in
`stats()`. In the packs, under the GDScript's names: `StylePack.showScreen`
with its feed and pulse (`screens` now holds `{state, feed, pulse}`, as
Godot's does), `screenFeedSize`, `screenPoint`, `screenOverlay`,
`settleView` and `restoreView`; `Pack3D`'s overrides and its live
material; pixel art's `screenOverlay` (the glow), in place of W7's stub.

The live buttons (sign in, Disconnect, the console, the account) do what
the Godot client's web package does: "Connect your AgentPod" and a
"Sign in again" say `DESKTOP_ONLY_NOTE` ("Sign-in needs the desktop app
for now."), and so do Settings' Disconnect and console.

## How to reach each thing

The player walking up to a desk is another phase's; here the computer is
opened from the capture tool, as the core's confirmation would open it:

```sh
node tools/capture.mjs "http://127.0.0.1:8787/?style=voxel&as=none&crowd=60" --port=9347 \
  --eval="(async () => { window.city.openComputer({target:'seat:w2', type:'seat', kind:'workstation', pos:{x:-2750,z:-1000}}, false); await window.city.stationSourceReady(); })()"
```

`seat:w2` is a hot desk of the district fixture's workshop (the chooser,
then the desktop); `Main.onUseBegan(target, "use")` does the same with the
camera settled behind the chair (the bezel and app captures used
`seat:rw1`, the reading room's, with its sit facing); `openComputer(target,
true)` and `onWatchRequested` open watch mode. From the desktop the dock
opens each app (`window.city.computer.openApp('terminal')` from the tool).

## Passes through the computer

Each ran in the installed Chrome, started on its own profile and port as
`w1-notes.md` shows, driven only through the DevTools protocol by
`tools/capture.mjs --steps`, which now also types text a key at a time,
turns the wheel over an element, and holds a controller button.

**Keyboard alone** (1280 × 720): Enter on the chooser's Sample station:
the desktop, focus on Terminal. Enter: the terminal, focused; Enter four
times plays the recording's commands (cargo build, cargo test, …); the
wheel over it, three notches up: 18 lines back (`w6b-keys-terminal-scrolled-back.jpg`);
typing `q` brings it back to the live screen. F10: left. Opened again:
→ Chat, Enter: the chat, the focus in its field; Shift+Tab three times:
Allow; Enter: the permission answered, the recorded continuation plays,
the agent idle; Tab to the field, `hello`, Enter: sent and answered. →
Files, Enter; ↑: the tree; ↓ three times: Cargo.toml selected and
previewed; → on src: listed; ↓: src/lib.rs previewed. Logs: ↑ to Search,
`health`, Enter: "1 of 13", the view held. Health: ↑ to Restart, Enter:
"Restart Sample station?", the focus on Cancel; ← Restart, Enter: restarted
(uptime 0 s). Changes: ↑ to the tree, ↓ to a file: its diff. Work: ↑ to
the review card's title, → Move, Enter: the stages' menu
(`w6b-keys-work-move-menu.jpg`); ↓ ↓ Enter: Done, the card moved. Stand
up, Enter: left.

**A controller alone** (1280 × 720, `--pad`): A on the chooser: the
desktop. For each of the seven apps, d-pad right along the dock, A: it
opens; B (short): back to the desktop, the focus on Terminal. In Files,
up to the tree, down three times: Cargo.toml previewed. In Work, up to the
card, right to Move, A: the menu; down, A: Build, which the board refuses:
'WIP limit reached for stage "build" (limit 1)', in its own words. B held
0.7 s: left.

**Touch** (390 × 844 at a pixel ratio of 2, `--touch`): the chooser's
station; each dock app in turn; the terminal (focused); Chat's Allow (the
continuation played, idle: `w6b-touch-chat.jpg`); Files' Cargo.toml
(`w6b-touch-files.jpg`); Logs; Health (Running); Changes' src/lib.rs; Work's
Move and Done (the card moved); Stand up: left. Every tap reached its
control.

## Captures

Each at 1280 × 662 and a pixel ratio of 1, the built site, the world held
at tick 120 (11:48), `no-hud`; the Godot client's on the left, saved as
JPEG to keep the phase's captures small (6.7 MB in all).

- `w6b-bezel-<style>-vs-godot.jpg`, all six styles, beside
  `workstation-bezel-<style>.png`: each opened at the reading room's desk
  through `onUseBegan`, then the chooser's Sample station.
- `w6b-app-<app>-lowpoly_tropical-vs-godot.jpg`, all seven apps, beside
  `workstation-app-<app>-lowpoly_tropical.png`, and
  `w6b-app-terminal-pixel_art-vs-godot.jpg`. The terminal had Enter
  pressed twice (Godot's, four times); Files has Cargo.toml selected;
  Chat, Logs, Health, Changes and Work as they open.
- `w6b-app-<app>-voxel.jpg`, all seven in voxel, and
  `w6b-app-terminal-{anime_cel,solarpunk,neon_noir}.jpg`: the repository
  has no Godot captures of these.
- `w6b-monitor-{idle,in-use,live,mixed-night}-voxel-vs-godot.jpg`, beside
  `workstation-monitor-*-voxel.png`, framed as Godot's probe
  (`tools/probes/capture_workstation.gd`) frames them: the rig at the
  screen of `seat:w3`, 1 m up, 25° off its facing, pitched −14°, at 4.2 m
  (idle and in use, every screen set so), 2.0 m (live, the computer open
  on its terminal and made transparent, as the probe moves its screens
  off the window) and 5.5 m (mixed, at night, tick 330, w2, w6 and w7 in
  use and the rest idle).

The Godot client's web package was not captured beside these: opening its
computer needs a player walked to a desk, and its capture probes are
desktop scripts; the repository's desktop captures are the references.

## What matches

Compared by eye, capture by capture, and fixed where they differed:

- **The bezel** in all six styles: the chunky navy frame and its hard
  shadow (voxel), the flat dark one (low poly), the ink line (anime), the
  wooden frame (solarpunk), the glass edge (neon noir), the pale CRT case
  (pixel art); the badge and the station's name on the frame in its
  colour, Stand up, the screen panel (pixel art's and solarpunk's frames
  as their nine-slices), the desktop's name, purpose, node, status and
  time, the dock, Connect your AgentPod. Pixel art's faces at its grids.
- **Each app**, word for word and in Godot's layout: the compact header
  and slim dock while an app is open, the terminal's cell (about 9 × 18
  px at 1280 × 662, shrunk to fit 80 × 24) and colours, the chat's
  bubbles, plan, tool row and permission card, Files' 280 px tree and
  320 px for Changes, the logs' toolbar, the readings two a row, the
  board's stages and cards with their state chips, Move, the question's
  options and Answer.
- **First focus**, app by app: the terminal, the chat's field, the dock
  button otherwise; a question's Cancel; the chooser's first station; a
  message's button, else Stand up.
- **The monitor**: idle, in use and live as Godot's, the live screen
  showing the computer's own screen, painted at 10 Hz; at night the live
  screen unlit by the night, as Godot's unshaded feed.

## What differs, and why

**The interface is HTML (design, section 2)**

- **A screen reader can read it.** The computer is a dialog named by the
  station; the dock a tab list and the open app its panel; the chooser a
  list; the chat's transcript a log, its field labelled; the terminal a
  multi-line text box whose rows are text a reader selects and copies; a
  board a region named by its title, each stage a list named by its
  heading, each card an item of it; Files and Changes trees with the
  selected row told; the readings a description list; menus are menus.
- **The terminal's cells are text.** Each row is a line of spans, a span a
  run of the grid, placed at its column and as wide as its cells, so the
  page's selection and copy work; a glyph a fallback face draws wider
  than its cells overflows them without moving what follows, as Godot's
  draws it. Keys come from the page's events: Cmd's shortcuts and the
  browser's paste stay the browser's (a paste arrives as the page's paste
  event, bracketed when the shell asks); the middle button reads the
  clipboard where the browser allows it. The monospace face is the
  system's (`DejaVu Sans Mono`, then Menlo here); no style names one.
- **Godot's MenuButton and OptionButton are the computer's own menus**
  (the chat's mode and session, a card's Move): the page's own list could
  not be walked with a controller, nor its menu by keys the page is sent.
- **Godot finds the focus's neighbour where the controls stand**; the
  computer does the same from the layout just before each move (W4's
  screens give theirs by hand). Its choice of neighbour may differ from
  Godot's in a crowded row.
- **The feed is painted, not rendered.** A page cannot draw its own
  elements into a texture; the monitor paints the computer's screen as
  laid out (each box's fill and edge, each line of text in its face),
  0.4 to 1.4 ms a paint, ten a second. It is close to Godot's at 256 ×
  160; images, focus rings and the glow halo are not painted.
- **The fixture notice** sits on the bezel's top edge, beside Stand up:
  the computer covers the HUD that shows it, and the notice stays on every
  screen. Godot's computer does not show it.
- **On the web, "Connect your AgentPod"** says sign-in needs the desktop
  app, as the Godot client's web package does; nothing opens over the
  computer, so the rule that F10 and the B hold leave from a screen it
  opened has nothing to act on here.
- **A focused control that hides** (a permission option once answered)
  leaves the focus with no control, as Godot's does; the next Tab or
  d-pad move starts again at the first control (Stand up).
- **Below 640 px** (a phone upright) the bezel and the screen's margins
  shrink, the app's bar wraps its header, the trees stack over their
  preview, and the fixture notice goes under the station's name.
- **Godot's line spacing** is the face's height; the page's is a little
  taller in places (the desktop's lines, the plan's), and the text view's
  1.45.

**Not done, or left to others**

- **Walking up and using a desk** is the player's phase's: it calls
  `onUseBegan`, fills `deskOf` and `stopUsingAt`, and gives
  `followWatch` the player's cell and `showScreens` the player's place
  (here the player's own view's position stands in).
- **The computer's fixed sizes at 800 × 900** and Godot's 14 px terminal
  were not measured (not checked).
- **The Godot web package** was not captured beside these (above).

## Fixes outside this phase's files

- `core/ui/ui_theme.ts` (W4): a relative `url()` set in a custom property
  is read against the style sheet that uses it, under `assets/` in a
  build, so the nine-slice frames of solarpunk and pixel art were not
  found in the built site (a 404 each load). `applyTo` now sets it whole
  against the page; `vars` is unchanged.
- `tools/pack_files.ts`: the build copied each style's frame and preview
  for the 3D packs only; pixel art's frame now comes too. It also copies
  the recording (below).
- `tools/capture.mjs`: typing, the wheel, a held button, and F10, Home,
  End and Delete (added; nothing changed).
- `main.ts`: `stationClock` (a seam for tests), and `followWatch` is
  public for them.

## The recording

`tools/pack_files.ts` copies the recording's nine files and the five
workspace files its `files.json` lists, under `sample_station/` (not its
`tools/` or `README.md`), and the dev server serves that folder. Nothing
of it is fetched before the first frame: boot asks nothing of the station
(held by `station_files.test.ts`), and three cold loads fetched none of
it. The first `openComputer` fetches it: **14 files, 39,720 bytes
(8,489 with brotli -q 9; 43,920 transferred with headers), in 25 to 113 ms**
over three cold loads from a server on this machine (530 ms once, on the
first load of the session); the computer shows "Starting…" meanwhile.

## The budgets, measured again

Method as `w1-notes.md`: the built site served by `python3 -m http.server`
on this machine; Chrome with its GPU, a window of 1280 × 800 (a viewport
of 1280 × 713 at a pixel ratio of 2); each run preceded by the empty canvas
(`tools/baseline.html`, copied beside the built page) in the same window.
No baseline fell under 59.

| | Target | W4 | W6b, measured |
|---|---|---|---|
| Download before the first frame, brotli | 6 MB or less | 1.40 MB | **1.53 MB** (103 files): met |
| Time to the first frame | 3 s or less | 1.04 to 1.12 s | **1.13 to 1.24 s** (five cold loads: 1,128, 1,139, 1,146, 1,204, 1,236 ms): met |
| Frames a second, public view, crowd of 60, voxel | 55 or more | 59.8, 59.9 | **59.9**: met |

The download (`--cold --files | node tools/sizes.mjs dist`): script
308,625 bytes with brotli (one file: the client, Three.js and every phase
merged so far; the station's code is not counted apart), data (with the
interface's CSS) 34,268, the module 512,730, models 570,310, fonts
100,820, the page 641, a texture 179.

Frames (`--settle=3000 --measure=20000`), voxel, crowd 60, public view:

| Run | fps | Median ms | p95 ms | Frames over 33 ms | Draw calls | Page's work a frame, median / p95 ms | Feed renders |
|---|---|---|---|---|---|---|---|
| Empty canvas | 60.1 | 16.7 | 17.5 | 0 | | | |
| The public view, monitors idle and in use | 59.9 | 16.7 | 17.6 | 1 (50 ms) | 657 | 4.2 / 5.1 | 0 |
| Empty canvas | 60.0 | 16.7 | 17.5 | 0 | | | |
| The computer open on its terminal (`seat:rw1`), the feed at 10 Hz behind it | 60.0 | 16.7 | 17.6 | 1 (34 ms) | 650 | 3.8 / 5.4 | 208 in all, 0.4 ms each |
| Empty canvas | 60.0 | 16.7 | 17.4 | 0 | | | |
| The world with the monitor showing its feed (the computer open on Chat and made transparent, the view 6 m from its desk) | 60.0 | 16.7 | 17.7 | 0 | 376 | 3.7 / 5.6 | 208 in all, 1.4 ms each |

Every run sits at the display's 60 Hz, as in W1; the single long frame of
the first two is W1's, unexplained there too. The paint of the feed is
counted in the page's work.

## Tests

`npm run typecheck`, `npx vitest run --maxWorkers=2` (69 files, 617 tests)
and `npm run build` pass. What is ported, and each Godot test that is not
with its reason, is in [`w6b-tests.md`](w6b-tests.md). The test that
feeds the sample terminal's recording through the Terminal app and holds
the page's cells against the grid is `terminal_cells.test.ts`.

No dependency was added.
