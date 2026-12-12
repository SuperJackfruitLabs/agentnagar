//! The station computer's terminal grid (`city_client::term::Grid`) as
//! plain exported functions: each `city_term_*` export is the Godot
//! `TermGrid` method of the same name in `city-godot`, with the same
//! semantics, under the crate's memory and error conventions.
//!
//! A terminal is made with `city_term_new` and has no grid until
//! `city_term_setup`, as a fresh `TermGrid` has none: until then every
//! export answers what `TermGrid` answers without a grid (nothing fed, a
//! size and cursor of zero, no rows, no runs, false, an empty title, an
//! offset of 0).
//!
//! Godot hands back `Vector2i`s, `PackedInt32Array`s, an `Array` of
//! `Dictionary`s and `Color`s. Here a `Vector2i` or a `PackedInt32Array` is
//! a result block of little-endian `i32`s, the runs are a JSON array, and a
//! colour is `[r, g, b, a]`, each 0 to 255, as `Color.from_rgba8` takes
//! them: the default colour is `[0, 0, 0, 0]`. Booleans out are `i32`, 1
//! or 0, and -1 for an unknown handle.

use crate::{error, result};
use city_client::term::{Grid, to_godot_rgba};
use serde_json::json;
use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

/// Every live terminal by handle (its grid once set up), and the next
/// handle to try.
struct Terms {
    next: u32,
    live: BTreeMap<u32, Option<Grid>>,
}

static TERMS: Mutex<Terms> = Mutex::new(Terms {
    next: 1,
    live: BTreeMap::new(),
});

fn terms() -> MutexGuard<'static, Terms> {
    // As with the worlds: a native test that panicked holding the lock
    // leaves it poisoned, but no export panics while changing the map.
    TERMS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Runs `f` on the terminal `handle` names (its grid, if set up), or gives
/// `None` for an unknown handle.
fn with_term<T>(handle: u32, f: impl FnOnce(&mut Option<Grid>) -> T) -> Option<T> {
    terms().live.get_mut(&handle).map(f)
}

fn unknown_handle(handle: u32) -> String {
    error("unknown-handle", format!("no terminal has handle {handle}"))
}

/// A result block of little-endian `i32`s.
fn ints(values: &[i32]) -> *mut u8 {
    let bytes: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
    result(&bytes)
}

/// 1 or 0 for a boolean of the terminal `handle`, false without a grid,
/// and -1 for an unknown handle.
fn flag(handle: u32, f: impl FnOnce(&Grid) -> bool) -> i32 {
    with_term(handle, |grid| i32::from(grid.as_ref().is_some_and(f))).unwrap_or(-1)
}

/// Makes a new terminal, with no grid until `city_term_setup`, and returns
/// its handle (never 0).
#[unsafe(no_mangle)]
pub extern "C" fn city_term_new() -> u32 {
    let mut terms = terms();
    let mut handle = terms.next;
    // Fewer than u32::MAX terminals can be live, so a free handle is found.
    while handle == 0 || terms.live.contains_key(&handle) {
        handle = handle.wrapping_add(1);
    }
    terms.next = handle.wrapping_add(1);
    terms.live.insert(handle, None);
    handle
}

/// Frees the terminal `handle`: 1, or 0 if no terminal has that handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_free(handle: u32) -> i32 {
    i32::from(terms().live.remove(&handle).is_some())
}

/// Starts a fresh grid of `cols` by `rows`, discarding any prior content
/// (`TermGrid.setup`); sizes are clamped as `Grid::new` clamps them. 1, or
/// 0 for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_setup(handle: u32, cols: i32, rows: i32) -> i32 {
    i32::from(with_term(handle, |grid| *grid = Some(Grid::new(cols, rows))).is_some())
}

/// Feeds terminal output, raw bytes and not necessarily UTF-8, to the grid
/// (`TermGrid.feed`); nothing happens before `city_term_setup`. 1, 0 for an
/// unknown handle, or -1 for a null pointer with a non-zero length, which
/// feeds nothing.
///
/// # Safety
///
/// With a non-zero `len`, `ptr` must point to `len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn city_term_feed(handle: u32, ptr: *const u8, len: usize) -> i32 {
    let bytes: &[u8] = if len == 0 {
        &[]
    } else if ptr.is_null() {
        return if terms().live.contains_key(&handle) {
            -1
        } else {
            0
        };
    } else {
        // SAFETY: the caller promises `len` readable bytes at `ptr`.
        unsafe { std::slice::from_raw_parts(ptr, len) }
    };
    i32::from(
        with_term(handle, |grid| {
            if let Some(grid) = grid {
                grid.feed(bytes);
            }
        })
        .is_some(),
    )
}

/// Resizes the grid in place, keeping its content (`TermGrid.resize`);
/// clamped as `city_term_setup` is, and nothing before it. 1, or 0 for an
/// unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_resize(handle: u32, cols: i32, rows: i32) -> i32 {
    i32::from(
        with_term(handle, |grid| {
            if let Some(grid) = grid {
                grid.resize(cols, rows);
            }
        })
        .is_some(),
    )
}

/// The grid's size (`TermGrid.size`): two `i32`s, columns then rows; `0, 0`
/// before setup, and an empty array for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_size(handle: u32) -> *mut u8 {
    let size = with_term(handle, |grid| {
        grid.as_ref().map_or(vec![0, 0], |g| {
            let (cols, rows) = g.size();
            vec![i32::from(cols), i32::from(rows)]
        })
    });
    ints(&size.unwrap_or_default())
}

/// The rows changed since the last call, which this clears
/// (`TermGrid.changed_rows`): `i32`s, ascending; empty before setup or for
/// an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_changed_rows(handle: u32) -> *mut u8 {
    let rows = with_term(handle, |grid| {
        grid.as_mut().map_or_else(Vec::new, |g| {
            g.take_changed_rows()
                .into_iter()
                .map(i32::from)
                .collect::<Vec<i32>>()
        })
    });
    ints(&rows.unwrap_or_default())
}

/// Runs of equal style across `row` (`TermGrid.row_runs`), as a JSON array
/// of `{"text", "col", "cells", "fg", "bg", "bold", "italic", "underline",
/// "inverse"}`, colours as `[r, g, b, a]` (0 to 255; the default colour is
/// `[0, 0, 0, 0]`). `[]` before setup and for a negative row or one at or
/// beyond the grid's own row count; `unknown-handle` for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_row_runs(handle: u32, row: i32) -> *mut u8 {
    let runs = with_term(handle, |grid| {
        let Some(grid) = grid else {
            return "[]".to_string();
        };
        let Ok(row) = u16::try_from(row) else {
            return "[]".to_string(); // negative, or past what a row index can be
        };
        if row >= grid.size().1 {
            return "[]".to_string();
        }
        let runs: Vec<serde_json::Value> = grid
            .row_runs(row)
            .into_iter()
            .map(|run| {
                let (fr, fg, fb, fa) = to_godot_rgba(run.fg);
                let (br, bg, bb, ba) = to_godot_rgba(run.bg);
                json!({
                    "text": run.text,
                    "col": run.col,
                    "cells": run.cells,
                    "fg": [fr, fg, fb, fa],
                    "bg": [br, bg, bb, ba],
                    "bold": run.bold,
                    "italic": run.italic,
                    "underline": run.underline,
                    "inverse": run.inverse,
                })
            })
            .collect();
        serde_json::Value::Array(runs).to_string()
    });
    result(runs.unwrap_or_else(|| unknown_handle(handle)).as_bytes())
}

/// The cursor's position (`TermGrid.cursor`): two `i32`s, column then row;
/// `0, 0` before setup, and an empty array for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_cursor(handle: u32) -> *mut u8 {
    let at = with_term(handle, |grid| {
        grid.as_ref().map_or(vec![0, 0], |g| {
            let (col, row) = g.cursor();
            vec![i32::from(col), i32::from(row)]
        })
    });
    ints(&at.unwrap_or_default())
}

/// Whether the cursor is drawn at all (`TermGrid.cursor_visible`): hidden
/// by DECTCEM or while scrolled back. 1 or 0; -1 for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_cursor_visible(handle: u32) -> i32 {
    flag(handle, Grid::cursor_visible)
}

/// Whether the alternate screen is active (`TermGrid.alternate_screen`).
/// 1 or 0; -1 for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_alternate_screen(handle: u32) -> i32 {
    flag(handle, Grid::alternate_screen)
}

/// Whether arrow keys are sent as application (`SS3`) sequences
/// (`TermGrid.application_cursor`, DECCKM). 1 or 0; -1 for an unknown
/// handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_application_cursor(handle: u32) -> i32 {
    flag(handle, Grid::application_cursor)
}

/// Whether pasted text is wrapped in bracketed-paste markers
/// (`TermGrid.bracketed_paste`). 1 or 0; -1 for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_bracketed_paste(handle: u32) -> i32 {
    flag(handle, Grid::bracketed_paste)
}

/// The window title an OSC sequence set (`TermGrid.title`), as a plain
/// string (not JSON); empty before setup, and `unknown-handle`'s error JSON
/// for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_title(handle: u32) -> *mut u8 {
    let title = with_term(handle, |grid| {
        grid.as_ref()
            .map_or_else(String::new, |g| g.title().to_string())
    });
    result(title.unwrap_or_else(|| unknown_handle(handle)).as_bytes())
}

/// Sets the scrollback view offset, `0` being the live screen
/// (`TermGrid.scrollback`); a negative offset counts as 0. 1, or 0 for an
/// unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_scrollback(handle: u32, lines: i32) -> i32 {
    i32::from(
        with_term(handle, |grid| {
            if let Some(grid) = grid {
                grid.set_scrollback(usize::try_from(lines).unwrap_or(0));
            }
        })
        .is_some(),
    )
}

/// How far back the view is, in lines (`TermGrid.scrollback_offset`): `0`
/// is the live screen and before setup; -1 for an unknown handle.
#[unsafe(no_mangle)]
pub extern "C" fn city_term_scrollback_offset(handle: u32) -> i32 {
    with_term(handle, |grid| {
        grid.as_ref()
            .map_or(0, |g| i32::try_from(g.scrollback()).unwrap_or(i32::MAX))
    })
    .unwrap_or(-1)
}
