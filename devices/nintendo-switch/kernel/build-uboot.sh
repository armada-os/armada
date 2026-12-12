#!/bin/bash
# switchroot U-Boot (BL33) for hekate's L4T loader; the same build L4S uses
# for its mainline images (l4s-pipeline scripts/bootloader/uboot.sh).
set -euxo pipefail
dnf -y -q install gcc make flex bison bc openssl-devel dtc python3 python3-devel swig git-core diffutils
git clone -q --depth 1 -b linux-hekatf https://gitlab.com/l4t-community/bootstack/u-boot /tmp/u-boot
cd /tmp/u-boot
# Same fixes as switchroot's switch-uboot.spec for current toolchains: PIE text
# relocations, the '\#include' echo in the DTS rule, and no pylibfdt (distutils).
sed -i 's/LDFLAGS_u-boot += -pie$/LDFLAGS_u-boot += -pie -z notext/' arch/arm/config.mk
python3 - <<'PY'
from pathlib import Path
p = Path('scripts/Makefile.lib')
s = p.read_text()
old = "echo '" + chr(92) + '#include ' + chr(34) + '$(u_boot_dtsi)' + chr(34) + "'"
new = "printf '" + chr(92) + '043include "%s"' + chr(92) + "n' " + '"$(u_boot_dtsi)"'
assert old in s
p.write_text(s.replace(old, new))
PY
make nintendo-switch_defconfig
make -j"$(nproc)" PYTHON=python3 CONFIG_PYLIBFDT=n
test -s u-boot.bin
cp u-boot.bin /out/bl33.bin
git rev-parse HEAD > /out/uboot.commit
echo "UBOOT OK"
