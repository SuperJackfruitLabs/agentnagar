# city-web

The client session (`city-client`) as a WebAssembly module for the browser
client. It is the Godot `CityWorld` class without Godot: every
`city_world_*` export is the `CityWorld` method of the same name, with the
same semantics and the same JSON in and out.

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

A string is UTF-8: JSON, JSON Lines (`input_log_jsonl`) or a plain ID
(`viewer`). `city_world_grid_answers` holds `n / 4` little-endian `i32`s:
view them as `new Int32Array(memory.buffer, ptr + 8, n / 4)`. **The caller
frees every block with `city_free(ptr, n + 8)`**, after copying out what it
needs. Wasm pointers are `i32`, so read them as `ptr >>> 0`.

**Numbers.** `seed` and `crowd` in, and the ticks `step` and `tick` return,
are `i64`: `BigInt` in JS (`7n`). Booleans in are `i32`, non-zero meaning
true. A handle is a `u32`; 0 is never a handle.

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

What each returns is documented on the `Session` method of the same name in
`crates/city-client/src/session.rs`. A negative `seed`, or a `crowd` outside
`u32`, counts as 0, as in Godot.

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
empty array.

**Panics.** The module is built with `panic = "abort"` (the target's
default), so a panic traps: the call throws a `WebAssembly.RuntimeError`. No
export panics on bad input, so a trap is a bug. After one, the module's
state may be half-updated, so throw the instance away and instantiate a new
one. Calls into a trapped instance may trap again.

## Tests

- `cargo test -p city-web` calls the exports on the host through the same
  pointers and checks every answer against `city_client::Session`'s own.
- `node crates/city-web/tests/smoke.mjs [module] [native.json]` runs the
  built module in Node with an empty import object. It runs the district
  for 600 ticks and prints the SHA-256 of the public projection. Given the
  output of `cargo run -q -p city-web --example projection`, it fails
  unless the two are the same bytes.
