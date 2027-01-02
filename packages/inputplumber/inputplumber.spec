# armada InputPlumber RPM, built from the ShadowBlip fork at a pinned commit
%global appname InputPlumber
%global forgeurl https://github.com/ShadowBlip/InputPlumber
%global shortcommit %(c=%{commit}; echo ${c:0:7})
%global dbusname org.shadowblip.InputPlumber
# %changelog is intentionally empty; don't derive SOURCE_DATE_EPOCH from it.
%global source_date_epoch_from_changelog 0

Name:           inputplumber
# overwritten from BASE.env by build.sh
Version:        0
Release:        1%{?dist}.armada
Summary:        Input router and remapper daemon for handheld gaming devices

License:        GPL-3.0-or-later
URL:            %{forgeurl}
Source0:        %{forgeurl}/archive/%{commit}/%{name}-%{commit}.tar.gz
Source1:        catalog.sh
Source2:        catalog-build.rs
Source3:        catalog.rs
Patch1:         0001-fix-gamepad-share-raw-input.patch
Patch2:         0002-fix-force-feedback-reset-effects-when-replacing-targets.patch
Patch4:         0004-fix-Hardware-Support-KONKR-Pocket-FIT-MCU-system-buttons.patch
Patch5:         0005-feat-ssc-qualcomm-sensor-core-support.patch
Patch6:         0006-feat-ssc-gyro-auto-calibration.patch
Patch7:         0007-feat-ssc-device-enablement.patch
Patch8:         0008-feat-ssc-suspend-source-devices-across-system-sleep.patch
Patch9:         0009-feat-ssc-mount-correction-from-the-environment.patch

BuildRequires:  cargo
BuildRequires:  rust
BuildRequires:  clang
BuildRequires:  clang-devel
BuildRequires:  lld
BuildRequires:  make
BuildRequires:  cmake
BuildRequires:  pkgconf-pkg-config
BuildRequires:  systemd-devel
BuildRequires:  systemd-rpm-macros
BuildRequires:  libevdev-devel
BuildRequires:  openssl-devel
BuildRequires:  dbus-devel
BuildRequires:  git-core

Requires:       dbus
%{?systemd_requires}

%description
InputPlumber detects, manages, and routes input from handheld gaming devices,
including combining devices into a single virtual gamepad. The Armada fork adds
automatic raw gamepad sharing and resets force-feedback effects when replacing
or suspending virtual targets.

%prep
%autosetup -n %{appname}-%{commit} -p1

%build
make build BUILD_TYPE=release
bash %{SOURCE1} %{SOURCE2} %{SOURCE3} > targets.json

%check
set -o pipefail
cargo test --locked --release --target %{_target_cpu}-unknown-linux-gnu --bin inputplumber 2>&1 | tee tests.log
grep -Eq '^test result: ok\. [1-9][0-9]* passed; 0 failed;' tests.log

%install
make install PREFIX=%{buildroot}%{_prefix}
install -m 0644 targets.json %{buildroot}%{_datadir}/inputplumber/targets.json

%post
%systemd_post inputplumber.service

%preun
%systemd_preun inputplumber.service

%postun
%systemd_postun_with_restart inputplumber.service

%files
%license LICENSE LICENSE-GamepadMotionHelpers
%doc README.md
%{_bindir}/inputplumber
%{_datadir}/dbus-1/system.d/%{dbusname}.conf
%{_datadir}/polkit-1/actions/%{dbusname}.policy
%{_datadir}/polkit-1/rules.d/%{dbusname}.rules
%{_prefix}/lib/systemd/system/inputplumber.service
%{_prefix}/lib/systemd/system/inputplumber-suspend.service
%{_prefix}/lib/modules-load.d/inputplumber-hrtimer.conf
%{_prefix}/lib/udev/hwdb.d/*.hwdb
%{_prefix}/lib/udev/rules.d/*.rules
%dir %{_datadir}/inputplumber
%{_datadir}/inputplumber/targets.json
%{_datadir}/inputplumber/devices/
%{_datadir}/inputplumber/schema/
%{_datadir}/inputplumber/capability_maps/
%{_datadir}/inputplumber/profiles/

%changelog
