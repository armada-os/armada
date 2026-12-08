#!/bin/bash
# Turn make-disk.sh's output into installable release files:
#   l4t.00, l4t.01, ...          the root filesystem in parts for hekate's
#                                "Flash Linux" (switchroot/install/ on FAT32)
#   armada-switch-sd-files.zip   the FAT32 boot files (bootloader/, switchroot/)
#   SHA256SUMS
# Parts are 2044 MiB: a multiple of 4 MiB, which hekate requires of every part
# but the last, and under the 2 GiB per-file limit of GitHub releases.
#   make-release.sh [make-disk output dir] [release dir]
set -euo pipefail
in=${1:-/var/tmp/armada-out}
rel=${2:-${in}/release}
part_mib=${PART_MIB:-2044}
(( part_mib % 4 == 0 )) || { echo "PART_MIB must be a multiple of 4" >&2; exit 1; }
[[ -f ${in}/rootfs.img && -d ${in}/sd ]] || { echo "run make-disk.sh first" >&2; exit 1; }

rm -rf "${rel}"
mkdir -p "${rel}"
split -b "${part_mib}M" -d -a 2 "${in}/rootfs.img" "${rel}/l4t."
zipfile="${rel}/armada-switch-sd-files.zip"
if command -v zip >/dev/null; then
    (cd "${in}/sd" && zip -qr "${zipfile}" bootloader switchroot)
elif command -v python3 >/dev/null; then
    (cd "${in}/sd" && python3 -m zipfile -c "${zipfile}" bootloader switchroot)
elif command -v bsdtar >/dev/null; then
    (cd "${in}/sd" && bsdtar -a -cf "${zipfile}" bootloader switchroot)
else
    echo "needs zip, python3 or bsdtar" >&2; exit 1
fi
(cd "${rel}" && sha256sum l4t.* armada-switch-sd-files.zip > SHA256SUMS)
ls -l "${rel}"
