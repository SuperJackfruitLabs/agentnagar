# city-web

The client session (`city-client`) as a WebAssembly module for the browser
client. It is the Godot `CityWorld` class without Godot: every
`city_world_*` export is the `CityWorld` method of the same name, with the
same semantics and the same JSON in and out. Every `city_term_*` export is,
likewise, the method of the same name of `TermGrid`, the station
computer's terminal grid (`city_client::term::Grid`).

`scripts/build-web.sh` builds it for `wasm32-unknown-unknown` and copies it to
`web/wasm/city_web.wasm` (not committed). The module uses no `wasm-bindgen`
and no JS glue, and **imports nothing**: instantiate it with `{}`. The build
script fails if it ever imports anything.

## Memory

The module exports its `memory`.

- `city_alloc(len) -> ptr` allocates `len` bytes, aligned to 8. It returns 0
  if they cannot be had. `city_alloc(0)` returns a non-zero pointer that
  needs no freeing.
- `city_free(ptr, len)` frees them. A 0 pointer or `len` 0 frees nothing.

**Strings in.** Every string parameter is two wasm parameters, `ptr` and
`len`: UTF-8 bytes, not NUL-terminated. The caller allocates with
`city_alloc`, writes the bytes, makes the call, and frees with `city_free`.
The module never keeps or frees an input. `len` 0 is the empty string, and
`ptr` may then be 0.

**Results out.** Every export that returns a string or an array returns a
pointer to a result block:

| Offset | Holds |
| --- | --- |
| `ptr` | `n`, the byte length: `u32`, little-endian |
| `ptr + 4` | four zero bytes |
| `ptr + 8` | the `n` bytes (8-aligned) |

A string is UTF-8: JSON, JSON Lines (`input_log_jsonl`), a plain ID
(`viewer`) or a plain title (`city_term_title`). An `i32` array
(`city_world_grid_answers`, `city_term_size`, `city_term_changed_rows`,
`city_term_cursor`) holds `n / 4` little-endian `i32`s: view them as
`new Int32Array(memory.buffer, ptr + 8, n / 4)`. **The caller
frees every block with `city_free(ptr, n + 8)`**, after copying out what it
needs. Wasm pointers are `i32`, so read them as `ptr >>> 0`.

**Bytes in.** `city_term_feed` takes raw terminal output as `ptr, len`,
allocated and freed by the caller as a string is, but not read as UTF-8:
any bytes go, as `TermGrid.feed` takes a `PackedByteArray`.

**Numbers.** `seed` and `crowd` in, and the ticks `step` and `tick` return,
are `i64`: `BigInt` in JS (`7n`). Booleans in are `i32`, non-zero meaning
true; booleans out (`city_term_cursor_visible` and the other modes) are
`i32` 1 or 0, and -1 for an unknown handle. Sizes, rows and lines in are
`i32`. A handle is a `u32`; 0 is never a handle. Worlds and terminals have
handles of their own: a world's handle names no terminal.

Re-create views after any call: memory can grow during one, which detaches
the old `memory.buffer`.

## Exports

A `string` parameter below is `ptr, len`.

| Export | Parameters | Returns |
| --- | --- | --- |
| `city_alloc` | `len` | pointer, or 0 |
| `city_free` | `ptr, len` | nothing |
| `city_world_new` | none | a new world's handle |
| `city_world_free` | `handle` | 1, or 0 for an unknown handle |
| `city_world_load` | `handle, manifest: string, feed: string, seed: i64, crowd: i64` | JSON `{"ok": bool, ...}` |
| `city_world_step` | `handle` | the new tick (`i64`), or -1 |
| `city_world_tick` | `handle` | the tick (`i64`), or -1 |
| `city_world_set_operator` | `handle, on: i32` | 1, or 0 for an unknown handle |
| `city_world_project_json` | `handle, viewer: string` | JSON |
| `city_world_layout_json` | `handle` | JSON |
| `city_world_set_fixture_file` | `handle, name: string, content: string` | JSON `{"ok": true}` |
| `city_world_panel_json` | `handle, target: string` | JSON |
| `city_world_catalogue_json` | `handle` | JSON |
| `city_world_grid_answers` | `handle` | `i32` array |
| `city_world_join` | `handle, as: string, look: string` | JSON |
| `city_world_command` | `handle, json: string` | JSON |
| `city_world_board` | `handle` | JSON |
| `city_world_alight` | `handle` | JSON |
| `city_world_take_player_events` | `handle` | JSON array |
| `city_world_leave` | `handle` | JSON |
| `city_world_input_log_jsonl` | `handle` | JSON Lines |
| `city_world_viewer` | `handle` | `public` or the player's ID (not JSON) |
| `city_world_set_checking` | `handle, on: i32` | 1, or 0 for an unknown handle |
| `city_world_violations_json` | `handle` | JSON array |
| `city_world_replay_json` | `handle` | JSON |
| `city_term_new` | none | a new terminal's handle |
| `city_term_free` | `handle` | 1, or 0 for an unknown handle |
| `city_term_setup` | `handle, cols: i32, rows: i32` | 1, or 0 for an unknown handle |
| `city_term_feed` | `handle, bytes: ptr, len` | 1; 0 for an unknown handle; -1 for a 0 pointer with a non-zero length |
| `city_term_resize` | `handle, cols: i32, rows: i32` | 1, or 0 for an unknown handle |
| `city_term_size` | `handle` | `i32` array: columns, rows |
| `city_term_changed_rows` | `handle` | `i32` array: the rows changed since the last call |
| `city_term_row_runs` | `handle, row: i32` | JSON array of runs |
| `city_term_cursor` | `handle` | `i32` array: column, row |
| `city_term_cursor_visible` | `handle` | 1, 0, or -1 for an unknown handle |
| `city_term_alternate_screen` | `handle` | 1, 0, or -1 |
| `city_term_application_cursor` | `handle` | 1, 0, or -1 |
| `city_term_bracketed_paste` | `handle` | 1, 0, or -1 |
| `city_term_title` | `handle` | the window title (not JSON) |
| `city_term_scrollback` | `handle, lines: i32` | 1, or 0 for an unknown handle |
| `city_term_scrollback_offset` | `handle` | lines (`i32`), or -1 for an unknown handle |

What each returns is documented on the `Session` method of the same name in
`crates/city-client/src/session.rs`. A negative `seed`, or a `crowd` outside
`u32`, counts as 0, as in Godot.

**The terminal.** What each `city_term_*` export does is documented on the
`TermGrid` method of the same name in `crates/city-godot/src/lib.rs` and on
`Grid` in `crates/city-client/src/term.rs`. A terminal has no grid until
`city_term_setup`, as a new `TermGrid` has none; until then each export
answers as `TermGrid` does without one: feeding, resizing and scrolling do
nothing, size and cursor are `0, 0`, no rows changed, no runs, the modes
false, the title empty, the offset 0. `setup` again starts a fresh grid.
Sizes are clamped as `Grid::new` clamps them (columns 1 to 65,535, rows 2
to 65,535). A run is
`{"text", "col", "cells", "fg", "bg", "bold", "italic", "underline",
"inverse"}`; `col` is its first cell's column and `cells` how many it
covers. Godot gives the colours as `Color`s; here each is `[r, g, b, a]`,
0 to 255, what `Color.from_rgba8` takes, so the terminal's default colour is
`[0, 0, 0, 0]`. A row that is negative or at or past the grid's row count
has no runs (`[]`).

**Panels.** Godot reads sample panels from the folder the manifest was read
from. A browser has no folder, so `city_world_set_fixture_file` stores a
file's text under its name relative to that folder, written exactly as the
manifest's refs are (`panels/square-notices.json`). Setting a name again
replaces it. Until the first file is set, `panel_json` gives
`not-configured`, as Godot does before a folder is set. After that it
follows the session's own rules and errors; a name never stored reads as an
absent file (`panel-missing`).

## Errors

The session's own answers are unchanged: `load` still says `{"ok": false,
...}`, and a command that does not parse is still `bad-command`. What only
this boundary can get wrong comes back from every JSON export in the
session's error shape, `{"error": {"code": ..., "message": ...}}`:

| Code | When |
| --- | --- |
| `unknown-handle` | the handle was never given, or was freed (checked first) |
| `bad-utf8` | a string parameter is not UTF-8; the message names it |
| `bad-input` | a 0 pointer with a non-zero length |
| `too-large` | a result over 4 GiB |

With an unknown handle, `step` and `tick` return -1 and `grid_answers` an
empty array. A terminal's unknown handle: `city_term_row_runs` and
`city_term_title` answer `unknown-handle`, the `i32` arrays are empty, the
modes and `scrollback_offset` are -1, and the rest return 0. A terminal
export never answers `bad-utf8`.

**Panics.** The module is built with `panic = "abort"` (the target's
default), so a panic traps: the call throws a `WebAssembly.RuntimeError`. No
export panics on bad input, so a trap is a bug. After one, the module's
state may be half-updated, so throw the instance away and instantiate a new
one. Calls into a trapped instance may trap again.

## Tests

- `cargo test -p city-web` calls the exports on the host through the same
  pointers and checks every answer against `city_client::Session`'s own.
- `node crates/city-web/tests/smoke.mjs [module] [native.json] [native-terminal.txt]`
  runs the built module in Node with an empty import object. It runs the
  district for 600 ticks and prints the SHA-256 of the public projection.
  Given the output of `cargo run -q -p city-web --example projection`, it
  fails unless the two are the same bytes. Then it feeds the terminal byte
  streams of `tests/terminal_streams.json` (the sample station's recording,
  and one that exercises colours, bold, wide characters, scrolling, resizing
  and the window title) and prints every cell; given the output of
  `cargo run -q -p city-web --example terminal`, it fails unless the two
  are the same bytes, and names the first line that differs.
