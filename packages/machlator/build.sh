#!/usr/bin/bash
# Runs inside upstream's cross image (docker/, built by ../build-local.sh). See
# ../build-local.sh for the contract. Builds the Machlator Store release, not
# an image package.
set -euxo pipefail
shopt -s nullglob

source ./BASE.env
source ./RELEASE.env

src=/tmp/machlator
rm -rf "${src}"
mkdir -p "${src}"

# The image has no git; GitHub's archive of a commit is that commit's tree.
curl -fsSL "${MACHLATOR_REPO}/archive/${MACHLATOR_COMMIT}.tar.gz" | tar -xz -C "${src}" --strip-components=1

# This image is built from docker/, so a bump that changes upstream's fails here.
for name in Dockerfile ports.sources; do
    cmp "docker/${name}" "${src}/linux/docker/${name}" ||
        { echo "upstream linux/docker/${name} changed; update docker/ from it" >&2; exit 1; }
done

upstream=$(sed -n 's/^ *versionName = "\([^"]*\)".*/\1/p' "${src}/android-app/build.gradle.kts")
[[ "${MACHLATOR_TAG}" == "v${upstream}" ]] ||
    { echo "MACHLATOR_TAG ${MACHLATOR_TAG} is not upstream's version ${upstream}" >&2; exit 1; }
[[ "${VERSION}" =~ ^"${upstream}"-[1-9][0-9]*$ ]] ||
    { echo "VERSION ${VERSION} should be ${upstream}-<revision>" >&2; exit 1; }

# The image has no patch tool either.
command -v patch >/dev/null ||
    { apt-get update -q && apt-get install -y -q --no-install-recommends patch; }
patches=(patches/*.patch)
for p in "${patches[@]}"; do
    patch -d "${src}" -p1 --fuzz=0 --forward --no-backup-if-mismatch <"${p}"
done

# Not as root: the cloud sync test expects reading a file it made unreadable to fail.
chmod -R a+rX "${src}"
setpriv --reuid=65534 --regid=65534 --clear-groups env HOME=/tmp CXX=clang++ sh "${src}/linux/tests/cloud_test.sh"

(cd "${src}" && python3 linux/build_linux.py --package --version "${VERSION}" -j "$(nproc)")

cp "${src}/linux/out/machlator-linux-arm64.tar.gz" out/machlator.tar.gz
(cd out && sha256sum machlator.tar.gz >machlator.tar.gz.sha256)
cat >out/release-notes.md <<NOTES
Machlator ${MACHLATOR_TAG} at ${MACHLATOR_REPO}/commit/${MACHLATOR_COMMIT}, built for arm64 Linux with its own linux/docker toolchain. It runs a game's macOS arm64 build as a Steam compatibility tool; it needs an Adreno 7xx or 8xx.
NOTES
[[ ${#patches[@]} -eq 0 ]] || printf '\nPatches, in order:\n\n' >>out/release-notes.md
for p in "${patches[@]}"; do
    # The subject, unfolded, without its [PATCH n/m].
    subject=$(awk '/^Subject: /{s=$0; next} s && /^[ \t]/{s=s $0; next} s{print s; exit}' "${p}" |
        sed 's/^Subject: *\(\[[^]]*\] *\)\{0,1\}//; s/[ \t]\+/ /g')
    echo "- ${subject}" >>out/release-notes.md
done
