%global source_date_epoch_from_changelog 0

Name:           plasma-keyboard
Epoch:          1
Version:        6.8.80^%{date}git%{sub %{commit} 1 7}
Release:        1%{?dist}
Summary:        Virtual keyboard for Plasma

License:        LGPL-2.1-only AND GPL-2.0-only AND CC0-1.0 AND LGPL-3.0-only AND GPL-3.0-or-later AND GPL-2.0-or-later AND GPL-3.0-only
URL:            https://invent.kde.org/plasma/plasma-keyboard
Source0:        %{name}-%{commit}.tar.gz

Patch1:         0001-Pick-the-default-layout-from-the-locale.patch
Patch2:         0002-Let-the-desktop-layouts-fill-the-screen-width.patch
Patch3:         0003-Use-taller-keys-on-a-dedicated-keyboard-screen.patch
Patch4:         0004-Use-the-same-gap-between-rows-as-between-keys.patch
Patch5:         0005-Offer-accented-letters-in-the-full-desktop-layouts.patch
Patch6:         0006-Give-the-emoji-and-hide-keys-a-full-key-width.patch
Patch7:         0007-Hide-the-strip-when-it-is-unused.patch
Patch8:         0008-Add-desktop-keys-above-the-phone-layouts.patch
Patch9:         0009-Support-shortcuts-in-layouts-without-key-codes.patch
Patch10:        0010-Stay-hidden-when-the-application-resizes.patch
Patch11:        0011-Let-Steam-provide-the-keyboard.patch
Patch12:        0012-Exit-at-once-on-SIGTERM.patch
Patch13:        0013-Make-the-modifier-keys-work-like-real-ones.patch
Patch14:        0014-Build-the-emoji-picker-only-while-it-is-open.patch

BuildRequires:  cmake
BuildRequires:  desktop-file-utils
BuildRequires:  extra-cmake-modules
BuildRequires:  gcc-c++
BuildRequires:  kf6-rpm-macros
BuildRequires:  cmake(KEmoji)
BuildRequires:  cmake(KF6Config)
BuildRequires:  cmake(KF6CoreAddons)
BuildRequires:  cmake(KF6Crash)
BuildRequires:  cmake(KF6GuiAddons)
BuildRequires:  cmake(KF6I18n)
BuildRequires:  cmake(KF6KCMUtils)
BuildRequires:  cmake(KF6Package)
BuildRequires:  cmake(PlasmaQuick)
BuildRequires:  cmake(PlasmaWaylandProtocols)
BuildRequires:  cmake(Qt6Multimedia)
BuildRequires:  cmake(Qt6Quick)
BuildRequires:  cmake(Qt6WaylandClient)
BuildRequires:  qt6-qtbase-private-devel
BuildRequires:  pkgconfig(anthy-unicode)
BuildRequires:  pkgconfig(chewing)
BuildRequires:  pkgconfig(libhangul)
BuildRequires:  pkgconfig(libpinyin)
BuildRequires:  pkgconfig(wayland-client)
BuildRequires:  pkgconfig(wayland-protocols)
BuildRequires:  pkgconfig(xkbcommon)
BuildRequires:  pkgconfig(xkbregistry)

Requires:       kemoji%{?_isa}
Requires:       (kcm-%{name}%{?_isa} if plasma-systemsettings%{?_isa})

%description
%{summary}.

%package -n kcm-%{name}
Summary:        System Settings module for %{name}
Requires:       %{name}%{?_isa} = %{epoch}:%{version}-%{release}

%description -n kcm-%{name}
%{summary}.

%prep
%autosetup -p1 -n %{name}-%{commit}

%build
%cmake_kf6 -DBUILD_TESTING=OFF
%cmake_build

%install
%cmake_install
rm %{buildroot}%{_libdir}/libplasma-keyboard-virtualkeyboardplugin.a
%find_lang plasma-keyboard
%find_lang plasma-keyboard-virtualkeyboard
%find_lang kcm_plasmakeyboard

%check
desktop-file-validate %{buildroot}%{_kf6_datadir}/applications/org.kde.plasma.keyboard.desktop

%files -f plasma-keyboard.lang -f plasma-keyboard-virtualkeyboard.lang
%license LICENSES/*
%{_bindir}/plasma-keyboard
%{_kf6_datadir}/applications/org.kde.plasma.keyboard.desktop
%{_kf6_datadir}/config.kcfg/plasmakeyboardsettings.kcfg
%{_kf6_datadir}/plasma/keyboard/
%{_kf6_metainfodir}/org.kde.plasma.keyboard.metainfo.xml
%{_kf6_qmldir}/org/kde/plasma/keyboard/

%files -n kcm-%{name} -f kcm_plasmakeyboard.lang
%{_kf6_datadir}/applications/kcm_plasmakeyboard.desktop
%{_kf6_qtplugindir}/plasma/kcms/systemsettings/kcm_plasmakeyboard.so
