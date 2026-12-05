# W4: the tests, ported and not

The Godot client's tests of every file phase W4 ports, under the same names
(`city/godot/tests/test_<name>.gd` is `city/web/tests/<name>.test.ts`), run
with Vitest in Node: `npm test`, 43 files and 342 tests on 2026-12-05, none
skipped and none expected to fail. The screens' tests run in a document
(happy-dom, `// @vitest-environment happy-dom` at the head of each file),
which builds the page's elements and moves the focus but lays nothing out:
a test that needs a size is given one, and what only layout can show was
looked at in Chrome instead (`w4-notes.md`).

A test that boots `main.gd` boots `src/main.ts` in that document
(`bootedMainInPage` in `tests/suite.ts`): settings kept in memory, the
world started on the district fixture, and the rest of the boot
(`Main.begin`). Godot's tests boot over a fake pack and its fixture styles;
here the voxel pack is the one that draws, and another style a test needs
to list is registered with its own name, order and `ui` block, drawn by
the voxel pack.

## Ported

| Godot test | Web test | Tests | What is asked differently |
|---|---|---|---|
| `test_ui_theme.gd` | `ui_theme.test.ts` | 15 of 15 (6 in part) | the skin's CSS custom properties, the data attributes `applyTo` sets and the rules of `ui.css`, where Godot has a Theme of styleboxes |
| `test_settings.gd` | `settings.test.ts` | 8 of 8 (1 in part) | `localStorage` (a store in memory) for the ConfigFile |
| `test_input_glyphs.gd` | `input_glyphs.test.ts` | 5 of 5 (1 in part) | an icon is the glyph's SVG address |
| `test_input.gd` | `input.test.ts` | 10 of 10 (1 in part) | |
| `test_screen_stack.gd` | `screen_stack.test.ts` | 10 of 10 (3 in part) | the halo is an element over the focused control, its glow a shadow |
| `test_play_hud.gd` | `play_hud.test.ts` | 9 of 9 (2 in part) | |
| `test_dev_panel.gd` | `dev_panel.test.ts` | 6 of 6 | |
| `test_title.gd` | `title.test.ts` | 36 of 38 | the voxel pack's orbit rig where Godot uses its fake and low-poly packs |
| `test_game_menu.gd` | `game_menu.test.ts` | 18 of 18 | |
| `test_settings_screen.gd` | `settings_screen.test.ts` | 14 of 18 | |
| `test_about.gd` | `about.test.ts` | 14 of 14 | |
| `test_narrow_layout.gd` | `narrow_layout.test.ts` | 6 of 6 (3 in part) | the narrow layout's decisions; the fit itself in the browser |
| `test_main.gd` | `main.test.ts` | 20 of 21, and 1 | the tests `w1-tests.md` listed as waiting for W4 are added, and the launch options and `no-hud` tests are now also run booted |

`test_weather.gd`'s fourth test, the HUD's glyph rule, stays where W1 put
it (`weather.test.ts`) and is held again in `play_hud.test.ts`.

The one test of W1 that named what this phase would bring
(`main.test.ts`, "the page's query string gives the launch options and
says what it does not act on") now holds `as`, `look`, `dev`, `title`,
`open-menu` and `fps` as acted on, and `fpv`, `camera=fpv`, `map` and a
style this build does not have as still said on screen.

Porting found no mistake in what the port does against the GDScript. It
found one stale check in Godot's own test: `test_the_d_pad_runs_round_the_title_menu`
expects up from Explore to wrap to Settings when Quit is hidden, which was
written before About was added after Settings; up wraps to About, in both
clients.

## Not ported, and why

**What a browser decides for itself (the design's allowed difference)**

- `test_settings_screen.gd`: `test_a_display_change_reverts_without_an_answer`,
  `test_keep_holds_a_display_change_and_revert_undoes_it` (there is no
  Display row, and with it no "Keep this display setting?"),
  `test_an_unlimited_frame_cap_shows_vsync_off_and_fixed` (no Vsync or
  Frame cap row).
- In part: `test_every_spec_setting_has_a_row` checks the three rows absent;
  `test_the_rows_hold_their_choices_in_order` has no display or frame cap
  rows; `test_q_e_and_the_shoulder_buttons_switch_pages` and
  `test_left_and_right_change_the_focused_row` use Quality and Name tags
  for the rows Godot names; `test_settings_apply_live_in_main` checks the
  frame cap through `Settings.framePolicy`, which the page's frame reads.
- In part: Quit is checked hidden everywhere (`test_the_title_card_and_its_menu`,
  `test_the_menu_holds_every_action_in_order_and_hides_the_unbuilt_ones`),
  as Godot's own web build hides it.

**Godot's own machinery**

- `test_settings_screen.gd`: `test_low_quality_lowers_shadows_msaa_and_reflections_and_high_restores_them`
  (the shadow atlas, MSAA, SSR and SSAO are Godot renderer settings; the
  page's one shadow map, which Low halves, is checked in
  `test_low_quality_survives_a_style_switch`).
- `test_main.gd`: `test_every_tool_that_boots_the_client_boots_it_for_a_tool`
  (Godot's own tools; the web client's drive a page).
- In part, where Godot reads a Theme, a texture or the engine: the six
  theme tests above, the glow halo's shader, the pad icon's texture, the
  fonts' Font objects (checked as each face's own file under the style's
  folder, two faces apiece), and the engine's notices (Three.js's licence,
  which lists no components).
- In part, where only layout can tell: `test_every_chip_stays_on_screen_as_its_text_grows`,
  `test_every_screen_fits_the_window_in_every_style`,
  `test_the_hud_chips_stack_rather_than_overlap_when_narrow`,
  `test_page_names_shrink_only_when_they_would_not_fit` and About's
  scrolling are asked of the code's decisions with a stand-in size; the
  fit was looked at in Chrome at 1280 × 720, 1280 × 662 and 390 × 844.

**The map (W5)**

- In part: Map & read and Map are checked hidden (the map is not built,
  and Godot hides both where the map cannot open), and the d-pad's order
  is checked without them; "down to Map & read" is checked on a title made
  with the map available.

**The player and first person (W3)**

- `test_notices.gd`, both tests (full-room notices from the player's
  events), and `test_spec_controls.gd`, all seven (the reticle, first
  person, the pixel style's first person, camera presets leaving it).
- In part: `test_explore_frames_the_square_stop_and_counts_down_to_the_tram`
  and `test_quit_to_title_then_explore_joins_within_a_tick` (the prompt's
  countdown and wait are the player controller's), and
  `test_sensitivity_and_invert_scale_the_mouse_and_stick_look` (the
  first-person camera's half).

**Another style's (W2, W7)**

- `test_switch_live.gd`, its one test (switching between real packs).
- `test_title.gd`: `test_pixel_art_shows_its_sprite_in_a_2d_preview`,
  `test_pixel_art_pans_back_and_forth_and_flies_with_shift_view`.
- In part: `test_the_pad_zooms_orbits_and_switches_styles` (the next style
  being 2D and the right stick panning it),
  `test_a_drag_held_as_a_screen_opens_ends_with_it` (its pixel-art half),
  `test_the_join_screen_follows_a_style_switch` (a 3D figure, not pixel
  art's sprite), `test_calm_rain_is_a_quarter_without_streaks` (the lamp
  streaks voxel does not draw).
