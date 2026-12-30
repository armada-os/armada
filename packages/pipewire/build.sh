#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
set -euxo pipefail

source ./BASE.env

REST="${SRPM#pipewire-}"
PW_VER="${REST%%-*}"
PW_REL="${REST#*-}"
PW_REL="${PW_REL%.fc*}"
DIST=".fc45.armada" # sorts above stock .fc45 so dnf upgrades to the armada build

# Every PipeWire subpackage the image installs requires pipewire-libs at the
# exact version-release.
SUBPKGS="pipewire pipewire-libs pipewire-alsa pipewire-pulseaudio pipewire-utils"

rm -rf out
mkdir -p out

export HOME=/tmp
dnf -y install rpm-build rpmdevtools koji "dnf-command(builddep)" git-core
rpmdev-setuptree
cat >/etc/rpm/macros.armada <<EOF
%_buildhost armada-builder
%packager Armada
%vendor Armada
EOF

cd /tmp
koji download-build --arch=src "${SRPM}"
rpm -i "${SRPM}.src.rpm"
SPEC="$HOME/rpmbuild/SPECS/pipewire.spec"

# Force the stock numeric release so .fc45.armada sorts just above the base
# build, whatever release macro the spec uses.
sed -i "s/^Release:.*/Release:    ${PW_REL}%{?dist}/" "$SPEC"
sed -i "/^%autochangelog/d" "$SPEC"

cp /work/patches/*.patch "$HOME/rpmbuild/SOURCES/"
LAST=$(grep -nE "^(Patch|Source)[0-9]*:" "$SPEC" | tail -1 | cut -d: -f1)
[ -n "$LAST" ] || { echo "ERROR: no Source/Patch line to anchor on"; exit 1; }
n=9000
for patch in /work/patches/*.patch; do
    n=$((n + 1))
    sed -i "${LAST}a Patch${n}:   ${patch##*/}" "$SPEC"
    LAST=$((LAST + 1))
done

# The patches land only if the spec auto-applies them; assert it so a spec
# change cannot silently drop them (a non-matching patch fails rpmbuild itself).
grep -qE "^[[:space:]]*%(autosetup|autopatch)" "$SPEC" \
    || { echo "ERROR: pipewire.spec does not auto-apply patches; adjust build.sh"; exit 1; }

dnf -y builddep "$SPEC"
rpmbuild -bb --define "dist ${DIST}" "$SPEC"

for p in ${SUBPKGS}; do
    cp "$HOME"/rpmbuild/RPMS/*/"${p}-${PW_VER}-${PW_REL}${DIST}".*.rpm /work/out/
done
