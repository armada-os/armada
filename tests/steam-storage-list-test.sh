#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
grep -q 'restart .*armada-steam-storage-list.service' "$ROOT/system_files/usr/share/gamescope-session-plus/sessions.d/steam"
if command -v node >/dev/null; then
    node --test "$ROOT/tests/steam-storage-list-test.cjs"
else
    echo "SKIP: node is not installed"
fi
