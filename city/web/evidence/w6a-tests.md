# W6a: the tests, ported and not

The first half of phase W6 ports what the station computer's screens stand on
and nothing that draws: the terminal grid and the sample station's data and
state. These are the Godot tests of every file it ports, under the same names
(`city/godot/tests/test_<name>.gd` is `city/web/tests/<name>.test.ts`), run with
Vitest in Node: `npm test`, 35 files and 220 tests on 2026-12-05, none skipped
and none expected to fail (W1 left 31 files and 180). They read the sample
station's recording, the fake hub's Superpipeline recording and the world's
module from where each lives in the repository (`sampleFiles` and `GODOT` in
`tests/suite.ts`); nothing is copied for them.

Godot's station tests wait frame by frame (`await runner.process_frame`) for
what they expect. Here the sample source runs on a `ManualClock`, and the same
waits step its frames, a 60th of a second each: no test waits in real time.

## Ported

| Godot test | Web test | Tests | What it is asked through here |
|---|---|---|---|
| `test_term_grid.gd` | `term_grid.test.ts` | 8 of 8, and 1 | `TermGrid` over the module's `city_term_*` exports; "extension loads" asks whether the module has them. The ninth feeds the sample station's recording and holds the screen it leaves, cell for cell |
| `test_sample_station.gd` | `sample_station.test.ts` | 22 of 22 | the terminal test feeds the module's grid; "nothing reaches the network" scans the TypeScript for the browser's network interfaces and page storage instead of Godot's classes, and counts through `StationSource.newNetworkObject` |
| `test_live_streams.gd` | `live_streams.test.ts` | 1 of 30 | `test_work_applies_the_recorded_event_payloads`: the board state over the fake hub's recorded payloads, read from its recording file; no hub runs |

`station_state.test.ts` (8 tests) has no Godot counterpart: Godot tests the
Chat and Work apps' state through the apps, which draw. It holds
`ChatTranscript`, `StationLinks` and `WorkBoardState` to the rules those app
tests rely on, and `loadSampleFiles`, which Godot does not need, to fetching
the recording and nothing else.

The Rust side has its own: `cargo test -p city-client` runs `term.rs`'s 36
tests where they now live, and `cargo test -p city-web` holds every
`city_term_*` export to `term::Grid` (7 new tests, 14 in all).

## Not ported

**Draws a screen: the station computer's screens, next.** Each of these
drives an app, the computer screen or the in-world monitor, which the next
phase ports on top of this one's files.

- `test_chat_app.gd`, all 19: `test_the_chat_renders_every_event_type`,
  `test_the_chat_status_chip_and_signal`,
  `test_the_chat_ignores_duplicate_seqs_and_keeps_seq_order`,
  `test_the_chat_sends_the_permission_answer`, `test_the_chat_plays_the_sample`,
  `test_the_chat_sends_a_prompt_and_cancels`, `test_full_auto_asks_for_confirmation`,
  `test_the_chat_opens_a_new_session`, `test_a_watched_chat_sends_nothing`,
  `test_the_chat_shows_a_failed_stream`, `test_a_long_session_stays_responsive`,
  `test_the_computer_passes_the_chat_status_on`,
  `test_watching_attaches_and_never_opens_a_session`, `test_a_tool_call_ends_a_bubble`,
  `test_an_unknown_event_type_is_quiet`, `test_refusals_stay_across_a_redraw`,
  `test_permission_options_come_back_when_the_stream_reopens`,
  `test_picking_a_mode_puts_away_the_full_auto_question`,
  `test_a_64_kib_reply_streamed_a_chunk_a_frame`.
- `test_work_app.gd`, all 15: `test_work_asks_which_agent_and_remembers`,
  `test_work_on_the_sample_needs_no_link_question`,
  `test_work_filters_cards_by_the_linked_agent`,
  `test_work_gate_decisions_send_the_right_body`,
  `test_work_answer_body_for_each_question_shape`,
  `test_work_answers_the_samples_question`, `test_a_refused_move_shows_its_message`,
  `test_work_follows_the_board_stream`, `test_work_shows_a_cards_activity_when_selected`,
  `test_watched_work_sends_nothing`, `test_cards_stay_in_view_until_work_reopens`,
  `test_none_is_offered_before_the_agents_come`,
  `test_gate_and_answer_buttons_wait_for_their_request`,
  `test_the_gate_comment_is_read_when_confirmed`,
  `test_board_events_stay_cheap_with_many_cards`.
- `test_station_apps.gd`, all 38: the computer makes each app and passes
  settings (2); the Terminal app's keys, NUL, cursor modes, bracketed paste,
  resizing, redrawing only changed rows, wide characters, a large burst,
  scrollback by wheel, the session ending and reconnecting, playing the
  sample, watch mode and its font (15, of which
  `test_the_first_live_terminal_says_it_is_a_real_shell_once_a_run` is also
  live mode); Logs (5), Files (6), Health (5, of which
  `test_health_says_stop_and_restart_are_real_when_live` is also live mode),
  Changes (1); every app's failure kinds, an answer after closing, leaving the
  computer, a 1 MiB line (4).
- `test_computer_screen.gd`, the 21 that are not about live mode: handing the
  player to the computer and back (4), watch mode and look at screen (3), first
  person, F10 and the B hold (3), the footer, the router, the chooser, a bound
  desk, the desktop and its dock, missing capabilities, controller and touch,
  the bezel, fitting the window and the 14 px terminal (10), and
  `test_connect_your_agentpod_follows_the_live_setting_and_the_platform`, whose
  web answer is `DESKTOP_ONLY_NOTE`, kept in `source.ts` for it.
- `test_station_privacy.gd`: `test_look_at_screen_is_offered_only_where_the_source_can_see_the_station`,
  `test_a_tap_offers_look_at_screen_only_where_the_prompt_would` and
  `test_the_station_code_names_no_city_server_and_never_reaches_the_world`
  boot `main.gd` with the computer and scan its screens' code.
- `test_monitor.gd`: the seven W1 left for W6 (the live feed at 10 Hz, a
  watched desk within 4 m, the pulse, the feed following a style change, a
  desk asked once, pausing while covered, each style's bezel). The monitor
  draws; its pixel-art tests wait for W7 as W1 says.

**Live mode.** The design leaves it out (section 2, third allowed difference):
the web client has the sample alone.

- `test_live_streams.gd`, the other 29: every test drives `LiveSource` and its
  sockets against the fake hub.
- `test_live_rest.gd`, all 25: `LiveSource`'s routes against the fake hub.
- `test_credential.gd`, all 21: the desktop sign-in and its device credential.
- `test_computer_screen.gd`, the 12 about live mode: the footer's console and
  Superpipeline buttons, the live toggle, booting with live off, signing in
  and disconnecting (5), a replaced credential, and the station settings'
  file, page and addresses (3), which only live mode reads.
- `test_station_privacy.gd`: `test_a_live_session_leaves_nothing_of_the_station_in_the_city`,
  `test_watching_a_bound_desk_live_sends_nothing` and
  `test_a_test_run_opens_no_browser` (the sign-in's system browser).

`tests/station_stubs.gd` is not a test: it is the stub source the app tests
use, and comes with them.
