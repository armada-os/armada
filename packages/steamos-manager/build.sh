#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
set -euxo pipefail

source ./BASE.env

rm -rf out
mkdir -p out

export HOME=/tmp
dnf -y install rpm-build rpmdevtools "dnf-command(builddep)" git-core
rpmdev-setuptree
cat >/etc/rpm/macros.armada <<EOF
%_buildhost armada-builder
%packager Armada
%vendor Armada
EOF
cp /work/steamos-manager.spec ~/rpmbuild/SPECS/
sed -i "s/^Version:.*/Version:        ${VERSION}/" ~/rpmbuild/SPECS/steamos-manager.spec
cp /work/patches/*.patch ~/rpmbuild/SOURCES/
cp /work/platform.toml /work/devices/*.toml ~/rpmbuild/SOURCES/
# gitlab.steamos.cloud serves a bot check instead of source archives.
git init -q /tmp/steamos-manager
git -C /tmp/steamos-manager fetch -q --depth 1 https://gitlab.steamos.cloud/holo/steamos-manager.git "${COMMIT}"
git -C /tmp/steamos-manager archive --prefix="steamos-manager-${COMMIT}/" \
    -o ~/rpmbuild/SOURCES/"steamos-manager-${COMMIT}.tar.gz" "${COMMIT}"
dnf -y builddep --define "commit ${COMMIT}" ~/rpmbuild/SPECS/steamos-manager.spec
rpmbuild -bb --define "commit ${COMMIT}" ~/rpmbuild/SPECS/steamos-manager.spec
cp ~/rpmbuild/RPMS/*/steamos-manager-[0-9]*.armada.*.rpm /work/out/
