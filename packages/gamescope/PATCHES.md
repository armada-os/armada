# Patches

Patches applied on top of BASE.env. Each entry's `source` is an upstream URL pinned
to a commit, or `armada` if it's original; a URL source with no `notes` is verbatim.
`notes` mean the file was modified.

- `patches/0001-steamcompmgr-fallback-appid-focus.patch`
  source: armada
- `patches/0002-drm-synthesize-edid-for-edidless-internal-panels.patch`
  source: armada
- `patches/0003-drm-support-known-display-profiles-for-edidless-panels.patch`
  source: armada
- `patches/0004-drm-compose-gamma22-hdr-without-hardware-color-management.patch`
  source: armada
- `patches/0005-wsi-filter-hdr-formats-by-underlying-support.patch`
  source: armada
- `patches/0006-color-scale-sdr-white-on-gamma22-hdr-output.patch`
  source: armada
- `patches/0007-expose-client-sampleable-formats.patch`
  source: armada
- `patches/0008-color-keep-the-bt2390-eetf-inside-its-domain.patch`
  source: armada
- `patches/0009-main-add-opt-in-force-vulkan-realtime.patch`
  source: armada
- `patches/0010-color-fall-back-to-app-hdr-metadata-for-tonemapping.patch`
  source: armada
- `patches/0011-wlserver-implement-drm-lease-v1.patch`
  source: armada
- `patches/0012-wsi-layer-pass-through-display-surface-swapchains.patch`
  source: armada
- `patches/0013-feat-drm-run-a-compositor-from-the-leased-output.patch`
  source: armada
- `patches/0014-wlserver-always-swallow-ignored-touch-device.patch`
  source: armada
- `patches/0015-drm-blank-leased-connector-on-release.patch`
  source: armada
- `patches/0016-drm-let-a-socket-lease-holder-yield-to-protocol-clients.patch`
  source: armada
- `patches/0017-drm-sdr-color-management-through-dpu-output-luts.patch`
  source: armada
- `patches/0018-steamcompmgr-arm64-virtual-white.patch`
  source: armada
- `patches/0019-color-p3-red-is-wide-gamut.patch`
  source: armada
- `patches/0020-libliftoff-fix-multiple-primary-plane-stacking.patch`
  source: armada
- `patches/0021-drm-per-plane-color-management-through-msm-plane-color-pipelines.patch`
  source: armada
- `patches/0022-mangoapp-keep-a-lease-client-off-the-shared-queue.patch`
  source: armada
- `patches/0023-drm-power-down-an-idle-lease-companion-output.patch`
  source: armada
- `patches/0024-steamcompmgr-report-wayland-windows-to-steam.patch`
  source: armada
- `patches/0025-wlserver-pass-touch-through-to-native-wayland-windows.patch`
  source: armada
- `patches/0026-upscale-use-sgsr-for-sdr-fsr-requests.patch`
  source: armada
- `patches/0029-drm-mirror-internal-screen-sleep-to-the-lease-companion.patch`
  source: armada
- `patches/0030-drm-lock-the-lease-companion-with-the-broker.patch`
  source: armada
- `patches/0031-drm-wait-for-the-lock-state-before-lighting-the-companion.patch`
  source: armada
- `patches/0032-steamcompmgr-use-the-exact-rate-for-refresh-only-requests.patch`
  source: armada

- `patches/0033-steamcompmgr-optional-blank-overlay-placeholder.patch`
  source: armada
  notes: Context refreshed for the repeat-frame argument on the current Gamescope base; behaviour unchanged.

- `patches/0034-vulkan-allow-linear-composition-output.patch`
  source: armada

- `patches/0035-wayland-move-cursor-for-host-pointer-motion.patch`
  source: armada

- `patches/0036-wayland-forward-touchpad-scrolling.patch`
  source: armada

- `patches/0037-color-add-auto-hdr-inverse-tone-mapping.patch`
  source: armada

- `patches/0038-drm-add-direct-auto-hdr.patch`
  source: armada

- `patches/0039-wsi-allow-disabling-hdr-per-process.patch`
  source: armada

- `patches/0040-wayland-add-an-opt-in-video-surface-socket.patch`
  source: armada

- `patches/0041-drm-composite-only-the-overlays-when-the-plane-rotates-the-game.patch`
  source: armada

- `patches/0042-drm-scan-out-without-the-blank-overlay-placeholder-when-it-does-not-fit.patch`
  source: armada

- `patches/0043-drm-carry-a-composited-SDR-frame-s-color-on-its-plane-s-LUTs.patch`
  source: armada

- `patches/0044-drmbackend-place-a-layer-the-right-way-round-on-a-left-side-up-panel.patch`
  source: https://github.com/retroforge-linux/os-build/blob/a91bb0f70eeb19683dfa51f9212fc1f9beda72cd/packages/gamescope/patches/0058-drmbackend-place-a-layer-the-right-way-round-on-a-left-side-up-panel.patch
  notes: Ported to Armada's placement, which turns every layer that is not already in panel orientation.

- `patches/0045-rendervulkan-composite-only-the-overlays-area-into-a-partial-image.patch`
  source: armada

- `patches/0046-steamcompmgr-keep-an-external-overlay-window-at-its-own-position.patch`
  source: armada

- `patches/0047-drm-present-a-rotated-partial-overlay-without-waiting-on-its-composite.patch`
  source: armada

- `patches/0048-backend-libinput-add-support-for-v1.33.patch`
  source: https://gitlab.freedesktop.org/wlroots/wlroots/-/commit/34faf7a8f48513729856b505324b9dcefc5247c9.patch
  notes: Paths moved under subprojects/wlroots.

- `patches/0049-steamcompmgr-write-back-NET_WM_STATE-on-state-changes.patch`
  source: https://github.com/ValveSoftware/gamescope/commit/5f071dcc60d8f96b0ef80f7c5ef5d181a6309ff9.patch
  notes: Also checks the property's format, so a malformed one is not read past its end.

- `patches/0050-steamcompmgr-resize-on-fullscreen-request-before-acknowledging-it.patch`
  source: https://github.com/ValveSoftware/gamescope/commit/d175688ad4ec490dc7b0695c5c62f8807684a1f1.patch
  notes: Context refreshed so the new function lands after the declaration it needs.

- `patches/0051-drm-set-the-base-layer-s-blend-mode-instead-of-leaving-it-unset.patch`
  source: armada

- `patches/0052-drm-use-coverage-for-the-partial-overlay-image-when-a-look-raises-black.patch`
  source: armada

- `patches/0053-wlserver-hold-the-wlserver-lock-while-closing-the-KMS-device.patch`
  source: https://github.com/ValveSoftware/gamescope/commit/a0e8076aca41f026de26d5f9e56c2eba28d075aa.patch
  notes: Also covers the lease client's early return from patch 0013.

- `patches/0054-vblankmanager-pre-wake-by-the-exit-latency-if-the-residency-does-not-fit.patch`
  source: armada

- `patches/0057-wlserver-only-take-an-edge-swipe-that-starts-at-the-edge.patch`
  source: armada
  notes: Based on enij90's patch in https://github.com/armada-os/armada/pull/665.

- `patches/0058-wlserver-skip-edge-swipes-while-a-Steam-side-menu-is-open.patch`
  source: armada
