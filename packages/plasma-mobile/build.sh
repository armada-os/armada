#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
set -euxo pipefail

source ./BASE.env

REST="${SRPM#plasma-mobile-}"
PLASMA_MOBILE_VER="${REST%%-*}"
PLASMA_MOBILE_REL="${REST#*-}"
PLASMA_MOBILE_REL="${PLASMA_MOBILE_REL%.fc*}"
DIST=".fc45.armada"

# The two require each other at the exact release.
SUBPKGS="plasma-mobile plasma-lookandfeel-fedora-mobile"

rm -rf out
mkdir -p out

export HOME=/tmp
dnf -y install rpm-build rpmdevtools koji "dnf-command(builddep)"
rpmdev-setuptree
cat >/etc/rpm/macros.armada <<EOF
%_buildhost armada-builder
%packager Armada
%vendor Armada
EOF

cd /tmp
koji download-build --arch=src "${SRPM}"
rpm -i "${SRPM}.src.rpm"
SPEC="$HOME/rpmbuild/SPECS/plasma-mobile.spec"

sed -i "s/^Release:.*/Release: ${PLASMA_MOBILE_REL}%{?dist}/" "$SPEC"

cp /work/patches/*.patch "$HOME/rpmbuild/SOURCES/"
LAST=$(grep -nE "^(Patch|Source)[0-9]*:" "$SPEC" | tail -1 | cut -d: -f1)
[ -n "$LAST" ] || { echo "ERROR: no Source/Patch line to anchor on"; exit 1; }
sed -i "${LAST}a Patch9001: 0001-Work-around-Qt-6.12-change-that-prevents-taskswitche.patch" "$SPEC"
sed -i "$((LAST + 1))a Patch9002: 0002-taskpanel-Toggle-the-keyboard-by-whether-it-is-visib.patch" "$SPEC"
sed -i "$((LAST + 2))a Patch9003: 0003-quicksettings-record-Load-the-recorder-on-first-use.patch" "$SPEC"

grep -qE "^[[:space:]]*%autosetup" "$SPEC" \
    || { echo "ERROR: plasma-mobile.spec does not auto-apply patches; adjust build.sh"; exit 1; }

dnf -y builddep "$SPEC"
rpmbuild -bb --define "dist ${DIST}" "$SPEC"

for p in ${SUBPKGS}; do
    cp "$HOME"/rpmbuild/RPMS/*/"${p}-${PLASMA_MOBILE_VER}-${PLASMA_MOBILE_REL}${DIST}".*.rpm /work/out/
done
