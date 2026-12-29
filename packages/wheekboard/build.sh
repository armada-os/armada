#!/usr/bin/bash
set -euxo pipefail

source ./BASE.env

export HOME=/tmp
dnf -y install rpm-build dnf5-plugins git-core tar gzip
curl -fsSL --retry 3 -o /tmp/wheekboard.tar.gz \
    "https://gitlab.com/CalcProgrammer1/wheekboard/-/archive/${COMMIT}/wheekboard-${COMMIT}.tar.gz"
echo "${SHA256}  /tmp/wheekboard.tar.gz" | sha256sum -c -
tar -xzf /tmp/wheekboard.tar.gz -C /tmp

spec="/tmp/wheekboard-${COMMIT}/rpm/wheekboard.spec"
# Cargo uses the manifest Meson writes to builddir, so it ignores the source
# tree's Cargo.lock. Remove once upstream copies it there.
sed -i '/^meson compile/i cp Cargo.lock builddir/' "$spec"
dnf -y builddep "$spec"
version=$(rpmspec -q --srpm --qf '%{VERSION}' "$spec")
mkdir -p ~/rpmbuild/SOURCES out
tar -czf ~/rpmbuild/SOURCES/wheekboard-"${version}".tar.gz \
    --transform "s/^wheekboard-${COMMIT}/wheekboard-${version}/" -C /tmp "wheekboard-${COMMIT}"
rpmbuild -bb "$spec"
cp ~/rpmbuild/RPMS/aarch64/wheekboard-[0-9]*.rpm out/
