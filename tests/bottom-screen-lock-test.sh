#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
python3 -B "$ROOT/tests/bottom-screen-lock-test.py"
if command -v node >/dev/null; then
    node --test "$ROOT/tests/bottom-screen-lock-test.cjs"
else
    echo "SKIP: node is not installed"
fi
