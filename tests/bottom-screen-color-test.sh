#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
HELPER="$ROOT/system_files/usr/libexec/armada/bottom-screen-color"
SERVICE="$ROOT/system_files/usr/lib/systemd/user/armada-bottom-screen-color.service"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

for model in "Retroid Pocket Duo:0" "AYN Thor:1" "Retroid Pocket Duo Lite Plus:1" "Retroid Pocket 6:1"; do
    status=0
    env ARMADA_MODEL="${model%:*}" ARMADA_DEVICE_DIR="$ROOT/system_files/usr/lib/armada/devices" \
        ARMADA_DEVICE_ENV="$ROOT/system_files/usr/libexec/armada/device-env" \
        "$HELPER" --supported || status=$?
    [[ "$status" == "${model#*:}" ]] || { echo "${model%:*}: --supported returned $status" >&2; exit 1; }
done

mkdir "$tmp/bin"
printf '%s\n' '#!/bin/sh' 'echo ARMADA_SECONDARY_GAMESCOPE_DISPLAY_ID=test-bottom' >"$tmp/device-env"
printf 'DISPLAY=:0\nGAMESCOPE_WAYLAND_DISPLAY=gamescope-0\n' >"$tmp/gamescope-environment"
printf 'DISPLAY=:2\nWAYLAND_DISPLAY=gamescope-secondary\n' >"$tmp/armada-bottom-env"
cat >"$tmp/bin/xprop" <<'XPROP'
#!/usr/bin/env bash
if [[ "$*" == *-spy* ]]; then
    [[ "$2" == :0 ]] || exit 1
    echo 'GAMESCOPE_COLOR_SDR_GAMUT_WIDENESS = 1056964608'
    echo 'GAMESCOPE_DISPLAY_VIRTUAL_WHITE = 1050682510, 1051232957'
    echo 'GAMESCOPE_COLOR_NIGHT_MODE:  not found.'
else
    echo "$*" >>"$LOG"
fi
XPROP
chmod +x "$tmp/device-env" "$tmp/bin/xprop"
env PATH="$tmp/bin:$PATH" LOG="$tmp/log" XDG_RUNTIME_DIR="$tmp" ARMADA_DEVICE_ENV="$tmp/device-env" "$HELPER"
diff -u - "$tmp/log" <<'EXPECTED'
-display :2 -root -f GAMESCOPE_COLOR_SDR_GAMUT_WIDENESS 32c -set GAMESCOPE_COLOR_SDR_GAMUT_WIDENESS 1056964608
-display :2 -root -f GAMESCOPE_DISPLAY_VIRTUAL_WHITE 32c -set GAMESCOPE_DISPLAY_VIRTUAL_WHITE 1050682510,1051232957
-display :2 -root -remove GAMESCOPE_COLOR_NIGHT_MODE
EXPECTED

# A failed write must end the helper at once, not at the next color change.
cat >"$tmp/bin/xprop" <<'XPROP'
#!/usr/bin/env bash
[[ "$*" == *-spy* ]] || exit 1
echo $$ >"$LOG.watcher"
echo "$SPY_LINE"
exec sleep 30
XPROP
for line in 'GAMESCOPE_COLOR_NIGHT_MODE = 0, 1, 2' 'GAMESCOPE_COLOR_NIGHT_MODE:  not found.'; do
    status=0
    env PATH="$tmp/bin:$PATH" LOG="$tmp/log" SPY_LINE="$line" XDG_RUNTIME_DIR="$tmp" ARMADA_DEVICE_ENV="$tmp/device-env" \
        timeout 5 "$HELPER" || status=$?
    [[ "$status" == 1 ]] || { echo "failed write returned $status: $line" >&2; exit 1; }
    if kill -0 "$(<"$tmp/log.watcher")" 2>/dev/null; then
        echo "watcher outlived the helper: $line" >&2
        exit 1
    fi
done

grep -Fxq 'PartOf=armada-bottom-gamescope.service' "$SERVICE"
grep -Fxq 'ExecCondition=/usr/libexec/armada/bottom-screen-color --supported' "$SERVICE"
printf 'bottom-screen color tests passed\n'
