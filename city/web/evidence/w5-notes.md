# W5: the map, its list, and the displays' panels

Phase W5 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md),
as far as it went. Run on 2026-12-05 on the laptop `w1-notes.md` names,
beside the Godot client's web package v0.0.4 in the same Chrome. **Every
feed is a fixture; nothing here is accepted.** The phase stopped short of
its gate when the laptop ran short of disk and memory; what is not done is
listed at the end.

## What is built

| Web (`src/`) | Godot | What it is |
|---|---|---|
| `core/map/map_model.ts` | `core/map/map_model.gd` | places, projection, filter, search, selection, occupancy, label placement |
| `core/map/map_theme.ts` | `core/map/map_theme.gd` | a style's `map` block over the default |
| `core/map/map_screen.ts`, `.css` | `core/map/map_screen.gd` | the map screen: picture, pins, plates, route, compass, you are here, legend, List tab, card, hints, notice |
| `core/ui/panel_screen.ts`, `.css` | `core/ui/panel_screen.gd` | the Inspect and Read overlay |
| `styles/surfaces.ts` | `styles/surfaces.gd` | what a display says far, near and open; and a Label3D stand-in |
| `styles/style_pack.ts` | `style_pack.gd` | `requestMap` (plain picture), `mapMinutes`, `mapExposure`, `standIn`; `setSurfaces`, `updateSurfaces`, `surfaceText`, `makeSurface`, `showSurface` |
| `styles/pack_3d.ts` | `pack_3d.gd` | `makeSurface`, `displayFace`, `showSurface`, `textSize`; `requestMap`, `hideForMap`, `takeMap`, `restoreAfterMap` |
| `core/style_host.ts` | `style_host.gd` | `surfaces`, `updateSurfaces`, `requestMap` with the kept picture, `mapReady` |
| `main.ts` | `main.gd` | `openMap`, `mapOpen`, `onMapIntent`, `you`, `youFacing`, `onMapGo`, `goRoom`, `surfaceFocus`, `readFromMap`; and `onReadBegan`, `onReadEnded`, `openPanel`, `panelOf`, `sourceOf`, `displays` (InteractionController's, for the player's port to call) |

The icons are the Godot client's own (`city/godot/core/map/icons/`),
served at `map/` (`tools/pack_files.ts`) and fetched only when the map opens.

## How to reach each thing

- The map: `?style=voxel&as=none&map`, `&place=room:plaza` (an unknown one
  says "No place called …" on the map); M or the left-stick press in play;
  Map in the game menu; Map & read on the title.
- A display near, far and open (no walking player in this build): the
  camera is stood where the Godot capture probe stands it
  (`tools/probes/capture_interact.gd`) by `--eval` of a script that sets the
  orbit rig (target, bearing, pitch, distance) and, for open, calls
  `Main.openPanel`. The level of detail is measured from the camera's point
  on the ground, as main.gd does with no player.

## Captures (beside Godot's)

- `w5-map-selected-vs-godot-web.jpg`: the Map tab with the tram stop
  selected (arrow left from the opening), web package left. The framing,
  plates, pins, route, compass, legend, card and hints stand where Godot's
  do, to a few pixels.
- `w5-list-vs-godot-web.png`: the List tab, Tab then two arrows down.
- `w5-notice-near-vs-godot.jpg`, `w5-notice-far-vs-godot.jpg`: the
  noticeboard near and far beside `city/godot/evidence/interact-voxel-notice-*.png`.
  Near, the same lines ("Sample", the title, three headlines) wrap on the
  face at the same size. Far, the board shows its chip "Noticeboard · Sample".

The two map captures were taken before three small fixes (the route's
ends, the rows' height, the card's line spacing, all made to match these
very captures); they were not taken again.

## What differs, and why

- **The map's picture** is drawn on the page's one canvas (the map covers
  it while open, and the main view draws no 3D then), then copied; Godot
  draws it in a SubViewport. Its colours are this client's renderer's
  (W1), brighter than the web package's.
- **The List tab** is a list box under the search field, which keeps the
  focus and names the selected row as its active one, so a screen reader
  reads each row as the arrows reach it.
- **Glyphs**: the List hints' "↑ ↓" show as arrows; the web package's
  font has no glyph for them and shows boxes.
- **The level of detail without a player** is measured from the camera's
  ground point, so in the far shot the plaque (near the Godot capture's
  player, far from its camera) shows its chip here and its title there.
- **Go for a player** goes through `playerIntent("go_room", null, room)`
  (after `stop_using` when seated): a third argument added to W4's
  signature. A refusal's notice ("Can't go there: …") is the player
  controller's to show, since `playerIntent` returns nothing.
- **Interact's helpers** (`world_point`, `capabilities_of`, `verb`) are
  carried in `surfaces.ts` and `panel_screen.ts` until the player's port of
  `interact.gd` is merged; then they should be taken from it.
- `label_lines` is pixel art's (`styles/pixel_art/pack.gd`) and is left to
  that port.

## Not done

- Tests: only `test_map_model.gd` is ported (see `w5-tests.md`).
- Captures of the plaque, kiosk and shelves, the open overlay, the six
  skins, the controller and touch passes, and a phone-sized viewport: not
  taken.
- Budgets (download, first frame, frames a second with displays and with
  the map open): not measured. The build is 950,840 bytes of script and
  15,890 of CSS (W4: 886,400 and 10.4 kB); nothing more is fetched before
  the first frame by the map or the panels (the icons come when the map
  opens), but that was not checked in Chrome.
- Keyboard: arrows, Tab and the List's arrows were driven in Chrome and
  matched the web package; zoom, pan, filter, Go, read from the list and
  close were not checked in Chrome.
