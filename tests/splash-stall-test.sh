#!/bin/bash
# A stuck or failed start ends on one screen: what to do, then the details.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
LIBEXEC=${ROOT}/packages/armada-splash/system/usr/libexec/armada
work=$(mktemp -d)
trap 'rm -rf "${work}"' EXIT
bin=${work}/bin
mkdir -p "${bin}"

fail() { echo "FAIL: $*" >&2; exit 1; }
expect() { [[ "$1" == "$2" ]] || fail "$3: expected '$2', got '$1'"; }

cat > "${bin}/dmesg" <<'EOF'
#!/bin/bash
/usr/bin/cat "${TEST_DMESG}"
EOF
cat > "${bin}/findmnt" <<'EOF'
#!/bin/bash
echo "${TEST_ROOT}"
EOF
cat > "${bin}/systemctl" <<'EOF'
#!/bin/bash
case "$1" in
    list-jobs) /usr/bin/cat "${TEST_JOBS}" ;;
    list-units) [[ -z "${TEST_FAILED:-}" ]] || printf '%s loaded failed failed A unit\n' ${TEST_FAILED} ;;
    is-system-running)
        [[ -z "${TEST_LATE_SESSION:-}" ]] || touch "${TEST_LATE_SESSION}"
        echo "${TEST_STATE:-starting}" ;;
    is-active) [[ ( -n "${TEST_SESSION:-}" || -e "${TEST_LATE_SESSION:-/nonexistent}" ) && "${!#}" == display-manager.service ]] || exit 3 ;;
esac
EOF
cat > "${bin}/progress" <<'EOF'
#!/bin/bash
printf '%s\n' "$1" > "${ARMADA_SPLASH_STATUS}"
EOF
# The x11 mode clears /dev/fb0; leave the framebuffer of the host alone.
cat > "${bin}/cat" <<'EOF'
#!/bin/bash
[[ "$*" == /dev/zero ]] || exec /usr/bin/cat "$@"
EOF
chmod +x "${bin}"/*

echo 'PRETTY_NAME="Armada 1.2"' > "${work}/os-release"
: > "${work}/healthy.txt"
cat > "${work}/bad-card.txt" <<'EOF'
[   12.1] I/O error, dev mmcblk0, sector 2048 op 0x0:(READ) flags 0x80700 phys_seg 1 prio class 2
[   12.4] BTRFS info (device mmcblk1p3): first mount of filesystem
EOF
export PATH="${bin}:${PATH}" HOME="${work}" TEST_JOBS=${work}/jobs TEST_ROOT='/dev/mmcblk0p3[/root]'
export TEST_DMESG=${work}/healthy.txt BAD_CARD=${work}/bad-card.txt
export ARMADA_SPLASH_OS_RELEASE=${work}/os-release ARMADA_SPLASH_DIAG_HOME=${work} ARMADA_SPLASH_LOW_SPACE_MB=0
export ARMADA_SPLASH_STATUS=${work}/status ARMADA_SPLASH_CEF_PORT=1
export ARMADA_SPLASH_PROGRESS=${bin}/progress ARMADA_SPLASH_DIAGNOSE=${LIBEXEC}/armada-splash-diagnose
: > "${TEST_JOBS}"

advice="Restart the device. If it happens again, hold Select during startup for Desktop Mode."
slow_boot="!Armada is taking too long to start. ${advice}"$'\n \nArmada 1.2'
slow_steam="!Steam is taking too long to start. ${advice}"$'\n \nArmada 1.2\nLast step: Starting Steam'
steam_failed="!Steam failed to start. ${advice}"$'\n \nArmada 1.2\nExit code 3\nfatal: no steam'
bad_card=$'!The SD card has errors. Try another card.\n \nArmada 1.2\nI/O error, dev mmcblk0, sector 2048'

# --- armada-splash-diagnose ---------------------------------------------
diagnose() { "${ARMADA_SPLASH_DIAGNOSE}" "$@"; }

expect "$(diagnose "" "Waiting for x")" "" "no problem and no cause"
expect "$(diagnose "It broke." "one" "" "two")" "!It broke. ${advice}"$'\n \nArmada 1.2\none\ntwo' "a problem without a cause"
expect "$(TEST_DMESG=${BAD_CARD} diagnose "It broke." "one")" "${bad_card}"$'\none' "a cause replaces the problem"
expect "$(TEST_DMESG=${BAD_CARD} TEST_ROOT='/dev/mmcblk1p3[/root]' diagnose "")" "" "errors on another card"
expect "$(TEST_DMESG=${BAD_CARD} TEST_ROOT='/dev/sda20[/root]' diagnose "")" "" "errors on a card the system does not run from"
[[ "$(ARMADA_SPLASH_LOW_SPACE_MB=999999999 diagnose "It broke." "one")" \
    =~ ^'!Storage is almost full. Hold Select during startup for Desktop Mode and delete some files.'$'\n \nArmada 1.2\n'[0-9]+' MB free'$'\none'$ ]] \
    || fail "low space"

# --- armada-splash-stall ------------------------------------------------
past=0 early=999999999
watch() { ARMADA_SPLASH_STALL_SECS=1 timeout 4 "${LIBEXEC}/armada-splash-stall"; }
stuck() {
    echo "Preparing Armada" > "${ARMADA_SPLASH_STATUS}"
    watch && fail "the watcher gave up while the start was stuck"
    cat "${ARMADA_SPLASH_STATUS}"
}

# A unit being stopped is not what the start waits for.
printf '%s\n' "100 armada-splash-early.service stop running" \
    "101 armada-fixups.service start running" > "${TEST_JOBS}"
expect "$(ARMADA_SPLASH_STALL_LIMIT=${early} stuck)" "Preparing Armada" "a slow start says nothing new"
expect "$(ARMADA_SPLASH_STALL_LIMIT=${early} TEST_DMESG=${BAD_CARD} stuck)" \
    "${bad_card}"$'\nWaiting for armada-fixups.service' "a cause is shown without waiting for the limit"
expect "$(ARMADA_SPLASH_STALL_LIMIT=${past} TEST_FAILED="a.service b.service" stuck)" \
    "${slow_boot}"$'\nWaiting for armada-fixups.service\nFailed: a.service b.service' "a stuck start"
: > "${TEST_JOBS}"
expect "$(ARMADA_SPLASH_STALL_LIMIT=${past} stuck)" "${slow_boot}" "a stuck start with nothing to name"

# Once the display manager runs, the session owns the screen.
echo "Preparing Armada" > "${ARMADA_SPLASH_STATUS}"
TEST_SESSION=1 ARMADA_SPLASH_STALL_LIMIT=${past} watch || fail "the watcher kept running behind a session"
expect "$(cat "${ARMADA_SPLASH_STATUS}")" "Preparing Armada" "nothing written once a session runs"

# Nothing left to start and still no session: say so, then stop.
TEST_STATE=degraded TEST_FAILED=sddm.service ARMADA_SPLASH_STALL_LIMIT=${early} watch \
    || fail "the watcher kept running after a boot without a session"
expect "$(cat "${ARMADA_SPLASH_STATUS}")" "${slow_boot}"$'\nFailed: sddm.service' "a boot without a session"

# The session comes up while the watcher is about to report.
echo "Preparing Armada" > "${ARMADA_SPLASH_STATUS}"
TEST_STATE=running TEST_LATE_SESSION=${work}/late ARMADA_SPLASH_STALL_LIMIT=${past} watch \
    || fail "the watcher kept running after a late session"
expect "$(cat "${ARMADA_SPLASH_STATUS}")" "Preparing Armada" "nothing written when the session comes up late"

# --- armada-splash-run --------------------------------------------------
export ARMADA_SPLASH_STUCK_EVERY=1
# Run $1 as Steam.
steam() {
    echo "Preparing Armada" > "${ARMADA_SPLASH_STATUS}"
    ARMADA_SPLASH_MODE="${TEST_MODE:-off}" DISPLAY=:none ARMADA_SPLASH_BIN=/bin/true \
        "${LIBEXEC}/armada-splash-run" bash -c "$1" || true
    cat "${ARMADA_SPLASH_STATUS}"
}

expect "$(ARMADA_SPLASH_STUCK_AFTER=${early} steam 'sleep 4')" "Starting Steam" "a slow Steam start says nothing new"
expect "$(ARMADA_SPLASH_STUCK_AFTER=2 steam 'sleep 4')" "${slow_steam}" "a stuck Steam start"
expect "$(ARMADA_SPLASH_STUCK_AFTER=${early} TEST_DMESG=${BAD_CARD} steam 'sleep 4')" \
    "${bad_card}"$'\nLast step: Starting Steam' "a slow Steam start with a cause"
expect "$(TEST_MODE=x11 ARMADA_SPLASH_STUCK_AFTER=2 steam 'sleep 4')" "Starting Steam" "nothing is written once the splash is gone"
expect "$(LC_ALL=C.UTF-8 steam 'printf "[10:21:45] fatal: \xff\xe4\xb8\x8bno steam\ncrash_1.dmp[29]: error: no host\n"; echo bye; exit 3')" "${steam_failed}" "a failed Steam start"
expect "$(steam 'printf "starting\ncrash_1.dmp[29]: error: no host\n"; exit 3')" \
    "${steam_failed/fatal: no steam/starting}" "a failed Steam start without an error line"
expect "$(TEST_DMESG=${BAD_CARD} steam 'echo "fatal: no steam"; exit 3')" \
    "${bad_card}"$'\nExit code 3\nfatal: no steam' "a failed Steam start with a cause"

# A download in a language the splash cannot show still counts as progress.
expect "$(ARMADA_SPLASH_STUCK_AFTER=3 steam \
    'for i in {1..12}; do printf "[t] Set status message: \xe4\xb8\x8b (%s KB)\n" "$i"; sleep .5; done')" \
    "Starting Steam" "a translated download is not stuck"

# The failure comes down when Steam moves on, even with a line that is not shown.
expect "$(ARMADA_SPLASH_STUCK_AFTER=2 steam \
    'sleep 4; cp "$ARMADA_SPLASH_STATUS" "$HOME/before"; printf "[t] Set status message: \xe4\xb8\x8b (1 KB)\n"; sleep 1.5')" \
    "Starting Steam" "Steam moved on"
expect "$(cat "${work}/before")" "${slow_steam}" "stuck before Steam moved on"

# It also comes down when Steam's interface starts.
export PORT=$((20000 + RANDOM % 10000))
expect "$(ARMADA_SPLASH_CEF_PORT=${PORT} ARMADA_SPLASH_STUCK_AFTER=2 steam \
    'sleep 4; cp "$ARMADA_SPLASH_STATUS" "$HOME/before"; exec timeout 3 python3 -m http.server --bind 127.0.0.1 "$PORT"')" \
    "Starting Steam" "Steam's interface started"
expect "$(cat "${work}/before")" "${slow_steam}" "stuck before Steam's interface started"

echo "splash stall tests passed"
