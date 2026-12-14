#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
set -euxo pipefail

source ./BASE.env

REST="${SRPM#fastrpc-}"
FR_VER="${REST%%-*}"
FR_REL="${REST#*-}"
FR_REL="${FR_REL%.fc*}"
DIST=".fc44.armada" # sorts above stock .fc44 so dnf upgrades to the armada build

# -devel carries the unversioned libcdsprpc.so that NPU runtimes dlopen by name.
SUBPKGS="fastrpc fastrpc-services fastrpc-devel"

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
SPEC="$HOME/rpmbuild/SPECS/fastrpc.spec"

# Force the stock numeric release so .fc44.armada sorts just above the base
# build, whatever release macro the spec uses.
sed -i "s/^Release:.*/Release:    ${FR_REL}%{?dist}/" "$SPEC"
sed -i "/^%autochangelog/d" "$SPEC"

dnf -y builddep "$SPEC"
rpmbuild -bb --define "dist ${DIST}" "$SPEC"

for p in ${SUBPKGS}; do
    cp "$HOME"/rpmbuild/RPMS/*/"${p}-${FR_VER}-${FR_REL}${DIST}".*.rpm /work/out/
done
