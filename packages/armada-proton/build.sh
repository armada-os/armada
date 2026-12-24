#!/usr/bin/bash
# Runs inside Valve's Proton SDK image. See ../build-local.sh for the contract.
# Builds the Armada Proton Store release, not an image package.
set -euxo pipefail

source ./BASE.env
source ./RELEASE.env
[[ "${PROTON_TAG}" =~ ^experimental-([0-9]+\.[0-9]+)-([0-9]{8})[a-z]?$ ]]
base="${BASH_REMATCH[1]}-${BASH_REMATCH[2]}"
[[ "${VERSION}" =~ ^"${base}"-[1-9][0-9]*$ ]] ||
    { echo "VERSION ${VERSION} should be ${base}-<revision>" >&2; exit 1; }

src=/tmp/proton
obj=/tmp/proton-build
dist=/work/out/armada-proton
notes=/work/out/release-notes.md
rm -rf out "${src}" "${obj}"
mkdir -p out "${obj}"

git init -q "${src}"
git -C "${src}" remote add origin "${PROTON_REPO}"
git -C "${src}" fetch -q --depth=1 origin "refs/tags/${PROTON_TAG}:refs/tags/${PROTON_TAG}"
[[ "$(git -C "${src}" rev-parse "${PROTON_TAG}^{commit}")" == "${PROTON_COMMIT}" ]]
git -C "${src}" checkout -q "${PROTON_COMMIT}"

# PROTON_SDK_IMAGE is a digest, so a base bump that needs a new image fails here.
grep -qF "${PROTON_SDK_IMAGE%@*}:${PROTON_SDK_VERSION}" "${src}/Makefile.in"

# Commits without trees: git describe and the pin check need history.
git -C "${src}" submodule update -q --init --recursive --filter=tree:0 --jobs 8

echo "Proton ${PROTON_TAG} at https://github.com/ValveSoftware/Proton/commit/${PROTON_COMMIT}, with:" >"${notes}"
echo >>"${notes}"
while read -r name; do
    commit=${COMPONENT_COMMITS[${name}]:-}
    tree=${src}/${name}
    # In a missing submodule git would resolve to the Proton repo instead.
    [[ -e "${tree}/.git" ]] || { echo "${name} is not a submodule" >&2; exit 1; }
    # The FEX and DXVK builds name themselves with git describe.
    git -C "${tree}" fetch -q --tags --filter=tree:0 origin
    if [[ -n "${commit}" ]]; then
        # Valve may already be past the pin after a base bump.
        git -C "${tree}" merge-base --is-ancestor HEAD "${commit}" ||
            { echo "${name}: ${commit} does not contain Proton's own pin" >&2; exit 1; }
        git -C "${tree}" checkout -q "${commit}"
        git -C "${tree}" submodule update -q --init --recursive --filter=tree:0
    fi
    label=$(git -C "${tree}" describe --tags --always --abbrev=8)
    url=$(git -C "${tree}" remote get-url origin)
    head=$(git -C "${tree}" rev-parse HEAD)
    echo "- ${name} ${label}: ${url} at ${head}" >>"${notes}"
done < <(printf '%s\n' FEX dxvk vkd3d-proton wine "${!COMPONENT_COMMITS[@]}" | LC_ALL=C sort -u)

# A base bump that moves Proton's pin fails here, so a replacement cannot go backwards.
for name in $(printf '%s\n' "${!REPLACED_COMPONENTS[@]}" | LC_ALL=C sort); do
    read -r pin commit release <<<"${REPLACED_COMPONENTS[${name}]}"
    tree=${src}/${name}
    [[ "$(git -C "${tree}" rev-parse HEAD)" == "${pin}" ]] ||
        { echo "${name} is not at Proton's pin ${pin}; recheck its replacement" >&2; exit 1; }
    git -C "${tree}" fetch -q --filter=tree:0 origin "${commit}"
    git -C "${tree}" checkout -q "${commit}"
    git -C "${tree}" submodule update -q --init --recursive --filter=tree:0
    echo "- ${name} ${release}: $(git -C "${tree}" remote get-url origin) at ${commit}" >>"${notes}"
done

sarek=${src}/dxvk-sarek
git init -q "${sarek}"
git -C "${sarek}" remote add origin "${SAREK_REPO}"
git -C "${sarek}" fetch -q --tags --filter=tree:0 origin "${SAREK_COMMIT}"
git -C "${sarek}" checkout -q "${SAREK_COMMIT}"
git -C "${sarek}" submodule update -q --init --recursive --filter=tree:0
label=$(git -C "${sarek}" describe --tags --always --abbrev=8)
echo "- DXVK-Sarek ${label}: ${SAREK_REPO} at ${SAREK_COMMIT}" >>"${notes}"

echo -e '\nEvery other submodule is at the commit that Proton tag pins.\n\nPatches, in order:\n' >>"${notes}"
patches=$(find patches -name '*.patch' | LC_ALL=C sort)
while read -r patch; do
    [[ "${patch}" == patches/*/* ]] || { echo "${patch} is not in a source tree directory" >&2; exit 1; }
    name=$(dirname "${patch#patches/}")
    tree=${src}
    [[ "${name}" == proton ]] || tree=${src}/${name}
    [[ -e "${tree}/.git" ]] || { echo "${patch}: ${name} is not a source tree" >&2; exit 1; }
    git -C "${tree}" apply --whitespace=nowarn "/work/${patch}"
    echo "- \`${patch}\`" >>"${notes}"
done <<<"${patches}"

# FEX keys its code caches on its commit, so a change to its patches must change the commit.
git -C "${src}/FEX" add -A
GIT_AUTHOR_DATE='@0 +0000' GIT_COMMITTER_DATE='@0 +0000' git -C "${src}/FEX" -c user.name=Armada -c user.email=noreply@armada \
    commit -q -m "Armada patches"

# Game fixes: fail before the long build if one is wrong.
python3 -B game-fixes/compile.py game-fixes/fixes /tmp/game_fixes.json
echo -e "\nGame fixes: $(ls game-fixes/fixes/*.json | wc -l) in \`game-fixes/fixes/\`." >>"${notes}"

# What configure.sh would write, minus its container-engine probe.
cat >"${obj}/Makefile" <<EOF
SRCDIR := ${src}
BUILD_NAME := Armada Proton ${VERSION}
INTERNAL_TOOL_NAME := armada-proton
TARGET_ARCH := arm64
include \$(SRCDIR)/Makefile.in
EOF

export CARGO_HOME=/tmp/cargo
# Build time, not the tag's: a rebuild must not reuse a release's PE timestamps.
make -C "${obj}" CONTAINER=1 BASE_SOURCE_DATE_EPOCH="$(date +%s)" -j"$(nproc)" all

# A base bump that stops Proton passing FEX the patched commit fails here, before caches go stale.
[[ "$(<"${obj}/src-fex/.git_rev")" == "$(git -C "${src}/FEX" rev-parse --short=7 HEAD)" ]]

mv "${obj}/dist" "${dist}"
install -m 0644 game-fixes/game_fixes.py game-fixes/eac.py game-fixes/launcher2k.py game-fixes/prereqs.py /tmp/game_fixes.json "${dist}/"

read -r stamp name <"${dist}/version"
echo "${stamp} ${name}-armada-${VERSION}" >"${dist}/version"

for f in proton game_fixes.py game_fixes.json eac.py launcher2k.py prereqs.py toolmanifest.vdf compatibilitytool.vdf \
    files/bin-arm64/{wine,wineserver} \
    files/lib/wine/aarch64-unix/{ntdll.so,libarm64ecfex.so} \
    files/lib/wine/aarch64-windows/{ntdll,libarm64ecfex,libwow64fex}.dll \
    files/share/fex-emu/Config.json \
    files/lib/aarch64-linux-gnu/{libavcodec.so.61,libavformat.so.61,libavutil.so.59} \
    files/lib/aarch64-linux-gnu/gstreamer-1.0/{libgstlibav,libgstasf,libgstrealmedia,libgstmpegpsdemux,libgstmxf,libgstflv,libgstdash}.so \
    files/lib/wine/{dxvk,dxvk-sarek}/{aarch64,i386}-windows/d3d11.dll \
    files/lib/wine/vkd3d-proton/{aarch64,i386}-windows/d3d12core.dll \
    files/lib/wine/nvapi/aarch64-windows/nvapi64.dll; do
    [[ -s "${dist}/${f}" ]] || { echo "missing ${f}" >&2; exit 1; }
done
python3 -B game-fixes/prereqs.py --check-wine-gameinput "${dist}/files/lib/wine/aarch64-windows/gameinput.dll"
