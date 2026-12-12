#!/usr/bin/env bash
# Builds the city session for the browser client (crates/city-web) as a
# WebAssembly module and places it at web/wasm/city_web.wasm, where the
# browser client loads it. The module must import nothing from its host (no
# clock, no randomness, no WASI): this fails if it does. Honours
# CARGO_TARGET_DIR.
set -euo pipefail
cd "$(dirname "$0")/.."
target=wasm32-unknown-unknown
if command -v rustup >/dev/null 2>&1 && ! rustup target list --installed | grep -qx "$target"; then
    echo "city: the Rust target $target is not installed; run: rustup target add $target" >&2
    exit 1
fi
cargo build -p city-web --release --target "$target"
built="${CARGO_TARGET_DIR:-target}/$target/release/city_web.wasm"
if [ ! -f "$built" ]; then
    echo "city: $built was not built; is the Rust target $target installed?" >&2
    exit 1
fi
# The import section (id 2) must be absent or empty.
python3 - "$built" <<'EOF'
import sys

def leb(data, at):
    value = shift = 0
    while True:
        byte = data[at]
        at += 1
        value |= (byte & 0x7f) << shift
        shift += 7
        if byte < 0x80:
            return value, at

data = open(sys.argv[1], 'rb').read()
if data[:8] != b'\0asm\1\0\0\0':
    sys.exit(f'city: {sys.argv[1]} is not a WebAssembly 1 module')
at = 8
while at < len(data):
    section = data[at]
    size, at = leb(data, at + 1)
    if section == 2:
        count, _ = leb(data, at)
        if count:
            sys.exit(f'city: the module imports {count} function(s) or value(s) from its host; it must import nothing')
    at += size
EOF
mkdir -p web/wasm
cp "$built" web/wasm/city_web.wasm
echo "city: module built into web/wasm/city_web.wasm ($(wc -c < web/wasm/city_web.wasm | tr -d ' ') bytes, no imports)"
