# W3: the player

Phase W3 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
the player joins, walks, looks, rides the tram and uses things, as the Godot
client's player does. Everything here was run on 2026-12-05 on the laptop
`w1-notes.md` names (Apple M1, Chrome 158, ANGLE Metal), against the Godot
client's web package v0.0.4 in the same Chrome. **Every feed is a fixture;
nothing here is accepted.**

## What is built

File for file with `city/godot/core/`:

| Web (`src/`) | Godot | What it is |
|---|---|---|
| `core/player.ts` | `player.gd` | joining, the predicted steering and its corrections, Go, Board, Alight, Use and StopUsing, the look cycled |
| `core/interact.ts` | `interact.gd` | what can be acted on, the target in each view, the verbs, what acting does |
| `core/interaction_controller.ts` | `interaction_controller.gd` | the prompt once a frame, acting, the read that waits for the core, the use's start and end |
| `core/fpv_camera.ts` | `fpv_camera.gd` | the first-person eye, its look, and what the crosshair rests on |
| `core/player_marker.ts` | `player_marker.gd` | the "you" ring (and the 2D arrow's shape, for pixel art) |
| `main.ts` | `main.gd` | `join`, the tick's steps sent before each tick, the avatar, the prompt and reticle, the tram (`tramPrompt`, `joinPrompt`, `riderPlace`, `riderGround`, `ride`, `seatEye`), the player's events and notices, first person (`toggleFpv`, `leaveFpv`, `captureMouse`, `fpvSteer`), and acting (`interactNow`, `nextVerb`, `cancel`, `onWalkTo`) |
| `styles/style_pack.ts`, `pack_3d.ts`, `voxel/pack.ts` | the same | the marker, the reticle, the first-person eye and the walls it keeps clear of, the body kept to its shadow, settling the view on a chair, the shell walls |
| `tools/collision_audit.mjs`, `tools/collision_audit/` | `tools/collision_audit.gd`, `tools/collision_audit/` | the collision audit (3D styles) |

The launch options `as`, `look`, `fpv`, `camera=fpv` and `fpv-in-2d` are
acted on.

**The hand-overs.** Reading a display and inspecting a thing open the
panel overlay in Godot (`InteractionController._open_panel`); using a
workstation opens the station computer (`main.gd`'s `_on_use_began`). Both
screens are other phases'. Here the interaction runs up to them as Godot's
does, then hands over: `Main.onReadBegan(target, reading)` (the overlay; W5)
and `onReadEnded(target)`, `Main.onUseBegan(target, capability)` (the
computer; W6) and `onUseEnded(target)`. Until those phases come, each says
on the HUD what it would open ("Reading noticeboard. The display's panel is
not in this build yet.", "Using the computer. The station computer is not
in this build yet.") and keeps the reading or using as open
(`Main.readingShown`, `usingShown`), so the overlay of a reading closes when
the core ends it, as Godot's does. `main.gd` has no `on_read_began`: the
name is this client's, at the place Godot pushes the panel.

## The controls

As Godot's input map has them (W4's router): W A S D or the left stick
steer; a click or a tap walks there, or acts on a seat or display under it;
Space or A does what the prompt says; E or Y shows the next verb;
Backspace or B stops a walk (and frees the mouse in first person); F or Back
switches first person; L changes the look; in first person the mouse (held
by a pointer lock) or the right stick looks round, and Esc frees the mouse.

## Driven in Chrome

The built site, Chrome with its GPU in the background on a scratch profile,
driven only through the DevTools protocol by `tools/capture.mjs --steps`
(keys held and released, the mouse moved and clicked, a synthetic standard
controller with `--pad`, touches with `--touch`). The page was read after
each step (`window.city.stats().you`). Joined as a visitor at crowd 60,
riding in by tram to the Square's stop.

| Pressed | What happened |
|---|---|
| (load) | the player rode in and stepped off at the Square's stop, "standing", in `room:tram-stop` |
| W held 3 s | walked north 375 cm (125 cm a second, the core's five cells a tick), into the plaza; released: "standing" |
| D held 1.5 s | walked east, "walking", then "standing" |
| left stick up and right, then left | walked along the stick's way, stopped when it centred |
| a click on a bench round the great tree | walked there (Go) and sat: "sitting", prompt "Stand up" |
| Space | stood up |
| a click by the fountain, then A on the pad | walked there; the prompt said "Sit"; A sat on the rim; A stood up |
| a click on the noticeboard | walked to its stand anchor and read it: "reading", prompt "Stop reading", the HUD: "Reading noticeboard. The display's panel is not in this build yet." |
| Space | "standing", prompt "Read" |
| a click on a shelter's perch | walked onto the platform and sat on the perch; with a tram standing there the prompt said "Board" (it outranks a perch, as in Godot), and Space boarded it |
| clicks inside the workshop, back on the square, inside the commons, back, inside the library, back | through each building's door and out again, the room changing each time (`room:workshop`, `room:commons`, `room:reading`, `room:plaza`); a full room queued the player ("queued at 1") as the core decides |
| a click on a workstation's chair | walked there and used its computer: "Using the computer. The station computer is not in this build yet." |
| E, Space | the prompt's next verb, "Sit": sat at the desk without getting up |
| on the Square's stop, Space at "Board" | boarded the tram standing there ("aboard", "Get off here"); once it left, "Next: Avenue" |
| (at the Avenue) | stepped off at the line's end (`room:avenue-stop-north`, "Trams west leave from the other platform") |
| on the platform, Space at "Wait for the tram" | "waiting for the tram", "Waiting — tram in 9 s"; the tram came and boarded the player |
| Space at "Get off here" (the tram still at the Square) | stepped off there |
| F | first person: crosshair, the body hidden but for its shadow; the prompt followed the crosshair ("Walk here", "Inspect", "Board") |
| the mouse moved 100 px right, then 50 px down | the eye turned 30° right and 15° down |
| W held 1.5 s | walked where the eye faced |
| Esc | the mouse freed (`captured` false); F: back overhead |

Captures (1280 × 662, a pixel ratio of 1, the Godot evidence's size), each
of a close view the capture tool set on the player, as Godot's capture tool
sets its own:

- beside the repository's Godot captures (Godot on the left):
  `w3-sit-{bench,desk,fountain-rim,steps,low-wall,cafe-table}-vs-godot.png`
  (`interact-voxel-sit-*.png`), `w3-read-noticeboard-vs-godot.jpg`
  (`interact-voxel-notice-near.png`), `w3-door-workshop-vs-godot.jpg`
  (`placement-voxel-door-workshop-plaza.png`, standing in the doorway),
  `w3-fpv-vs-godot.jpg` (`voxel-fpv.png`);
- beside the Godot web package, run with the same options
  (`--style=voxel --crowd=0`) and the same inputs (the click, F),
  at the window's own pixel ratio: `w3-fpv-vs-godot-web.jpg`;
- the tram and the workstation, which no Godot capture shows:
  `w3-platform.jpg` (Board offered), `w3-waiting.jpg`, `w3-aboard.jpg`,
  `w3-aboard-fpv.png`, `w3-off-at-avenue.jpg`, `w3-use-workstation.png`.

## Feel, against the Godot web package

- **Mouse look.** The Godot client turns the eye 0.15° for each pixel its
  window reports, and Godot reports a high-density screen's device pixels:
  a 100 px move of the mouse turned the web package's view 30.8° (measured
  from the picture: the scene moved 608 device pixels across the middle,
  with a focal length of 1018). This client first turned it 15.2° (276 px),
  reading the page's CSS pixels; it now scales the move by the pixel ratio,
  and turned it 30° (556 px; the eye's own yaw read 30.0°). A 50 px move
  down pitches it 15°, in both.
- **Walking.** 125 cm a second at 1×, measured (375 cm in 3 s held): the
  core's pace, which both clients predict at the same five cells a tick.
  The constants that shape a walk (the slide, the line, the sideways
  easing, the 0.25 s correction, the hold at a tick's boundary) are
  Godot's; the web package's walk was not measured, since it exposes no
  position to read.
- **The camera's lag.** `keepInView` follows at Godot's rate (4 a second)
  past Godot's margin (a quarter of the view from each edge); calm mode
  cuts. Not measured against the web package.
- **Corrections.** `test_a_correction_eases_and_never_jumps_more_than_a_frame`
  and the crowd tests hold the prediction to the core's corrections as in
  Godot (`player.test.ts`).

## The budgets, with a player

Method as `w1-notes.md`: the built site served by `python3 -m http.server`,
Chrome with its GPU in the background, a window of 1280 × 800 (a viewport of
1280 × 713 at a pixel ratio of 2). Each run walks the player with the
controller's stick held (up and left) for the whole 20 s, at a crowd of 60,
just after the empty canvas in the same window. Other builders were using
the GPU; no baseline fell under 59.

| Run | fps | Median ms | p95 ms | Frames over 33 ms | Draw calls | Triangles | Page's work a frame, median / p95 ms |
|---|---|---|---|---|---|---|---|
| Empty canvas | 60.0 | 16.7 | 17.6 | 0 | | | |
| Walking, third person | 60.0 | 16.7 | 17.2 | 0 | 618 | 1,337,580 | 3.7 / 5.5 |
| Empty canvas | 60.1 | 16.7 | 17.5 | 0 | | | |
| Walking, first person | 60.0 | 16.7 | 17.6 | 0 | 460 | 1,034,520 | 3.3 / 5.2 |

As before, both runs are held at the display's 60 Hz.

First frame, cold cache, three loads of `?style=voxel&crowd=60` (joining
as a visitor): 1,121, 1,138 and 1,182 ms (W4: 1,036 to 1,121). Download
before the first frame, 98 files: 8,790,458 bytes as sent, **1,434,494
with brotli** (W4: 1,399,946); the script is 937,312 bytes, 231,746 with
brotli (W4: 886,400 and 217,043), the player adding 51 kB as sent and
15 kB with brotli. The module file is the one in place in this working copy
(2,449,112 bytes), not W4's.

## The collision audit

`node tools/collision_audit.mjs --audit-style=voxel` runs the audit
(13 s); `tests/collision_audit.test.ts` holds it to the budget. Voxel: 777
solids read, 164,158 walkable cells, a 600-tick day with 103 waypoints for
the player, and every gate 0 (through, within 10 cm, walker pass, player
pass, tram overlap, reverse blocked), as Godot's
`evidence/placement-budget.json` has it. The audit reads the scene the pack
built, not the batches it draws (`core/static_batch.ts` keeps the scene),
and reads each planted kit piece from its own mesh, since the drawn copies
fold its surfaces together and with them which were leaves. Its outlines
are traced along the raster's cell sides where Godot's `BitMap` simplifies
them; both stay within a pixel of the pieces. It writes its budget and kind
sizes to its out folder, not into `city/godot/evidence/`.

## What matches

- The prediction, the corrections and the door rules, test for test
  (`player.test.ts`, `door_entry.test.ts`: every voxel door 100% in every
  family).
- The prompt's words and order, the verbs and their order, Inspect last,
  E's cycling, "Go in · Full", the tram's prompts and notices, the notices
  for full rooms, refused uses and the left-behind tram.
- First person: the eye at 1.6 m (1.2 m seated), ±80° of pitch, 0.15° a
  window pixel, 140° a second on the stick, the crosshair's reach and picks,
  the eye kept 12 cm off walls, the building kept whole round you, the roofs
  kept on, the seat at a tram's window turned to the platform side.
- The voxel style's yellow ring under the player, two modules wide, and the
  soft white reticle on what A would take.
- The first-person view of the square (`w3-fpv-vs-godot.jpg`): the same
  framing, workshop left, library right, the great tree ahead.

## What differs, and why

**The page**

- **The pointer lock.** First person asks the browser to lock the pointer;
  a browser grants it only on a key press or click in a focused window. The
  eye turns with the mouse while captured either way. In a background window
  (as every run here was) the lock is never granted; that a lock is granted
  in a window in front was not checked.
- **Esc in first person** is the browser's while the pointer is locked: it
  ends the lock, and the page sees the lock end and frees the eye, as Godot's
  Esc does. Without a lock Esc reaches the page and does it itself.
- **Mouse motion** is the page's CSS pixels times the pixel ratio (above).
  The orbit camera's right-drag still turns by CSS pixels (W1's), half as
  far as Godot's on a high-density screen; it is not the player's and was
  left alone.
- **The ring** is a flat disc 2 cm over the feet; Godot projects a decal
  onto whatever floor is within a quarter metre. On the district's floors
  the two look alike.
- **A body hidden in first person** is moved to a layer only the sun's
  shadow camera sees; Godot sets its meshes to cast shadows only. A rider's
  body, which the pack draws anew at another detail, is hidden again each
  frame.

**Another builder's files**

- **First person in the host.** Godot keeps `first_person` in `StyleHost`
  (`set_fpv`, the roofs kept on, the cut-away's eye and its "whole round
  you" rule, the view carried across a style switch). `core/style_host.ts`
  belongs to the 3D styles' builder; this phase keeps the same rules in
  `main.ts` (`firstPerson`, `setFpv`, `updateCutaway`, and `activate`'s
  carry-over) and `Pack3D.cameraGroundPos` gives the eye. They belong in
  `StyleHost` when the two are merged.
- **The voxel marker** is in `styles/voxel/pack.ts`, where Godot has it.

## Not done

- **The overlay and the station computer** (W5, W6): the hand-overs above.
  `test_panels.gd` and the computer's tests stay with those phases.
- **"Look at screen"** asks `Main.mayWatch`, which here allows it where an
  agent sits (the sample station's rule); the live source's rule is W6's.
- **The map's Go** (W5): `test_go_to_a_stop_walks_to_the_platform_with_trams_going_on`.
- **Other styles**: their markers, first person in 2D (the note and its
  offer of low-poly are here; low-poly is not in this build), and their
  tests (`w3-tests.md`).
- **Touch**: a tap reaches the same path as a click (Chrome makes a tap's
  click), which `onWalkTo` takes; a tap on a seat was not driven in this
  phase's runs. Not checked.
- **A perch's close capture**: the capture tool's close view stood behind
  the shelter's glass and showed no sitter, so none is kept; the perch was
  sat on (the log above). The reading chair's capture was taken before the
  player sat and is not kept.
- **The Godot web package's walking speed and camera lag** were not measured
  (above).

## Tests

`npm run typecheck`, `npm test` (58 files, 505 tests, run with two
workers) and `npm run build` pass. What is ported, and each Godot test that
is not with its reason, is in [`w3-tests.md`](w3-tests.md).

## What the design did not settle

- **The hand-over names.** `onReadBegan` and `onReadEnded` are this
  client's; `onUseBegan` and `onUseEnded` are `main.gd`'s `_on_use_began`
  and `_on_use_ended`.
- **The audit in Node.** The collision audit imports the client, so its
  command runs it through Vite's loader with happy-dom for a document
  (`tools/collision_audit.mjs`); no dependency is added.
- **Files outside this phase's own**, changed as little as each allows:
  `core/args.ts` (first person is no longer said as not built),
  `tests/main.test.ts` (its launch-options expectation, likewise), and
  `styles/voxel/pack.ts` (the marker).

## After the merge

`web/player` was merged with `feat/city-web-three` (the four other 3D
styles and live switching, the pixel-art pack, the map and the displays'
panels, the station computer). The hand-overs above are gone: reading
opens the panel, using a workstation opens the computer, and the map's Go
walks the player.

- **The overlay** is opened where `interaction_controller.gd` opens it
  (`InteractionController.openPanel`, `panelOf`, `sourceOf`, `displays`);
  `main.ts`'s copies of them are gone. `surfaces.ts` and `panel_screen.ts`
  use `Interact.worldPoint`, `capabilitiesOf` and `verb`.
- **The map's Go** sends the player's own Go to a room (StopUsing first
  when seated) and says "Can't go there: …" on a refusal. "You are here",
  its facing and the displays' focus are the player where it shows
  (main.gd's `_you`, `_you_facing`, `_surface_focus`).
- **The station computer**: `deskOf` is the controller's `desk_of`,
  `stopUsingAt` stands the player up and offers the computer again, watch
  mode follows the player's cell, and the screens are fed from `you()`.
- **First person lives in `StyleHost`**, as in Godot: `firstPerson`,
  `setFpv`, roofs kept on, the building kept whole round the eye, the view
  carried over a switch; `setAvatar` marks the player in the pack.
- **Every style marks the player**: low-poly (jackfruit), anime
  (vermilion), neon noir (cyan), solarpunk (jade) and voxel (yellow) rings,
  and pixel art's lamp-yellow arrow over the head; pixel art draws the 2D
  reticle, a diamond, on its own projection. `fpv-in-2d` decides what F
  does there (the note, with or without the offer of low-poly).
- **The orbit camera's right-drag** turns by device pixels, as Godot's
  does (twice as far as before on this laptop's screen).
- **The collision audit** reads all five 3D styles: every gate 0 in each,
  as Godot's budget has it. The pixel-art pack's sprites need
  `solids_2d.gd`, which is not ported.

Driven in Chrome (the built site, `?style=voxel&crowd=60`, 1280 × 662),
captured once each as `w3-merge-*.png`:

| Pressed | What happened |
|---|---|
| (load) | rode in to the Square's stop |
| a click on the noticeboard | walked to it and read it; the panel opened, "Noticeboard · Sample · Notices from the city · v0.0.3: the boulevard tram…" (`w3-merge-panel.jpg`) |
| Esc | the panel closed, the reading went on ("Stop reading"); Space stood up from it |
| a click on a workstation's chair | walked there and used it; the station computer opened on Sample station (`w3-merge-computer.png`) |
| Esc | the computer closed and the player stood up |
| M; the library picked (`city.map.select`, the map's own selection); Enter | the map's card for the library (`w3-merge-map.png`); Go: the player walked into the reading room (`w3-merge-map-arrived.jpg`) |
| a click on the north platform; Space | "Wait for the tram"; waited, boarded, "Next: Avenue" (`w3-merge-aboard.jpg`), stepped off at the line's end |
| W held; Esc; Visual style; the low-poly card; Esc, Esc | the style switched to low-poly tropical with the player in it (`w3-merge-lowpoly.jpg`) |
| F; the mouse 100 px right | first person in low-poly (`w3-merge-lowpoly-fpv.png`) |
| the same to pixel art; W held 2 s | walked north-west in pixel art, the arrow over the head (`w3-merge-pixel.png`) |
| F | "First-person view is available in the 3D styles." |

Not checked in Chrome: touch, and the pixel art pack's reticle (held by
`spec_controls.test.ts` and `interact.test.ts`). Seen in passing and not
this phase's: the map's category icons are fetched from `/assets/map/` and
answer 404 in the built site (they are served at `/map/`).
