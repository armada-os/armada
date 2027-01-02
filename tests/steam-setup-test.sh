#!/bin/bash
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SESSION=${ROOT}/system_files/usr/share/gamescope-session-plus/sessions.d/steam
work=$(mktemp -d)
trap 'rm -rf "${work}"' EXIT
export HOME=${work}/home XDG_RUNTIME_DIR=${work}/run
export REBOOT_SENTINEL=${work}/reboot short_session_tracker_file=${work}/tracker
marker=${XDG_RUNTIME_DIR}/steamos-oobe-image
registry=${HOME}/.steam/registry.vdf
users=${HOME}/.local/share/Steam/config/loginusers.vdf
client=${HOME}/.local/share/Steam/steamrtarm64/steamui.so
mkdir -p "${XDG_RUNTIME_DIR}" "${client%/*}"
printf 'x\0CompletedOOBEStage1\0x' >"${client}"
block=$(sed -n '/^STEAM_SETUP_MARKER=/,/^# Show VRR controls/p' "${SESSION}")
[[ "${block}" == *"# Show VRR controls in Steam" ]]

fail() { echo "FAIL: $*" >&2; exit 1; }
state() { [[ -e "$1" ]] && echo yes || echo no; }

# NAME, setup expected, what Steam does before asking for a reboot, reboot expected
session() {
    touch "${REBOOT_SENTINEL}" "${short_session_tracker_file}"
    local got
    got=$(bash -c "${block}"'
        [[ -e "$marker" ]] && echo yes || echo no
        eval "$1"
        post_client_shutdown' _ "$3")
    [[ "${got}" = "$2" ]] || fail "$1: setup ${got}, expected $2"
    got=$(state "${REBOOT_SENTINEL}")
    [[ "${got}" = "$4" ]] || fail "$1: reboot ${got}, expected $4"
    got=$(state "${short_session_tracker_file}")
    [[ "${got}" = "$4" ]] || fail "$1: short session record ${got}, expected $4"
}
record() { mkdir -p "${registry%/*}"; printf '"language"\t\t"english"\n%b' "$1" >"${registry}"; }
export -f record
export registry marker

session "restart before Steam wrote anything" yes : yes
session "restart partway through setup" yes 'record ""' yes
record '"CompletedOOBEStage1"\t\t"0"\n"CompletedOOBE"\t\t"1"\n'
session "setup recorded as not finished" yes : yes
session "setup finishes" yes 'record "\"CompletedOOBEStage1\"\t\t\"1\"\n"' no
session "restart from sign-in" no : yes

rm "${registry}"
mkdir -p "${users%/*}"
printf '"users"\n{\n}\n' >"${users}"
session "no saved user" yes : yes
printf '"AccountName"\t\t"someone"\n' >"${users}"
session "saved user" no : yes

rm "${users}"
session "signed out before setup finished" yes : yes
printf 'x\0CompletedOOBEStage2\0x' >"${client}"
session "client without the setup name" no : yes
rm "${client}"
session "client moved" no : yes

[[ "/run/user/1000/${marker##*/}" = "$(readlink "${ROOT}/system_files/etc/steamos-oobe-image")" ]] || fail "marker link"
echo "steam-setup-test: ok"
