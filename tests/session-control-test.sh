#!/usr/bin/env bash
# The per-boot autologin reset keeps Steam's "Switch to Desktop Mode on startup",
# and choosing the desktop applies to one session.
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
CONTROL="$ROOT/system_files/usr/libexec/armada/session-control"
UNIT="$ROOT/system_files/usr/lib/systemd/system/armada-session-default.service"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

mkdir "$tmp/bin" "$tmp/sddm"
printf '#!/usr/bin/env bash\necho "$*" >>"%s"\n' "$tmp/calls" >"$tmp/bin/systemctl"
chmod 0755 "$tmp/bin/systemctl"
state="$tmp/state.toml"
conf="$tmp/sddm/zz-holo-autologin.conf"

control() {
    PATH="$tmp/bin:$PATH" \
        ARMADA_STEAMOS_MANAGER_STATE="$state" \
        ARMADA_SDDM_CONF_DIR="$tmp/sddm" \
        ARMADA_PLASMA_SESSION_LIB="$ROOT/system_files/usr/lib/armada/plasma-session-lib" \
        bash "$CONTROL" "$1"
}

boot_session() {
    control default-boot
    sed -n 's/^Session=//p' "$conf"
}

expect() {
    local got
    got="$(boot_session)"
    [[ "$got" == "$1" ]] || { printf '%s: expected %s, got %s\n' "$2" "$1" "$got" >&2; exit 1; }
}

expect gamescope-session-steam.desktop "no steamos-manager state"
printf '[session_manager]\ndefault_login_mode = "Game"\ndesktop_session = "armada-plasma.desktop"\n' >"$state"
expect gamescope-session-steam.desktop "game login mode"
printf '[session_manager]\ndefault_login_mode = "Desktop"\ndesktop_session = "armada-plasma.desktop"\n' >"$state"
expect armada-plasma.desktop "desktop login mode"
printf '[session_manager]\ndefault_login_mode = "Desktop"\ndesktop_session = "armada-plasma-mobile.desktop"\n' >"$state"
expect armada-plasma-mobile.desktop "desktop login mode, mobile shell"

: >"$tmp/sddm/zz-steamos-autologin.conf"
boot_session >/dev/null
[[ ! -e "$tmp/sddm/zz-steamos-autologin.conf" ]] || { echo "legacy autologin config kept" >&2; exit 1; }

# Choosing the desktop once must not change what later sessions start.
printf '[session_manager]\ndefault_login_mode = "Game"\ndesktop_session = "armada-plasma.desktop"\n' >"$state"
next="$tmp/sddm/zzt-holo-temp-login.conf"
for command in temporary-desktop switch-desktop; do
    expect gamescope-session-steam.desktop "boot before $command"
    : >"$tmp/sddm/zzt-steamos-temp-login.conf"
    : >"$tmp/calls"
    control "$command"
    restarts=$(grep -c 'restart sddm.service' "$tmp/calls" || true)
    [[ "$command $restarts" == "temporary-desktop 0" || "$command $restarts" == "switch-desktop 1" ]] || { echo "$command: $restarts sddm restarts" >&2; exit 1; }
    [[ "$(sed -n 's/^Session=//p' "$next")" == armada-plasma.desktop ]] || { echo "$command: desktop not next" >&2; exit 1; }
    [[ "$(sed -n 's/^Session=//p' "$conf")" == gamescope-session-steam.desktop ]] || { echo "$command: default changed" >&2; exit 1; }
    # SDDM lets the last name win, so this file must be the only one of its kind.
    [[ "$(LC_ALL=C ls "$tmp/sddm")" == $'zz-holo-autologin.conf\nzzt-holo-temp-login.conf' ]] || { echo "$command: stale config kept" >&2; exit 1; }
done
expect gamescope-session-steam.desktop "boot after an unused choice"
[[ ! -e "$next" ]] || { echo "unused choice kept across boots" >&2; exit 1; }

grep -qx 'ExecStart=/usr/libexec/armada/session-control default-boot' "$UNIT"
echo "session-control tests passed"
