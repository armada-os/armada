%global source_date_epoch_from_changelog 0

Name:           kemoji
Version:        0.2^%{date}git%{sub %{commit} 1 7}
Release:        1%{?dist}
Summary:        Emoji data and QML components for KDE

License:        LGPL-2.0-or-later AND (LGPL-2.1-only OR LGPL-3.0-only) AND BSD-2-Clause AND CC0-1.0 AND Unicode-3.0
URL:            https://invent.kde.org/libraries/kemoji
Source0:        %{name}-%{commit}.tar.gz

BuildRequires:  cmake
BuildRequires:  extra-cmake-modules
BuildRequires:  gcc-c++
BuildRequires:  kf6-rpm-macros
BuildRequires:  cmake(KF6I18n)
BuildRequires:  cmake(KF6Kirigami)
BuildRequires:  cmake(Qt6Concurrent)
BuildRequires:  cmake(Qt6Core)
BuildRequires:  cmake(Qt6Gui)
BuildRequires:  cmake(Qt6Quick)

%description
%{summary}.

%package devel
Summary:        Development files for %{name}
Requires:       %{name}%{?_isa} = %{version}-%{release}

%description devel
%{summary}.

%prep
%autosetup -n %{name}-%{commit}

%build
%cmake_kf6 -DBUILD_TESTING=OFF
%cmake_build

%install
%cmake_install
%find_lang %{name}

%files -f %{name}.lang
%license LICENSES/*
%{_kf6_libdir}/libKEmoji.so.*
%{_kf6_datadir}/kemoji/
%{_kf6_datadir}/qlogging-categories6/kemoji.categories
%{_kf6_qmldir}/org/kde/kemoji/

%files devel
%{_includedir}/KEmoji/
%{_kf6_libdir}/libKEmoji.so
%{_kf6_libdir}/cmake/KEmoji/
