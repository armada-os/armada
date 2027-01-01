# Needs ARMADA_MARCH.
# Turnip-only builds that also load inside Flatpak runtimes, which have neither
# libdisplay-info (direct-display EDID parsing) nor SPIRV-Tools (SPIR-V dumps).
turnip_meson=(--buildtype release --prefix /usr
    -Dgallium-drivers= -Dvulkan-drivers=freedreno -Dfreedreno-kmds=msm
    -Dplatforms=x11,wayland -Dglx=disabled -Degl=disabled -Dgbm=disabled
    -Dopengl=false -Dllvm=disabled -Ddisplay-info=disabled -Dspirv-tools=disabled)
# Flatpak builds may link only what every runtime ships (plus their own libgallium) and
# need nothing newer than the oldest branch in tmpfiles.d/armada-flatpak-drivers.conf.
# Unversioned symbols (wayland, xcb, drm) aren't checked here: armada-flatpak-drivers and
# armada-game-launch catch those on the device with ldd -r.
FLATPAK_NEEDED='^(ld-linux-aarch64\.so\.1|libgallium-[0-9a-z.-]+-armada\.so|lib(c|m|gcc_s|stdc\+\+|z|zstd|expat|drm|gbm|udev|wayland-client|X11|X11-xcb|Xext|Xxf86vm|xshmfence|xcb(-[a-z0-9]+)?)\.so\.[0-9]+)$'
FLATPAK_VERSIONS="GLIBC_2.42 GLIBCXX_3.4.34 CXXABI_1.3.15"
# Fedora's libm re-versions some functions (acosf@GLIBC_2.43); bind those to their
# newest version within the ceiling. [u]fromfp is skipped because C23 changed its ABI.
# Anything else too new fails the check below.
flatpak_pins=/tmp/flatpak-glibc-pins.h
flatpak_glibc=${FLATPAK_VERSIONS%% *}
objdump -T /usr/lib64/libm.so.6 | awk -v max="${flatpak_glibc#GLIBC_2.}" '
    NF > 1 && $(NF-1) ~ /^\(?GLIBC_2\.[0-9]+\)?$/ && $NF !~ /^u?fromfp/ {
        v = $(NF-1); gsub(/[()]/, "", v); n = substr(v, 9) + 0; s = $NF
        if (n > newest[s]) newest[s] = n
        if (n <= max && n > best[s]) best[s] = n
    }
    END {
        for (s in newest)
            if (newest[s] > max && s in best)
                printf "__asm__(\".symver %s,%s@GLIBC_2.%d\");\n", s, s, best[s]
    }' | sort >"${flatpak_pins}"
FLATPAK_CFLAGS="-O2 ${ARMADA_MARCH} -include ${flatpak_pins}"
check_flatpak_portable() {
    local lib limit newest
    for lib in "$@"; do
        if objdump -p "$lib" | awk '$1 == "NEEDED" {print $2}' | grep -Ev "${FLATPAK_NEEDED}"; then
            echo "ERROR: ${lib} links libraries Flatpak runtimes lack (listed above)" >&2
            exit 1
        fi
        for limit in ${FLATPAK_VERSIONS}; do
            newest=$({ echo "$limit"; objdump -T "$lib" | grep -oE "\b${limit%%_*}_[0-9.]+[0-9]\b" || true; } | sort -V | tail -1)
            if [ "$newest" != "$limit" ]; then
                echo "ERROR: ${lib} needs ${newest}, newer than Flatpak runtimes' ${limit}" >&2
                exit 1
            fi
        done
    done
}
