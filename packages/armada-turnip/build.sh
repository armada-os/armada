#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
# Builds the Armada Turnip Store driver, not an image package.
set -euxo pipefail

source ./BASE.env
source ./RELEASE.env
source /src/toolchain.env
[[ "${VERSION}" =~ ^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$ ]]

rm -rf out
mkdir -p out

dnf -y install --setopt=install_weak_deps=False \
    meson ninja-build python3-mako python3-yaml python3-ply python3-packaging \
    bison flex glslang curl patch pkgconf gcc gcc-c++ binutils \
    libdrm-devel wayland-devel wayland-protocols-devel libxcb-devel libX11-devel \
    libXext-devel libXxf86vm-devel libXrandr-devel libxshmfence-devel \
    zlib-ng-compat-devel libzstd-devel expat-devel systemd-devel

patches=(/work/patches/*.patch)
src=/tmp/armada-turnip
tarball=/tmp/mesa-source.tar.gz
curl --fail --location --retry 3 "${SOURCE_URL}" --output "${tarball}"
printf '%s  %s\n' "${SOURCE_SHA256}" "${tarball}" | sha256sum --check --status --strict
rm -rf "${src}"
mkdir -p "${src}"
tar xf "${tarball}" -C "${src}" --strip-components=1
for patch in "${patches[@]}"; do
    patch -d "${src}" -p1 --fuzz=0 --forward --no-backup-if-mismatch <"${patch}"
done

source /src/mesa/turnip-flatpak.sh
TOOLCHAIN_ID="${BUILDER_IMAGE} ${ARMADA_MARCH}"
source_id=$(/src/mesa/turnip-build-id.sh source - "${SOURCE_SHA256}" "${patches[@]}")
build_id=$(/src/mesa/turnip-build-id.sh aarch64 "${TOOLCHAIN_ID} -O2 ${turnip_meson[*]}" "${source_id}")
CFLAGS="${FLATPAK_CFLAGS}" CXXFLAGS="${FLATPAK_CFLAGS}" \
    meson setup "${src}/build" "${src}" "${turnip_meson[@]}" -Dtu-build-id="${build_id}"
ninja -C "${src}/build"
lib=${src}/build/src/freedreno/vulkan/libvulkan_freedreno.so
check_flatpak_portable "${lib}"

# Store driver layout: libvulkan_freedreno.so plus meta.json, whose name is the label.
out=/work/out/armada-turnip
install -D -m 0755 "${lib}" "${out}/libvulkan_freedreno.so"
commit=${SOURCE_URL##*/mesa-}
commit=${commit%.tar.gz}
[[ "${commit}" =~ ^[0-9a-f]{40}$ ]]
printf '{"schemaVersion": 1, "name": "Armada Experimental", "author": "Armada", "packageVersion": "%s", "libc": "glibc", "mesaVersion": "%s", "mesaCommit": "%s"}\n' \
    "${VERSION}" "$(tr -d '[:space:]' <"${src}/VERSION")" "${commit}" >"${out}/meta.json"
