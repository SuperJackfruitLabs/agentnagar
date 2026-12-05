# W6a: the terminal grid and the sample station, without their screens

The first half of phase W6 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
everything the station computer's screens stand on that has no screen of its
own. The terminal grid moves into the engine-free crate and into the browser
module; the sample station's data and state are ported to TypeScript, file for
file. The screens themselves (the computer, its seven apps, the in-world
monitor) come next, on top of this. Everything here was run on 2026-12-05 on
one laptop, an Apple M1 MacBook. **Every station here is the bundled sample;
nothing reaches a real one.**

## The terminal grid, in Rust

`term::Grid`, the terminal screen the station computer's Terminal app draws
from (the `vt100` crate, pinned `=0.16.2`), moves unchanged with its 36 tests
from `city-godot/src/term.rs` to `city-client/src/term.rs`, as the session
moved one commit before it: git follows it as a rename, and the only edits are
the module's doc comment and the crate's. The `vt100` dependency moves with it,
pin and comment kept. `city-godot` keeps `TermGrid` and calls `city-client`;
nothing GDScript calls changes name or behaviour (checked by `cargo check -p
city-godot`; Godot is not installed here, so its own tests of `TermGrid` were
not run).

`vt100` and what it pulls in (`itoa`, `unicode-width`, `vte`, and `vte`'s `arrayvec` and `memchr`)
build for `wasm32-unknown-unknown` with no change and bring no import: the
module still imports nothing (`scripts/build-web.sh` checks it).

`city-web` exports one function for each method `TermGrid` offers Godot,
`city_term_*`, under the module's conventions (its
[README](../../crates/city-web/README.md) has the contract):

| Export | `TermGrid` | Returns |
|---|---|---|
| `city_term_new`, `city_term_free` | made and freed by Godot | a handle of the terminal's own; 1 or 0 |
| `city_term_setup(h, cols, rows)` | `setup` | 1, or 0 for an unknown handle |
| `city_term_feed(h, ptr, len)` | `feed` | 1; 0 for an unknown handle; -1 for a 0 pointer with a length |
| `city_term_resize(h, cols, rows)` | `resize` | 1, or 0 |
| `city_term_size(h)` | `size` | `i32` array: columns, rows |
| `city_term_changed_rows(h)` | `changed_rows` | `i32` array |
| `city_term_row_runs(h, row)` | `row_runs` | JSON array of runs, colours `[r, g, b, a]` 0 to 255 |
| `city_term_cursor(h)` | `cursor` | `i32` array: column, row |
| `city_term_cursor_visible`, `_alternate_screen`, `_application_cursor`, `_bracketed_paste` | the same | 1 or 0; -1 for an unknown handle |
| `city_term_title(h)` | `title` | the title, plain |
| `city_term_scrollback(h, lines)` | `scrollback` | 1, or 0 |
| `city_term_scrollback_offset(h)` | `scrollback_offset` | lines, or -1 for an unknown handle |

Feeding takes raw bytes, not UTF-8 (`feed` takes a `PackedByteArray`), so it
never answers `bad-utf8`. Before `setup` every export answers as a `TermGrid`
without a grid does. Godot hands back `Color`s; here a colour is what
`Color.from_rgba8` takes, so the terminal's default colour is still
`[0, 0, 0, 0]`. `tests/abi.rs` holds every export to `term::Grid` itself (7
tests).

### Same bytes, same cells

`crates/city-web/tests/terminal_streams.json` holds two byte streams, one step
a line: the sample station's own recording (`godot/sample_station/terminal.cast`,
each output event fed as the sample's stream sends it, then scrolled back 12
lines), and one that sets a title by OSC 0 and later OSC 2, writes in 16, 256
and true colours, bold, italic, underline, inverse and bright colours, wide
and combined characters (an emoji, CJK, a combining acute), bytes that are not
UTF-8, a line that wraps, then scrolls 20 lines through an 8-row screen, reads
history 5 lines back and as far as it goes, resizes down and up, saves and
restores the cursor, turns DECCKM, bracketed paste and the cursor's visibility
on and off, enters and leaves the alternate screen, clears, and finally is set
up at 0 by 0 and fed wrapping text. Thirteen dumps print every row's runs, the
size, cursor, modes, title, offset and the rows changed.

`cargo run -q -p city-web --example terminal` prints them natively;
`tests/smoke.mjs` feeds the built module the same steps in Node and fails
unless it prints the same bytes, naming the first line that differs. Both
printed 42,069 bytes with SHA-256
`c85f7dc0bf7f0e4be0b0cc268fb1aa47dc40787b284c4151f32e81298e342f5a`. Changing
one cell in the native output makes the smoke test fail at that line (tried).
The district's projection is unchanged: `961fefa7…6608830` from both, as
before. `scripts/check.sh` and the CI job run the new example and comparison
beside the projection's.

### The module's size

The release build as `scripts/build-web.sh` makes it, measured with `wc -c`,
`gzip -9` and `brotli -q 9` as `w1-notes.md` measures:

| | Raw | gzip -9 | brotli -q 9 |
|---|---|---|---|
| Before (W1) | 2,372,700 | 647,061 | 492,885 |
| After | 2,449,112 | 671,395 | 512,730 |
| Added | 76,412 | 24,334 | 19,845 |

The terminal costs about 20 kB more with brotli on the first download.

## The terminal grid, in the page

`src/core/term_grid.ts` is `TermGrid` with Godot's methods in camel case:
`setup`, `feed(Uint8Array)`, `resize`, `size()` and `cursor()` (each a
`Vector2i`, `{x, y}`), `changedRows()`, `rowRuns(row)` (`TermRun`s, colours as
`Rgba8`), `cursorVisible()`, `alternateScreen()`, `applicationCursor()`,
`bracketedPaste()`, `title()`, `scrollback(lines)`, `scrollbackOffset()`, and
`free()`. It is made with the page's `CityModule` (`new TermGrid(module)`)
where Godot makes it through `ClassDB`. It reaches the module only through
`CityModule.call` and `take`: `city_world.ts` stays the only file that touches
the module's memory. Its changes are the `Exports` interface's sixteen new
lines and `call` taking a `Uint8Array` as bytes beside strings.

## The sample station, in TypeScript

| Godot (`city/godot/core/station/`) | Web (`city/web/src/core/station/`) |
|---|---|
| `stream.gd` (`StationStream`, `.Logs`, `.Terminal`, `.Chat`, `.Board`) | `stream.ts` (`StationStream`, `LogsStream`, `TerminalStream`, `ChatStream`, `BoardStream`, and `Signal`) |
| `source.gd` (`StationSource`) | `source.ts` |
| `sample_source.gd` (`SampleSource`) | `sample_source.ts` (with `StationClock`, `TimerClock`, `ManualClock`, `loadSampleFiles`) |
| `sample/*.gd`, all seven | `sample/*.ts`, the same names |
| `apps/work/work_board_state.gd` | `apps/work/work_board_state.ts` |
| `apps/work/station_links.gd` | `apps/work/station_links.ts` |
| `apps/chat/chat_transcript.gd` | `apps/chat/chat_transcript.ts` |

No other file under `core/station/` is pure data or state: the rest draw (the
computer, `app.gd`, the apps, `chat_rows.gd`, `work_card_row.gd`, the
monitor) or are live mode. Live mode is not ported (`live_source.gd`,
`credential.gd`, `live/*`, `http.gd`, `system_browser.gd`); `source.ts` keeps
the whole `StationSource` interface, its error kinds, `NO_SESSION`, the network
object counter and the destination hook, so a live source could be added. What
the Godot client says where sign-in is not offered, "Sign-in needs the desktop
app for now." (`computer_screen.gd`'s `DESKTOP_ONLY_NOTE`), is `source.ts`'s
`DESKTOP_ONLY_NOTE`, for the screens to show.

### Where the port differs, and why

- **Signals.** Godot's signals are `Signal` objects (`stream.ts`) with
  `connect`, `disconnect`, `isConnected` and `emit`. A listener is a
  function; to disconnect or test one, keep the same function (an arrow
  property, not a fresh `this.f.bind(this)`), as `app.gd`'s
  `source.result.is_connected(_on_result)` needs.
- **The recording's files.** Godot reads `res://sample_station/` as it goes. A
  page cannot read a file synchronously, so `SampleSource` is made from a
  `SampleFiles` reader over files already fetched: `loadSampleFiles(read)`
  fetches the recording's nine files and every workspace file `files.json`
  lists, by their paths relative to the Godot project
  (`sample_station/station.json`). Tests read them from `city/godot/` with
  `sampleFiles()` (`tests/suite.ts`).
- **The clock.** Godot schedules on its scene tree's timers and stamps events
  with the system time. Here a `StationClock` is passed to the source (and from
  it to `SampleWork` and `SampleChatState`): `TimerClock` in play
  (`setTimeout`, `Date.now`), `ManualClock` in tests, whose `frame(seconds)`
  runs what is due in order and holds what is scheduled meanwhile for the next
  frame, as Godot's timers do. Nothing answers inside the call that asked,
  with either clock.
- **Weak references.** Godot's sample holds its chats and board streams
  weakly and forgets the freed ones. A page cannot tell when a stream is let
  go, so a closed one is forgotten instead; nothing is ever sent to a closed
  stream in Godot either.
- **The Work app's links** are kept in the page's storage (`localStorage`),
  under the same `PATH` as key, as a JSON object of the same `[links]`
  section. Every function takes the storage as a last argument; tests give
  their own.
- **Static helpers.** `WorkBoardState`'s and `StationLinks`' static functions
  are module functions, also gathered under the class's name
  (`WorkBoardState.applyEvent(...)`). `SampleSource`'s statics (`success`,
  `failure`, `copy`, `schedule`, `forgetFreed`, `timestamp`) are module
  functions of `sample_source.ts`, which the helpers under `sample/` import.
- **Characters.** Where GDScript counts a `String` by characters (a chat
  title's 80, the typed line the terminal rubs out), this counts code points,
  not UTF-16 units.
- **Numbers.** Godot's `parse_json` makes whole floats ints; a JavaScript
  number is one kind, so `StationSource.parseJson` is `JSON.parse` that
  answers null for text that is not JSON. A file read as bytes is a
  `Uint8Array` where Godot gives a `PackedByteArray`.

## What the screens will read

The source, made in `main.ts` as `main.gd`'s `_station_source` makes it:
`new SampleSource(await loadSampleFiles(read), new TimerClock())`. Every app
gets it through `app.gd`'s `setup`, which connects `source.result` and keeps
each call's ID with `request(callId, onAnswer)`; `source.LIVE` is always
false here.

| Screen | Source calls and signals it reads | Streams, and what it calls on them | State it keeps |
|---|---|---|---|
| Computer (`computer_screen.gd`) | `label()`, `listStations()`, `stations`, `result`, `LIVE`, `maySee(stationId)` (for `may_watch`) | | `StationLinks.PATH` as the Work app's links key; `DESKTOP_ONLY_NOTE` for "Connect your AgentPod" |
| Terminal (`terminal_app.gd`) | `openTerminal(stationId)`, `LIVE` | `TerminalStream`: `data`, `exited`, `failed`, `stateChanged`, `unsent`, `state`, `sendInput`, `sendBytes`, `sendResize`, `close` | `TermGrid`: `setup`, `feed`, `resize`, `changedRows`, `rowRuns`, `cursor`, `cursorVisible`, `applicationCursor`, `bracketedPaste`, `scrollback`, `scrollbackOffset`; `StationSource.makeError` |
| Chat (`chat_app.gd`, `chat/chat_rows.gd`) | `openChat`, `watchChat`, `endChat`, `LIVE` | `ChatStream`: `session`, `event`, `replayDone`, `failed`, `stateChanged`, `unsent`, `state`, `prompt`, `cancel`, `answer`, `setMode`, `close` | `ChatTranscript`: `take` and `Taken`, `events`, `clear`, `answerTo` |
| Work (`work_app.gd`, `work/work_card_row.gd`) | `boards`, `board`, `agents`, `builtInAgentLink`, `cardActivities`, `moveCard`, `resolveGate`, `answer`, `LIVE` | `BoardStream`: `snapshot`, `boardEvent`, `failed`, `stateChanged`, `close` | `WorkBoardState`: `applyEvent`, `find`, `put`, `settleGate`, `retireWaits`, `waitsByCard`, `isAgentsCard`, `stagesInOrder`, `activityText`; `StationLinks.readLink`, `storeLink` |
| Files (`files_app.gd`) | `files`, `file` | | |
| Logs (`logs_app.gd`) | `openLogs` | `LogsStream`: `line`, `failed`, `stateChanged`, `close` | `StationSource.makeError` |
| Health (`health_app.gd`) | `health`, `lifecycle`, `stations`, `LIVE` | | |
| Changes (`changes_app.gd`) | `changesetStatus`, `changesetDiff` | | |
| Monitor (`monitor.gd`) | none: it reads the projection and the computer, not the source | | |

The tests of those screens use `tests/station_stubs.gd`'s stub source in
Godot; it is not ported here and comes with them.

## Not done

- **Loading the recording in the page.** `loadSampleFiles` takes a reader, but
  nothing fetches `city/godot/sample_station/` yet: the dev server and the
  build (`tools/pack_files.ts`, `main.ts`) are not this phase's files. The
  screens' phase wires it, and the build must copy that folder's nine
  recording files (`RECORDING_FILES`) and `files/`, but not its `tools/` or
  `README.md`.
- **The screens**, the monitor's feed and every test of them (`w6a-tests.md`).
- **Live mode**, by design.
- **`city/README.md`** names the commands CI runs in its "Checks" section; only
  its crates table was this phase's to change, so that section does not yet
  name the terminal example. CI and `scripts/check.sh` run it.
- **Checks not run here.** Of the CI's Rust job, `cargo fmt --all --check`, the
  wasm32 build of `city-core` and `city-web`, the module's build and both smoke
  comparisons ran; clippy and the tests ran for `city-client`, `city-web` and
  `city-godot` only (`cargo clippy -p city-client -p city-web -p city-godot
  --all-targets -- -D warnings`, `cargo test -p city-client -p city-web`,
  `cargo check -p city-godot`), not for the whole workspace: the disk had 5.4
  to 5.6 GiB free and the whole workspace's test build needs about 3 GiB.
  `scripts/third_party_notices.py --check` passed (`vt100` is still linked
  into the Godot extension, through `city-client`). The fixtures and style
  kits job, the Godot job, the scale gate and the packaging and bench
  scripts' tests were not run; nothing they check changed.
- **No browser.** Nothing in this phase is drawn, so no capture or frame rate
  was taken.

No dependency was added, at run time or for development.
