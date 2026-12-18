#!/usr/bin/bash
# Build a flashable Armada root filesystem for the Switch from a built image.
# Run as root on the Linux build host (or inside `podman machine ssh`):
#   make-disk.sh [image] [outdir]
# Produces:
#   <outdir>/rootfs.img          btrfs (label SWR-ARM), shrunk; write it to the SD
#                                card's Linux partition (armada-switch-growfs grows it)
#   <outdir>/sd/switchroot/armada/*, <outdir>/sd/bootloader/ini/L4T-armada.ini
#                                copy onto the SD card's FAT32 partition
set -euxo pipefail

IMAGE=${1:-localhost/armada-switch}
OUT=${2:-/var/tmp/armada-out}
SIZE=${SIZE:-40G}          # ostree import needs room to unpack; shrunk afterwards
IMG=${OUT}/rootfs.img
# bootc resolves the target in the host mount namespace: same path on both sides.
MNT=/var/mnt/armada-target

mkdir -p "${OUT}" "${MNT}"
rm -rf "${OUT}/sd" "${IMG}"
truncate -s "${SIZE}" "${IMG}"
# Armada's kargs mount the root with compress=zstd:1 (btrfs), as on its other devices.
mkfs.btrfs -f -L SWR-ARM "${IMG}"
LOOP=$(losetup -fP --show "${IMG}")
trap 'umount -R "${MNT}" 2>/dev/null || true; losetup -d "${LOOP}" 2>/dev/null || true' EXIT
mount -o compress=zstd:1 "${LOOP}" "${MNT}"

run_image() {
    podman run --rm --privileged --pid=host --security-opt label=type:unconfined_t \
        -v /var/lib/containers:/var/lib/containers -v /dev:/dev \
        -v "${MNT}:${MNT}" -v "${OUT}:${OUT}" \
        "${IMAGE}" "$@"
}

# No bootloader to manage: hekate + U-Boot read boot files staged on FAT32.
run_image bootc install to-filesystem \
    --source-imgref "containers-storage:${IMAGE}" \
    --stateroot default \
    --skip-fetch-check \
    --bootloader none \
    "${MNT}"

# Same files the on-device armada-switch-boot-sync writes after each update.
mkdir -p "${OUT}/sd"
run_image /usr/libexec/armada-switch/boot-update --sysroot "${MNT}" --fat "${OUT}/sd"
cat "${OUT}/sd/bootloader/ini/L4T-armada.ini"
ls -la "${MNT}/boot/loader/entries"

# Shrink to the data plus 2 GiB so only real data is written to the SD card.
# bootc leaves the target read-only.
mount -o remount,rw "${MNT}"
btrfs filesystem sync "${MNT}"
used=$(btrfs filesystem usage -b "${MNT}" | awk '/Device allocated:/ {print $3}')
target=$(( (used / 1073741824 + 3) * 1073741824 ))
btrfs filesystem resize "${target}" "${MNT}"
btrfs filesystem show "${MNT}"
umount -R "${MNT}"
losetup -d "${LOOP}"
trap - EXIT
truncate -s "${target}" "${IMG}"
btrfs check --readonly "${IMG}"
ls -la "${IMG}" "${OUT}/sd/switchroot/armada"
echo "Done: ${IMG} -> SD Linux partition; ${OUT}/sd/* -> SD FAT32 partition"
