#!/bin/bash
# Build the Switch mainline kernel: switchroot's Linux-NX (Linux 7.4 + Tegra210/
# Tegra210B01 and Nintendo Switch patches, incl. the OLED "Aula" board and panel),
# with nintendo_switch_defconfig plus armada.config (only what Armada's stock
# Fedora bootc userspace needs: composefs/EROFS, compressed firmware, ntsync, HID).
# Run in a Fedora aarch64 container:
#   podman run --rm -v $PWD/kernel:/k:z -v OUT:/out:z fedora:44 /k/build-kernel.sh
set -euxo pipefail
REPO=https://gitlab.com/l4t-community/kernel/linux-nx.git
BRANCH=nx/v7.4
COMMIT=${LINUX_NX_COMMIT:-07e0c419b}
dnf -y -q install gcc make flex bison bc openssl-devel elfutils-libelf-devel dwarves perl \
    python3 uboot-tools dtc git-core cpio xz zstd kmod
SRC=${SRC:-/src}
git config --global --add safe.directory "*"
if [[ ! -d ${SRC}/.git ]]; then
    git clone -q --depth 50 -b "${BRANCH}" "${REPO}" "${SRC}"
fi
cd "${SRC}"
git rev-parse --short=9 HEAD | grep -q "^${COMMIT}" || git checkout -q "${COMMIT}"
# Switch fixes not (yet) in Linux-NX. Start from the pinned commit every time
# (tracked changes and new, unignored files go; build outputs stay, so the
# rebuild is incremental) and apply the whole series in order.
git reset -q --hard
git clean -q -fd
for p in /k/patches/*.patch; do
    echo "applying: ${p##*/}"
    git apply "${p}"
done
make nintendo_switch_defconfig
scripts/kconfig/merge_config.sh -m .config /k/armada.config
make olddefconfig
make -j"$(nproc)" Image dtbs modules
KVER=$(make -s kernelrelease)
rm -rf /out/*; mkdir -p /out/dtb
make modules_install INSTALL_MOD_PATH=/out/mods INSTALL_MOD_STRIP=1 >/dev/null
cp arch/arm64/boot/Image /out/Image
for d in tegra210-odin tegra210b01-odin tegra210b01-vali tegra210b01-fric; do
    cp "arch/arm64/boot/dts/nvidia/${d}.dtb" /out/dtb/
done
cp .config /out/config
git rev-parse HEAD > /out/linux-nx.commit
echo "${KVER}" > /out/kernelrelease
echo "KERNEL BUILD OK ${KVER}"
