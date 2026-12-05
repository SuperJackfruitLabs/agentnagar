//! The city client session (`city_client::Session`) as a WebAssembly module
//! for the browser client, with a plain C ABI: no `wasm-bindgen`, no JS glue,
//! and nothing imported from the host (no clock, no randomness, no WASI).
//! Each `city_world_*` export is the `CityWorld` method of the same name in
//! `city-godot`, with the same semantics and the same JSON in and out; each
//! `city_term_*` export is the `TermGrid` method of the same name (see the
//! `term` module).
//!
//! # Memory
//!
//! - `city_alloc(len) -> ptr` allocates `len` bytes (aligned to 8) in the
//!   module's memory; `city_free(ptr, len)` frees them. `city_alloc(0)`
//!   gives a non-null pointer that needs no freeing. A null return means the
//!   allocation failed.
//! - **Inputs.** A string is passed as two parameters, `ptr` and `len`: the
//!   UTF-8 bytes, not NUL-terminated. The caller allocates them with
//!   `city_alloc`, writes them, calls, then frees them with `city_free`; the
//!   module never keeps or frees an input. `len` 0 is the empty string
//!   (`ptr` may then be 0).
//! - **Results.** Every export that returns a string or an array returns a
//!   pointer to a result block: a little-endian `u32` byte length `n` at
//!   `ptr`, four zero bytes, then the `n` bytes at `ptr + 8` (8-aligned). A
//!   string result is UTF-8 JSON (or JSON Lines). `city_world_grid_answers`
//!   holds `n / 4` little-endian `i32`s, so JS views it as
//!   `new Int32Array(memory.buffer, ptr + 8, n / 4)`. The caller owns the
//!   block and frees it with `city_free(ptr, n + 8)`. Pointers are `i32` in
//!   wasm, so JS reads them as `ptr >>> 0`.
//! - **Integers.** `seed`, `crowd` and the ticks `step` and `tick` return are
//!   `i64` (`BigInt` in JS), as in Godot. Booleans in are `i32`, non-zero
//!   meaning true. A handle is a `u32`; 0 is never one.
//!
//! # Errors
//!
//! The session's own results are unchanged (`load` still answers `{"ok":
//! false, ...}`). What only this boundary can get wrong comes back, from
//! every JSON export, in the session's error shape `{"error": {"code",
//! "message"}}`: `unknown-handle` for a handle `city_world_new` did not give
//! or that was freed (checked first), `bad-utf8` for an input that is not
//! UTF-8, `bad-input` for a null pointer with a non-zero length, and
//! `too-large` for a result over 4 GiB. With an unknown handle,
//! `step` and `tick` return -1, `grid_answers` an empty array, and
//! `set_operator`, `set_checking` and `city_world_free` return 0 (1 when
//! the handle is known).
//!
//! # Panics
//!
//! `wasm32-unknown-unknown` builds with `panic = "abort"`: a panic traps
//! (`unreachable`), and the JS call throws a `WebAssembly.RuntimeError`. No
//! export panics on bad input; a trap means a bug. After one, the module's
//! state may be half-updated (a world mid-step, a lock held, the allocator
//! mid-call), so the instance must be thrown away and a new one
//! instantiated; later calls into a trapped instance may trap again.
//!
//! # Exports
//!
//! | Export | Parameters | Returns |
//! | --- | --- | --- |
//! | `city_alloc` | `len` | pointer, or 0 |
//! | `city_free` | `ptr, len` | nothing |
//! | `city_world_new` | none | handle |
//! | `city_world_free` | `handle` | 1, or 0 for an unknown handle |
//! | `city_world_load` | `handle, manifest, feed, seed: i64, crowd: i64` | JSON |
//! | `city_world_step` | `handle` | new tick (`i64`), or -1 |
//! | `city_world_tick` | `handle` | tick (`i64`), or -1 |
//! | `city_world_set_operator` | `handle, on` | 1, or 0 |
//! | `city_world_project_json` | `handle, viewer` | JSON |
//! | `city_world_layout_json` | `handle` | JSON |
//! | `city_world_set_fixture_file` | `handle, name, content` | JSON `{"ok": true}` |
//! | `city_world_panel_json` | `handle, target` | JSON |
//! | `city_world_catalogue_json` | `handle` | JSON |
//! | `city_world_grid_answers` | `handle` | `i32` array |
//! | `city_world_join` | `handle, as, look` | JSON |
//! | `city_world_command` | `handle, json` | JSON |
//! | `city_world_board` | `handle` | JSON |
//! | `city_world_alight` | `handle` | JSON |
//! | `city_world_take_player_events` | `handle` | JSON |
//! | `city_world_leave` | `handle` | JSON |
//! | `city_world_input_log_jsonl` | `handle` | JSON Lines |
//! | `city_world_viewer` | `handle` | string (not JSON) |
//! | `city_world_set_checking` | `handle, on` | 1, or 0 |
//! | `city_world_violations_json` | `handle` | JSON |
//! | `city_world_replay_json` | `handle` | JSON |
//! | `city_term_new` | none | handle |
//! | `city_term_free` | `handle` | 1, or 0 |
//! | `city_term_setup` | `handle, cols, rows` | 1, or 0 |
//! | `city_term_feed` | `handle, bytes` | 1, 0, or -1 for a null pointer |
//! | `city_term_resize` | `handle, cols, rows` | 1, or 0 |
//! | `city_term_size` | `handle` | `i32` array |
//! | `city_term_changed_rows` | `handle` | `i32` array |
//! | `city_term_row_runs` | `handle, row` | JSON |
//! | `city_term_cursor` | `handle` | `i32` array |
//! | `city_term_cursor_visible` | `handle` | 1, 0, or -1 |
//! | `city_term_alternate_screen` | `handle` | 1, 0, or -1 |
//! | `city_term_application_cursor` | `handle` | 1, 0, or -1 |
//! | `city_term_bracketed_paste` | `handle` | 1, 0, or -1 |
//! | `city_term_title` | `handle` | string (not JSON) |
//! | `city_term_scrollback` | `handle, lines` | 1, or 0 |
//! | `city_term_scrollback_offset` | `handle` | lines, or -1 |
//!
//! A string parameter in the table is two wasm parameters, `ptr, len`, and
//! so are `city_term_feed`'s bytes, which need not be UTF-8.
//!
//! # Panels
//!
//! Godot reads sample panels from the folder the manifest was read from. A
//! browser has none, so `city_world_set_fixture_file(handle, name,
//! content)` stores a file's text under its name relative to that folder
//! (`panels/square-notices.json`, exactly as the manifest's refs are
//! written); setting a name again replaces it. Until the first file is set,
//! `panel_json` gives `not-configured`, as Godot does before a folder is
//! set; after it, every lookup rule and error is `Session::panel_json_in`'s
//! (a name never stored reads as absent: `panel-missing`).

mod term;

pub use term::*;

use city_client::Session;
use serde_json::json;
use std::alloc::{Layout, alloc, dealloc, handle_alloc_error};
use std::collections::BTreeMap;
use std::ptr::NonNull;
use std::sync::{Mutex, MutexGuard, PoisonError};

/// The alignment of every allocation the module hands out.
const ALIGN: usize = 8;
/// The bytes before a result block's contents: its length, then padding.
pub const RESULT_HEADER: usize = 8;

/// One world: its session and the fixture files set for it.
struct World {
    session: Session,
    /// The fixture files by name, once the first is set: `None` is Godot's
    /// "no fixture folder set".
    fixtures: Option<BTreeMap<String, String>>,
}

/// Every live world by handle, and the next handle to try.
struct Worlds {
    next: u32,
    live: BTreeMap<u32, World>,
}

static WORLDS: Mutex<Worlds> = Mutex::new(Worlds {
    next: 1,
    live: BTreeMap::new(),
});

/// The fixture folder the session is told panels are read from; the reader
/// strips it again to find a stored file by its name.
const FIXTURE_DIR: &str = "fixtures";

fn worlds() -> MutexGuard<'static, Worlds> {
    // A native test that panicked holding the lock leaves it poisoned; the
    // map itself is still whole (no export panics while changing it).
    WORLDS.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) fn error(code: &str, message: impl Into<String>) -> String {
    json!({"error": {"code": code, "message": message.into()}}).to_string()
}

fn unknown_handle(handle: u32) -> String {
    error("unknown-handle", format!("no world has handle {handle}"))
}

/// Runs `f` on the world `handle` names, or gives `None`.
fn with_world<T>(handle: u32, f: impl FnOnce(&mut World) -> T) -> Option<T> {
    worlds().live.get_mut(&handle).map(f)
}

/// A string result for `handle`: `f`'s, or `unknown-handle`.
fn text(handle: u32, f: impl FnOnce(&mut World) -> String) -> *mut u8 {
    let out = with_world(handle, f).unwrap_or_else(|| unknown_handle(handle));
    result(out.as_bytes())
}

/// Reads an input string, or gives the error JSON for it.
///
/// # Safety
///
/// With a non-zero `len`, `ptr` must point to `len` readable bytes.
unsafe fn input<'a>(name: &str, ptr: *const u8, len: usize) -> Result<&'a str, String> {
    if len == 0 {
        return Ok("");
    }
    if ptr.is_null() {
        return Err(error(
            "bad-input",
            format!("{name}: a null pointer with length {len}"),
        ));
    }
    // SAFETY: the caller promises `len` readable bytes at `ptr`.
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    std::str::from_utf8(bytes).map_err(|e| error("bad-utf8", format!("{name}: {e}")))
}

/// A result block holding `bytes` (see the crate's doc comment).
pub(crate) fn result(bytes: &[u8]) -> *mut u8 {
    let Ok(n) = u32::try_from(bytes.len()) else {
        return result(error("too-large", "the result is over 4 GiB").as_bytes());
    };
    let layout = match Layout::from_size_align(RESULT_HEADER + bytes.len(), ALIGN) {
        Ok(l) => l,
        Err(_) => return result(error("too-large", "the result is too large").as_bytes()),
    };
    // SAFETY: the layout's size is at least RESULT_HEADER, so non-zero.
    let ptr = unsafe { alloc(layout) };
    if ptr.is_null() {
        handle_alloc_error(layout);
    }
    let mut header = [0u8; RESULT_HEADER];
    header[..4].copy_from_slice(&n.to_le_bytes());
    // SAFETY: `ptr` holds RESULT_HEADER + bytes.len() writable bytes.
    unsafe {
        std::ptr::copy_nonoverlapping(header.as_ptr(), ptr, RESULT_HEADER);
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr.add(RESULT_HEADER), bytes.len());
    }
    ptr
}

/// Allocates `len` bytes, aligned to 8, for the caller to write an input
/// into or to keep. Returns null if they cannot be had, and a non-null
/// pointer needing no freeing for `len` 0.
#[unsafe(no_mangle)]
pub extern "C" fn city_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return NonNull::<u64>::dangling().as_ptr().cast();
    }
    match Layout::from_size_align(len, ALIGN) {
        // SAFETY: the layout's size is non-zero.
        Ok(layout) => unsafe { alloc(layout) },
        Err(_) => std::ptr::null_mut(),
    }
}

/// Frees `len` bytes at `ptr`: an input from `city_alloc(len)`, or a result
/// block of `n` bytes with `len` = `n + 8`. Null or `len` 0 frees nothing.
///
/// # Safety
///
/// `ptr` must come from `city_alloc(len)`, or be a result block whose
/// length plus [`RESULT_HEADER`] is `len`, and not be freed already.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn city_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, ALIGN) {
        // SAFETY: the caller promises `ptr` was allocated with this layout.
        unsafe { dealloc(ptr, layout) };
    }
}

/// Makes a new, empty world and returns its handle (never 0).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_new() -> u32 {
    let mut worlds = worlds();
    let mut handle = worlds.next;
    // Fewer than u32::MAX worlds can be live, so a free handle is found.
    while handle == 0 || worlds.live.contains_key(&handle) {
        handle = handle.wrapping_add(1);
    }
    worlds.next = handle.wrapping_add(1);
    worlds.live.insert(
        handle,
        World {
            session: Session::default(),
            fixtures: None,
        },
    );
    handle
}

/// Frees the world `handle`: 1, or 0 if no world has that handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_world_free(handle: u32) -> i32 {
    i32::from(worlds().live.remove(&handle).is_some())
}

/// Loads a world (`CityWorld.load`): `{"ok": bool, ...}`. A negative `seed`
/// or a `crowd` outside `u32` counts as 0, as in Godot.
///
/// # Safety
///
/// Each string's pointer must point to its length's readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn city_world_load(
    handle: u32,
    manifest_ptr: *const u8,
    manifest_len: usize,
    feed_ptr: *const u8,
    feed_len: usize,
    seed: i64,
    crowd: i64,
) -> *mut u8 {
    // SAFETY: passed on from the caller.
    let inputs = unsafe {
        input("manifest", manifest_ptr, manifest_len)
            .and_then(|m| input("feed", feed_ptr, feed_len).map(|f| (m, f)))
    };
    text(handle, |w| match inputs {
        Ok((manifest, feed)) => {
            let seed = u64::try_from(seed).unwrap_or(0);
            let crowd = u32::try_from(crowd).unwrap_or(0);
            w.session.load(manifest, feed, seed, crowd)
        }
        Err(e) => e,
    })
}

/// Advances one tick (`CityWorld.step`): the new tick, or -1 with nothing
/// loaded or an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_world_step(handle: u32) -> i64 {
    with_world(handle, |w| w.session.step()).unwrap_or(-1)
}

/// The current tick (`CityWorld.tick`), or -1 with nothing loaded or an
/// unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_world_tick(handle: u32) -> i64 {
    with_world(handle, |w| w.session.tick()).unwrap_or(-1)
}

/// Allows the operator viewer and placements (`CityWorld.set_operator`):
/// 1, or 0 for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_world_set_operator(handle: u32, on: i32) -> i32 {
    i32::from(with_world(handle, |w| w.session.set_operator(on != 0)).is_some())
}

/// The projection for `viewer` (`CityWorld.project_json`).
///
/// # Safety
///
/// `viewer_ptr` must point to `viewer_len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn city_world_project_json(
    handle: u32,
    viewer_ptr: *const u8,
    viewer_len: usize,
) -> *mut u8 {
    // SAFETY: passed on from the caller.
    let viewer = unsafe { input("viewer", viewer_ptr, viewer_len) };
    text(handle, |w| match viewer {
        Ok(viewer) => w.session.project_json(viewer),
        Err(e) => e,
    })
}

/// The places and the walkable grid (`CityWorld.layout_json`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_layout_json(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.layout_json())
}

/// Stores a fixture file's text under `name`, relative to the folder the
/// manifest was read from (`panels/<name>.json`), for `panel_json` to read;
/// the browser's stand-in for `CityWorld.set_fixture_dir`. `{"ok": true}`.
///
/// # Safety
///
/// Each string's pointer must point to its length's readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn city_world_set_fixture_file(
    handle: u32,
    name_ptr: *const u8,
    name_len: usize,
    content_ptr: *const u8,
    content_len: usize,
) -> *mut u8 {
    // SAFETY: passed on from the caller.
    let inputs = unsafe {
        input("name", name_ptr, name_len)
            .and_then(|n| input("content", content_ptr, content_len).map(|c| (n, c)))
    };
    text(handle, |w| match inputs {
        Ok((name, content)) => {
            w.fixtures
                .get_or_insert_with(BTreeMap::new)
                .insert(name.to_string(), content.to_string());
            json!({"ok": true}).to_string()
        }
        Err(e) => e,
    })
}

/// The panel placement `target` shows (`CityWorld.panel_json`), read from
/// the files `city_world_set_fixture_file` stored: `not-configured` until
/// one is, and otherwise `Session::panel_json_in`'s rules and errors.
///
/// # Safety
///
/// `target_ptr` must point to `target_len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn city_world_panel_json(
    handle: u32,
    target_ptr: *const u8,
    target_len: usize,
) -> *mut u8 {
    // SAFETY: passed on from the caller.
    let target = unsafe { input("target", target_ptr, target_len) };
    text(handle, |w| match target {
        Ok(target) => {
            let files = w.fixtures.as_ref();
            let read = |path: &str| {
                let name = path.strip_prefix(FIXTURE_DIR)?.strip_prefix('/')?;
                files.and_then(|f| f.get(name)).cloned()
            };
            let dir = if files.is_some() { FIXTURE_DIR } else { "" };
            w.session.panel_json_in(target, dir, &read)
        }
        Err(e) => e,
    })
}

/// The built-in catalogue of kinds (`CityWorld.catalogue_json`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_catalogue_json(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.catalogue_json())
}

/// The core's answers for every grid cell (`CityWorld.grid_answers`), as a
/// result block of little-endian `i32`s; empty with no world, no layout or
/// an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_world_grid_answers(handle: u32) -> *mut u8 {
    let answers = with_world(handle, |w| w.session.grid_answers()).unwrap_or_default();
    let bytes: Vec<u8> = answers.iter().flat_map(|a| a.to_le_bytes()).collect();
    result(&bytes)
}

/// Joins as the local player (`CityWorld.join`): `as_` is `registered` or
/// `observer`, `look` is `"OUTFIT,HAIR"`.
///
/// # Safety
///
/// Each string's pointer must point to its length's readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn city_world_join(
    handle: u32,
    as_ptr: *const u8,
    as_len: usize,
    look_ptr: *const u8,
    look_len: usize,
) -> *mut u8 {
    // SAFETY: passed on from the caller.
    let inputs = unsafe {
        input("as", as_ptr, as_len).and_then(|a| input("look", look_ptr, look_len).map(|l| (a, l)))
    };
    text(handle, |w| match inputs {
        Ok((as_, look)) => w.session.join(as_, look),
        Err(e) => e,
    })
}

/// Submits a command for the player's own occupant (`CityWorld.command`).
///
/// # Safety
///
/// `json_ptr` must point to `json_len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn city_world_command(
    handle: u32,
    json_ptr: *const u8,
    json_len: usize,
) -> *mut u8 {
    // SAFETY: passed on from the caller.
    let command = unsafe { input("json", json_ptr, json_len) };
    text(handle, |w| match command {
        Ok(command) => w.session.command(command),
        Err(e) => e,
    })
}

/// Boards the vehicle at the player's platform (`CityWorld.board`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_board(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.board())
}

/// Steps the player off the vehicle (`CityWorld.alight`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_alight(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.alight())
}

/// The player's own events since last taken (`CityWorld.take_player_events`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_take_player_events(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.take_player_events_json())
}

/// Departs the player (`CityWorld.leave`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_leave(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.leave())
}

/// The live commands so far as JSON Lines (`CityWorld.input_log_jsonl`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_input_log_jsonl(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.input_log_jsonl())
}

/// `public`, or the player's own ID once it joins (`CityWorld.viewer`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_viewer(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.viewer())
}

/// Holds every following step to the core's invariants
/// (`CityWorld.set_checking`): 1, or 0 for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_world_set_checking(handle: u32, on: i32) -> i32 {
    i32::from(with_world(handle, |w| w.session.set_checking(on != 0)).is_some())
}

/// Invariant violations found while checking (`CityWorld.violations_json`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_violations_json(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.violations_json())
}

/// Replays the session to this tick (`CityWorld.replay_json`).
#[unsafe(no_mangle)]
pub extern "C" fn city_world_replay_json(handle: u32) -> *mut u8 {
    text(handle, |w| w.session.replay_json())
}
