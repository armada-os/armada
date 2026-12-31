#!/usr/bin/bash
set -euo pipefail

# Use the locked dependencies and a separate copy of the RPM build sources.
mkdir -p catalog/examples
cp -r Cargo.toml Cargo.lock src bindings catalog/
cp "$1" catalog/build.rs
cp "$2" catalog/examples/catalog.rs
cd catalog
cat >> Cargo.toml <<'EOF'

[build-dependencies]
syn = { version = "2", features = ["full", "visit", "extra-traits"] }
quote = "1"
EOF
CARGO_PROFILE_DEV_DEBUG=0 cargo run --offline --example catalog
