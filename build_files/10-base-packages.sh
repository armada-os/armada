#!/bin/bash
set -euxo pipefail

#
# Base
#

pkgs=(
    blas
    bzip2-libs
    glibc-langpack-en
    lapack
    libxcrypt-compat
    newt
    polkit
    sudo

    # Bootloader
    systemd-boot-unsigned

    # Radio 
    bluez
    NetworkManager
    NetworkManager-wifi
    wpa_supplicant

    # Hardware support
    dracut
    dracut-config-generic
    upower
    atheros-firmware
    qcom-firmware

    # CLI tools
    binutils
    btop
    btrfs-progs
    cabextract
    curl
    distrobox
    evtest
    fuse
    gdisk
    git
    htop
    jq
    lsb_release
    lsof
    parted
    python-unversioned-command
    python3-gobject
    python3-websocket-client
    rsync
    tailscale
    unzip
    wireguard-tools
    xz

    # Audio
    alsa-lib
    alsa-ucm
    alsa-utils
    pipewire
    pipewire-alsa
    pipewire-pulseaudio
    pipewire-utils
    pulseaudio-utils
    wireplumber
    ladspa-swh-plugins

    # Graphics - see 12-armada-packages.sh for mesa
    openal-soft
    SDL2_gfx
    SDL2_image
    SDL2_ttf
    sdl2-compat
    vulkan-loader
    vulkan-tools

    # FEX dependencies - see 12-armada-packages.sh for the main package
    erofs-fuse
    erofs-utils
    fuse-libs
    fuse-overlayfs
    squashfs-tools
    squashfuse

    # Steam extras - see 12-armada-packages.sh for the main package
    steam-devices
    steam-notif-daemon
)

# --refresh: a local build's /var/cache mount can hold stale repo metadata.
dnf5 -y install --refresh --nogpgcheck \
    --repofrompath 'terra,https://repos.fyralabs.com/terra$releasever' \
    terra-release

# terra-gpg-keys 45-4 moved the keys, but terra-release 45-6 still reads them here.
# Remove once terra-release uses /usr/share/pki/rpm-gpg.
terra_key="RPM-GPG-KEY-terra$(rpm -E %fedora)"
if [[ ! -e "/etc/pki/rpm-gpg/$terra_key" ]]; then
    ln -s "/usr/share/pki/rpm-gpg/$terra_key" "/etc/pki/rpm-gpg/$terra_key"
fi

dnf5 -y install --refresh --setopt=install_weak_deps=False "${pkgs[@]}"


#
# Desktop
#

# KDE Plasma Desktop
kde_excludes=(
    'abrt*'
    gnome-abrt
    # Login Manager - we use SDDM
    plasma-login-manager
    kcm-plasmalogin
    kde-settings-plasmalogin

    # Software updates - handled by bootc in Steam
    plasma-discover
    plasma-discover-kns
    plasma-discover-libs
    plasma-discover-notifier
    plasma-discover-offline-updates
    plasma-discover-packagekit
    plasma-pk-updates
    PackageKit-command-not-found
    PackageKit-glib

    # Hybrid-GPU managers - not currently useful
    cardwire
    switcheroo-control

    # Power profile daemons - armada-powerd owns CPU governors and clocks
    power-profiles-daemon
    tuned
    tuned-ppd

    # File indexers
    localsearch
    tinysparql
    tracker
    tracker-miners

    # Plasma X11 session
    plasma-x11
    plasma-workspace-x11

    # Wallpapers
    plasma-workspace-wallpapers

    # Unwanted apps
    akonadi-server-mysql
    firewall-config
    kaccounts-fedora
    kcharselect
    kde-partitionmanager
    kdebugsettings
    plasma-drkonqi
    plasma-setup
    plasma-welcome
    plasma-welcome-fedora
)

dnf5 -y install "${kde_excludes[@]/#/--exclude=}" @kde-desktop

desktop_pkgs=(
    # Login Manager
    sddm
    seatd

    # Session packages
    dbus-broker
    dbus-x11
    desktop-file-utils
    gtk-update-icon-cache
    xdg-terminal-exec
    xdg-user-dirs

    # KDE extras
    gtk2
    gtk4
    gwenview
    kcalc
    kio-extras
    libadwaita
    libappindicator
    libdbusmenu-gtk3
    qt6-qttools
    qt6-qtvirtualkeyboard
    xorg-x11-server-Xwayland
    zenity

    # KDE Mobile
    plasma-mobile
    plasma-settings
    qmlkonsole

    # SMB
    libsmbclient
    cifs-utils

    # Miscellaneous
    cage
    firefox
    waydroid
    wl-clipboard
    wlr-randr

    # Extra fonts
    google-noto-color-emoji-fonts
    google-noto-sans-arabic-vf-fonts
    google-noto-sans-cjk-fonts
    google-noto-sans-devanagari-vf-fonts
    google-noto-sans-hebrew-vf-fonts
    google-noto-sans-mono-fonts
    google-noto-sans-thai-vf-fonts
    google-noto-sans-vf-fonts
)

dnf5 -y install --setopt=install_weak_deps=False "${desktop_pkgs[@]}"

#
# Multimedia
#

dnf5 -y install --setopt=install_weak_deps=False \
    --repofrompath 'negativo-multimedia,https://negativo17.org/repos/multimedia/fedora-$releasever/$basearch/' \
    --setopt=negativo-multimedia.gpgcheck=0 \
    --setopt=negativo-multimedia.repo_gpgcheck=0 \
    ffmpeg \
    ffmpeg-libs \
    gstreamer1-plugin-libav \
    gstreamer1-plugins-ugly \
    libavcodec \
    libfdk-aac \
    libldac

# Install the remaining plugins from Fedora; Negativo17's full -bad package
# pulls a large soundfont payload that Armada does not need.
dnf5 -y install --setopt=install_weak_deps=False \
    gstreamer1-plugin-dav1d \
    gstreamer1-plugin-openh264 \
    gstreamer1-plugins-bad-free \
    gstreamer1-plugins-good \
    libnice-gstreamer1

# Use the FFmpeg libraries installed above.
dnf5 -y install --setopt=install_weak_deps=False haruna

#
# Flatpak setup
#

dnf5 -y install --setopt=install_weak_deps=False \
    --repofrompath 'copr-ublue-os-packages,https://download.copr.fedorainfracloud.org/results/ublue-os/packages/fedora-$releasever-$basearch/' \
    --setopt=copr-ublue-os-packages.gpgcheck=0 \
    --setopt=copr-ublue-os-packages.repo_gpgcheck=0 \
    bazaar \
    flatpak \
    krunner-bazaar

mkdir -p /etc/flatpak/remotes.d
curl --retry 3 -fsSL -o /etc/flatpak/remotes.d/flathub.flatpakrepo \
    https://dl.flathub.org/repo/flathub.flatpakrepo
