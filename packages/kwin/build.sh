#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
set -euxo pipefail

source ./BASE.env

REST="${SRPM#kwin-}"
KWIN_VER="${REST%%-*}"
KWIN_REL="${REST#*-}"
KWIN_REL="${KWIN_REL%.fc*}"
DIST=".fc45.armada"

SUBPKGS="kwin kwin-common kwin-libs"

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
SPEC="$HOME/rpmbuild/SPECS/kwin.spec"

sed -i "s/^Release:.*/Release: ${KWIN_REL}%{?dist}/" "$SPEC"

cp /work/patches/*.patch "$HOME/rpmbuild/SOURCES/"
LAST=$(grep -nE "^(Patch|Source)[0-9]*:" "$SPEC" | tail -1 | cut -d: -f1)
[ -n "$LAST" ] || { echo "ERROR: no Source/Patch line to anchor on"; exit 1; }
sed -i "${LAST}a Patch9001: 0001-input-panel-allow-configuring-output-by-env.patch" "$SPEC"
sed -i "$((LAST + 1))a Patch9002: 0002-x11-windowed-select-touch-events.patch" "$SPEC"
sed -i "$((LAST + 2))a Patch9003: 0003-Match-internal-brightness-devices-to-outputs-by-conn.patch" "$SPEC"
sed -i "$((LAST + 3))a Patch9004: 0004-backends-drm-reset-the-offload-transform-for-output-.patch" "$SPEC"
sed -i "$((LAST + 4))a Patch9005: 0005-workspace-don-t-offer-display-presets-for-two-intern.patch" "$SPEC"
sed -i "$((LAST + 5))a Patch9006: 0006-inputmethod-stay-open-when-its-keys-move-the-focus.patch" "$SPEC"
sed -i "$((LAST + 6))a Patch9007: 0007-inputmethod-open-for-a-text-field-that-an-action-bri.patch" "$SPEC"
sed -i "$((LAST + 7))a Patch9008: 0008-gamecontroller-improve-using-controllers-as-a-mouse.patch" "$SPEC"
sed -i "$((LAST + 8))a Patch9009: 0009-scene-composite-the-scene-when-only-the-cursor-is-vi.patch" "$SPEC"
sed -i "$((LAST + 9))a Patch9010: 0010-backends-drm-test-color-offloading-with-all-pipeline.patch" "$SPEC"
sed -i "$((LAST + 10))a Patch9011: 0011-wayland-don-t-report-an-internal-display-at-brightne.patch" "$SPEC"
sed -i "$((LAST + 11))a Patch9012: 0012-workspace-keep-the-brightness-a-built-in-display-sta.patch" "$SPEC"

grep -qE "^[[:space:]]*%autosetup" "$SPEC" \
    || { echo "ERROR: kwin.spec does not auto-apply patches; adjust build.sh"; exit 1; }

dnf -y builddep "$SPEC"
rpmbuild -bb --define "dist ${DIST}" "$SPEC"

for p in ${SUBPKGS}; do
    cp "$HOME"/rpmbuild/RPMS/*/"${p}-${KWIN_VER}-${KWIN_REL}${DIST}".*.rpm /work/out/
done
