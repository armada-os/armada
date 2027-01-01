#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
python3 -B "$ROOT/tests/edge-swipes-test.py"
if command -v node >/dev/null; then
    node --test "$ROOT/tests/edge-swipes-test.cjs"
else
    echo "SKIP: node is not installed"
fi
