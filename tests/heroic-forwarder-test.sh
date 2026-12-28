#!/usr/bin/env bash
# Covers /usr/lib64/heroic/heroic and the names it shares with the Store.

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
SYSTEM="$ROOT/system_files"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

mkdir -p "$WORK/bin" "$WORK/home/Applications"
cat > "$WORK/bin/zenity" <<'SH'
#!/bin/sh
echo "zenity ${LD_LIBRARY_PATH-unset} ${LD_PRELOAD-unset}"
SH
printf '#!/bin/sh\nprintf "%%s\\n" "$@"\n' > "$WORK/launch"
chmod +x "$WORK/bin/zenity" "$WORK/launch"
sed "s|/usr/libexec/armada/armada-image-launch|$WORK/launch|" \
    "$SYSTEM/usr/lib64/heroic/heroic" > "$WORK/heroic"
grep -Fq "$WORK/launch" "$WORK/heroic" || fail 'the forwarder does not use armada-image-launch'

run() { env HOME="$WORK/home" PATH="$WORK/bin:$PATH" LD_LIBRARY_PATH=/steam LD_PRELOAD=libc.so.6 sh "$WORK/heroic" "$@"; }
url='heroic://launch?appName=a b&runner=gog'

[[ "$(run --no-gui "$url")" == 'zenity unset unset' ]] || fail 'no message without the AppImage'

touch "$WORK/home/Applications/Heroic.AppImage"
[[ "$(run --no-gui "$url")" == "$WORK/home/Applications/Heroic.AppImage"$'\n--no-gui\n'"$url" ]] ||
    fail 'arguments did not reach the AppImage'

for name in heroic heroic-games-launcher; do
    [[ "$(realpath "$SYSTEM/usr/bin/$name")" == "$SYSTEM/usr/lib64/heroic/heroic" ]] ||
        fail "/usr/bin/$name is not the forwarder"
done

python3 - "$ROOT" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
apps = {a["id"]: a for a in json.loads((root / "decky/armada-store/catalog-v1.json").read_text())["apps"]}
filename = apps["heroic-appimage"]["install"]["filename"]
assert "/Applications/" + filename in (root / "system_files/usr/lib64/heroic/heroic").read_text()
desktop = (root / "system_files/usr/share/applications/com.heroicgameslauncher.hgl.desktop").read_text()
assert "Icon=armada-heroic-appimage\n" in desktop
assert apps["heroic"]["install"]["exec"] == "/usr/bin/heroic"
PY

printf 'Heroic forwarder test passed\n'
