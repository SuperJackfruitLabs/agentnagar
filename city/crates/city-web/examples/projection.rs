//! Prints the district fixture's public projection after one 600-tick day
//! (seed 7, a crowd of 60), made through the exported functions on the
//! host: the native side of `tests/smoke.mjs`, which must print the same
//! bytes' SHA-256 from the built `.wasm`.
//!
//! `cargo run -q -p city-web --example projection > projection.json`

use city_web::*;
use std::io::Write;

const MANIFEST: &str = include_str!("../../../fixtures/district/manifest.json");
const FEED: &str = include_str!("../../../fixtures/district/feed.jsonl");

/// Copies `s` into module memory: (pointer, length), for `city_free`.
fn put(s: &str) -> (*mut u8, usize) {
    let ptr = city_alloc(s.len());
    assert!(!ptr.is_null(), "allocation failed");
    // SAFETY: city_alloc gave `s.len()` writable bytes.
    unsafe { std::ptr::copy_nonoverlapping(s.as_ptr(), ptr, s.len()) };
    (ptr, s.len())
}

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

fn main() {
    let h = city_world_new();
    let (m, f, v) = (put(MANIFEST), put(FEED), put("public"));
    // SAFETY: each input is a live allocation of its length, freed once below.
    unsafe {
        let loaded = take(city_world_load(h, m.0, m.1, f.0, f.1, 7, 60));
        let loaded: serde_json::Value = serde_json::from_slice(&loaded).expect("load answers JSON");
        assert_eq!(loaded["ok"], true, "the district loads: {loaded}");
        for _ in 0..600 {
            city_world_step(h);
        }
        let projection = take(city_world_project_json(h, v.0, v.1));
        for (ptr, len) in [m, f, v] {
            city_free(ptr, len);
        }
        city_world_free(h);
        std::io::stdout()
            .write_all(&projection)
            .expect("stdout takes the projection");
    }
}
