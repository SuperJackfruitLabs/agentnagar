# W2: the tests, ported and not

The Godot client's tests of the files phase W2 ports, under the same names,
and every test that loops over the styles widened from voxel alone to the five
3D styles this client now has (voxel, low-poly tropical, cel-shaded anime,
solarpunk, neon noir). Run with Vitest in Node: `npm test`, 35 files and 241
tests on 2026-12-05, none skipped and none expected to fail. They read each
pack's `style.json`, kit and pictures from where the Godot project keeps them
(`tests/suite.ts`: `STYLES_3D`, `hostWith`, `packOf`); nothing is copied for
them. A kit's pictures cannot be decoded without a page, so in the tests a
picture is a texture with nothing in it: what is tested is which material
draws with which picture, not the picture.

The pixel-art style is not in this phase (W7), so a Godot test that loops over
every style runs here over the five 3D ones, and its pixel-art half waits.

## Ported in this phase

| Godot test | Web test | Tests | What it is asked through here |
|---|---|---|---|
| `test_anime_pack.gd` | `anime_pack.test.ts` | 17 of 17 | the ink outline is a hull mesh round a person (`outlinesOf`), where Godot has a next pass on a material; the line pass is the viewport's stage; a node's visibility range is its `rangeBegin` and `rangeEnd`; "the viewport's MSAA" is the pack's viewport (`screen`), put in a scene so attaching and letting go are run |
| `test_toon.gd` | `toon.test.ts` | 5 of 5 | toon is one flag on a material (`isToon`); toon specular and the rim are read from the material's program text |
| `lit_pack_suite.gd` | `lit_pack_suite.ts` | 10 of 10, run for each lit pack | the eyes and the face are the plate's own material over the pack's atlas (`userData.eyes`, `userData.face`), where Godot has one material and instance uniforms |
| `test_neon_pack.gd` | `neon_pack.test.ts` | 7 of 7, and the suite's 10 | lamps are records in the lamp grid: "no lamp casts shadows" is that only the sun does; a lamp's fade is its `fadeBegin` |
| `test_solarpunk_pack.gd` | `solarpunk_pack.test.ts` | 1 of 1, and the suite's 10 | |
| `test_looks.gd` | `looks.test.ts` | 1 of 2 | over the five styles |
| `test_plant_shadows.gd` | `plant_shadows.test.ts` | 3 of 3 | the two new ones (a style sets its antialiasing; trees with a far version swap to it far off) for the three styles they are about, and held to be nothing for voxel and low-poly |
| `test_switching.gd` | `switching.test.ts` | 4 of 4, and 3 | Godot's nine switches and its settings after each; the two tests W1 wrote in their place are kept, over the five styles; one more holds that a style shown after the anime style draws nothing toon (Godot's suite gets that by running in one process) |
| `test_pack_contract.gd` | `pack_contract.test.ts` | 7 of 9 | six over the five styles; new: no boat is moored through the bridge |
| `test_style_pack.gd` | `style_pack.test.ts` | 5 of 5 | over the five styles |
| `test_sway.gd` | `sway.test.ts` | 10 of 13 | the meadow tests over the five styles, with the toon shading of a clump W1 left out: asked of the material a clump is drawn with |
| `test_vehicles.gd` | `vehicles.test.ts` | 20 (19 of Godot's 20, one in two parts) | every "every style" test over the five; the riders' test now with its far-body half (near parts up close, the far body alone in a far tram and without its ink line, the walkers' rule back once off) |
| `test_things_to_use.gd` | `things_to_use.test.ts` | 4 of 18 | each over the five styles |
| `test_monitor.gd` | `monitor.test.ts` | 3 of 13 | new: every 3D style draws the workstation from its kit (the face is read from the piece's `display` node) |
| `test_style_host.gd` | `style_host.test.ts` | 12 of 15 | "discover finds packs in order" now holds the five in their `order` |
| `test_gate.gd` | `gate.test.ts` | 1 of 1 | the simulated day switches through all five styles |
| `test_tiles.gd` | `tiles.test.ts` | 7 of 7 | unchanged: nothing in it loops over styles |

`pack_files.test.ts` (which follows no Godot test) now holds, for every pack,
that the build copies exactly the models and pictures the pack says it loads,
that a pack loads the far version of every tiled piece its kit has one of and
no other, and that every pack builds the district from its files alone.

Porting found two mistakes in the port, both mended and now held by tests: a
rider's far body kept its walker's range (45 m) aboard, where Godot sets it to
nothing; and outlining a person twice left two hulls, where Godot adds one.
Reading for it found a third, mended and held by no test here (the Godot tests
that read it are the frame cost and settings screen ones): the style's `ssao`
key and Low quality did not reach the kept ambient occlusion and reflection
flags. It also found a Godot test that holds nothing
as written: `test_a_hood_never_fights_a_ponytail_or_a_backpack` gives all its
people the one hair style that hides every hood. Here it keeps those eight
people and adds every outfit in the other three hair styles; six wear a hood
and none clashes.

## Not ported, and why

**Pixel art (W7)**

- `test_looks.gd`: `test_pixel_art_draws_each_hair_style`.
- `test_pack_contract.gd`: `test_2d_occupants_are_depth_sorted_with_the_scenery`.
- `test_sway.gd`: the three pixel rustle tests, and the pixel-art half of
  `test_the_host_parts_the_grass_round_people_where_they_are_drawn`.
- `test_vehicles.gd`:
  `test_pixel_trams_side_by_side_sort_as_units_with_riders_in_their_windows`,
  and the pixel-art half of the five "every style" tram tests; in
  `test_a_style_switch_mid_line_draws_each_tram_where_it_is_with_its_riders` a
  recording pack stands where Godot switches to pixel art.
- `test_things_to_use.gd`: the twelve pixel-art tests.
- `test_monitor.gd`: the three pixel-art tests.

**The displays' surfaces and the map (W5)**

- `test_pack_contract.gd`: `test_every_pack_declares_and_draws_surfaces`.
- `test_things_to_use.gd`: `test_a_display_mounts_its_text_on_the_face_it_draws`,
  `test_a_displays_text_fits_its_face`.
- `test_style_host.gd`: the three map picture tests.
- `test_map_base.gd` (it reads the packs' MSAA and streaks while the map is
  drawn): with the map.

**The station computer (W6)**

- `test_monitor.gd`: the six tests of the live feed, the pulse and watching
  within 4 m, and `test_each_style_has_its_own_bezel` (it loops over the
  styles, and needs the interface theme's bezel and the computer screen). The
  workstation test leaves out the feed's size; the two state tests leave out
  the no-feed checks, as in W1.

**The player and the screens (W3, W4)**

- `test_gate.gd`: no player joins, as in W1.
- `test_settings_screen.gd`'s Low quality and calm rain tests read these
  packs (`msaaLevel`, the streaks), but through the settings screen: with it.
- `test_dev_panel.gd`, `test_main.gd`'s style keys through the router, and
  `test_switch_live.gd`: the developer panel, the router and the style picker
  are W4's. The keys 1 to 9 act here with `?dev` and were checked in a
  browser (`w2-notes.md`), not by a test.

**Godot's own machinery**

- `test_frame_cost.gd`: as in W1. It also reads the styles' ambient occlusion
  flag and shadow settings from the RenderingServer; the flags are kept here
  (`env.ssao_enabled`, `shadowSettings()`), with nothing drawn behind them.
- In part: `test_switching.gd`'s read of the renderer's shared shadow record
  (there is none here: `shadowSettings()` is asked of each pack against its
  `style.json`); the samples of the picture actually drawn to (that needs a
  renderer; the pack's viewport is asked instead).
- `test_collision_audit.gd` and `test_door_entry.gd`: as in W1.

**Asked another way, since the scene is drawn another way**

- A person's near parts and far body: Godot leaves both in the scene and lets
  the ranges choose; here one or the other is shown, so the tests look from
  two distances.
- `Pack3D` has no `display_face` or `screen_feed_size` yet (W5, W6); the
  workstation test reads the piece's `display` node itself.
- Some of what the Godot tests read is private here and reached by a cast, as
  W1's tests do (`planted`, `drawnLocal`, `fillFootprint`, `roomUnder`, `wet`).
