# armada SteamOS Manager RPM, built from holo/steamos-manager at a pinned commit
# with Armada's patches on top. Ships our device configs, not upstream's x86 ones.
%global forgeurl https://gitlab.steamos.cloud/holo/steamos-manager
%global shortcommit %(c=%{commit}; echo ${c:0:7})
%global userunits steamos-manager.service steamos-manager-session-cleanup.service steamos-manager-configure-cecd.service
# %changelog is intentionally empty; don't derive SOURCE_DATE_EPOCH from it.
%global source_date_epoch_from_changelog 0

Name:           steamos-manager
# overwritten from BASE.env by build.sh
Version:        0
Release:        1%{?dist}.armada
Summary:        System daemon abstracting Steam's interactions with the OS

License:        MIT
URL:            %{forgeurl}
Source0:        https://gitlab.steamos.cloud/api/v4/projects/1288/repository/archive.tar.gz?sha=%{commit}#/%{name}-%{commit}.tar.gz
Source1:        platform.toml
Source2:        sm7750.toml
Source3:        sm8250.toml
Source4:        sm8550.toml
Source5:        sm8650.toml
Source6:        sm8750.toml
Patch1:         0001-Allow-CpuScaling1-to-be-served-by-a-remote-interface.patch
Patch2:         0002-inputplumber-Only-manage-target-devices-when-configu.patch
Patch3:         0003-wifi-Always-write-wpa_supplicant-as-the-backend.patch
Patch4:         0004-session-Track-gamescope-session-plus-steam.service-a.patch
Patch5:         0005-power-Add-a-power_supply-battery-charge-limit-method.patch
Patch6:         0006-Allow-LowPowerMode1-to-be-served-by-a-remote-interfa.patch
Patch7:         0007-root-Keep-running-when-the-ftrace-instance-can-t-be-.patch
Patch8:         0008-user-Keep-running-when-the-screen-reader-can-t-start.patch
Patch9:         0009-remote-Export-configured-remotes-once.patch

BuildRequires:  cargo
BuildRequires:  rust
BuildRequires:  clang-devel
BuildRequires:  mold
BuildRequires:  make
BuildRequires:  glib2-devel
BuildRequires:  speech-dispatcher-devel
BuildRequires:  pkgconfig(libudev)
BuildRequires:  systemd-rpm-macros

Requires:       dbus
Requires:       orca
# the daemon links libspeechd unconditionally and won't start without it
Requires:       speech-dispatcher-libs
%{?systemd_requires}

%description
SteamOS Manager is the system daemon Steam talks to for OS-level features such
as performance profiles, GPU clocks and TDP. This build lets Armada's daemons
serve CPU scaling and low-power downloads, and ships Armada's Snapdragon device
configs in place of upstream's.

%prep
%autosetup -n %{name}-%{commit}-%{commit} -p1

%build
make build

%install
%make_install

# upstream's device configs are x86 hardware we don't ship
rm -f %{buildroot}%{_datadir}/steamos-manager/devices/*.toml
install -Dpm0644 %{SOURCE1} %{buildroot}%{_datadir}/steamos-manager/platform.toml
install -dm0755 %{buildroot}%{_datadir}/steamos-manager/devices
install -pm0644 -t %{buildroot}%{_datadir}/steamos-manager/devices \
    %{SOURCE2} %{SOURCE3} %{SOURCE4} %{SOURCE5} %{SOURCE6}

# SteamOS-only: we run SDDM
rm -f %{buildroot}%{_unitdir}/sddm.service.d/reset-oneshot-boot.conf
rmdir %{buildroot}%{_unitdir}/sddm.service.d

# Fedora's orca package owns orca.service, so upstream's would conflict. Keep
# theirs plus upstream's one needed difference: the session unsets DISPLAY, so
# orca reads gamescope's displays from the file our steam session hook writes.
rm -f %{buildroot}%{_userunitdir}/orca.service
install -dm0755 %{buildroot}%{_userunitdir}/orca.service.d
printf '%%s\n' '[Service]' 'EnvironmentFile=-%%t/gamescope-environment' \
    >%{buildroot}%{_userunitdir}/orca.service.d/10-steamos-manager.conf

%post
%systemd_post steamos-manager.service
%systemd_user_post %{userunits}

%preun
%systemd_preun steamos-manager.service
%systemd_user_preun %{userunits}

%postun
%systemd_postun_with_restart steamos-manager.service
%systemd_user_postun_with_restart %{userunits}

%files
%license LICENSE
%doc README.md
%{_bindir}/steamosctl
%{_prefix}/lib/steamos-manager
%{_datadir}/dbus-1/interfaces/com.steampowered.SteamOSManager1.xml
%{_datadir}/dbus-1/services/com.steampowered.SteamOSManager1.service
%{_datadir}/dbus-1/system-services/com.steampowered.SteamOSManager1.service
%{_datadir}/dbus-1/system.d/com.steampowered.SteamOSManager1.conf
%dir %{_datadir}/steamos-manager
%{_datadir}/steamos-manager/platform.toml
%dir %{_datadir}/steamos-manager/devices
%{_datadir}/steamos-manager/devices/*.toml
%dir %{_datadir}/steamos-manager/remotes.d
%dir %{_sysconfdir}/steamos-manager
%dir %{_sysconfdir}/steamos-manager/remotes.d
%{_unitdir}/steamos-manager.service
%{_userunitdir}/steamos-manager.service
%{_userunitdir}/steamos-manager-session-cleanup.service
%{_userunitdir}/steamos-manager-configure-cecd.service
%dir %{_userunitdir}/orca.service.d
%{_userunitdir}/orca.service.d/10-steamos-manager.conf

%changelog
