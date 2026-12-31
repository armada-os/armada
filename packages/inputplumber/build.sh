#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
set -euxo pipefail

source ./BASE.env

rm -rf out
mkdir -p out

export HOME=/tmp
dnf -y install rpm-build rpmdevtools spectool "dnf-command(builddep)" git-core
rpmdev-setuptree
cat >/etc/rpm/macros.armada <<EOF
%_buildhost armada-builder
%packager Armada
%vendor Armada
EOF
cp /work/inputplumber.spec ~/rpmbuild/SPECS/
sed -i "s/^Version:.*/Version:        ${VERSION}/" ~/rpmbuild/SPECS/inputplumber.spec
cp /work/catalog.sh /work/catalog*.rs /work/patches/*.patch ~/rpmbuild/SOURCES/
spectool -g -R --define "commit ${COMMIT}" ~/rpmbuild/SPECS/inputplumber.spec
dnf -y builddep --define "commit ${COMMIT}" ~/rpmbuild/SPECS/inputplumber.spec
rpmbuild -bb --define "commit ${COMMIT}" ~/rpmbuild/SPECS/inputplumber.spec
cp ~/rpmbuild/RPMS/*/inputplumber-[0-9]*.armada.*.rpm /work/out/
