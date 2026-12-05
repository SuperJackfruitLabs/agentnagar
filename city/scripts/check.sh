#!/usr/bin/env bash
# Every check the city workspace must pass: formatting, lints, tests, the
# WebAssembly builds of the pure core and the browser module (built, checked
# to import nothing, and run in Node against the native session's
# projection and terminal cells), the release-only scale gate, the
# district fixture against its generator, the third-party notices (the
# packages' and the web build's) against Cargo.lock, the web lock file and
# the bundled fonts, the style kits' tests, the web client's type-check,
# unit tests and build, the
# packaging and bench scripts' logic and, when Godot is installed, the client's headless tests against
# a freshly built extension and the frame-rate benchmark.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo build -p city-core -p city-web --target wasm32-unknown-unknown
scripts/build-web.sh
projection="$(mktemp)"
terminal="$(mktemp)"
trap 'rm -f "$projection" "$terminal"' EXIT
cargo run -q -p city-web --example projection > "$projection"
cargo run -q -p city-web --example terminal > "$terminal"
node crates/city-web/tests/smoke.mjs web/wasm/city_web.wasm "$projection" "$terminal"
cargo test --release -p city-core -- --ignored scale_district
python3 fixtures/district/generate.py --check
python3 scripts/third_party_notices.py --check
python3 scripts/third_party_notices.py --web --check
for t in tools/styles/*/test_*.py; do
    python3 -m unittest "$t"
done
# The web client: its module is built above (scripts/build-web.sh).
(
    cd web
    npm ci
    npm run typecheck
    npm test -- --silent=passed-only
    npm run build
)
scripts/test_package.sh
scripts/test_bench.sh
if command -v godot >/dev/null 2>&1; then
    scripts/build-godot.sh
    godot --headless --path godot --import --quit >/dev/null 2>&1 || true
    godot --headless --path godot --script res://tests/run_all.gd
    scripts/bench.sh
else
    echo "city: godot not found; skipping the client tests"
fi
echo "city: all checks passed"
