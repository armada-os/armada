#!/bin/bash
set -euxo pipefail

cp -a /ctx/system_files/. /
PYTHONPATH=/usr/lib/armada python3 /ctx/build_files/controller_index.py /usr/lib/armada/devices \
    > /usr/share/armada/integrated-controllers.json

sed -i 's|^export XDG_CONFIG_DIRS="|&/usr/share/armada/plasma/keyboard:|' /usr/bin/startplasmamobile
grep -q '^export XDG_CONFIG_DIRS="/usr/share/armada/plasma/keyboard:' /usr/bin/startplasmamobile

# Colors are shared with the desktop session, so both default to dark.
mobile_defaults=/usr/share/plasma/look-and-feel/org.fedoraproject.fedora.mobile/contents/defaults
sed -i 's/^ColorScheme=BreezeLight$/ColorScheme=BreezeDark/; s/^Theme=breeze$/Theme=breeze-dark/' "${mobile_defaults}"
grep -qx 'ColorScheme=BreezeDark' "${mobile_defaults}"
grep -qx 'Theme=breeze-dark' "${mobile_defaults}"
test -f "/usr/share/plasma/look-and-feel/$(sed -n 's/^LookAndFeelPackage=//p' /etc/xdg/kdeglobals)/contents/defaults"

# The SSC registry is only valid for the ADSP firmware it was captured with;
# see packages/armada-ssc/README.md.
for source in /usr/share/armada/ssc/*/SOURCE; do
    hashes=$(sed -n 's/^adsp_sha256=//p' "${source}")
    [[ -n ${hashes} ]] || {
        echo "ERROR: ${source} records no ADSP firmware hashes; recapture" >&2
        exit 1
    }
    for entry in ${hashes}; do
        firmware="/usr/lib/firmware/${entry%%:*}"
        shipped=$(sha256sum "${firmware}" 2>/dev/null | cut -d' ' -f1)
        [[ ${shipped} == "${entry#*:}" ]] || {
            echo "ERROR: ${source} was captured with a different ${firmware}; recapture on an image that runs it" >&2
            exit 1
        }
    done
done

# feedbackd's role-routing sinks can wedge Steam audio during session startup.
rm -f /usr/share/wireplumber/wireplumber.conf.d/media-role-nodes.conf

# chronyd slows the clock by up to 8.3% to correct it, which starves PipeWire's
# timers and makes sound crackle. 500 ppm is the kernel's own NTP limit.
grep -q '^makestep' /etc/chrony.conf
echo 'maxslewrate 500' >> /etc/chrony.conf

# CachyOS Proton's ARM64 GStreamer asks for Arch's libbz2 soname.
ln -sf libbz2.so.1 /usr/lib64/libbz2.so.1.0

# Some AppImages link zlib's unversioned development soname.
ln -sf libz.so.1 /usr/lib64/libz.so

# Upstream's thunk overlays miss the Arch guest's library dirs, so append them.
python3 /usr/lib/armada/armada_fex_thunks.py /usr/share/fex-emu/ThunksDB.json

# The vendored entries land after the RPM scriptlets ran, so mimeinfo.cache
# would not otherwise list them.
update-desktop-database -q /usr/share/applications

# Likewise, the icon cache would not list steam.png.
gtk-update-icon-cache -q --force /usr/share/icons/hicolor

# Status text font for armada-splash (falls back to its embedded bitmap font
# if this link dangles). Static face: stb_truetype renders a VF's default
# instance only. Exact name: condensed faces sort first.
splash_font="$(rpm -ql google-noto-sans-mono-fonts | grep -m1 '/NotoSansMono-SemiBold\.ttf$')"
[ -n "${splash_font}" ]
ln -sf "${splash_font}" /usr/share/armada/splash/font.ttf

# mkbootimg must be present for on-device /KERNEL rebuilds after OTA.
install -Dpm 0755 /ctx/build_files/vendor/mkbootimg/mkbootimg.py /usr/libexec/armada/mkbootimg.py
install -Dpm 0755 /ctx/build_files/vendor/mkbootimg/gki/generate_gki_certificate.py /usr/libexec/armada/gki/generate_gki_certificate.py
sha256sum -c <<'EOF'
37d84b3d162e0bc62e36c1f4e1c63c85ea0caa9f29be023eb2f8efe006ad948c  /usr/libexec/armada/mkbootimg.py
1bb1feec68a13da18d581aa2c631798f86f6bc10b55d587b2dd31446a0f8a203  /usr/libexec/armada/gki/generate_gki_certificate.py
EOF

chmod 0755 /usr/libexec/armada/*
chmod 0755 /usr/libexec/os-session-select

sed -i '/const allPanels/,$d' /usr/share/plasma/layout-templates/org.kde.plasma.desktop.defaultPanel/contents/layout.js
sed -i '$r /usr/share/plasma/shells/org.kde.plasma.desktop/contents/updates/armada-pins.js' /usr/share/plasma/layout-templates/org.kde.plasma.desktop.defaultPanel/contents/layout.js

# Terminal-only tools, and a keyboard that is chosen in System Settings
sed -i '/^\[Desktop Entry\]$/a NoDisplay=true' /usr/share/applications/{btop,htop,wheekboard-uinput}.desktop

# plasma-mobile's task switcher does not load with Qt 6.12
# (https://invent.kde.org/plasma/plasma-mobile/-/commit/8e8ad172b10c64f989dff50c34435a0c4988a819).
# Remove once plasma-mobile 6.8.5 ships.
sed -i 's/function setTaskOffsetValue(value: int,/function setTaskOffsetValue(value,/' /usr/share/kwin/effects/mobiletaskswitcher/contents/ui/TaskList.qml

find /etc/NetworkManager/system-connections -name '*.nmconnection' -exec chmod 0600 {} + -exec chown root:root {} + 2>/dev/null || true

# Fedora's default VT console opens the display, which the splash and gamescope own.
dnf5 -y remove --no-autoremove kmscon
systemctl enable getty@.service
systemctl disable getty@tty1.service
systemctl disable sshd.service || true
systemctl disable armada-mtp.service || true
systemctl enable sddm.service
systemctl enable armada-session-default.service
systemctl enable seatd.service
systemctl enable armada-input-calibration.service
systemctl enable armada-controller-type.service
systemctl enable inputplumber.service
systemctl enable inputplumber-suspend.service
systemctl enable armada-ssc.service
systemctl enable armada-guestos.service
systemctl enable armada-container-binfmt.service
systemctl enable usr-share-guestos-android.mount
systemctl enable armada-device-quirks.service
systemctl enable armada-panel-calibration.service
systemctl enable armada-rgb.service
systemctl enable armada-rgb-brightness-watch.service
systemctl enable armada-rgb-brightness-watch.path
systemctl enable armada-fixups.service
systemctl enable armada-update-reserve.service
systemctl enable armada-installer-visibility.service
systemctl enable armada-steamapps.service
systemctl enable armada-powerd.service
systemctl enable armada-control.service
systemctl enable steamos-manager.service
systemctl --global enable steamos-manager.service
systemctl --global enable steamos-manager-session-cleanup.service
systemctl --global enable armada-steam-default-session.service
systemctl --global enable armada-steam-charging-eta.service
systemctl --global enable armada-steam-file-picker.service
systemctl enable armada-bootimg-sync.service
systemctl enable armada-esp-rename.service
systemctl enable armada-boot-hotkeys.service
systemctl enable armada-flatpak-setup.service
systemctl enable armada-waydroid-input.service
systemctl enable armada-splash-stall.service
systemctl enable armada-splash-early.service
systemctl enable armada-splash-reboot-screen.service
systemctl enable armada-splash-poweroff-screen.service

# logind's "reboot implies set-wall-message" annotation lets Steam re-enable
# the reboot wall past the deny rule; the pre-check fails loud on a reformat.
login1_policy=/usr/share/polkit-1/actions/org.freedesktop.login1.policy
if ! grep -q 'imply.*set-wall-message' "${login1_policy}"; then
    echo "ERROR: expected set-wall-message imply annotation not found in ${login1_policy}"
    exit 1
fi
sed -i '/imply.*set-wall-message/d' "${login1_policy}"

systemctl disable waydroid-container.service

# Updates are manual (Steam UI / steamos-update). The base image enables this
# timer, which would auto-pull multi-GB images on metered tethering. Opt in with
# `systemctl unmask --now bootc-fetch-apply-updates.timer`.
systemctl mask bootc-fetch-apply-updates.timer

# bootupd targets UEFI bootloaders.
systemctl mask bootloader-update.service

# irqbalance re-spreads IRQs across all cores, overriding Armada's IRQ affinity policy.
systemctl mask irqbalance.service

# Only cdsprpcd runs; hexagonrpcd and armada-ssc own the other DSPs.
systemctl mask adsprpcd.service adsprpcd@.service adsprpcd_audiopd.service adsprpcd_audiopd@.service \
    sdsprpcd.service cdsp1rpcd.service cdsprpcd@.service gdsp0rpcd.service gdsp1rpcd.service

systemctl mask armada-save-devcoredump@.service

# Only plain suspend is supported (via the suspend-dispatch drop-in); mask the rest.
systemctl mask systemd-hibernate.service systemd-hybrid-sleep.service systemd-suspend-then-hibernate.service

# systemd-backlight restores a stale (often near-dark) level mid-boot, fighting
# the splash's fixed 50% default; Steam persists the user's brightness itself.
systemctl mask systemd-backlight@.service

# We ship the flathub repo by default, the fedora repo only contains a subset of
# the same apps that are in flathub, so we mask it to avoid confusion and issues.
systemctl mask flatpak-add-fedora-repos.service

# No CEC hardware on any Armada device.
systemctl --global mask steamos-manager-configure-cecd.service
