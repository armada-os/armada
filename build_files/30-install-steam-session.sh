#!/bin/bash
set -euxo pipefail

pkgs=(
    /packages/jupiter-hw-support/*.rpm

    # SteamOS Manager: upstream main plus the Steam Frame series, with our device configs.
    /packages/steamos-manager/steamos-manager-[0-9]*.rpm

    # Armada's patched gamescope packages
    /packages/gamescope/terra-gamescope{,-libs}-[0-9]*.aarch64.rpm \
    /packages/gamescope-session/gamescope-session-*.rpm \
    /packages/gamescope-session-steam/gamescope-session-steam-*.rpm

    # Frame's lepton, stock tool's dependencies and a modified armada-lepton tool
    /packages/lepton/lepton-{guestos,armada}-[0-9]*.rpm

    # Aurora Store integration in Armada Store for Lepton.
    /packages/armada-aurora/*.rpm
)

dnf5 -y install --setopt=install_weak_deps=False "${pkgs[@]}"

# Steam is currently installed manually
STEAM_BOOTSTRAP_HOME=/var/home/armada
STEAM_HOME="${STEAM_BOOTSTRAP_HOME}/.local/share/Steam"

(cd /packages/steam-bootstrap && sha256sum -c steam-bootstrap.tar.zst.sha256)
rm -rf "${STEAM_BOOTSTRAP_HOME}"
mkdir -p "${STEAM_BOOTSTRAP_HOME}"
tar --zstd -xf /packages/steam-bootstrap/steam-bootstrap.tar.zst -C "${STEAM_BOOTSTRAP_HOME}"
python3 /ctx/build_files/verify-steam-bootstrap.py \
    "${STEAM_HOME}/package/steam_client_linux_arm64_stable_linuxarm64.installed" "${STEAM_HOME}"
# sessions.d/steam reads this name to know when first-run setup is done.
grep -q CompletedOOBEStage1 "${STEAM_HOME}/steamrtarm64/steamui.so"
rm -f /etc/steamos-oobe-image

echo "Pre-staged: ARM64 Steam bootstrap"
