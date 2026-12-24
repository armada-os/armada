#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
set -euxo pipefail

source ./BASE.env

DIST=".fc45.armada"

rm -rf out
mkdir -p out

export HOME=/tmp
dnf -y install rpm-build rpmdevtools "dnf-command(builddep)"
rpmdev-setuptree
cat >/etc/rpm/macros.armada <<EOF
%_buildhost armada-builder
%packager Armada
%vendor Armada
EOF

# invent.kde.org refuses downloads from GitHub's runners; use KDE's mirror.
fetch() {
    local project=$1 commit=$2 sha256=$3
    local tarball="$HOME/rpmbuild/SOURCES/${project}-${commit}.tar.gz"
    curl -fsSL --retry 3 -o "$tarball" "https://github.com/KDE/${project}/archive/${commit}.tar.gz"
    echo "${sha256}  ${tarball}" | sha256sum -c -
}
fetch kemoji "$KEMOJI_COMMIT" "$KEMOJI_SHA256"
fetch plasma-keyboard "$COMMIT" "$SHA256"
cp patches/*.patch "$HOME/rpmbuild/SOURCES/"

build() {
    local spec=$1 commit=$2 date=$3
    local defines=(--define "dist ${DIST}" --define "commit ${commit}" --define "date ${date}")
    dnf -y builddep "${defines[@]}" "$spec"
    rpmbuild -bb "${defines[@]}" "$spec"
}
build kemoji.spec "$KEMOJI_COMMIT" "$KEMOJI_DATE"
dnf -y install "$HOME"/rpmbuild/RPMS/*/kemoji-*.rpm
build plasma-keyboard.spec "$COMMIT" "$DATE"

rm -f "$HOME"/rpmbuild/RPMS/*/*-{debuginfo,debugsource,devel}-*.rpm
cp "$HOME"/rpmbuild/RPMS/*/*.rpm out/
