//! The engine-free client session: load a world, step it, project it for a
//! viewer, and play in it as the local player. Every client drives this one
//! `Session` (the Godot extension `city-godot`, the browser module
//! `city-web`), so they cannot disagree about what a client may see or do.
//! It has no engine, file, network or clock use, and builds for
//! `wasm32-unknown-unknown`.

pub mod session;

pub use session::{OBSERVER_ID, PLAYER_ID, STEPS, Session};
