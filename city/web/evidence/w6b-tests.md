# W6b: the tests, ported and not

The second half of phase W6 ports the station computer's screens, its
seven apps and the in-world monitor's live feed, and with them their Godot
tests, under the same names (`city/godot/tests/test_<name>.gd` is
`city/web/tests/<name>.test.ts`). `npm test` runs 69 files and 617 tests
on 2026-12-05 (`npx vitest run --maxWorkers=2`), none skipped and none
expected to fail; the combined branch held 510 before this phase's tests.

The tests that make elements run in happy-dom, as W4's do. The sample
station plays on a `ManualClock` that the tests step a 60th of a second
at a time, so nothing waits in real time. Where Godot hands a control its
input with `gui_input.emit`, a key goes to the terminal through
`onViewInput`; a wheel notch, a paste and the middle button are the page's
own events on its element; and a key the computer reads goes through the
stack in main.ts's order. Godot's time budgets are scaled by its machine
factor; a test document is slower to build than Godot's nodes, so each
budget here is Godot's times four (the measured times are printed).

`tests/station_stubs.ts` follows `station_stubs.gd`: the stub source, its
streams, the station rows, and the helpers that open an app as the
computer does. It is not a test.

## Ported

| Godot test | Web test | Tests | How it is asked here |
|---|---|---|---|
| `test_station_apps.gd` | `station_apps.test.ts` | 38 of 38 | as Godot's; the two that are also about live mode (the first live terminal's notice, Health's "this is real") run on the stub source marked live. A window's size is the app's `sizeOf` (the terminal) or `heightOf` (Logs) seam, since the test document lays nothing out |
| `test_chat_app.gd` | `chat_app.test.ts` | 19 of 19 | the mode picker and the session menu are the computer's own menus (`PopupMenu`): their value and items are read, and the session menu is opened and closed by Esc |
| `test_work_app.gd` | `work_app.test.ts` | 15 of 15 | the links are kept in a store of the test's own; a card's stage is the row's `stage`; a move is picked from the card's Move menu as the player picks it. The sample's board is also read as a screen reader reads it: a region named by the board, a list a stage named by its heading, the cards its items |
| `test_computer_screen.gd` | `computer_screen.test.ts` | 22 of 33 | see below |
| `test_station_privacy.gd` | `station_privacy.test.ts` | 2 of 6 | see below |
| `test_monitor.gd` | `monitor.test.ts` | 7 more, 11 of 13 in all with W1's, W2's and W7's | see below |

### `test_computer_screen.gd`, the 22

The computer on a stack, with a stub source that answers on the next
frame, or the sample on a stepped clock: Esc, F10, the B hold and a short
B (by the stack in main.ts's order, and Esc on the terminal as the page's
own key event, which the terminal keeps); the chooser, bound desks and
their refusals; the desktop and its seven-app dock (a tab list); greyed
apps and the reason a focused one gives; "Connect your AgentPod" on the
desktop, the web and phones; the live footer's links (on the stub marked
live); live mode off by default, the station's code naming no network
interface and nothing making a network object; watch mode; who may watch;
controller and touch; the bezel; the station settings' file, page and
addresses; the router in computer mode.

Three are asked through main without the player, whose controller is
another phase's: `test_the_hand_off_pushes_the_computer_and_leaving_stands_the_player_up`
uses `Main.onUseBegan` as the core's confirmation would, and checks the
camera settled behind the chair and put back exactly, the computer in
computer mode, the keys kept by the terminal, F10 leaving and standing up
(`stopUsingAt`, which the player's phase fills); 
`test_look_at_screen_opens_watch_mode_only_where_allowed_and_closes_by_itself`
stands the watcher's own view behind Kai's desk and runs
`onWatchRequested` and `followWatch`; and
`test_live_off_boots_and_opens_the_computer_with_nothing_live` holds that
nothing of the station is made at boot. `test_in_first_person_the_view_faces_the_desk_and_comes_back`
holds the pack with no camera and the overhead rig; first person's eye is
the player's phase's. `test_f10_and_the_b_hold_leave_from_a_screen_the_computer_opened`
holds its second half (a B hold begun on the computer stops counting once
covered); its first half is not ported: on the web nothing opens over the
computer (Connect says sign-in needs the desktop app), and the stack gives
keys to its top screen only.

### `test_station_privacy.gd`, the 2

- `test_look_at_screen_is_offered_only_where_the_source_can_see_the_station`:
  the sample's rule, before and after the recording is in, and the live
  rule on a stub whose `maySee` the test sets (no live source exists here).
- `test_the_station_code_names_no_city_server_and_never_reaches_the_world`:
  every TypeScript file under `src/core/station/`, comments and string
  literals taken out, by the same rules; and main.ts's station section,
  which calls nothing of the world but `stopUsingAt`, and hands the
  computer the world's module once, for the terminal's grid, whose file is
  held to calling only the `city_term_*` exports.

### `test_monitor.gd`, the 7

`test_the_monitor_updates_at_10_hz_for_the_players_own_desk_only`,
`test_a_watched_desk_feeds_only_within_4_m`,
`test_the_pulse_appears_only_in_the_owners_and_the_watchers_views`,
`test_the_feed_follows_a_change_of_style`,
`test_a_desk_that_takes_no_feed_is_asked_once`,
`test_the_feed_pauses_while_the_computer_is_covered`,
`test_each_style_has_its_own_bezel`. The computer is opened through
`onUseBegan` and the watcher stood in by the player's own view, as above.
Godot's feed is a SubViewport; here it is a 256 × 160 canvas the monitor
paints, and the tests count its renders the same way.

## New, following no Godot test

- `terminal_cells.test.ts` (1): **same bytes, same cells, on screen.** The
  sample terminal's recording, fed through the Terminal app a write a frame
  as its stream sends it, and every 25 writes, at the end, and scrolled
  back 12 lines, each row of the app's elements held against a `TermGrid`
  fed the same bytes on its own: the text a reader selects, a span a run,
  each run's column and width in cells, its ink and paper as the app
  resolves them, bold, italic and underline, and the cursor's cell.
  Godot draws its rows itself, so it has no such test.
- `station_files.test.ts` (2): the build's recording list
  (`tools/pack_files.ts`) is the source's `RECORDING_FILES` and every
  workspace file `files.json` lists, under the address the page reads, and
  not the folder's tools or README; and main's boot asks nothing of the
  station, the recording being loaded where the source is first asked for.
- `monitor.test.ts`, one: pixel art's `screenOverlay` is the glow it draws
  over each screen (pack.gd's `screen_overlay`, in place of W7's stub).

## Not ported

**The player's (its own phase, whose builder wires `onUseBegan`, the
two stubs and the watcher's place in main.ts).**

- `test_computer_screen.gd`: `test_being_moved_by_the_core_pops_the_computer`,
  `test_being_released_by_the_core_pops_the_computer` and
  `test_a_refused_or_held_back_stop_never_strands_the_player` walk the
  player to a desk and drive its StopUsing; `onUseEnded` is ported and is
  what they reach.
- `test_station_privacy.gd`: `test_a_tap_offers_look_at_screen_only_where_the_prompt_would`
  is the interaction controller's tap through the watch gate
  (`Main.mayWatch`, ported).

**Live mode.** The design leaves it out (section 2, third allowed
difference); the web shows `DESKTOP_ONLY_NOTE` where it would sign in.

- `test_computer_screen.gd`: `test_live_on_signing_in_turns_the_computer_live_and_disconnect_turns_it_back`,
  `test_a_disconnect_not_revoked_offers_the_console`,
  `test_settings_offer_disconnect`, `test_settings_offer_disconnect_with_live_mode_off`,
  `test_changing_the_hub_cancels_a_disconnect_under_way`,
  `test_a_replaced_credential_is_freed`: the fake hub, the credential and
  the live source.
- `test_station_privacy.gd`: `test_a_live_session_leaves_nothing_of_the_station_in_the_city`,
  `test_watching_a_bound_desk_live_sends_nothing`,
  `test_a_test_run_opens_no_browser`.

**Layout, which a test document does not do.**

- `test_computer_screen.gd`: `test_the_computer_fits_the_window_in_every_style`
  and `test_an_open_app_fills_the_bezel_and_the_terminal_reads_at_14_px`.
  The captures (`w6b-bezel-*`, `w6b-app-*`) show the desktop and the apps
  inside the window at 1280 × 662 in all six styles, and the touch pass
  at 390 × 844; the 800 × 900 narrow layout and the 14 px face were not
  measured (not checked).

**Not ported, for want of time.**

- `test_monitor.gd`: `test_pixel_art_draws_the_computer_in_its_pixel_font_at_whole_number_scales`,
  which reads every label's face and size in pixel art. The pixel-art
  capture (`w6b-bezel-pixel_art-vs-godot.jpg`) shows the faces; the sizes
  are not held by a test.
- `test_monitor.gd`: `test_pixel_art_the_players_own_desk_glows_and_pulses_without_a_feed`,
  which W7 left for the player. It could now open the computer through
  `onUseBegan` in pixel art; it was not ported. `test_a_desk_that_takes_no_feed_is_asked_once`
  holds the rule it rests on (a desk without a feed glows), on a stub pack.
- W7's port of `test_pixel_art_draws_the_workstation_and_its_screen_states`
  left two assertions for this phase (the feed's size and the glow's
  texture); they were not added.

From `w6a-tests.md` and `w1-tests.md`, everything they left for the
screens is in the lists above.
