#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
LAUNCH_STEAM="$ROOT/system_files/usr/libexec/armada/launch-steam"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

steam_root="$tmp/Steam"
package="$steam_root/package"
args_file="$tmp/args"
mkdir -p "$steam_root/steamrtarm64" "$package"
printf '%s\n' '#!/usr/bin/env bash' 'printf '\''%s\n'\'' "$@" >"$ARGS_FILE"' >"$steam_root/steamrtarm64/steam"
chmod +x "$steam_root/steamrtarm64/steam"

launch() {
    rm -f "$args_file"
    env HOME="$tmp" STEAM_ROOT="$steam_root" ARGS_FILE="$args_file" \
        GAMESCOPE_WAYLAND_DISPLAY= "$LAUNCH_STEAM" "$@" 2>"$tmp/stderr"
}
args() { tr '\n' ' ' <"$args_file" | sed 's/ $//'; }
fail() { echo "FAIL: $*" >&2; exit 1; }
expect_args() { [[ "$(args)" == "$1" ]] || fail "$2: got '$(args)', want '$1'"; }

# No package dir at all.
rm -rf "$package"
launch -gamepadui
expect_args "-clientbeta linux_arm64_stable -gamepadui" "no package dir"
mkdir -p "$package"

# Fresh home: no beta file, no install records.
launch -gamepadui -steamdeck
expect_args "-clientbeta linux_arm64_stable -gamepadui -steamdeck" "fresh home"
[[ ! -e "$package/steam_client_steamdeck_stable_linuxarm64.manifest" ]] || fail "fresh home kept a beta manifest"

# Old image seed: the updater installed under the beta file's name, so its
# manifest is accurate and stays (offline starts still know the version).
printf 'steamdeck_stable' >"$package/beta"
echo old >"$package/steam_client_steamdeck_stable_linuxarm64.manifest"
touch "$package/steam_client_steamdeck_stable_linuxarm64.installed"
launch -gamepadui
[[ "$(cat "$package/steam_client_steamdeck_stable_linuxarm64.manifest")" == old ]] || fail "accurate beta manifest removed"

# Channel installed last: its manifest is mirrored under the beta file's name.
sleep 0.01
echo '"version" "42"' >"$package/steam_client_linux_arm64_stable_linuxarm64.manifest"
touch "$package/steam_client_linux_arm64_stable_linuxarm64.installed"
launch -gamepadui
cmp -s "$package/steam_client_linux_arm64_stable_linuxarm64.manifest" \
    "$package/steam_client_steamdeck_stable_linuxarm64.manifest" || fail "channel manifest not mirrored"

# Beta file without a trailing newline selects the beta channel.
printf 'steamdeck_publicbeta' >"$package/beta"
launch -gamepadui
expect_args "-clientbeta linux_arm64_publicbeta -gamepadui" "beta channel"
sleep 0.01
echo '"version" "43"' >"$package/steam_client_linux_arm64_publicbeta_linuxarm64.manifest"
touch "$package/steam_client_linux_arm64_publicbeta_linuxarm64.installed"
launch -gamepadui
cmp -s "$package/steam_client_linux_arm64_publicbeta_linuxarm64.manifest" \
    "$package/steam_client_steamdeck_publicbeta_linuxarm64.manifest" || fail "beta channel manifest not mirrored"

# Back to stable after the beta channel installed: the stale stable mirror
# would claim the stable client is present, so it must go.
printf 'steamdeck_stable\n' >"$package/beta"
launch -gamepadui
[[ ! -e "$package/steam_client_steamdeck_stable_linuxarm64.manifest" ]] || fail "stale mirror kept after a channel switch"
sleep 0.01
touch "$package/steam_client_linux_arm64_stable_linuxarm64.installed"
launch -gamepadui
cmp -s "$package/steam_client_linux_arm64_stable_linuxarm64.manifest" \
    "$package/steam_client_steamdeck_stable_linuxarm64.manifest" || fail "manifest not mirrored after switching back"

# Desktop Mode keeps its -steamdeck and gets the channel too.
launch --desktop steam://open/games
expect_args "-steamdeck -clientbeta linux_arm64_stable steam://open/games" "desktop"

# Desktop Mode starts Steam again when it asks for a restart, and only then.
# Game Mode leaves that to its session.
cat >"$steam_root/steamrtarm64/steam" <<'STEAM'
#!/usr/bin/env bash
echo "$*" >>"$ARGS_FILE"
(($(wc -l <"$ARGS_FILE") < 3)) && exit 42
exit "${LAST_STATUS:-0}"
STEAM
starts() { wc -l <"$args_file"; }
launch --desktop steam://open/games
[[ "$(starts)" == 3 ]] || fail "desktop restart: $(starts) starts, want 3"
[[ "$(sort -u "$args_file")" == "-steamdeck -clientbeta linux_arm64_stable steam://open/games" ]] \
    || fail "desktop restart changed the arguments: $(cat "$args_file")"
status=0
LAST_STATUS=7 launch --desktop || status=$?
[[ "$status" == 7 && "$(starts)" == 3 ]] || fail "desktop exit status: got $status after $(starts) starts, want 7 after 3"
status=0
launch -gamepadui || status=$?
[[ "$status" == 42 && "$(starts)" == 1 ]] || fail "Game Mode: got $status after $(starts) starts, want 42 after 1"

echo "steam-client-channel-test: ok"
