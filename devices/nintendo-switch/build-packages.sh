#!/bin/bash
# Rebuild the packages Armada tunes for its own CPUs for the Switch's
# Cortex-A57 (ARMv8.0) into rpms/, where the image build installs them in
# place of Armada's. Mesa and gamescope also get the Switch patches in
# packages/<name>/patches/ here; the shared packages/ tree is left as it was,
# so no other device's build sees them. Run on an aarch64 build host:
#   devices/nintendo-switch/build-packages.sh [package...]
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
pkgroot=$(cd -- "${here}/../../packages" && pwd)
export ARMADA_MARCH_OVERRIDE="-march=armv8-a+crc -mtune=cortex-a57"
export ARMADA_TUNE_CPU_OVERRIDE="cortex-a57"

staged=()
unstage() {
    if ((${#staged[@]})); then
        rm -f -- "${staged[@]}"
    fi
    staged=()
}
trap unstage EXIT

pkgs=("$@")
((${#pkgs[@]})) || pkgs=(mesa gamescope gamescope-session gamescope-session-steam mangohud fex)
mkdir -p "${here}/rpms"
for p in "${pkgs[@]}"; do
    echo "=== ${p}"
    for patch in "${here}/packages/${p}/patches/"*.patch; do
        [[ -e "${patch}" ]] || continue
        dest="${pkgroot}/${p}/patches/${patch##*/}"
        [[ -e "${dest}" ]] && { echo "${dest} already exists" >&2; exit 1; }
        cp "${patch}" "${dest}"
        staged+=("${dest}")
    done
    (cd "${pkgroot}" && ./build-local.sh "${p}")
    unstage
    cp "${pkgroot}/${p}"/out/*.rpm "${here}/rpms/"
done
