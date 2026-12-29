#!/bin/bash
set -euxo pipefail

ldconfig -X
test -s /etc/ld.so.cache
ldconfig -p >/dev/null

# ldconfig only warns when glibc renames or drops a tunable.
/lib/ld-linux-aarch64.so.1 --list-tunables | grep '^glibc\.malloc\.hugetlb: 0x0 '
