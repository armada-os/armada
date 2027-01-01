#!/bin/bash
set -euxo pipefail

# Someone needs to comment what this is and why it exists
mkdir -p /usr/share/armada
cp -a /packages/mesa/turnip /usr/share/armada/turnip
# Mesa for Flatpak apps (GL.host extension, see armada-flatpak-drivers.conf). They see
# only this tree, so Turnip is hard-linked in: the same files, no copy.
cp -a /packages/mesa/flatpak-gl /usr/share/armada/flatpak-mesa
cp -al /usr/share/armada/turnip /usr/share/armada/flatpak-mesa/turnip

# Is this still needed? If so, can we make it an rpm. This is messy
install -Dpm 0755 /packages/extest/libextest.so /usr/lib/extest/libextest.so

# Patched mesa for waydroid, fixes SM8750 display problems
mkdir -p /usr/share/armada/waydroid
cp -a /packages/mesa-android/waydroid/vendor /usr/share/armada/waydroid/


# Mesa squashfs file for fex-emu
install -Dm0644 /packages/mesa-x86/ArmadaMesa.sqsh "/usr/share/fex-emu/RootFS/ArmadaMesa.sqsh"


# protontricks needs winetricks, fedora's version needs wine-common
# which is not provided for arm64, use the github version directly instead
WINETRICKS_VER="20260125"
WINETRICKS_SHA256="431f82fc74000e6c864409f1d8fb495d696c03928808e3e8acffc45179312a7b"
curl --retry 3 --retry-delay 2 -fsSL -o /usr/bin/winetricks \
    "https://raw.githubusercontent.com/Winetricks/winetricks/${WINETRICKS_VER}/src/winetricks"
echo "${WINETRICKS_SHA256}  /usr/bin/winetricks" | sha256sum -c -
chmod 0755 /usr/bin/winetricks

pkgs=(
    # Patched NetworkManager: /etc/NetworkManager/ignore-sleep keeps wifi up across fake-suspend.
    /packages/networkmanager/*.rpm
    /packages/wpa_supplicant/*.rpm
    # Patched WirePlumber: per-game audio groups get a stereo channel layout.
    /packages/wireplumber/*.rpm
    # Patched PipeWire: a profile change keeps the volume of the outputs.
    /packages/pipewire/*.rpm


    # Boot splash for Armada, runs all the way from initramfs into gamescope
    /packages/armada-splash/*.rpm

    # OpenABL payloads and the shutdown ABL updater
    /packages/openabl-updater/*.rpm

    # RGB support package for handhelds
    /packages/armada-rgb/*.rpm
    /packages/armada-ssc/*.rpm

    # Replace Fedora styling with Armada styling
    /packages/armada-logos/*.rpm

    # Patched KWin lets devices pin Plasma's virtual keyboard to a configured output.
    /packages/kwin/kwin-[0-9]*.rpm
    /packages/kwin/kwin-common-[0-9]*.rpm
    /packages/kwin/kwin-libs-[0-9]*.rpm
    /packages/wheekboard/wheekboard-[0-9]*.aarch64.rpm

    # Patched Plasma Keyboard: 6.8 has no arrow keys and misjudges the size of a
    # second screen. Rebase packages/plasma-keyboard on Fedora's once 6.9 ships.
    /packages/plasma-keyboard/*.rpm

    # PowerDevil's KWin backend treats 0 as safe; reserve 5% for internal panels.
    /packages/powerdevil/powerdevil-*.fc45.armada.*.rpm

    # Patched Plasma Mobile: its keyboard button takes two taps while a text field has
    # the focus, and its task switcher does not load with Qt 6.12 (fixed in 6.8.5).
    # Go back to Fedora's once it has both patches of packages/plasma-mobile.
    /packages/plasma-mobile/*.rpm

    # scx_cosmos/scx_lavd for the Armada Control scheduler setting; without the
    # binaries armada-powerd reports the scheduler choice as unavailable.
    /packages/scx-scheds/scx-scheds-[0-9]*.rpm

    # Devicetree for EFI platforms without OpenABL
    /packages/dtbloader/dtbloader-*.rpm

    # MTP support
    /packages/umtp-responder/umtp-responder-*.rpm

    # Patched Turnip includes the Mesa #14656 VM_BIND fix.
    /packages/mesa/mesa-*.fc45.armada.*.rpm

    # Patched mangohud: Adreno GPU load/clock/temp for mainline drm/msm (msm_dpu).
    /packages/mangohud/mangohud-*.fc45.armada.*.rpm

    # Patched InputPlumber: dpad signed-axis fix
    /packages/inputplumber/inputplumber-*.rpm

    # Patched libssc: lets InputPlumber pick the gyro sample rate
    /packages/libssc/libssc-[0-9]*.rpm

    # Patched hexagonrpc: sns_registry for the Portal's sensors PD
    /packages/hexagonrpc/hexagonrpc-[0-9]*.rpm

    # cDSP offload (NPU) for apps that bring their own runtime
    /packages/fastrpc/fastrpc-[0-9]*.rpm
    /packages/fastrpc/fastrpc-services-[0-9]*.rpm
    /packages/fastrpc/fastrpc-devel-[0-9]*.rpm

    # VA-API over the iris video decoder, also into GL.host for Flatpak apps
    /packages/qcom-va-driver/qcom-va-driver-[0-9]*.rpm

    # FEX Emu for emulating x86_64 applications
    /packages/fex/fex-emu-*.rpm
    /packages/fex-rootfs-archlinux/*.rpm

    # FIXME: drop when protontricks is in arm64 flathub
    /packages/protontricks/protontricks-[0-9]*.rpm
)

# Fedora's versions, before the rebuilt ones replace them.
wp_base=$(rpm -q --qf '%{VERSION}-%{RELEASE}' wireplumber)
pw_base=$(rpm -q --qf '%{VERSION}-%{RELEASE}' pipewire)

dnf5 -y install --setopt=install_weak_deps=False "${pkgs[@]}"

# A stale rebuilt package downgrades part of Plasma; with kwin or powerdevil, KWin
# fails to start.
plasma_ver=$(rpm -q --qf '%{VERSION}' kglobalacceld)
for pkg in kwin powerdevil plasma-mobile; do
    ver=$(rpm -q --qf '%{VERSION}' "$pkg")
    [ "$ver" = "$plasma_ver" ] \
        || { echo "ERROR: $pkg $ver does not match Plasma $plasma_ver; rebase packages/$pkg"; exit 1; }
done

# A stale rebuilt WirePlumber or PipeWire would replace a newer Fedora one.
wp_ver=$(rpm -q --qf '%{VERSION}-%{RELEASE}' wireplumber)
[ "$wp_ver" = "${wp_base}.armada" ] \
    || { echo "ERROR: wireplumber $wp_ver is not Fedora's $wp_base rebuilt; rebase packages/wireplumber"; exit 1; }
pw_ver=$(rpm -q --qf '%{VERSION}-%{RELEASE}' pipewire)
[ "$pw_ver" = "${pw_base}.armada" ] \
    || { echo "ERROR: pipewire $pw_ver is not Fedora's $pw_base rebuilt; rebase packages/pipewire"; exit 1; }
