#!/bin/bash
# Build a systemd-sysext image from files of a built image, for the SD card's
# FAT partition (switchroot/armada/sysext/), so a /usr change ships without a
# reflash. Timestamps are zeroed: a merged /usr newer than /etc/.updated would
# rerun ldconfig and other ConditionNeedsUpdate units on every boot. Runs in the build VM:
#   sudo ./make-sysext.sh IMAGE NAME OUT.raw /usr/path... [-- stub:/usr/path...]
# "stub:" paths become no-op scripts (for units the flashed image still has);
# "file:/usr/path=/local/file" ships a file from outside the image and repo;
# "tree:/usr/path=/local/dir" a directory (e.g. kernel modules);
# "cap:/usr/path=capabilities" sets file capabilities on a shipped file.
set -euo pipefail
image=$1 name=$2 out=$3; shift 3
root=$(mktemp -d); trap 'rm -rf "$root"' EXIT
stubs=()
paths=()
files=()
trees=()
caps=()
for a in "$@"; do
    case "$a" in
        stub:*) stubs+=("${a#stub:}") ;;
        file:*) files+=("${a#file:}") ;;
        tree:*) trees+=("${a#tree:}") ;;
        cap:*) caps+=("${a#cap:}") ;;
        *) paths+=("$a") ;;
    esac
done
if ((${#paths[@]})); then
    podman run --rm --entrypoint tar "$image" -C / --ignore-failed-read -cf - "${paths[@]/#\//}" 2>/dev/null | tar -xf - -C "$root"
fi
# The repo's Switch layer wins over the image: a file changed after the
# image was built ships without rebuilding the image.
layer=$(dirname "$(realpath "$0")")/system_files
for p in "${paths[@]}"; do
    if [ -f "$layer$p" ]; then install -D -m "$(stat -c %a "$layer$p")" "$layer$p" "$root$p"; elif [ ! -e "$root$p" ]; then echo "missing: $p" >&2; exit 1; fi
done
for t in "${trees[@]}"; do
    install -d "$root${t%%=*}"
    cp -a "${t#*=}/." "$root${t%%=*}/"
done
for f in "${files[@]}"; do
    install -D -m "$(stat -c %a "${f#*=}")" "${f#*=}" "$root${f%%=*}"
done
for s in "${stubs[@]}"; do
    install -D -m 0755 /dev/stdin "$root$s" <<<$'#!/bin/sh\n# Disabled by the '"$name"$' system extension.\nexit 0'
done
for c in "${caps[@]}"; do
    setcap "${c#*=}" "$root${c%%=*}"
done
install -d "$root/usr/lib/extension-release.d"
printf 'ID=_any\n' > "$root/usr/lib/extension-release.d/extension-release.$name"
podman run --rm --security-opt label=disable -v "$root:/src:ro" -v "$(dirname "$(realpath "$out")"):/out" \
    --entrypoint mkfs.erofs "$image" -zlz4hc --all-root -U clear -T0 --all-time "/out/$(basename "$out")" /src
find "$root" -type f | sed "s#^$root##"
