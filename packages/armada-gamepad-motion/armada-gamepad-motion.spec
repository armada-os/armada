%global debug_package %{nil}
%global source_date_epoch_from_changelog 0

Name:           armada-gamepad-motion
Version:        0.1.0
Release:        1%{?dist}.armada
Summary:        Gyro for the native rsinput gamepad
License:        GPL-3.0-or-later AND MIT
URL:            https://github.com/armada-os/armada

Source0:        armada-gamepad-motion.tar.gz

BuildRequires:  gcc

%description
armada-gamepad-motion feeds the Snapdragon Sensor Core IMU (through libssc,
loaded at runtime) into the rsinput motion sensors node on boards
whose gamepad needs no InputPlumber.

%prep
%autosetup -n work

%build
%{__cc} %{optflags} %{build_ldflags} -o armada-gamepad-motion src/armada-gamepad-motion.c -lm

%install
install -Dpm 0755 armada-gamepad-motion %{buildroot}%{_libexecdir}/armada/armada-gamepad-motion

%files
%doc README.md
%license LICENSE-GamepadMotionHelpers
%{_libexecdir}/armada/armada-gamepad-motion

%changelog
