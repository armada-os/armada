#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
export ARMADA_DEVICE_DIR="$root/system_files/usr/lib/armada/devices"
export ARMADA_MEM_SLEEP_PATH=/dev/null ARMADA_SLEEP_CONFIG=/dev/null

read_profile() {
    ARMADA_MODEL=$1 bash "$root/system_files/usr/libexec/armada/device-env"
}

original=$(read_profile 'AYN Odin 2 Portal')
variant=$(read_profile 'AYN Odin 2 Portal V2 Display')

(
    eval "$original"
    [[ $ARMADA_DEVICE_ID == ayn-odin-2-portal ]]
    [[ $ARMADA_DEVICE_NAME == 'AYN Odin 2 Portal' ]]
    [[ $ARMADA_PANEL_ORIENTATION == left ]]
    [[ -z $ARMADA_GAMESCOPE_DISPLAY_ID && $ARMADA_HDR_NITS == 780 ]]
)
(
    eval "$variant"
    [[ $ARMADA_GAMESCOPE_DISPLAY_ID == ayn-odin-2-portal-v2-display ]]
    [[ $ARMADA_HDR_NITS == 750 ]]
)
diff -u <(grep -Ev '^ARMADA_(GAMESCOPE_DISPLAY_ID|HDR_NITS)=' <<<"$original") \
        <(grep -Ev '^ARMADA_(GAMESCOPE_DISPLAY_ID|HDR_NITS)=' <<<"$variant")
printf 'Odin 2 Portal display profiles passed\n'
