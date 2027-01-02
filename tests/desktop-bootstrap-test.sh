#!/usr/bin/env bash

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
BOOTSTRAP="$ROOT/system_files/usr/libexec/armada/desktop-bootstrap"
LIB="$ROOT/system_files/usr/lib/armada/desktop-bootstrap-lib"
SESSION_LIB="$ROOT/system_files/usr/lib/armada/plasma-session-lib"
TEST_ROOT="$(mktemp -d)"
trap 'rm -rf "$TEST_ROOT"' EXIT

assert_eq() {
    local actual="$1" expected="$2" label="$3"

    if [[ "$actual" != "$expected" ]]; then
        printf '%s: expected %q, got %q\n' "$label" "$expected" "$actual" >&2
        exit 1
    fi
}

assert_file() {
    local path="$1" expected="$2"

    assert_eq "$(<"$path")" "$expected" "$path"
}

set_pocket_ds() {
    ARMADA_DEVICE_ID=ayaneo-pocket-ds
    display_connector=DSI-1
    panel_orientation=left
    ARMADA_SECONDARY_CONNECTOR=DSI-2
    ARMADA_PRIMARY_TOUCHSCREEN='generic ft5x06 (44)'
    ARMADA_SECONDARY_TOUCHSCREEN='bottom_touchscreen'
}

# shellcheck source=/dev/null
source "$SESSION_LIB"
# shellcheck source=/dev/null
source "$LIB"

export ARMADA_DRM_PATH="$TEST_ROOT/drm"
mkdir -p "$ARMADA_DRM_PATH"/card1-{DSI-1,DSI-2,DSI-3,HDMI-A-1}
printf '1080x1920\n1080x1920\n' >"$ARMADA_DRM_PATH/card1-DSI-1/modes"
echo 1280x960 >"$ARMADA_DRM_PATH/card1-DSI-2/modes"
echo 1440x2560 >"$ARMADA_DRM_PATH/card1-DSI-3/modes"
echo 640x480 >"$ARMADA_DRM_PATH/card1-HDMI-A-1/modes"
assert_eq "$(armada_plasma_scale DSI-1)" 1.5 '1080p scale'
assert_eq "$(armada_plasma_scale DSI-2)" 1.33 '960p scale'
assert_eq "$(armada_plasma_scale DSI-3)" 2 '1440p scale'
assert_eq "$(armada_plasma_scale HDMI-A-1)" 1 'smallest scale'
assert_eq "$(armada_plasma_scale '')" 1.5 'unknown panel scale'

fresh="$TEST_ROOT/fresh"
mkdir -p "$fresh"
set_pocket_ds
armada_desktop_bootstrap_state "$fresh"
assert_eq "$rotation_complete" 0 'fresh rotation'
assert_eq "$scale_complete" 0 'fresh scale'
assert_eq "$dual_complete" 0 'fresh dual layout'
assert_eq "$rotation_signature" 'v1|ayaneo-pocket-ds|DSI-1|left' 'rotation signature'
assert_eq "$scale_signature" 'v1|ayaneo-pocket-ds|DSI-1|1.5|1.33' 'scale signature'
assert_eq "$dual_signature" 'v1|ayaneo-pocket-ds|DSI-1|DSI-2|generic ft5x06 (44)|bottom_touchscreen|left|1.5|1.33' 'dual signature'

armada_write_marker "$rotation_done" "$rotation_signature"
armada_write_marker "$scale_done" "$scale_signature"
armada_write_marker "$dual_done" "$dual_signature"
armada_desktop_bootstrap_state "$fresh"
assert_eq "$rotation_complete" 1 'current rotation'
assert_eq "$scale_complete" 1 'current scale'
assert_eq "$dual_complete" 1 'current dual layout'

ARMADA_DEVICE_ID=ayn-odin-2
armada_desktop_bootstrap_state "$fresh"
assert_eq "$rotation_complete" 0 'device change rotation'
assert_eq "$scale_complete" 0 'device change scale'
assert_eq "$dual_complete" 0 'device change dual layout'

set_pocket_ds
panel_orientation=right
armada_desktop_bootstrap_state "$fresh"
assert_eq "$rotation_complete" 0 'orientation change rotation'
assert_eq "$scale_complete" 1 'orientation change scale'
assert_eq "$dual_complete" 0 'orientation change dual layout'

(
    eval "$(ARMADA_MODEL='AYANEO Pocket S Mini' ARMADA_DEVICE_DIR="$ROOT/system_files/usr/lib/armada/devices" \
        "$ROOT/system_files/usr/libexec/armada/device-env")"
    display_connector=$ARMADA_PRIMARY_CONNECTOR
    panel_orientation=$ARMADA_PANEL_ORIENTATION
    armada_desktop_bootstrap_state "$fresh"
    assert_eq "$rotation_signature" 'v1|ayaneo-pocket-s-mini|DSI-1|inverted' 'Pocket S Mini desktop rotation'
)

old_marker="$TEST_ROOT/old-marker"
mkdir -p "$old_marker"
printf 'v1|ayaneo-pocket-ds|DSI-1|1.5\n' >"$old_marker/desktop-scale.done"
touch "$old_marker/desktop-dual-screen.done"
set_pocket_ds
armada_desktop_bootstrap_state "$old_marker"
assert_eq "$scale_complete" 0 'marker without a second scale'
assert_eq "$dual_complete" 0 'empty dual marker'
ARMADA_SECONDARY_CONNECTOR=
armada_desktop_bootstrap_state "$old_marker"
assert_eq "$scale_complete" 1 'unchanged single-screen scale'

write_error="$TEST_ROOT/write-error"
if armada_write_marker /proc/armada-desktop-marker-test value 2>"$write_error"; then
    echo 'marker write unexpectedly succeeded' >&2
    exit 1
fi
[[ ! -s "$write_error" ]]

stub_bin="$TEST_ROOT/bin"
mkdir -p "$stub_bin"
printf '%s\n' '#!/usr/bin/env bash' 'exit 0' > "$stub_bin/dbus-update-activation-environment"
printf '%s\n' '#!/usr/bin/env bash' 'exit 0' > "$stub_bin/device-env"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf '\''%s\n'\'' "$*" >> "$KSCREEN_LOG"' \
    'if [[ "$*" == *".rotation."* && "${KSCREEN_FAIL_ROTATION:-0}" == 1 ]]; then exit 1; fi' \
    'exit 0' > "$stub_bin/kscreen-doctor"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf '\''setup\n'\'' >> "$SETUP_LOG"' \
    'exit "${SETUP_FAIL:-0}"' > "$stub_bin/setup-dual-screen"
chmod +x "$stub_bin"/*

run_bootstrap() {
    local config_dir="$1"

    env \
        XDG_SESSION_TYPE=wayland \
        XDG_CONFIG_HOME="$config_dir" \
        HOME="$TEST_ROOT/home" \
        PATH="$stub_bin:/usr/bin:/bin" \
        ARMADA_DEVICE_ENV="$stub_bin/device-env" \
        ARMADA_SETUP_DUAL_SCREEN="$stub_bin/setup-dual-screen" \
        ARMADA_DEVICE_ID=test-dual \
        ARMADA_PRIMARY_CONNECTOR=DSI-1 \
        ARMADA_PANEL_ORIENTATION=left \
        ARMADA_SECONDARY_CONNECTOR=DSI-2 \
        ARMADA_PRIMARY_TOUCHSCREEN= \
        ARMADA_SECONDARY_TOUCHSCREEN= \
        KSCREEN_LOG="$KSCREEN_LOG" \
        SETUP_LOG="$SETUP_LOG" \
        KSCREEN_FAIL_ROTATION="${KSCREEN_FAIL_ROTATION:-0}" \
        "$BOOTSTRAP"
}

e2e_config="$TEST_ROOT/e2e"
e2e_state="$e2e_config/armada"
KSCREEN_LOG="$TEST_ROOT/kscreen.log"
SETUP_LOG="$TEST_ROOT/setup.log"
: > "$KSCREEN_LOG"
: > "$SETUP_LOG"
KSCREEN_FAIL_ROTATION=1 run_bootstrap "$e2e_config"
[[ ! -e "$e2e_state/desktop-rotation.done" ]]
[[ -e "$e2e_state/desktop-scale.done" ]]
[[ ! -e "$e2e_state/desktop-dual-screen.done" ]]
[[ ! -s "$SETUP_LOG" ]]

KSCREEN_FAIL_ROTATION=0 run_bootstrap "$e2e_config"
assert_file "$e2e_state/desktop-rotation.done" 'v1|test-dual|DSI-1|left'
assert_file "$e2e_state/desktop-scale.done" 'v1|test-dual|DSI-1|1.5|1.33'
assert_file "$e2e_state/desktop-dual-screen.done" 'v1|test-dual|DSI-1|DSI-2|||left|1.5|1.33'
assert_eq "$(wc -l < "$SETUP_LOG")" 1 'dual setup count'
grep -Fxq 'output.DSI-1.scale.1.5 output.DSI-2.scale.1.33' "$KSCREEN_LOG"
kscreen_calls="$(wc -l < "$KSCREEN_LOG")"
run_bootstrap "$e2e_config"
assert_eq "$(wc -l < "$SETUP_LOG")" 1 'dual setup rerun count'
assert_eq "$(wc -l < "$KSCREEN_LOG")" "$kscreen_calls" 'kscreen no-op rerun'

bash -n "$BOOTSTRAP" "$LIB"

printf 'Desktop bootstrap integration tests passed\n'
