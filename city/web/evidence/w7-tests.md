# W7: the pixel-art tests, ported and not

The Godot client's pixel-art tests, run with Vitest in Node: `npm test`, 45
files and 276 tests on 2026-12-05, none skipped and none expected to fail
(56 of them are this phase's, in the files below). They read the district,
the pixel-art pack's files and the world's module from where each lives in
the repository (`tests/suite.ts`: `pixelPack`, `pixelHost`,
`bootedPixelMain`).

`test_pixel_pack.gd` is ported whole under its own name. The pixel-art
tests that live in shared Godot test files are ported into files of their
own, `<name>.pixel.test.ts`, so they do not collide with the 3D styles'
ports of the same Godot file (`<name>.test.ts`). A Godot test that loops
over every style is run here for pixel art.

Where Godot reads a node's texture path, `resource_path` is the pack's
`Texture2D.resourcePath` (`assets/...`, `_night.png` for a night twin);
where it reads a shader parameter, the pack's material (`night`); its
`labels` are the pack's `tags`; and a node is "in the tree" when it is under
the pack's `canvas`, the 2D tree the pack draws, which is never added to the
three.js scene (see `w7-notes.md`).

## Ported

| Godot test | Web test | Tests | What it is asked through here |
|---|---|---|---|
| `test_pixel_pack.gd` | `pixel_pack.test.ts` | 20 of 21, and 2 | nightfall's stall budget is a plain 250 ms; the added two are below |
| `test_sway.gd` | `sway.pixel.test.ts` | the 3 pixel-art tests | `SoftContacts` now binds sprite clumps |
| `test_looks.gd` | `looks.pixel.test.ts` | 1 of 1 pixel-art | |
| `test_vehicles.gd` | `vehicles.pixel.test.ts` | 9 | the pixel-art half of each every-style test, and `test_pixel_trams_side_by_side_sort_as_units_with_riders_in_their_windows`; a switch mid-line goes voxel, pixel art, voxel (Godot's goes anime, pixel art, low-poly) |
| `test_things_to_use.gd` | `things_to_use.pixel.test.ts` | 9 | five whole; the name-tag halves of three chip-and-tag tests; `test_pick_ignores_an_occupant_inside_a_closed_building`, through the pack's own canvas transform |
| `test_monitor.gd` | `monitor.pixel.test.ts` | 1 | `screenFace` for `screen_overlay`; the pulse given to `drawScreenShown` |
| `test_pack_contract.gd` | `pack_contract.pixel.test.ts` | 4 | the contract, depth sorting with the scenery, scenery/buildings/cut-away/cameras, walkers on the bridge's deck |
| `test_style_pack.gd` | `style_pack.pixel.test.ts` | 4 | every kind mapped, each placement drawn once and tagged, scatter clear of walkable cells, a building or vehicle placed as a placement warned of |
| `test_title.gd`, `test_avatar.gd` | `title.pixel.test.ts` | 2 | `test_pixel_art_pans_back_and_forth_and_flies_with_shift_view` on the pack; `test_the_view_keeps_a_walking_avatar_on_screen` with a point walked in the player's place (W3), through `keepInView`, and calm mode's cut |
| `test_switching.gd` | `switching.pixel.test.ts` | 1, adapted | the switches go between voxel and pixel art, the only packs this build has; each leaves the shown pack alone under the host, tears the last one down, and a voxel shown after pixel art has its shadows, lamps and sway as voxel sets them |

Two tests in `pixel_pack.test.ts` follow no Godot test. They hold what the
renderer relies on (`pixel_kit.ts`): every picture the pack loads is fully
opaque or clear and drawn in the 32 colours of `palette.json`; every one
with a night twin has a `<name>_night.png` that is its day picture through
the palette's night colours, pixel for pixel, and the status icons have
none; and the PNG decoder (`png.ts`) gives the same pixels as Node's zlib
for all 596 pictures in the kit.

## Not ported, and why

**The player (W3)**

- `test_pixel_pack.gd`: `test_the_you_marker_points_down_at_the_head`
  (`makePlayerMarker` is a stub).
- `test_monitor.gd`: `test_pixel_art_the_players_own_desk_glows_and_pulses_without_a_feed`
  (it boots a player at its own desk; how the pack draws the pulse is held
  by the ported monitor test).

**The displays' surfaces and the map (W5)**

- `test_things_to_use.gd`: `test_a_pixel_surface_inside_a_closed_building_is_hidden_until_it_opens`,
  `test_a_pixel_display_shows_a_compact_label_only_when_it_is_the_focus`, and the
  chip halves of `test_a_pixel_chip_or_label_sorts_above_every_world_sprite`,
  `test_a_pixel_chip_and_name_tag_inside_stay_hidden_under_a_kept_roof` and
  `test_an_outdoor_pixel_chip_and_name_tag_stay_visible_regardless_of_any_buildings_state`.
- `test_pack_contract.gd`: `test_every_pack_declares_and_draws_surfaces`.

**The station computer (W6)**

- `test_monitor.gd`: the bezel and the pixel font of the computer
  (`test_pixel_art_draws_the_computer_in_its_pixel_font_at_whole_number_scales`,
  `test_each_style_has_its_own_bezel`); in the ported test, the assertions
  on the feed's size and the glow's texture.

**Godot's own machinery, or nothing to hold for pixel art**

- `test_things_to_use.gd`: `test_the_audit_reads_each_new_pixel_sprite_as_the_kit_renders_it`
  (its reader is the Godot tool `tools/collision_audit/solids_2d.gd`);
  `test_a_perch_has_a_seat_at_each_sit_anchor` (3D styles only; pixel
  art's is the seat-stone test).
- `test_vehicles.gd`: `test_a_standing_vehicle_is_placed_once_not_every_frame`
  and the viewer switch (not per style); the roof-fade and lit-inside
  tests (they pass over a pack without a 3D rig); the 3D widths and the
  riders' shadows.
- `test_pack_contract.gd`: `test_no_boat_is_moored_through_the_bridge` (pixel
  art moors none), the bench-size and look tests (3D only).
- `test_switching.gd`: the viewport's multisampling and screen-space
  antialiasing settings it holds a 2D pack to.
- `test_style_pack.gd`: `test_the_required_props_are_the_catalogues_kinds`
  (not per style; ported in W1).
