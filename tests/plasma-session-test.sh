#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
SESSION="$ROOT/system_files/usr/libexec/armada/armada-plasma-session"
LIB="$ROOT/system_files/usr/lib/armada/plasma-session-lib"
SESSION_SELECT="$ROOT/system_files/usr/libexec/os-session-select"
SESSIONS="$ROOT/system_files/usr/share/wayland-sessions"
tmp="$(mktemp -d)"
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf -- "$tmp"' EXIT

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

source "$LIB"
wallet="$ROOT/system_files/usr/share/armada/kwalletd"
(
    export XDG_DATA_HOME="$tmp/wallet" ARMADA_WALLET_PATH="$wallet"
    armada_plasma_default_wallet
    cmp "$wallet/kdewallet.kwl" "$XDG_DATA_HOME/kwalletd/kdewallet.kwl"
    cmp "$wallet/kdewallet.salt" "$XDG_DATA_HOME/kwalletd/kdewallet.salt"
    echo mine >"$XDG_DATA_HOME/kwalletd/kdewallet.kwl"
    armada_plasma_default_wallet
    [[ "$(<"$XDG_DATA_HOME/kwalletd/kdewallet.kwl")" == mine ]]
)
state="$tmp/state.toml"
[[ "$(armada_plasma_shell "$state")" == desktop ]]
printf 'desktop_session = "armada-plasma.desktop"\n' >"$state"
[[ "$(armada_plasma_shell "$state")" == desktop ]]
printf '[x]\ndesktop_session="armada-plasma-mobile.desktop"\n' >"$state"
[[ "$(armada_plasma_shell "$state")" == mobile ]]
printf 'desktop_session = "plasma.desktop"\n' >"$state"
[[ "$(armada_plasma_shell "$state")" == desktop ]]

grep -qx 'Exec=/usr/libexec/armada/armada-plasma-session standalone' "$SESSIONS/armada-plasma.desktop"
grep -qx 'Exec=/usr/libexec/armada/armada-plasma-session standalone mobile' "$SESSIONS/armada-plasma-mobile.desktop"
grep -qx 'exec /usr/libexec/armada/armada-plasma-session nested' "$ROOT/system_files/usr/bin/armada-nested-desktop"
[[ -x "$ROOT/system_files/usr/bin/armada-nested-desktop" && -x "$SESSION" ]]
[[ "$(<"$ROOT/system_files/usr/share/armada/plasma/nested/kwinrc")" == $'[Wayland]\nVirtualKeyboardMode=2' ]]
keyboard_config="$ROOT/system_files/etc/xdg/kwinrc"
[[ "$ROOT/system_files/usr/share/armada/plasma/keyboard/kwinrc" -ef "$keyboard_config" ]]
[[ "$(<"$keyboard_config")" == $'[Wayland]\nInputMethod=/usr/share/applications/org.kde.plasma.keyboard.desktop\nVirtualKeyboardEnabled=true\n\n[Xwayland]\nXwaylandEisNoPromptApps=steam\n\n[Plugins]\ngamecontrollerEnabled=true' ]]

[[ "$(<"$ROOT/system_files/etc/xdg/plasmamobilerc")" == $'[General]\nalwaysShowKeyboardToggleOnNavigationPanel=true\n\n[InitialStart]\nwizardRun=true' ]]
# Fedora's Plasma Mobile needs two taps on that button while a text field has the focus.
grep -Fq /packages/plasma-mobile/ "$ROOT/build_files/12-armada-packages.sh"
for patch in "$ROOT"/packages/plasma-mobile/patches/*.patch; do
    grep -Fq ": ${patch##*/}\"" "$ROOT/packages/plasma-mobile/build.sh"
    grep -Fq "\`patches/${patch##*/}\`" "$ROOT/packages/plasma-mobile/PATCHES.md"
done
# Every Plasma session without a wallpaper of its own shows Armada's.
[[ -f "$ROOT/system_files/usr/share/wallpapers/Armada/metadata.json" ]]
compgen -G "$ROOT/system_files/usr/share/wallpapers/Armada/contents/images/*x*.png" >/dev/null
grep -Fxq 'ln -sfn Armada /usr/share/wallpapers/Default' "$ROOT/build_files/40-vendor-system-files.sh"
# Home screens from earlier releases get the dock of new ones.
new_dock="$ROOT/system_files/usr/share/plasma/look-and-feel/org.fedoraproject.fedora.mobile/contents/plasmoidsetupscripts/org.kde.plasma.mobile.homescreen.folio.js"
old_dock="$ROOT/system_files/usr/share/plasma/shells/org.kde.plasma.mobileshell/contents/updates/armada-dock.js"
grep -Fq 'applet.writeConfig("showFavoritesBarBackground", false);' "$new_dock"
grep -Fq 'homeScreen.writeConfig("showFavoritesBarBackground", false);' "$old_dock"
dock_apps() { sed -n "/$2/,/^\]/p" "$1" | grep -o '[A-Za-z0-9.]*\.desktop'; }
[[ -n "$(dock_apps "$new_dock" '"Favourites"')" ]]
[[ "$(dock_apps "$new_dock" '"Favourites"')" == "$(dock_apps "$old_dock" 'newDefault = ')" ]]

mkdir -p "$tmp/bin" "$tmp/run" "$tmp/drm"/card1-DSI-{1,2}
echo 1080x1920 >"$tmp/drm/card1-DSI-1/modes"
echo 1280x960 >"$tmp/drm/card1-DSI-2/modes"
log="$tmp/log"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf '\''systemctl %s\n'\'' "$*" >>"$ARMADA_TEST_LOG"' \
    'case "$2 $4" in' \
    '    "is-active gamescope-session-plus@steam.service") [[ "${ARMADA_TEST_GAME_MODE:-1}" == 1 ]] ;;' \
    '    "is-active armada-plasma-nested-*.service") [[ -n "${ARMADA_TEST_NESTED_UNITS:-}" ]] ;;' \
    '    "is-enabled armada-bottom-screen.service") [[ "${ARMADA_TEST_BOTTOM_ENABLED:-1}" == 1 ]] ;;' \
    'esac || exit 3' \
    '[[ "$2" != stop || "${ARMADA_TEST_STOP_FAILS:-0}" == 0 ]] || exit 1' \
    'if [[ "$2" == list-units ]]; then' \
    '    for unit in ${ARMADA_TEST_NESTED_UNITS:-}; do printf '\''%s loaded active running\n'\'' "$unit"; done' \
    'fi' \
    >"$tmp/bin/systemctl"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    '[[ "${ARMADA_TEST_SYSTEMD_RUN_FAILS:-0}" == 0 ]] || exit 1' \
    'printf '\''systemd-run %s\n'\'' "$*" >>"$ARMADA_TEST_LOG"' \
    >"$tmp/bin/systemd-run"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf '\''%s\0'\'' "$@" >"$ARMADA_TEST_ARGS"' \
    'env | sort >"$ARMADA_TEST_ENV"' \
    >"$tmp/bin/dbus-run-session"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf '\''%s\n'\'' "$* $XDG_CONFIG_DIRS $QT_QPA_PLATFORM" >"$ARMADA_TEST_ENVMANAGER"' \
    >"$tmp/bin/envmanager"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf '\''%s\n'\'' "$(readlink "$XDG_CONFIG_HOME/plasmashellrc")" "$DESKTOP_SESSION" "$XDG_SESSION_TYPE" "${TEST_UNTOUCHED-unset}" >"$ARMADA_TEST_ARGS"' \
    'env | sort >"$ARMADA_TEST_ENV"' \
    >"$tmp/bin/startplasma"
printf '%s\n' '#!/usr/bin/env bash' 'echo ARMADA_PRIMARY_CONNECTOR=DSI-1' 'echo ARMADA_SECONDARY_CONNECTOR=DSI-2' >"$tmp/bin/device-env"
printf '%s\n' '#!/usr/bin/env bash' 'printf '\''%s\n'\'' "$* $XDG_CONFIG_DIRS" >"$ARMADA_TEST_KREADCONFIG"' 'echo test.theme' >"$tmp/bin/kreadconfig"
chmod +x "$tmp/bin"/*
theme_defaults="$tmp/data/plasma/look-and-feel/test.theme/contents/defaults"
mkdir -p "${theme_defaults%/*}"
printf '%s\n' '# comment' '[kdeglobals][KDE]' 'widgetStyle=Breeze' '' '[kdeglobals][General]' 'ColorScheme=TestLight' \
    '[Wallpaper]' 'Image=Default' '[plasmarc][Theme]' 'name=breeze-dark' '[kwinrc][org.kde.kdecoration2]' 'theme=Breeze' \
    '[../escape][x]' 'a=b' >"$theme_defaults"
mkdir -p "$tmp/data/color-schemes"
printf '%s\n' '[Colors:Window]' 'BackgroundNormal=1,2,3' '[General]' 'Name=Test' '[KDE]' 'contrast=4' \
    '[WM]' 'activeBackground=4,5,6' >"$tmp/data/color-schemes/TestLight.colors"

session() {
    local home=$1
    shift
    env -i \
        HOME=/test/home USER=armada LANG=C.UTF-8 LANGUAGE=de LC_TIME=de_DE.UTF-8 "${display[@]}" \
        XDG_RUNTIME_DIR="$tmp/run" XDG_CONFIG_HOME="$home" XDG_DATA_DIRS=/test/share XDG_SESSION_ID=9 \
        "${cache[@]}" \
        PATH="/steam/runtime/bin:$PATH" LD_PRELOAD= LC_ALL=C QT_QPA_PLATFORM=xcb QT_IM_MODULE=steam \
        GTK_IM_MODULE=Steam SteamAppId=1 STEAM_COMPAT_APP_ID=1 XCURSOR_THEME=steam VK_INSTANCE_LAYERS=x \
        XDG_CONFIG_DIRS=/steam/xdg XDG_CURRENT_DESKTOP=gamescope XDG_SESSION_TYPE=x11 \
        GAMESCOPE_WAYLAND_DISPLAY=gamescope-0 DBUS_SESSION_BUS_ADDRESS=unix:path=/steam/bus \
        'BASH_FUNC_short_session_recover%%=() { :; }' TEST_UNTOUCHED=1 \
        ARMADA_SYSTEMCTL="$tmp/bin/systemctl" ARMADA_SYSTEMD_RUN="$tmp/bin/systemd-run" \
        ARMADA_DBUS_RUN_SESSION="$tmp/bin/dbus-run-session" ARMADA_KWIN_WAYLAND=/test/kwin \
        ARMADA_PLASMA_MOBILE_ENVMANAGER="$tmp/bin/envmanager" ARMADA_STARTPLASMA="$tmp/bin/startplasma" \
        ARMADA_LOGGER=/usr/bin/true ARMADA_PLASMA_SESSION_LIB="$LIB" ARMADA_DRM_PATH="$tmp/drm" \
        ARMADA_TEST_LOG="$log" ARMADA_TEST_ARGS="$tmp/args" ARMADA_TEST_ENV="$tmp/env" \
        ARMADA_TEST_ENVMANAGER="$tmp/envmanager" ARMADA_DEVICE_ID=test-device \
        ARMADA_DEVICE_ENV="$tmp/bin/device-env" XDG_DATA_HOME="$tmp/data" \
        ARMADA_WALLET_PATH="$wallet" \
        ARMADA_KREADCONFIG="$tmp/bin/kreadconfig" ARMADA_TEST_KREADCONFIG="$tmp/kreadconfig" \
        "${extra[@]}" \
        "$SESSION" "$@"
}
display=(DISPLAY=:7)
cache=(XDG_CACHE_HOME="$tmp/cache")
extra=()
switchable=/usr/share/armada/plasma/switchable
shell_command() {
    echo "/usr/bin/sh -c '/usr/bin/dbus-update-activation-environment DISPLAY WAYLAND_DISPLAY; exec /usr/bin/plasmashell${*:+ $*}'"
}
args() {
    mapfile -d '' -t actual <"$tmp/args"
}
envval() {
    sed -n "s/^$1=//p" "$tmp/env"
}
expect_args() {
    args
    [[ "${#actual[@]}" == "$#" ]] || fail "expected $# arguments, got ${#actual[@]}: ${actual[*]}"
    local i=0 want
    for want in "$@"; do
        [[ "${actual[$i]}" == "$want" ]] || fail "argument $i: expected '$want', got '${actual[$i]}'"
        i=$((i + 1))
    done
}

if session "$tmp/none" 2>/dev/null; then fail 'accepted a missing surface'; fi
if session "$tmp/none" desktop 2>/dev/null; then fail 'accepted an unknown surface'; fi
if session "$tmp/none" bottom tablet 2>/dev/null; then fail 'accepted an unknown shell'; fi

home="$tmp/standalone"
session "$home" standalone
[[ "$(<"$tmp/args")" == $'plasmashellrc.desktop\nplasma\nwayland\n1' ]]
[[ -e "$tmp/data/kwalletd/kdewallet.kwl" ]]
session "$home" standalone mobile
[[ "$(<"$tmp/args")" == $'plasmashellrc.mobile\nplasma-mobile\nwayland\n1' ]]
fedora_defaults=/usr/share/kde-settings/kde-profile/default/xdg
[[ "$(envval XDG_CONFIG_DIRS)" == "$fedora_defaults" ]]
[[ "$(envval XDG_DATA_DIRS)" == "$switchable:/test/share" ]]
session "$home" standalone desktop
[[ "$(<"$tmp/args")" == $'plasmashellrc.desktop\nplasma\nwayland\n1' ]]
[[ ! -e "$home/armada" ]]
[[ "$(envval XDG_CACHE_HOME)" == "$tmp/cache" && ! -e "$tmp/cache/armada" ]]

home="$tmp/bottom"
mkdir -p "$home"
printf 'shared kwin settings\n' >"$home/kwinrc"
printf 'shared outputs\n' >"$home/kwinoutputconfig.json"
: >"$log"
session "$home" bottom
child_env="/usr/bin/env XDG_CONFIG_HOME='$home' XDG_CACHE_HOME='$tmp/cache'"
expect_args \
    /usr/bin/env "XDG_CONFIG_HOME=$home/armada/plasma/bottom" "XDG_CACHE_HOME=$tmp/cache/armada/plasma/bottom" /test/kwin \
    --x11-display :7 --socket armada-plasma-bottom --fullscreen --no-lockscreen --xwayland \
    --exit-with-session "$child_env $(shell_command -p org.kde.plasma.mobileshell)" \
    "$child_env /usr/libexec/kf6/polkit-kde-authentication-agent-1" \
    "/usr/bin/sh -c '/usr/bin/kscreen-doctor output.X11-0.scale.1.33 && echo 1.33 >\"\$XDG_CONFIG_HOME/scale.done\"'"
echo 1.33 >"$home/armada/plasma/bottom/scale.done"
[[ ! -s "$log" ]] || fail "bottom touched other units: $(<"$log")"
[[ "$(readlink "$home/plasmashellrc")" == plasmashellrc.mobile ]]
mobile_config_dirs=/usr/share/armada/plasma/keyboard:/test/home/.config/plasma-mobile:/etc/xdg:$fedora_defaults
[[ "$(<"$tmp/envmanager")" == "--apply-settings $mobile_config_dirs offscreen" ]]
[[ "$(<"$tmp/kreadconfig")" == "--file kdeglobals --group KDE --key LookAndFeelPackage $mobile_config_dirs" ]]
[[ -f "$ROOT/system_files$switchable/applications/armada-return-to-gamemode.desktop" ]]
theme="$home/armada/plasma/bottom/theme"
[[ "$(envval XDG_CONFIG_DIRS)" == "$theme:$mobile_config_dirs" ]]
[[ "$(cd "$theme" && echo *)" == 'kdeglobals kwinrc plasmarc' ]]
[[ "$(<"$theme/kdeglobals")" == $'[KDE]\nwidgetStyle=Breeze\n\n[General]\nColorScheme=TestLight\n[Colors:Window]\nBackgroundNormal=1,2,3\n[WM]\nactiveBackground=4,5,6' ]]
[[ "$(<"$theme/plasmarc")" == $'[Theme]\nname=breeze-dark' && "$(<"$theme/kwinrc")" == $'[org.kde.kdecoration2]\ntheme=Breeze' ]]
[[ "$(envval XDG_MENU_PREFIX)" == plasma- && "$(envval KDE_FULL_SESSION)" == true && "$(envval KDE_SESSION_VERSION)" == 6 ]]
[[ "$(envval PATH)" == /test/home/.local/bin:/test/home/bin:/usr/local/bin:/usr/bin ]]
[[ "$(envval XDG_CURRENT_DESKTOP)" == KDE && "$(envval XDG_SESSION_TYPE)" == wayland ]]
[[ "$(envval PLASMA_PLATFORM)" == phone:handset && "$(envval DISABLE_GAMESCOPE_WSI)" == 1 ]]
[[ "$(envval ARMADA_STEAM_KEYBOARD)" == 0 ]]
[[ "$(envval DISPLAY)" == :7 && "$(envval XDG_DATA_DIRS)" == /usr/share/armada/plasma/bus:/test/share && "$(envval XDG_SESSION_ID)" == 9 ]]
[[ "$(envval ARMADA_DEVICE_ID)" == test-device && "$(envval LANG)" == C.UTF-8 ]]
[[ "$(envval LANGUAGE)" == de && "$(envval LC_TIME)" == de_DE.UTF-8 ]]
for leaked in LD_PRELOAD LC_ALL QT_QPA_PLATFORM QT_IM_MODULE GTK_IM_MODULE SteamAppId STEAM_COMPAT_APP_ID \
        XCURSOR_THEME VK_INSTANCE_LAYERS GAMESCOPE_WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS TEST_UNTOUCHED \
        ARMADA_PLASMA_NESTED; do
    ! grep -q "^$leaked=" "$tmp/env" || fail "$leaked reached the bottom session"
done
! grep -q '^BASH_FUNC_' "$tmp/env" || fail 'an exported shell function reached the bottom session'
kwin="$home/armada/plasma/bottom"
[[ "$(stat -c %a "$tmp/cache/armada/plasma/bottom")" == 700 ]]
# KWin would apply a physical panel's rotation to the nested output.
[[ ! -e "$kwin/kwinoutputconfig.json" ]] || fail "the bottom screen took Desktop Mode's display settings"
for file in kwinrc kwinrulesrc kdeglobals kxkbrc kcminputrc kglobalshortcutsrc plasmakeyboardrc; do
    [[ "$(readlink "$kwin/$file")" == "../../../$file" ]]
done
[[ "$(<"$kwin/kwinrc")" == 'shared kwin settings' ]]
[[ "$(stat -c '%a %s' "$home/kglobalshortcutsrc")" == '600 0' ]] || fail 'a shared settings file was not created'

printf 'bottom scale\n' >"$kwin/kwinoutputconfig.json"
printf 'changed later\n' >"$home/kwinoutputconfig.json"
session "$home" bottom
[[ "$(<"$kwin/kwinoutputconfig.json")" == 'bottom scale' ]]
args
[[ "${actual[-1]}" == *polkit* ]] || fail 'the bottom scale was set again'
echo 1.5 >"$kwin/scale.done"
session "$home" bottom
args
[[ "${actual[-1]}" == *scale.1.33* ]] || fail 'a changed default scale was not set'

extra=(ARMADA_PLASMA_MOBILE_ENVMANAGER=/usr/bin/false)
session "$home" bottom
extra=()
args
[[ "${actual[3]}" == /test/kwin ]] || fail 'a failing settings helper kept the mobile session from starting'

session "$home" bottom desktop
args
[[ "${actual[12]}" == "$child_env $(shell_command)" ]]
[[ "$(readlink "$home/plasmashellrc")" == plasmashellrc.desktop ]]
[[ "$(envval XDG_CONFIG_DIRS)" == "$theme:/etc/xdg:$fedora_defaults" ]]
! grep -q '^PLASMA_PLATFORM=' "$tmp/env"

display=()
if session "$tmp/no-display" bottom 2>"$tmp/no-display.err"; then
    fail 'bottom started without DISPLAY'
fi
grep -q 'nested Gamescope did not provide an X11 display' "$tmp/no-display.err"
display=(DISPLAY=:7)

home="$tmp/nested"
mkdir -p "$home/steamos-manager"
printf 'desktop_session = "armada-plasma.desktop"\n' >"$home/steamos-manager/state.toml"
: >"$log"
session "$home" nested
child_env="/usr/bin/env XDG_CONFIG_HOME='$home' XDG_CACHE_HOME='$tmp/cache'"
kwin="$home/armada/plasma/nested"
expect_args \
    /usr/bin/env "XDG_CONFIG_HOME=$kwin" "XDG_CACHE_HOME=$tmp/cache/armada/plasma/nested" /test/kwin \
    --x11-display :7 --socket armada-plasma-nested --fullscreen --no-lockscreen --xwayland \
    --exit-with-session "$child_env $(shell_command)" \
    "$child_env /usr/libexec/kf6/polkit-kde-authentication-agent-1" \
    "/usr/bin/sh -c '/usr/bin/kscreen-doctor output.X11-0.scale.1.5 && echo 1.5 >\"\$XDG_CONFIG_HOME/scale.done\"'"
echo 1.5 >"$home/armada/plasma/nested/scale.done"
nested_id="$(envval ARMADA_PLASMA_NESTED)"
[[ "$nested_id" =~ ^[0-9]+$ ]]
[[ "$(<"$log")" == "systemctl --user is-active --quiet armada-plasma-nested-*.service
systemd-run --user --quiet --collect --unit=armada-plasma-nested-$nested_id $SESSION --restore-bottom $nested_id
systemctl --user stop armada-bottom-screen.service" ]] || fail "unexpected handoff: $(<"$log")"
[[ "$(envval XDG_CONFIG_DIRS)" == "/usr/share/armada/plasma/nested:$kwin/theme:/etc/xdg:$fedora_defaults" ]]
! grep -q '^QT_QPA_PLATFORM=\|^SteamAppId=' "$tmp/env"
for file in kwinrc kwinrulesrc kdeglobals kxkbrc kcminputrc kglobalshortcutsrc plasmakeyboardrc; do
    [[ "$(readlink "$kwin/$file")" == "../../../$file" ]]
done

printf 'desktop_session = "armada-plasma-mobile.desktop"\n' >"$home/steamos-manager/state.toml"
session "$home" nested
expect_args \
    /usr/bin/env "XDG_CONFIG_HOME=$kwin" "XDG_CACHE_HOME=$tmp/cache/armada/plasma/nested" /test/kwin \
    --x11-display :7 --socket armada-plasma-nested --fullscreen --no-lockscreen --xwayland \
    --exit-with-session "$child_env $(shell_command -p org.kde.plasma.mobileshell)" \
    "$child_env /usr/libexec/kf6/polkit-kde-authentication-agent-1"
[[ "$(envval XDG_CONFIG_DIRS)" == "/usr/share/armada/plasma/nested:$kwin/theme:$mobile_config_dirs" ]]
session "$home" nested desktop
args
[[ "${#actual[@]}" == 14 && "${actual[12]}" == "$child_env $(shell_command)" ]]

[[ "$(envval XDG_DATA_DIRS)" == "/usr/share/armada/plasma/bus:$switchable:/test/share" ]]

home="$tmp/locale"
mkdir -p "$home/armada/plasma/bottom/theme"
: >"$home/armada/plasma/bottom/theme/kcminputrc"
printf '%s\n' '[Formats]' 'LANG=POSIX' 'LC_TIME=POSIX' 'PATH=/bad' 'LC_TIME[$i]=bad' 'LC_NUMERIC=' '[Translations]' 'LANGUAGE=pt:en' >"$home/plasma-localerc"
session "$home" bottom desktop
[[ "$(envval LANG) $(envval LC_TIME) $(envval LANGUAGE)" == 'POSIX POSIX pt:en' && "$(envval PATH)" != /bad ]]
[[ ! -e "$home/armada/plasma/bottom/theme/kcminputrc" ]] || fail 'an old theme file was kept'
! grep -q '^LC_NUMERIC=' "$tmp/env" || fail 'an empty locale setting was exported'
rm "$tmp/data/color-schemes/TestLight.colors"
session "$home" bottom desktop || fail 'a missing color scheme kept the session from starting'
extra=(ARMADA_KREADCONFIG=/usr/bin/false)
session "$home" bottom desktop || fail 'an unknown theme kept the session from starting'
extra=()

home="$tmp/default-cache-config"
cache=()
extra=(HOME="$tmp/default-cache-home")
session "$home" bottom desktop
args
[[ "${actual[2]}" == "XDG_CACHE_HOME=$tmp/default-cache-home/.cache/armada/plasma/bottom" ]]
[[ "${actual[12]}" == "/usr/bin/env XDG_CONFIG_HOME='$home' XDG_CACHE_HOME='$tmp/default-cache-home/.cache' $(shell_command)" ]]
[[ -d "$tmp/default-cache-home/.cache/armada/plasma/bottom" ]]

cache_home="$tmp/cache path 'quoted'"
cache=(XDG_CACHE_HOME="$cache_home")
extra=()
session "$home" bottom desktop
args
[[ "${actual[2]}" == "XDG_CACHE_HOME=$cache_home/armada/plasma/bottom" ]]
child_command=${actual[12]% "$(shell_command)"}
[[ "$(XDG_CACHE_HOME="$cache_home/armada/plasma/bottom" bash -c "$child_command /usr/bin/printenv XDG_CACHE_HOME")" == "$cache_home" ]]
[[ "$(stat -c %a "$cache_home/armada/plasma/bottom")" == 700 ]]
cache=(XDG_CACHE_HOME="$tmp/cache")

: >"$log"
extra=(ARMADA_TEST_NESTED_UNITS=armada-plasma-nested-1.service)
if session "$home" nested 2>"$tmp/dup.err"; then
    fail 'a second nested session started'
fi
grep -q 'already running' "$tmp/dup.err"
! grep -q 'stop\|systemd-run' "$log"
: >"$log"
extra=(ARMADA_TEST_SYSTEMD_RUN_FAILS=1)
if session "$home" nested 2>/dev/null; then
    fail 'nested started without its unit'
fi
extra=()
! grep -q stop "$log" || fail 'the bottom shell was stopped with nothing to bring it back'
: >"$log"
extra=(ARMADA_TEST_STOP_FAILS=1)
if session "$home" nested 2>/dev/null; then
    fail 'nested started although the bottom shell did not stop'
fi
grep -q -- '--restore-bottom' "$log" || fail 'a failed stop left nothing to bring the bottom shell back'
extra=()

home="$tmp/legacy"
mkdir -p "$home"
printf 'legacy desktop settings\n' >"$home/plasmashellrc"
session "$home" bottom
[[ "$(<"$home/plasmashellrc.desktop")" == 'legacy desktop settings' && ! -s "$home/plasmashellrc.mobile" ]]
home="$tmp/conflict"
mkdir -p "$home"
printf 'active settings\n' >"$home/plasmashellrc"
printf 'saved settings\n' >"$home/plasmashellrc.desktop"
session "$home" bottom
[[ "$(readlink "$home/plasmashellrc")" == plasmashellrc.mobile ]]
[[ "$(<"$home/plasmashellrc.conflict")" == 'active settings' && "$(<"$home/plasmashellrc.desktop")" == 'saved settings' ]]
session "$home" standalone
[[ "$(<"$tmp/args")" == $'plasmashellrc.desktop\nplasma\nwayland\n1' ]]

restore() {
    : >"$log"
    env XDG_RUNTIME_DIR="$tmp/run" ARMADA_SYSTEMCTL="$tmp/bin/systemctl" ARMADA_PLASMA_SESSION_LIB="$LIB" \
        ARMADA_TEST_LOG="$log" "$@"
}
started() {
    grep -qx 'systemctl --user start armada-bottom-screen.service' "$log"
}
exited_pid=$(bash -c 'echo $$')
restore "$SESSION" --restore-bottom "$exited_pid"
started || fail 'the bottom shell was not restored'
restore ARMADA_TEST_NESTED_UNITS="armada-plasma-nested-$exited_pid.service" "$SESSION" --restore-bottom "$exited_pid"
started || fail 'its own unit kept the bottom shell from restoring'
restore ARMADA_TEST_NESTED_UNITS="armada-plasma-nested-$exited_pid.service armada-plasma-nested-7.service" "$SESSION" --restore-bottom "$exited_pid"
! started || fail 'the bottom shell was restored under a relaunched nested session'
restore ARMADA_TEST_GAME_MODE=0 "$SESSION" --restore-bottom "$exited_pid"
! started || fail 'the bottom shell was restored outside Game Mode'
restore ARMADA_TEST_BOTTOM_ENABLED=0 "$SESSION" --restore-bottom "$exited_pid"
! started || fail 'a disabled bottom shell was restored'

ARMADA_PLASMA_NESTED="$exited_pid" sleep 3 &
straggler=$!
sleep 0.3
restore "$SESSION" --restore-bottom "$exited_pid" &
watcher=$!
sleep 1
! started || fail 'the bottom shell was restored while the nested session still had processes'
wait "$straggler" "$watcher"
started || fail 'the bottom shell was not restored after the nested session drained'

sleep 2 &
launcher=$!
restore "$SESSION" --restore-bottom "$launcher" &
watcher=$!
sleep 1
! started || fail 'the bottom shell was restored while the launcher was still running'
wait "$launcher" "$watcher"
started || fail 'the bottom shell was not restored after the launcher exited'

restore "$SESSION" --start-bottom
started
: >"$log"
( exec 9<>"$tmp/run/armada-plasma-session.lock"; flock 9; sleep 2 ) &
holder=$!
sleep 0.3
env XDG_RUNTIME_DIR="$tmp/run" ARMADA_SYSTEMCTL="$tmp/bin/systemctl" ARMADA_PLASMA_SESSION_LIB="$LIB" \
    ARMADA_TEST_LOG="$log" "$SESSION" --start-bottom &
waiter=$!
sleep 1
[[ ! -s "$log" ]] || fail 'a bottom start did not wait for the handoff lock'
wait "$holder" "$waiter"
started || fail 'the bottom start did not run once the lock was free'
restore ARMADA_TEST_NESTED_UNITS=armada-plasma-nested-7.service "$SESSION" --start-bottom
! started || fail 'the bottom shell was started under a nested session'

printf '%s\n' '#!/usr/bin/env bash' 'printf '\''%s\n'\'' "$* ${DBUS_SESSION_BUS_ADDRESS-unset}" >"$SELECT_LOG"' >"$tmp/bin/steamosctl"
chmod +x "$tmp/bin/steamosctl"
select_session() {
    : >"$tmp/select-log"
    env -u ARMADA_PLASMA_NESTED DBUS_SESSION_BUS_ADDRESS=unix:path=/private XDG_RUNTIME_DIR=/run/user/test \
        SELECT_LOG="$tmp/select-log" ARMADA_STEAMOSCTL="$tmp/bin/steamosctl" ARMADA_PLASMA_SESSION_LIB="$LIB" "$@"
}
marker="test-$$-$RANDOM"
ARMADA_PLASMA_NESTED="$marker" sleep 60 &
inside=$!
ARMADA_PLASMA_NESTED="other-$marker" sleep 60 &
outside=$!
sleep 0.2
select_session ARMADA_PLASMA_NESTED="$marker" bash "$SESSION_SELECT" gamescope
[[ ! -s "$tmp/select-log" ]]
wait "$inside" && fail 'a nested process survived Return to Game Mode'
kill -0 "$outside"
kill "$outside"
select_session bash "$SESSION_SELECT" gamescope
[[ "$(<"$tmp/select-log")" == 'switch-to-game-mode unix:path=/private' ]]
select_session ARMADA_PLASMA_NESTED="$marker" bash "$SESSION_SELECT" desktop
[[ "$(<"$tmp/select-log")" == 'switch-to-desktop-mode unix:path=/run/user/test/bus' ]]

echo 'plasma session tests passed'
