//! The exported functions, called on the host through the same pointer
//! convention a browser uses, against `city_client::Session` called
//! directly: the module must give exactly what the session gives.

use city_client::Session;
use city_web::*;
use serde_json::Value;

const MANIFEST: &str = include_str!("../../../fixtures/district/manifest.json");
const FEED: &str = include_str!("../../../fixtures/district/feed.jsonl");
const SQUARE_NOTICES: &str = include_str!("../../../fixtures/district/panels/square-notices.json");

/// An input in module memory, freed on drop.
struct Input {
    ptr: *mut u8,
    len: usize,
}

impl Input {
    fn bytes(bytes: &[u8]) -> Self {
        let ptr = city_alloc(bytes.len());
        assert!(!ptr.is_null());
        // SAFETY: city_alloc gave `bytes.len()` writable bytes.
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len()) };
        Input {
            ptr,
            len: bytes.len(),
        }
    }

    fn str(s: &str) -> Self {
        Input::bytes(s.as_bytes())
    }
}

impl Drop for Input {
    fn drop(&mut self) {
        // SAFETY: allocated by city_alloc(self.len) and freed once.
        unsafe { city_free(self.ptr, self.len) };
    }
}

/// A result block's bytes, freeing the block.
fn take(ptr: *mut u8) -> Vec<u8> {
    assert!(!ptr.is_null());
    // SAFETY: a result block starts with an 8-byte header whose first four
    // bytes are its length, little-endian, followed by that many bytes.
    unsafe {
        let mut n = [0u8; 4];
        std::ptr::copy_nonoverlapping(ptr, n.as_mut_ptr(), 4);
        let n = u32::from_le_bytes(n) as usize;
        let bytes = std::slice::from_raw_parts(ptr.add(RESULT_HEADER), n).to_vec();
        city_free(ptr, n + RESULT_HEADER);
        bytes
    }
}

fn take_str(ptr: *mut u8) -> String {
    String::from_utf8(take(ptr)).unwrap()
}

fn error_code(s: &str) -> String {
    let v: Value = serde_json::from_str(s).unwrap();
    v["error"]["code"].as_str().unwrap_or_default().to_string()
}

fn load(handle: u32, manifest: &str, feed: &str, seed: i64, crowd: i64) -> String {
    let (m, f) = (Input::str(manifest), Input::str(feed));
    // SAFETY: both inputs are live allocations of their lengths.
    take_str(unsafe { city_world_load(handle, m.ptr, m.len, f.ptr, f.len, seed, crowd) })
}

fn project(handle: u32, viewer: &str) -> String {
    let v = Input::str(viewer);
    // SAFETY: the input is a live allocation of its length.
    take_str(unsafe { city_world_project_json(handle, v.ptr, v.len) })
}

fn panel(handle: u32, target: &str) -> String {
    let t = Input::str(target);
    // SAFETY: the input is a live allocation of its length.
    take_str(unsafe { city_world_panel_json(handle, t.ptr, t.len) })
}

fn set_fixture_file(handle: u32, name: &str, content: &str) -> String {
    let (n, c) = (Input::str(name), Input::str(content));
    // SAFETY: both inputs are live allocations of their lengths.
    take_str(unsafe { city_world_set_fixture_file(handle, n.ptr, n.len, c.ptr, c.len) })
}

fn grid_answers(handle: u32) -> Vec<i32> {
    take(city_world_grid_answers(handle))
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| i32::from_le_bytes(*c))
        .collect()
}

#[test]
fn the_district_day_is_the_sessions_byte_for_byte() {
    let mut session = Session::default();
    let direct_load = session.load(MANIFEST, FEED, 7, 60);
    for _ in 0..600 {
        session.step();
    }

    let h = city_world_new();
    assert_eq!(load(h, MANIFEST, FEED, 7, 60), direct_load);
    for _ in 0..600 {
        city_world_step(h);
    }
    assert_eq!(city_world_tick(h), session.tick());
    assert_eq!(city_world_tick(h), 600);
    assert_eq!(project(h, "public"), session.project_json("public"));
    assert_eq!(take_str(city_world_layout_json(h)), session.layout_json());
    assert_eq!(
        take_str(city_world_catalogue_json(h)),
        session.catalogue_json()
    );
    let answers = grid_answers(h);
    assert!(!answers.is_empty());
    assert_eq!(answers, session.grid_answers());
    assert_eq!(
        take_str(city_world_input_log_jsonl(h)),
        session.input_log_jsonl()
    );
    assert_eq!(take_str(city_world_replay_json(h)), session.replay_json());
    assert_eq!(city_world_free(h), 1);
}

#[test]
fn playing_through_the_module_is_playing_the_session() {
    let mut session = Session::default();
    session.load(MANIFEST, FEED, 7, 0);
    session.set_checking(true);
    let h = city_world_new();
    load(h, MANIFEST, FEED, 7, 0);
    assert_eq!(city_world_set_checking(h, 1), 1);

    let (a, l) = (Input::str("registered"), Input::str("coat,short"));
    // SAFETY: both inputs are live allocations of their lengths.
    let joined = take_str(unsafe { city_world_join(h, a.ptr, a.len, l.ptr, l.len) });
    assert_eq!(joined, session.join("registered", "coat,short"));
    assert_eq!(take_str(city_world_viewer(h)), session.viewer());
    for _ in 0..30 {
        assert_eq!(city_world_step(h), session.step());
    }
    let bad = Input::str("{not json");
    // SAFETY: the input is a live allocation of its length.
    let answer = take_str(unsafe { city_world_command(h, bad.ptr, bad.len) });
    assert_eq!(answer, session.command("{not json"));
    assert_eq!(error_code(&answer), "bad-command");
    assert_eq!(take_str(city_world_board(h)), session.board());
    assert_eq!(take_str(city_world_alight(h)), session.alight());
    city_world_step(h);
    session.step();
    assert_eq!(
        take_str(city_world_take_player_events(h)),
        session.take_player_events_json()
    );
    assert_eq!(project(h, "person:you"), session.project_json("person:you"));
    assert_eq!(take_str(city_world_leave(h)), session.leave());
    assert_eq!(
        take_str(city_world_violations_json(h)),
        session.violations_json()
    );
    assert_eq!(
        take_str(city_world_violations_json(h)),
        "[]",
        "checking found violations"
    );

    // The operator view needs the flag, as in Godot.
    assert_eq!(
        error_code(&project(h, "operator")),
        "operator-flag-required"
    );
    assert_eq!(city_world_set_operator(h, 1), 1);
    session.set_operator(true);
    assert_eq!(project(h, "operator"), session.project_json("operator"));
    city_world_free(h);
}

#[test]
fn panels_are_read_from_the_stored_fixture_files_as_godot_reads_its_folder() {
    let mut session = Session::default();
    session.load(MANIFEST, FEED, 7, 0);
    let h = city_world_new();
    load(h, MANIFEST, FEED, 7, 0);
    let target = "placement:square-noticeboard";

    // No file stored is Godot's no folder set.
    let none = |_: &str| -> Option<String> { panic!("nothing is read before a folder is set") };
    let before = panel(h, target);
    assert_eq!(before, session.panel_json_in(target, "", &none));
    assert_eq!(error_code(&before), "not-configured");

    assert_eq!(
        set_fixture_file(h, "panels/square-notices.json", SQUARE_NOTICES),
        r#"{"ok":true}"#
    );
    let read = |path: &str| {
        (path == "res://fixtures/district/panels/square-notices.json")
            .then(|| SQUARE_NOTICES.to_string())
    };
    let dir = "res://fixtures/district/";
    let got = panel(h, target);
    assert_eq!(got, session.panel_json_in(target, dir, &read));
    assert!(error_code(&got).is_empty(), "{got}");

    // A file never stored is absent; the other rules are the session's.
    for other in [
        "placement:guild-hall-plaque",
        "placement:nowhere",
        "seat:none",
    ] {
        assert_eq!(panel(h, other), session.panel_json_in(other, dir, &read));
    }
    assert_eq!(
        error_code(&panel(h, "placement:guild-hall-plaque")),
        "panel-missing"
    );

    // Stored content that does not parse is a bad panel, as a bad file is.
    set_fixture_file(h, "panels/square-notices.json", "{");
    let broken = |path: &str| {
        path.ends_with("square-notices.json")
            .then(|| "{".to_string())
    };
    let got = panel(h, target);
    assert_eq!(got, session.panel_json_in(target, dir, &broken));
    assert_eq!(error_code(&got), "bad-panel");
    city_world_free(h);
}

#[test]
fn an_unknown_handle_is_refused_in_the_sessions_error_shape() {
    let h = city_world_new();
    assert_ne!(h, 0);
    assert_eq!(city_world_free(h), 1);
    for gone in [0, h] {
        let answer = take_str(city_world_layout_json(gone));
        let v: Value = serde_json::from_str(&answer).unwrap();
        assert_eq!(v["error"]["code"], "unknown-handle", "{answer}");
        assert!(v["error"]["message"].is_string());
        assert_eq!(
            error_code(&load(gone, MANIFEST, FEED, 7, 0)),
            "unknown-handle"
        );
        assert_eq!(error_code(&project(gone, "public")), "unknown-handle");
        assert_eq!(city_world_step(gone), -1);
        assert_eq!(city_world_tick(gone), -1);
        assert_eq!(city_world_set_operator(gone, 1), 0);
        assert_eq!(city_world_set_checking(gone, 1), 0);
        assert_eq!(city_world_free(gone), 0);
        assert!(grid_answers(gone).is_empty());
    }
}

#[test]
fn bad_utf8_and_null_inputs_are_refused_in_the_sessions_error_shape() {
    let h = city_world_new();
    let bad = Input::bytes(&[b'p', 0xff, 0xfe]);
    // SAFETY: the input is a live allocation of its length.
    let answer = take_str(unsafe { city_world_project_json(h, bad.ptr, bad.len) });
    let v: Value = serde_json::from_str(&answer).unwrap();
    assert_eq!(v["error"]["code"], "bad-utf8", "{answer}");
    assert!(
        v["error"]["message"]
            .as_str()
            .unwrap()
            .starts_with("viewer")
    );

    let feed = Input::str(FEED);
    // SAFETY: both inputs are live allocations of their lengths.
    let answer =
        take_str(unsafe { city_world_load(h, bad.ptr, bad.len, feed.ptr, feed.len, 7, 0) });
    assert_eq!(error_code(&answer), "bad-utf8");
    assert_eq!(city_world_tick(h), -1, "nothing was loaded");

    // SAFETY: a null pointer with a non-zero length is refused unread.
    let answer = take_str(unsafe { city_world_panel_json(h, std::ptr::null(), 4) });
    assert_eq!(error_code(&answer), "bad-input");
    // A null pointer with length 0 is the empty string.
    // SAFETY: nothing is read for length 0.
    let answer = take_str(unsafe { city_world_project_json(h, std::ptr::null(), 0) });
    assert_eq!(answer, Session::default().project_json(""));
    city_world_free(h);
}

#[test]
fn handles_are_distinct_and_worlds_independent() {
    let (a, b) = (city_world_new(), city_world_new());
    assert_ne!(a, b);
    load(a, MANIFEST, FEED, 7, 0);
    city_world_step(a);
    assert_eq!(city_world_tick(a), 1);
    assert_eq!(city_world_tick(b), -1);
    city_world_free(a);
    city_world_free(b);
}

#[test]
fn an_empty_allocation_needs_no_freeing() {
    let p = city_alloc(0);
    assert!(!p.is_null());
    // SAFETY: freeing length 0 frees nothing.
    unsafe { city_free(p, 0) };
}

// ---- The terminal grid ----

use city_client::term::{Grid, to_godot_rgba};

/// Feeds `bytes` to the terminal `h` through module memory.
fn term_feed(h: u32, bytes: &[u8]) -> i32 {
    let input = Input::bytes(bytes);
    // SAFETY: the input is a live allocation of its length.
    unsafe { city_term_feed(h, input.ptr, input.len) }
}

fn term_ints(ptr: *mut u8) -> Vec<i32> {
    take(ptr)
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| i32::from_le_bytes(*c))
        .collect()
}

fn term_runs(h: u32, row: i32) -> Value {
    serde_json::from_str(&take_str(city_term_row_runs(h, row))).unwrap()
}

/// What `TermGrid.row_runs` hands GDScript, as the JSON the module writes.
fn grid_runs(grid: &Grid, row: u16) -> Value {
    let colour = |c| {
        let (r, g, b, a) = to_godot_rgba(c);
        serde_json::json!([r, g, b, a])
    };
    Value::Array(
        grid.row_runs(row)
            .into_iter()
            .map(|run| {
                serde_json::json!({
                    "text": run.text, "col": run.col, "cells": run.cells,
                    "fg": colour(run.fg), "bg": colour(run.bg), "bold": run.bold,
                    "italic": run.italic, "underline": run.underline, "inverse": run.inverse,
                })
            })
            .collect(),
    )
}

/// Bytes like a shell's first output: a coloured prompt, a command, an
/// inverse status line, a wide character, a title and the modes.
const SHELL: &[u8] = "\x1b[32m$ \x1b[0mls\r\n\x1b[1;7m README \x1b[0m 漢😀e\u{301}\r\n\x1b]0;Station Shell\x07\x1b[?1h\x1b[?2004h\x1b[48;2;10;20;30m \x1b[38;5;208mx\x1b[0m"
    .as_bytes();

#[test]
fn the_terminal_through_the_module_is_the_grid() {
    let mut grid = Grid::new(20, 4);
    let h = city_term_new();
    assert_ne!(h, 0);
    assert_eq!(city_term_setup(h, 20, 4), 1);
    assert_eq!(term_ints(city_term_changed_rows(h)), [0, 1, 2, 3]);
    grid.take_changed_rows();

    assert_eq!(term_feed(h, SHELL), 1);
    grid.feed(SHELL);
    let changed: Vec<i32> = grid
        .take_changed_rows()
        .into_iter()
        .map(i32::from)
        .collect();
    assert_eq!(term_ints(city_term_changed_rows(h)), changed);
    assert!(
        term_ints(city_term_changed_rows(h)).is_empty(),
        "cleared on read"
    );
    for row in 0..4 {
        assert_eq!(term_runs(h, row), grid_runs(&grid, row as u16), "row {row}");
    }
    let prompt = &term_runs(h, 0)[0];
    assert_eq!(prompt["text"], "$ ");
    assert_eq!(prompt["fg"], serde_json::json!([0, 205, 0, 255]), "SGR 32");
    assert_eq!(
        prompt["bg"],
        serde_json::json!([0, 0, 0, 0]),
        "the default colour"
    );
    let (col, row) = grid.cursor();
    assert_eq!(
        term_ints(city_term_cursor(h)),
        [i32::from(col), i32::from(row)]
    );
    assert_eq!(term_ints(city_term_size(h)), [20, 4]);
    assert_eq!(take_str(city_term_title(h)), "Station Shell");
    assert_eq!(city_term_application_cursor(h), 1);
    assert_eq!(city_term_bracketed_paste(h), 1);
    assert_eq!(city_term_alternate_screen(h), 0);
    assert_eq!(city_term_cursor_visible(h), 1);

    // Scrolling back, a resize, the alternate screen.
    let lines: Vec<u8> = (0..30)
        .flat_map(|i| format!("line {i}\r\n").into_bytes())
        .collect();
    term_feed(h, &lines);
    grid.feed(&lines);
    assert_eq!(city_term_scrollback(h, 10), 1);
    grid.set_scrollback(10);
    assert_eq!(city_term_scrollback_offset(h), 10);
    assert_eq!(city_term_cursor_visible(h), 0, "hidden while scrolled back");
    assert_eq!(term_runs(h, 0), grid_runs(&grid, 0));
    city_term_scrollback(h, -3);
    grid.set_scrollback(0);
    assert_eq!(city_term_scrollback_offset(h), 0, "a negative offset is 0");
    assert_eq!(city_term_resize(h, 8, 3), 1);
    grid.resize(8, 3);
    assert_eq!(term_ints(city_term_size(h)), [8, 3]);
    for row in 0..3 {
        assert_eq!(term_runs(h, row), grid_runs(&grid, row as u16));
    }
    term_feed(h, b"\x1b[?1049h");
    assert_eq!(city_term_alternate_screen(h), 1);
    term_feed(h, b"\x1b[?25l");
    assert_eq!(city_term_cursor_visible(h), 0, "DECTCEM");
    assert_eq!(city_term_free(h), 1);
}

#[test]
fn bytes_that_are_not_utf8_are_fed_as_they_are() {
    let mut grid = Grid::new(10, 2);
    grid.feed(&[0xff, b'A', 0xc0, b'B']);
    let h = city_term_new();
    city_term_setup(h, 10, 2);
    assert_eq!(
        term_feed(h, &[0xff, b'A', 0xc0, b'B']),
        1,
        "no bad-utf8 here"
    );
    assert_eq!(term_runs(h, 0), grid_runs(&grid, 0));
    city_term_free(h);
}

#[test]
fn rows_out_of_range_have_no_runs_and_sizes_clamp() {
    let h = city_term_new();
    city_term_setup(h, 10, 2);
    term_feed(h, b"hi");
    for row in [2, 999_999, i32::MAX, -1] {
        assert_eq!(term_runs(h, row), serde_json::json!([]), "row {row}");
    }
    assert!(!term_runs(h, 0).as_array().unwrap().is_empty());
    city_term_setup(h, 0, 0);
    term_feed(h, b"more text than a single cell can hold");
    assert_eq!(
        term_ints(city_term_size(h)),
        [1, 2],
        "clamped as Grid::new clamps"
    );
    city_term_resize(h, 70_000, -5);
    assert_eq!(term_ints(city_term_size(h)), [i32::from(u16::MAX), 2]);
    city_term_free(h);
}

#[test]
fn a_terminal_before_setup_answers_as_a_term_grid_without_a_grid() {
    let h = city_term_new();
    assert_eq!(term_feed(h, b"ignored"), 1, "fed nowhere");
    assert_eq!(city_term_resize(h, 10, 10), 1);
    assert_eq!(city_term_scrollback(h, 3), 1);
    assert_eq!(term_ints(city_term_size(h)), [0, 0]);
    assert_eq!(term_ints(city_term_cursor(h)), [0, 0]);
    assert!(term_ints(city_term_changed_rows(h)).is_empty());
    assert_eq!(term_runs(h, 0), serde_json::json!([]));
    assert_eq!(take_str(city_term_title(h)), "");
    assert_eq!(city_term_scrollback_offset(h), 0);
    for flag in [
        city_term_cursor_visible,
        city_term_alternate_screen,
        city_term_application_cursor,
        city_term_bracketed_paste,
    ] {
        assert_eq!(flag(h), 0, "false, as TermGrid says without a grid");
    }
    city_term_free(h);
}

#[test]
fn an_unknown_terminal_handle_is_refused() {
    let h = city_term_new();
    assert_eq!(city_term_free(h), 1);
    for gone in [0, h] {
        assert_eq!(
            error_code(&take_str(city_term_row_runs(gone, 0))),
            "unknown-handle"
        );
        assert_eq!(
            error_code(&take_str(city_term_title(gone))),
            "unknown-handle"
        );
        assert_eq!(city_term_setup(gone, 10, 2), 0);
        assert_eq!(term_feed(gone, b"x"), 0);
        // SAFETY: a null pointer is refused unread.
        assert_eq!(unsafe { city_term_feed(gone, std::ptr::null(), 4) }, 0);
        assert_eq!(city_term_resize(gone, 10, 2), 0);
        assert_eq!(city_term_scrollback(gone, 1), 0);
        assert_eq!(city_term_scrollback_offset(gone), -1);
        assert!(term_ints(city_term_size(gone)).is_empty());
        assert!(term_ints(city_term_cursor(gone)).is_empty());
        assert!(term_ints(city_term_changed_rows(gone)).is_empty());
        for flag in [
            city_term_cursor_visible,
            city_term_alternate_screen,
            city_term_application_cursor,
            city_term_bracketed_paste,
        ] {
            assert_eq!(flag(gone), -1);
        }
        assert_eq!(city_term_free(gone), 0);
    }
}

#[test]
fn a_null_pointer_with_a_length_feeds_nothing() {
    let h = city_term_new();
    city_term_setup(h, 10, 2);
    city_term_changed_rows(h);
    // SAFETY: a null pointer with a non-zero length is refused unread.
    assert_eq!(unsafe { city_term_feed(h, std::ptr::null(), 4) }, -1);
    // SAFETY: nothing is read for length 0.
    assert_eq!(unsafe { city_term_feed(h, std::ptr::null(), 0) }, 1);
    assert!(
        term_ints(city_term_changed_rows(h)).is_empty(),
        "nothing changed"
    );
    city_term_free(h);
}

#[test]
fn terminals_and_worlds_have_handles_of_their_own() {
    let (a, b) = (city_term_new(), city_term_new());
    assert_ne!(a, b);
    city_term_setup(a, 10, 2);
    term_feed(a, b"only a");
    city_term_setup(b, 10, 2);
    assert_eq!(term_runs(b, 0)[0]["text"], "          ", "b is untouched");
    let w = city_world_new();
    city_world_free(w);
    assert_eq!(
        term_ints(city_term_size(a)),
        [10, 2],
        "freeing a world frees no terminal"
    );
    city_term_free(a);
    city_term_free(b);
}
