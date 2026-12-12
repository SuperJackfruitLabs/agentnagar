# W1: the tests, ported and not

The Godot client's tests of every file phase W1 ports, under the same names
(`city/godot/tests/test_<name>.gd` is `city/web/tests/<name>.test.ts`), run
with Vitest in Node: `npm test`, 31 files and 180 tests on 2026-12-05, none
skipped and none expected to fail. They read the district fixture, the voxel
pack's files and the world's module from where each lives in the repository
(`tests/suite.ts`); nothing is copied for them.

A Godot test that loops over every style runs for the voxel style alone here,
since it is the only one this phase has. A Godot test that boots `main.gd`
boots `src/main.ts` without a page: no canvas, nothing drawn, and a stand-in for
the page the HUD writes to (`bootedMain` in `tests/suite.ts`).

## Ported

| Godot test | Web test | Tests | What it is asked through here |
|---|---|---|---|
| `test_motion.gd` | `motion.test.ts` | 10 of 10 | |
| `test_scene_model.gd` | `scene_model.test.ts` | 11 of 11 | |
| `test_driver.gd` | `driver.test.ts` | 8 of 8 | a missing extension is a driver made with no module |
| `test_cutaway.gd` | `cutaway.test.ts` | 6 of 6 | |
| `test_frame_pacing.gd` | `frame_pacing.test.ts` | 4 of 4 | `policy` only: a browser paces its own frames |
| `test_nav_query.gd` | `nav_query.test.ts` | 5 of 5 | |
| `test_city_geometry.gd` | `city_geometry.test.ts` | 19 of 19 | |
| `test_mesh_batch.gd` | `mesh_batch.test.ts` | 4 of 4 | faces wind anticlockwise in Three.js; they are held to face outward |
| `test_voxel_grid.gd` | `voxel_grid.test.ts` | 4 of 4 | |
| `test_style_pack.gd` | `style_pack.test.ts` | 5 of 5 | |
| `test_tiles.gd` | `tiles.test.ts` | 7 of 7 | a MultiMesh is a group of instanced meshes |
| `test_sway.gd` | `sway.test.ts` | 10 of 13 | what `SoftContacts` writes to each clump, and its spring; the shader itself runs only in a browser |
| `test_daylight.gd` | `daylight.test.ts` | 3 of 3 | |
| `test_plant_shadows.gd` | `plant_shadows.test.ts` | 1 of 3 | given another style's `plant_shadow_m`, since voxel sets none |
| `test_looks.gd` | `looks.test.ts` | 1 of 2 | |
| `test_animation_lod.gd` | `animation_lod.test.ts` | 3 of 3 | |
| `test_weather.gd` | `weather.test.ts` | 3 of 3, and 1 | the fourth is `test_play_hud.gd`'s sun, moon and rain glyph rule |
| `test_switching.gd` | `switching.test.ts` | 3 of 4, each in part | voxel to voxel, and a change of viewer |
| `test_bridge.gd` | `bridge.test.ts` | 6 of 6 | the module through `core/city_world.ts` |
| `test_pack_contract.gd` | `pack_contract.test.ts` | 6 of 9 | |
| `test_style_host.gd` | `style_host.test.ts` | 12 of 15 | packs are registered, not found in a folder |
| `test_vehicles.gd` | `vehicles.test.ts` | 20 (19 of Godot's 20, one in two parts) | |
| `test_main.gd` | `main.test.ts` | 11 of 21, and 1 | the added one holds the query string's options and what is said of those not acted on |
| `test_gate.gd` | `gate.test.ts` | 1 of 1 | one simulated day, on the voxel pack |
| `test_ride.gd` | `ride.test.ts` | 2 of 17 | `TramTimes` alone |
| `test_rider_cost.gd` | `rider_cost.test.ts` | 1 of 1 | |
| `test_monitor.gd` | `monitor.test.ts` | 2 of 13 | idle and in use |
| `test_things_to_use.gd` | `things_to_use.test.ts` | 4 of 18 | the 3D styles' kinds, perches, sitters and meadows |
| `test_panels.gd` | `panels.test.ts` | 1 of 8 | the name tag's words |

Two test files follow no Godot test: `projection.test.ts` (the district's final
public projection hashes to the native build's value) and `pack_files.test.ts`
(the build copies exactly the files the pack loads).

Porting found two mistakes in the port, both mended and now held by plain
tests: `CityGeometry.drawnRect` took a cell's centre as 12.5 cm from its corner
where the core has 12, and a far tram's riders kept the shoes and backpacks
Godot sheds.

## Not ported, and why

**Another style's (W2 for the 3D styles, W7 for pixel art)**

- `test_sway.gd`: `test_pixel_art_rustles_over_three_frames_and_returns`,
  `test_a_pixel_rustle_keeps_to_the_time_of_day`,
  `test_a_pixel_rustle_frame_uses_textures_made_at_planting`.
- `test_looks.gd`: `test_pixel_art_draws_each_hair_style`.
- `test_switching.gd`: `test_the_anime_far_crowd_draws_only_the_far_body`
  (far bodies; the voxel kit has none).
- `test_plant_shadows.gd`: `test_trees_with_a_far_version_swap_to_it_far_off`
  (far trees; the voxel kit has none).
- `test_pack_contract.gd`: `test_2d_occupants_are_depth_sorted_with_the_scenery`,
  `test_no_boat_is_moored_through_the_bridge` (boats; voxel moors none).
- `test_vehicles.gd`:
  `test_pixel_trams_side_by_side_sort_as_units_with_riders_in_their_windows`.
- `test_things_to_use.gd`: the twelve pixel-art tests, from
  `test_pixel_art_draws_the_new_kinds_from_its_kit` to
  `test_a_pixel_meadow_is_planted_inside_its_lot_with_rustle_frames`.
- `test_monitor.gd`: `test_every_3d_style_draws_the_workstation_from_its_kit`
  (it reads each style's kit by name), and the three pixel-art tests.
- In part: `test_switching.gd`'s lamp streaks on wet ground, neon and room
  glass; `test_sway.gd`'s toon shading of a clump.

**The displays' surfaces and the map (W5)**

- `test_pack_contract.gd`: `test_every_pack_declares_and_draws_surfaces`.
- `test_style_host.gd`:
  `test_the_map_picture_is_kept_until_the_size_or_the_style_changes`,
  `test_a_stand_in_map_picture_is_not_kept`,
  `test_a_kept_picture_at_least_as_large_answers_a_smaller_ask`.
- `test_things_to_use.gd`: `test_a_display_mounts_its_text_on_the_face_it_draws`,
  `test_a_displays_text_fits_its_face`.
- `test_panels.gd`: `test_the_overlay_shows_each_panel_type_and_the_inspect_card`,
  `test_sample_shows_in_every_view`,
  `test_the_overlay_scrolls_and_closes_by_controller`,
  `test_a_surface_is_a_chip_far_headlines_near_and_everything_open`,
  `test_the_map_list_reads_the_displays_as_text`.

**The player (W3)**

- `test_ride.gd`: the fifteen tests of waiting for, boarding, riding and leaving
  the tram, from
  `test_a_whole_ride_by_keyboard_waits_boards_rides_and_steps_off_at_the_avenue`
  to `test_sat_at_a_shelter_board_comes_first_once_the_doors_open`.
- `test_panels.gd`:
  `test_leaving_the_overlay_while_a_tram_arrives_gives_the_world_back`,
  `test_the_overlay_opens_once_the_core_has_the_player_reading`.

**The title, menus, settings, router and developer panel (W4)**

- `test_main.gd`: `test_error_screen_when_extension_missing` (it reads the HUD's
  panel; here a missing module shows the page's fallback message),
  `test_keys_and_pad_buttons_reach_the_client_through_the_router`,
  `test_the_pad_zooms_orbits_and_switches_styles`,
  `test_the_status_line_names_the_style_shown_at_once`,
  `test_esc_opens_the_menu_and_holds_the_world_still`,
  `test_developer_shortcuts_are_off_by_default_and_on_with_dev`,
  `test_space_acts_and_never_pauses`,
  `test_esc_through_the_window_opens_the_menu_and_esc_again_closes_it`,
  `test_a_tool_boot_ignores_the_players_saved_settings`,
  `test_every_tool_that_boots_the_client_boots_it_for_a_tool` (Godot's own
  tools; the web client's drive a page). Two more are ported for the options
  alone: the launch options and `no-hud`.
- `test_play_hud.gd`: needs a page; its glyph rule is in `weather.test.ts`, and
  the prompt, hints and fading notices it holds are not in this phase.

**The station computer (W6)**

- `test_monitor.gd`: the seven tests of the live feed, the pulse, watching
  within 4 m and each style's bezel.

**Godot's own machinery**

- `test_plant_shadows.gd`: `test_a_style_sets_its_antialiasing` (the viewport's
  multisampling).
- `test_frame_cost.gd`, all ten: they time the engine with its own timers, read
  the RenderingServer's shadow settings, or hold other styles' kits to their
  costs. The web client's cost is measured in a real browser instead
  (`w1-notes.md`). Three of them say something this phase could be held to and
  is not: `test_lamps_off_by_day_are_out_of_the_frame` (here a dark lamp is left
  out of the lamps' grid, which `switching.test.ts` reads in passing),
  `test_a_persons_small_parts_cast_no_shadow` (here they do: a person is drawn
  merged) and `test_the_sun_shadows_reach_the_ground_from_every_view` (here one
  shadow map is fitted to the view).
- `test_collision_audit.gd` and `test_door_entry.gd`: the collision audit is a
  Godot tool that reads what each style draws against the core's grid, and the
  door test walks a player through every door. Neither the tool nor the player
  is in this phase; what the voxel pack draws is the same pieces at the same
  places and sizes, which the tests above hold piece by piece and not by the
  audit's counts.
- In part: `test_switching.gd`'s viewport antialiasing settings, and
  `test_animation_lod.gd`'s check of the AnimationPlayer's process mode.

Tests of files this phase does not port at all (first person, the avatar, the
interactions, the screens, the map, the station's apps, the other packs, the
bench and the tools) are not listed one by one: each comes with its file.
