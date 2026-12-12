//! Feeds the terminal byte streams of `tests/terminal_streams.json` (the
//! sample station's own recording, then one that exercises colour, bold,
//! wide characters, scrolling, resizing and the window title) through the
//! `city_term_*` exports on the host, and prints every cell at each `dump`
//! step: the native side of `tests/smoke.mjs`, which must print the same
//! bytes from the built `.wasm`.
//!
//! `cargo run -q -p city-web --example terminal > terminal.txt`
//!
//! Each dump is a `== label` line, then `size`, `cursor`, `modes`, `title`
//! (a JSON string), `scrollback` and `changed` (the rows changed since the
//! last dump, which this clears), then one `row N` line a row holding the
//! row's runs exactly as `city_term_row_runs` wrote them.

use city_web::*;
use serde_json::Value;
use std::fmt::Write as _;
use std::io::Write as _;

const STREAMS: &str = include_str!("../tests/terminal_streams.json");
/// The one recording the streams feed, by its path relative to `city/`.
const CAST_PATH: &str = "godot/sample_station/terminal.cast";
const CAST: &str = include_str!("../../../godot/sample_station/terminal.cast");

/// A result block's bytes, freeing the block.
fn take(ptr: *mut u8) -> Vec<u8> {
    // SAFETY: a result block is an 8-byte header holding its length (u32,
    // little-endian) and then that many bytes.
    unsafe {
        let mut n = [0u8; 4];
        std::ptr::copy_nonoverlapping(ptr, n.as_mut_ptr(), 4);
        let n = u32::from_le_bytes(n) as usize;
        let bytes = std::slice::from_raw_parts(ptr.add(RESULT_HEADER), n).to_vec();
        city_free(ptr, n + RESULT_HEADER);
        bytes
    }
}

fn ints(ptr: *mut u8) -> Vec<i32> {
    take(ptr)
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| i32::from_le_bytes(*c))
        .collect()
}

fn feed(h: u32, bytes: &[u8]) {
    let ptr = city_alloc(bytes.len());
    assert!(!ptr.is_null(), "allocation failed");
    // SAFETY: city_alloc gave `bytes.len()` writable bytes, freed once below.
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
        assert_eq!(city_term_feed(h, ptr, bytes.len()), 1, "fed");
        city_free(ptr, bytes.len());
    }
}

/// Every output event's text of an asciicast v2 recording, in order.
fn cast_output(cast: &str) -> Vec<String> {
    cast.lines()
        .skip(1)
        .filter(|line| !line.is_empty())
        .map(|line| serde_json::from_str::<Value>(line).expect("a cast event is JSON"))
        .filter(|event| event[1] == "o")
        .map(|event| event[2].as_str().expect("output is text").to_string())
        .collect()
}

fn dump(h: u32, label: &str, out: &mut String) {
    let size = ints(city_term_size(h));
    let cursor = ints(city_term_cursor(h));
    let title = String::from_utf8(take(city_term_title(h))).expect("the title is UTF-8");
    let changed: Vec<String> = ints(city_term_changed_rows(h))
        .iter()
        .map(i32::to_string)
        .collect();
    let _ = writeln!(out, "== {label}");
    let _ = writeln!(out, "size {} {}", size[0], size[1]);
    let _ = writeln!(
        out,
        "cursor {} {} visible {}",
        cursor[0],
        cursor[1],
        city_term_cursor_visible(h)
    );
    let _ = writeln!(
        out,
        "modes alternate {} application {} bracketed {}",
        city_term_alternate_screen(h),
        city_term_application_cursor(h),
        city_term_bracketed_paste(h)
    );
    let _ = writeln!(
        out,
        "title {}",
        serde_json::to_string(&title).expect("a string serialises")
    );
    let _ = writeln!(out, "scrollback {}", city_term_scrollback_offset(h));
    let _ = writeln!(out, "changed {}", changed.join(","));
    for row in 0..size[1] {
        let runs = String::from_utf8(take(city_term_row_runs(h, row))).expect("runs are UTF-8");
        let _ = writeln!(out, "row {row} {runs}");
    }
}

/// The two numbers of a `[cols, rows]` step.
fn pair(value: &Value) -> (i32, i32) {
    let n = |i: usize| {
        value[i]
            .as_i64()
            .and_then(|v| i32::try_from(v).ok())
            .expect("a size is an i32")
    };
    (n(0), n(1))
}

fn main() {
    let streams: Value = serde_json::from_str(STREAMS).expect("the streams are JSON");
    let mut out = String::new();
    let mut h = 0;
    for step in streams["steps"].as_array().expect("steps") {
        let (name, value) = step
            .as_object()
            .and_then(|o| o.iter().next())
            .expect("a step is one call");
        match name.as_str() {
            "stream" => {
                if h != 0 {
                    city_term_free(h);
                }
                h = city_term_new();
                let _ = writeln!(out, "# {}", value.as_str().expect("a stream's name"));
            }
            "setup" => {
                let (cols, rows) = pair(value);
                city_term_setup(h, cols, rows);
            }
            "resize" => {
                let (cols, rows) = pair(value);
                city_term_resize(h, cols, rows);
            }
            "feed" => feed(h, value.as_str().expect("text").as_bytes()),
            "feed_bytes" => {
                let bytes: Vec<u8> = value
                    .as_array()
                    .expect("bytes")
                    .iter()
                    .map(|b| {
                        b.as_u64()
                            .and_then(|b| u8::try_from(b).ok())
                            .expect("a byte")
                    })
                    .collect();
                feed(h, &bytes);
            }
            "feed_cast" => {
                assert_eq!(value, CAST_PATH, "the one recording this example holds");
                for text in cast_output(CAST) {
                    feed(h, text.as_bytes());
                }
            }
            "scrollback" => {
                let lines = value
                    .as_i64()
                    .and_then(|v| i32::try_from(v).ok())
                    .expect("lines");
                city_term_scrollback(h, lines);
            }
            "dump" => dump(h, value.as_str().expect("a label"), &mut out),
            other => panic!("an unknown step: {other}"),
        }
    }
    city_term_free(h);
    std::io::stdout()
        .write_all(out.as_bytes())
        .expect("stdout takes the dump");
}
