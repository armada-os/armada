#!/bin/bash
# armada-splash-run forwards Steam's start-up progress to the splash.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
RUN=${ROOT}/packages/armada-splash/system/usr/libexec/armada/armada-splash-run
work=$(mktemp -d)
trap 'rm -rf "${work}"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
expect() { [[ "$1" == "$2" ]] || fail "$3: expected '$2', got '$1'"; }

cat > "${work}/progress" <<'EOP'
#!/bin/bash
printf '%s\n' "$1" >> "${TEST_SEEN}"
EOP
chmod +x "${work}/progress"
export TEST_SEEN=${work}/seen

# Steam here prints its arguments, one line a second, then asks for a restart.
shown() {
    : > "${TEST_SEEN}"
    HOME="${work}" ARMADA_SPLASH_MODE=off ARMADA_SPLASH_CEF_PORT=1 \
        ARMADA_SPLASH_PROGRESS="${work}/progress" "${RUN}" \
        bash -c 'for l; do printf "%b\n" "$l"; sleep 1.2; done; exit 42' steam "$@" || true
    paste -sd'|' "${TEST_SEEN}"
}

# Steam ends status lines with a carriage return.
t='[2026-12-31 01:55:34]'
expect "$(shown "$t Set status message: Checking for available updates...\r" \
    "$t Set percent complete: 4\r" \
    "$t Downloading update (15,174 of 355,030 KB)..." \
    "$t Set status message: Downloading update (15,174 of 355,030 KB)...\r" \
    "$t Set status message: Extracting package...\r")" \
    "Starting Steam|Downloading update (15,174 of 355,030 KB)|Extracting package|Restarting Steam" \
    "status message lines"
expect "$(shown "[ 45%] Downloading update (3,205 of 7,013 KB)..." "[----] Verifying installation...")" \
    "Starting Steam|[ 45%] Downloading update (3,205 of 7,013 KB)|Verifying installation|Restarting Steam" \
    "percent lines"

# A translated line is skipped; the last readable one stays.
expect "$(shown "$t Set status message: Extracting package...\r" \
    "$t Set status message: \xe6\xad\xa3\xe5\x9c\xa8\xe5\xae\x89\xe8\xa3\x85...\r")" \
    "Starting Steam|Extracting package|Restarting Steam" \
    "translated lines"

# Every start verifies the installation; that shows only once an update was seen.
v="$t Set status message: Verifica dell'installazione..."
expect "$(shown "$t Set status message: Verifying installation..." "$v" "[ 45%] Verifica dell'installazione...")" \
    "Starting Steam|Restarting Steam" "a start without an update"
expect "$(shown "$t Set status message: Scaricamento (174 di 355 KB)..." "$v")" \
    "Starting Steam|Scaricamento (174 di 355 KB)|Verifica dell'installazione|Restarting Steam" "a translated update"
# The font cannot draw the download line, but it still marks an update.
expect "$(shown "$t Set status message: T\xc3\xa9l\xc3\xa9chargement (174 sur 355 Ko)..." \
    "$t Set status message: Extraction du package ...")" \
    "Starting Steam|Extraction du package|Restarting Steam" "a translated update with accents"

echo "splash run test passed"
