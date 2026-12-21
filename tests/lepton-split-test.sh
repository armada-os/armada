#!/usr/bin/env bash
set -euo pipefail
steamvr() { return 0; }
# Needs a real Lepton install, which lepton-armada builds on first launch.
lib="${1:-${XDG_DATA_HOME:-$HOME/.local/share}/lepton-armada/tool/liblepton/liblepton.sh}"
if [[ $# -gt 0 && ! -f "$lib" ]]; then
    echo "lepton split test: $lib does not exist" >&2
    exit 1
elif [[ ! -f "$lib" ]]; then
    echo "lepton split test skipped: no Lepton install; pass <lepton-armada tool>/liblepton/liblepton.sh"
    exit 0
fi
LEPTON_CONTEXT=test
source "$lib"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/APK set"
APP_DIR="$work/APK set"
APP_PATH=
printf base > "$APP_DIR/base.apk"
printf split > "$APP_DIR/config.arm64_v8a.apk"
printf 'base.apk\nconfig.arm64_v8a.apk\n' > "$APP_DIR/.armada-apks"
[[ "$(get_apk_path)" == "$APP_DIR/base.apk" ]]
mapfile -t files < <(get_app_apks)
[[ "${#files[@]}" == 2 && "${files[1]}" == "$APP_DIR/config.arm64_v8a.apk" ]]
hash=$(extract_app_hash)
printf changed >> "$APP_DIR/config.arm64_v8a.apk"
[[ "$(extract_app_hash)" != "$hash" ]]

export CALLS="$work/calls"
valve_podman_attach() { printf '%q ' "$@" >> "$CALLS"; printf '\n' >> "$CALLS"; }
kill_container() { :; }
uninherit_lepton_lock() { :; }
valve_extract_app_id() { echo org.example.test; }
is_steamlaunch() { return 0; }
install_app "$APP_DIR/base.apk"
calls=$(<"$CALLS")
[[ "$calls" == *" pm install -g /data/steam_app/base.apk /data/steam_app/config.arm64_v8a.apk "* ]]

mkdir "$work/overlay" "$work/installed"
cp "$APP_DIR/"*.apk "$work/overlay/"
printf installed > "$work/installed/base.apk"
ln -s "$work/overlay/config.arm64_v8a.apk" "$work/installed/split_config.arm64_v8a.apk"
printf named > "$work/overlay/split_named.apk"
ln -s "$work/overlay/split_named.apk" "$work/installed/split_named.apk"
mkdir "$work/installed/lib"
printf keep > "$work/overlay/steam_appid.txt"
APP_PATH="$work/installed"
APP_ID=org.example.test LEPTON_APP_ID=org.example.test
post_install=$(sed -n '/# Move everything to our overlay\./,/# Now that we know/p' \
    "$LEPTON_DIR/../images/rootfs_overlay/system/bin/cmd")
[[ "$post_install" == *'mv '* ]]
move_to_overlay() { eval "${post_install//\/data\/steam_app/$work/overlay}"; }
move_to_overlay
[[ ! -e "$work/overlay/config.arm64_v8a.apk" ]]
[[ -f "$work/overlay/split_config.arm64_v8a.apk" && ! -L "$work/overlay/split_config.arm64_v8a.apk" ]]
[[ "$(<"$work/overlay/split_named.apk")" == named && ! -L "$work/overlay/split_named.apk" ]]
[[ "$(<"$work/overlay/base.apk")" == base ]]
[[ -d "$work/overlay/lib" ]]
[[ "$(<"$work/overlay/steam_appid.txt")" == keep ]]
[[ -f "$APP_DIR/config.arm64_v8a.apk" ]]

printf standalone > "$work/standalone.apk"
APP_PATH="$work/standalone.apk"
: > "$CALLS"
install_app "$APP_PATH"
calls=$(<"$CALLS")
[[ "$calls" == *" pm install -g "*.apk* && "$calls" != *"config.arm64_v8a.apk"* ]]

APP_PATH="$APP_DIR/base.apk"
rm "$APP_DIR/config.arm64_v8a.apk"
if extract_app_hash >/dev/null; then
    echo 'accepted an incomplete APK set' >&2
    exit 1
fi
: > "$CALLS"
if install_app "$APP_PATH"; then
    echo 'installed an incomplete APK set' >&2
    exit 1
fi
calls=$(<"$CALLS")
[[ "$calls" != *" install "* ]]
echo 'Lepton split APK tests passed'
