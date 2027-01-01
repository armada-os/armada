ARG CHUNKAH_IMAGE=quay.io/coreos/chunkah@sha256:ff8b8b466a942ec6000445d4001fc661e2fc5a952ad9ee29b4de9ab09d1d1708
ARG BASE_IMAGE=quay.io/fedora/fedora-bootc:45

# Package images, resolved by content hash. The Packages workflow publishes each
# as ghcr.io/<owner>/armada/pkg/<name>:<tag>, tagged by packages/package-hash.sh
# from that package's sources, and passes the refs in as build args.
ARG STEAM_BOOTSTRAP_REF
ARG FEX_REF
ARG FEX_ROOTFS_ARCHLINUX_REF
ARG MESA_REF
ARG MANGOHUD_REF
ARG GAMESCOPE_REF
ARG GAMESCOPE_SESSION_REF
ARG GAMESCOPE_SESSION_STEAM_REF
ARG KWIN_REF
ARG POWERDEVIL_REF
ARG PLASMA_KEYBOARD_REF
ARG PROTONTRICKS_REF
ARG KERNEL_REF
ARG INPUTPLUMBER_REF
ARG LIBSSC_REF
ARG HEXAGONRPC_REF
ARG FASTRPC_REF
ARG STEAMOS_MANAGER_REF
ARG NETWORKMANAGER_REF
ARG WPA_SUPPLICANT_REF
ARG WIREPLUMBER_REF
ARG PIPEWIRE_REF
ARG SCX_SCHEDS_REF
ARG JUPITER_HW_SUPPORT_REF
ARG MESA_ANDROID_REF
ARG LEPTON_REF
ARG MESA_X86_REF
ARG EXTEST_REF
ARG QCOM_VA_DRIVER_REF
ARG ARMADA_AURORA_REF
ARG ARMADA_SPLASH_REF
ARG ARMADA_LOGOS_REF
ARG OPENABL_UPDATER_REF
ARG ARMADA_RGB_REF
ARG ARMADA_SSC_REF
ARG ARMADA_GAMEPAD_MOTION_REF
ARG DTBLOADER_REF
ARG UMTP_RESPONDER_REF
ARG WHEEKBOARD_REF

FROM ${STEAM_BOOTSTRAP_REF} AS steam-bootstrap

FROM ${FEX_REF} AS fex

FROM ${FEX_ROOTFS_ARCHLINUX_REF} AS fex-rootfs-archlinux

FROM ${MESA_REF} AS mesa

FROM ${MANGOHUD_REF} AS mangohud

FROM ${GAMESCOPE_REF} AS gamescope

FROM ${GAMESCOPE_SESSION_REF} AS gamescope-session

FROM ${GAMESCOPE_SESSION_STEAM_REF} AS gamescope-session-steam

FROM ${KWIN_REF} AS kwin

FROM ${POWERDEVIL_REF} AS powerdevil

FROM ${PLASMA_KEYBOARD_REF} AS plasma-keyboard

FROM ${PROTONTRICKS_REF} AS protontricks

FROM ${KERNEL_REF} AS kernel

FROM ${INPUTPLUMBER_REF} AS inputplumber

FROM ${LIBSSC_REF} AS libssc

FROM ${HEXAGONRPC_REF} AS hexagonrpc

FROM ${FASTRPC_REF} AS fastrpc

FROM ${STEAMOS_MANAGER_REF} AS steamos-manager

FROM ${NETWORKMANAGER_REF} AS networkmanager

FROM ${WPA_SUPPLICANT_REF} AS wpa_supplicant

FROM ${WIREPLUMBER_REF} AS wireplumber

FROM ${PIPEWIRE_REF} AS pipewire

FROM ${SCX_SCHEDS_REF} AS scx-scheds

FROM ${JUPITER_HW_SUPPORT_REF} AS jupiter-hw-support

FROM ${MESA_ANDROID_REF} AS mesa-android

FROM ${LEPTON_REF} AS lepton

FROM ${MESA_X86_REF} AS mesa-x86

FROM ${EXTEST_REF} AS extest

FROM ${QCOM_VA_DRIVER_REF} AS qcom-va-driver

FROM ${ARMADA_AURORA_REF} AS armada-aurora

FROM ${ARMADA_SPLASH_REF} AS armada-splash

FROM ${ARMADA_LOGOS_REF} AS armada-logos

FROM ${OPENABL_UPDATER_REF} AS openabl-updater

FROM ${ARMADA_RGB_REF} AS armada-rgb

FROM ${ARMADA_SSC_REF} AS armada-ssc

FROM ${ARMADA_GAMEPAD_MOTION_REF} AS armada-gamepad-motion

FROM ${DTBLOADER_REF} AS dtbloader

FROM ${UMTP_RESPONDER_REF} AS umtp-responder

FROM ${WHEEKBOARD_REF} AS wheekboard

FROM docker.io/library/node:22-slim AS decky-build
WORKDIR /build/armada-control
COPY decky/armada-control/package.json decky/armada-control/package-lock.json ./
RUN npm ci
COPY decky/armada-control/ ./
RUN npm test && npm run build
# The shared app library; each plugin's build copies its src into src/armada-apps.
COPY decky/shared/ /build/shared/
WORKDIR /build/armada-store
COPY decky/armada-store/package.json decky/armada-store/package-lock.json ./
RUN npm ci
COPY decky/armada-store/ ./
RUN npm test && npm run build
WORKDIR /build/armada-emulation
COPY decky/armada-emulation/package.json decky/armada-emulation/package-lock.json ./
RUN npm ci
COPY decky/armada-emulation/ ./
RUN npm test && npm run build

FROM scratch AS ctx
COPY build_files /build_files/
COPY decky /decky/
COPY system_files /system_files/

FROM ${BASE_IMAGE} AS armada-rootfs
ARG ARMADA_VERSION=unknown
LABEL org.opencontainers.image.version="${ARMADA_VERSION}"

RUN --mount=type=bind,from=ctx,source=/,target=/ctx \
    --mount=type=bind,from=steam-bootstrap,source=/steam-bootstrap,target=/packages/steam-bootstrap \
    --mount=type=bind,from=fex,source=/rpms,target=/packages/fex \
    --mount=type=bind,from=fex-rootfs-archlinux,source=/rpms,target=/packages/fex-rootfs-archlinux \
    --mount=type=bind,from=mesa,source=/rpms,target=/packages/mesa \
    --mount=type=bind,from=mangohud,source=/rpms,target=/packages/mangohud \
    --mount=type=bind,from=gamescope,source=/rpms,target=/packages/gamescope \
    --mount=type=bind,from=gamescope-session,source=/rpms,target=/packages/gamescope-session \
    --mount=type=bind,from=gamescope-session-steam,source=/rpms,target=/packages/gamescope-session-steam \
    --mount=type=bind,from=kwin,source=/rpms,target=/packages/kwin \
    --mount=type=bind,from=powerdevil,source=/rpms,target=/packages/powerdevil \
    --mount=type=bind,from=plasma-keyboard,source=/rpms,target=/packages/plasma-keyboard \
    --mount=type=bind,from=protontricks,source=/rpms,target=/packages/protontricks \
    --mount=type=bind,from=kernel,source=/kernel,target=/packages/kernel \
    --mount=type=bind,from=inputplumber,source=/rpms,target=/packages/inputplumber \
    --mount=type=bind,from=libssc,source=/rpms,target=/packages/libssc \
    --mount=type=bind,from=hexagonrpc,source=/rpms,target=/packages/hexagonrpc \
    --mount=type=bind,from=fastrpc,source=/rpms,target=/packages/fastrpc \
    --mount=type=bind,from=steamos-manager,source=/rpms,target=/packages/steamos-manager \
    --mount=type=bind,from=networkmanager,source=/rpms,target=/packages/networkmanager \
    --mount=type=bind,from=wpa_supplicant,source=/rpms,target=/packages/wpa_supplicant \
    --mount=type=bind,from=wireplumber,source=/rpms,target=/packages/wireplumber \
    --mount=type=bind,from=pipewire,source=/rpms,target=/packages/pipewire \
    --mount=type=bind,from=scx-scheds,source=/rpms,target=/packages/scx-scheds \
    --mount=type=bind,from=jupiter-hw-support,source=/rpms,target=/packages/jupiter-hw-support \
    --mount=type=bind,from=mesa-android,source=/,target=/packages/mesa-android \
    --mount=type=bind,from=lepton,source=/rpms,target=/packages/lepton \
    --mount=type=bind,from=mesa-x86,source=/,target=/packages/mesa-x86 \
    --mount=type=bind,from=extest,source=/,target=/packages/extest \
    --mount=type=bind,from=qcom-va-driver,source=/rpms,target=/packages/qcom-va-driver \
    --mount=type=bind,from=armada-splash,source=/rpms,target=/packages/armada-splash \
    --mount=type=bind,from=armada-logos,source=/rpms,target=/packages/armada-logos \
    --mount=type=bind,from=armada-rgb,source=/rpms,target=/packages/armada-rgb \
    --mount=type=bind,from=armada-ssc,source=/rpms,target=/packages/armada-ssc \
    --mount=type=bind,from=armada-gamepad-motion,source=/rpms,target=/packages/armada-gamepad-motion \
    --mount=type=bind,from=openabl-updater,source=/rpms,target=/packages/openabl-updater \
    --mount=type=bind,from=dtbloader,source=/rpms,target=/packages/dtbloader \
    --mount=type=bind,from=umtp-responder,source=/rpms,target=/packages/umtp-responder \
    --mount=type=bind,from=wheekboard,source=/rpms,target=/packages/wheekboard \
    --mount=type=bind,from=decky-build,source=/build/armada-control/dist,target=/packages/decky-dist \
    --mount=type=bind,from=decky-build,source=/build/armada-store/dist,target=/packages/decky-store-dist \
    --mount=type=bind,from=decky-build,source=/build/armada-emulation/dist,target=/packages/decky-emulation-dist \
    --mount=type=bind,from=armada-aurora,source=/rpms,target=/packages/armada-aurora \
    --mount=type=cache,dst=/var/cache \
    --mount=type=cache,dst=/var/log \
    --mount=type=tmpfs,dst=/tmp \
    mkdir -p /usr/lib/armada && \
    printf '%s\n' "${ARMADA_VERSION}" >/usr/lib/armada/version && \
    /ctx/build_files/build.sh

RUN bootc container lint

FROM ${CHUNKAH_IMAGE} AS chunkah
ARG CHUNKAH_CONFIG_STR
RUN --mount=from=armada-rootfs,target=/chunkah,ro \
    /bin/bash -o pipefail -c ' \
        set -e; \
        start=${SECONDS}; \
        chunkah build --verbose --compressed --compression-level 6 \
            --arch arm64 --max-layers 128 --source-date-epoch 0 \
            --annotation "org.opencontainers.image.created=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
            --prune /sysroot/ \
            --label ostree.commit- --label ostree.final-diffid- \
            --config-str "${CHUNKAH_CONFIG_STR}" \
            --output oci:/run/src/chunked 2>&1 | tee /run/src/chunkah.log; \
        echo "Chunkah completed in $((SECONDS - start)) seconds" \
    '

FROM armada-rootfs AS armada
