#!/usr/bin/bash
# Runs inside the builder container. See ../build-local.sh for the contract.
set -euxo pipefail

source ./BASE.env

rm -rf out
mkdir -p out

source /etc/os-release

dnf install -y --nogpgcheck --repofrompath "terra,https://repos.fyralabs.com/terra${VERSION_ID}" terra-release
# terra-gpg-keys 45-4 moved the keys, but terra-release 45-6 still reads them here.
# Remove once terra-release uses /usr/share/pki/rpm-gpg.
terra_key="RPM-GPG-KEY-terra${VERSION_ID}"
if [[ ! -e "/etc/pki/rpm-gpg/${terra_key}" ]]; then
    ln -s "/usr/share/pki/rpm-gpg/${terra_key}" "/etc/pki/rpm-gpg/${terra_key}"
fi

dnf -y install --skip-unavailable \
    anda anda-srpm-macros

cat >/etc/rpm/macros.armada <<EOF
%_buildhost armada-builder
%packager Armada
%vendor Armada
EOF

git clone https://github.com/terrapkg/packages.git /tmp/packages

cd /tmp/packages

git checkout ${TERRA_COMMIT}

PKG=anda/system/hexagonrpc
SPEC="${PKG}/hexagonrpc.spec"

mapfile -t PATCHES < <(
  find /work/patches \
    -maxdepth 1 \
    -type f \
    -name "[0-9][0-9][0-9][0-9]-*.patch" \
    -printf "%f\n" |
    sort -V
)

INSERT_LINE="$(
  grep -n -m1 "^BuildRequires:" "${SPEC}" |
    cut -d: -f1
)"

{
  head -n "$((INSERT_LINE - 1))" "${SPEC}"

  if (( ${#PATCHES[@]} > 0 )); then
    printf "Patch:         %s\n" "${PATCHES[@]}"
    printf "\n"
  fi

  tail -n "+${INSERT_LINE}" "${SPEC}"
} >"${SPEC}.tmp"

mv "${SPEC}.tmp" "${SPEC}"

for patch in "${PATCHES[@]}"; do
  install -m0644 "/work/patches/${patch}" "${PKG}/${patch}"
done

TIMESTAMP=$(TZ=UTC date +%m%d%H)

sed -i \
  -e "/^Release:/s/%{?dist}/.${TIMESTAMP}%{?dist}.armada/" \
  "${SPEC}"

grep -q '^Release:.*armada' "${SPEC}" || {
  echo "ERROR: failed to add Armada release suffix to hexagonrpc spec"
  grep '^Release:' "${SPEC}"
  exit 1
}

# The suckbluefrog patches target the commit before v0.5.0 and need fuzz.
sed -i '1i %global _default_patch_fuzz 2' "${SPEC}"

# Fail in case spec is invalid
rpmspec -P "${SPEC}" >/dev/null

dnf -y builddep "${SPEC}"
anda build --rpm-builder=rpmbuild "${PKG}/pkg"

cp /tmp/packages/anda-build/rpm/rpms/hexagonrpc-[0-9]*.rpm /work/out/
