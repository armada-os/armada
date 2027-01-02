# Patches

Patches applied on top of BASE.env. Each entry's `source` is a URL pinned to a
commit, or `armada` for original work; a URL source with no `notes` is verbatim.
`notes` explain modifications or important differences from linked upstream work.
A patch entry's `upstream` is `local` for an Armada-authored change, `unknown` when
no equivalent submission was found, or a permanent URL to the upstream submission.

- `patches/0002-qcom-dispcc-sm8550-Fix-disp_cc_mdss_mdp_clk_src.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0002-qcom-dispcc-sm8550-Fix-disp_cc_mdss_mdp_clk_src.patch
  upstream: unknown
- `patches/0004-drm-msm-a6xx-Enable-IFPC-on-Adreno-740.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0004-drm-msm-a6xx-Enable-IFPC-on-Adreno-740.patch
  upstream: unknown
- `patches/0010-msm-resource-cleanup.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/packages/linux/patches/7.0/0010-msm-resource-cleanup.patch
  upstream: unknown
  notes: Armada initialises cstate before the num_mixers reset it adds; the ROCKNIX version writes through an uninitialised pointer.
- `patches/0048-drm-msm-dsi-reparent-byte-pixel-src-to-xo-on-disable.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0048-drm-msm-dsi-reparent-byte-pixel-src-to-xo-on-disable.patch
  upstream: unknown
- `patches/0048b-drm-msm-dsi-fix-pll-init-in-bonded-mode.patch`
  source: armada
  upstream: local
- `patches/0049-drm-msm-dpu-panel-opt-in-8bpc-dither.patch`
  source: armada
  upstream: local
  notes: Armada wrote this patch; it has not been submitted upstream.
- `patches/0066-drm-msm-dpu-enable-inline-rotation.patch`
  source: https://github.com/ROCKNIX/distribution/blob/60bb58c1db053255b700f3953b72d619ec5aa85d/projects/ROCKNIX/devices/SM8550/patches/linux/0066-drm-msm-dpu-enable-sm8550-inline-rotation.patch
  upstream: unknown
  notes: Armada merged the ROCKNIX SM8550, SM8650 and SM8750 patches into one for the combined kernel, with one shared feature mask and rotation config.
- `patches/0068-drm-msm-dpu-lutdma-dspp-igc-gamut.patch`
  source: armada
  upstream: local
  notes: Keeping the DSPP wired to each mixer and dropping the modeset on colour changes follow patches 1 and 3 of Beat M. Liechti's v5 series (patch 1 with Tyler Baker): https://lore.kernel.org/r/20261224-dpu-no-resource-swap-v3-v5-1-986dfb46f037@softbase.tech and https://lore.kernel.org/r/20261224-dpu-no-resource-swap-v3-v5-3-986dfb46f037@softbase.tech.
- `patches/0068a-drm-msm-dpu-drop-the-SM8750-DSPP-gamma-block.patch`
  source: armada
  upstream: local
- `patches/0068b-drm-msm-drop-the-CTM-modeset-hack-from-msm_atomic_check.patch`
  source: https://lore.kernel.org/r/20261224-dpu-no-resource-swap-v3-v5-4-986dfb46f037@softbase.tech
  upstream: https://lore.kernel.org/r/20261224-dpu-no-resource-swap-v3-v5-4-986dfb46f037@softbase.tech
  notes: Patch 4 of the v5 series "drm/msm: fix CTL/LM swap on color management changes", taken alone; 0068 already carries what patches 1 and 3 do. Once the series is merged, drop this patch and those parts of 0068.
- `patches/0069-dt-bindings-display-msm-dpu-lutdma-reg.patch`
  source: armada
  upstream: local
- `patches/0070-arm64-dts-qcom-dpu-lutdma-reg.patch`
  source: armada
  upstream: local
- `patches/0076-drm-msm-dpu-expose-abgr-xbgr-2101010-on-planes.patch`
  source: armada
  upstream: local
- `patches/0077-drm-msm-dpu-plane-igc-3d-lut-color-pipelines.patch`
  source: armada
  upstream: local
- `patches/0077a-drm-atomic-duplicate-state-of-all-colorops.patch`
  source: https://lore.kernel.org/r/20260811171011.184964-4-mwen@igalia.com
  upstream: https://lore.kernel.org/r/20260811171011.184964-4-mwen@igalia.com
  notes: Patch 3 of the v4 series "drm/atomic: don't allow changes to inactive colorops & other fixes", taken alone; the patch 2 check it depends on isn't in this kernel. Keeps a plane's colorops across a suspend entered while gamescope was compositing.
- `patches/0077b-drm-msm-dpu-return-einval-when-no-sspp-is-free.patch`
  source: armada
  upstream: local
- `patches/0078-drm-msm-dpu-fix-vblank-timestamps-on-command-mode-panels.patch`
  source: armada
  upstream: local
- `patches/0078a-drm-msm-dpu-program-merge3d-for-command-mode.patch`
  source: https://github.com/RetroidPocket/linux/commit/b547718c91dbaf8fe27745afced8de00d1f7415b
  upstream: unknown
  notes: Unmodified Retroid fix that programs and flushes MERGE_3D for command-mode displays using two layer mixers. Required by the uncompressed 1280x960 Nova/Duo panel; otherwise DSI receives half a line and reports FIFO underflow.
- `patches/0078b-drm-msm-dpu-finish-queued-vblank-work-before-detaching-the-crtc.patch`
  source: armada
  upstream: local
- `patches/0420-msm-dsi-keep-link-clocks-up-while-display-active.patch`
  source: https://github.com/retroforge-linux/os-build/blob/e765167cd4c7dad03a8ed1419260c638e60d4d09/kernel/patches/0420-msm-dsi-keep-link-clocks-up-while-display-active.patch
  upstream: not submitted
  notes: The clock skip is limited to SM8250; the latch is not cleared after a transfer because bonded links can overlap. Upstream declined skipping the clocks and [rounds the byte clock instead](https://lore.kernel.org/r/20260706180753.408753-1-kavansmith82@gmail.com), which is in 7.4. Whether SM8250 still needs the skip on 7.4 has not been measured.
- `patches/0028-drm-panel-Add-panel-driver-for-Chipone-ICNA35XX-base.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0028-drm-panel-Add-panel-driver-for-Chipone-ICNA35XX-base.patch
  upstream: https://lore.kernel.org/r/20260607-icna35xx-v4-2-64de514add34@gmail.com
  notes: Replaces the upstream single-mode ICNA3512 driver with ROCKNIX's multi-panel one, which the ICNA35xx patches below build on; ported to the managed DRM panel allocator and drm_of_get_panel_orientation().
- `patches/0051-gpu-panel-add-Pocket-ACE-panel-driver.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0051-gpu-panel-add-Pocket-ACE-panel-driver.patch
  upstream: unknown
  notes: Ported to the managed DRM panel allocator and drm_of_get_panel_orientation().
- `patches/0052-gpu-panel-add-Pocket-DMG-panel-driver.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0052-gpu-panel-add-Pocket-DMG-panel-driver.patch
  upstream: unknown
  notes: Ported to the managed DRM panel allocator and drm_of_get_panel_orientation().
- `patches/0055_Synaptics-TD4328-LCD-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0055_Synaptics-TD4328-LCD-panel.patch
  upstream: https://lore.kernel.org/r/20240424-ayn-odin2-initial-v1-4-e0aa05c991fd@gmail.com
  notes: The carried implementation predates the linked upstream submission and is ported to the managed DRM panel allocator.
- `patches/0056_Xm-Plus-XM91080G-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0056_Xm-Plus-XM91080G-panel.patch
  upstream: unknown
  notes: Ported to the managed DRM panel allocator and drm_of_get_panel_orientation().
- `patches/0057_DDIC-CH13726A-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0057_DDIC-CH13726A-panel.patch
  upstream: unknown
  notes: Retains additional compatibles and the 120 ms sleep-out delay; ported to the managed DRM panel allocator and drm_of_get_panel_orientation(); brightness writes are skipped until the panel is prepared.
- `patches/0059-drm-panel-add-brightness-levels-helper.patch`
  source: armada
  upstream: not submitted
- `patches/0060-drm-panel-icna35xx-luminance-linear-backlight-scale.patch`
  source: armada
  upstream: not submitted
- `patches/0060a-drm-panel-icna35xx-add-mangmi-pocket-max.patch`
  source: https://github.com/ROCKNIX/distribution/blob/807c74fc46c124891d8aa9b57a68533d38e9a6b2/projects/ROCKNIX/devices/SM8250/patches/linux/0057_Chipone-ICNA35XX-panel.patch
  upstream: unknown
  notes: Ports the Pocket Max init sequence, four vendor modes and per-panel shutdown delays onto Armada's managed-panel driver while retaining Armada's luminance-linear backlight scale.
- `patches/0518-ROCKNIX-odin3-panel-frame-length-calibration.patch`
  source: https://github.com/ROCKNIX/distribution/blob/abfdcfb57ff42180a50fca60a2a150641608d57e/projects/ROCKNIX/devices/SM8750/patches/linux/0518-ROCKNIX-odin3-panel-frame-length-calibration.patch
  upstream: unknown
  notes: Context refreshed onto Armada's 0060 and 0060a; the code is unchanged.
- `patches/0518a-drm-panel-icna35xx-serialise-live-frame-length-writes.patch`
  source: armada
  upstream: local
- `patches/0518b-drm-panel-icna35xx-calibrate-the-ICNA3512-frame-length.patch`
  source: armada
  upstream: local
- `patches/0105-dt-bindings-display-panel-retroid-il97680a.patch`
  source: https://github.com/RetroidPocket/linux/commit/9bfe85be2179d03338d09b8900f3b1916999ef15
  upstream: not submitted
- `patches/0105a-drm-panel-retroid-il97680a.patch`
  source: https://github.com/JPyke3/linux/commit/c102403bfcfe545d34e7124630f60e56d090753b
  upstream: not submitted
- `patches/0108-drm-msm-dpu-send-the-flip-event-after-the-vblank-irq.patch`
  source: https://github.com/portare-ch/portareos/blob/be06100b6d127692ed99401d23980fc04888ae01/projects/PortareOS/devices/SM8550/patches/linux/1098-drm-msm-dpu-send-the-flip-event-after-the-vblank-irq.patch
  upstream: unknown
  notes: Companion flip-event ordering fix for AVR; refreshed offsets for Armada and added the source link to the patch header. Armada restricts the kickoff-count wait to encoders that receive the vblank irq: a bonded DSI slave never does, so on dual-DSI panels (AYANEO Pocket S 2K) every commit hit the 50 ms timeout.
- `patches/0109-drm-msm-dpu-sm8250-fetch-qos-fixes.patch`
  source: https://github.com/retroforge-linux/os-build/blob/e765167cd4c7dad03a8ed1419260c638e60d4d09/kernel/patches/0380-drm-msm-dpu-sm8250-fetch-qos-fixes.patch
  upstream: unknown
  notes: Refreshed offsets for Armada.
- `patches/0110-drm-msm-dpu-offline-sde-rotator.patch`
  source: https://github.com/retroforge-linux/os-build/blob/e765167cd4c7dad03a8ed1419260c638e60d4d09/kernel/patches/0385-drm-msm-dpu-offline-sde-rotator.patch
  upstream: unknown
  notes: Ported without the source tree's msm_framebuffer_cleanup() crtc argument (its 0330), and to Armada's SSPP requirements, including the plane's LUT requirement, with fixes to job locking, power, scratch slot reuse, release and unmapping, rotated plane checks and teardown.
- `patches/0110a-drm-msm-dpu-fetch-the-shown-part-of-a-plane-on-the-offline-rotator.patch`
  source: https://github.com/retroforge-linux/os-build/blob/e765167cd4c7dad03a8ed1419260c638e60d4d09/kernel/patches/0389-drm-msm-dpu-fetch-the-shown-part-of-a-plane-on-the-offline-rotator.patch
  upstream: unknown
  notes: Refreshed for Armada; only context lines differ.
- `patches/0110b-drm-msm-dpu-give-the-offline-rotator-one-plane-per-crtc.patch`
  source: https://github.com/retroforge-linux/os-build/blob/e765167cd4c7dad03a8ed1419260c638e60d4d09/kernel/patches/0391-drm-msm-dpu-give-the-offline-rotator-one-plane-per-crtc.patch
  upstream: unknown
  notes: Refreshed offsets for Armada.
- `patches/0111-drm-msm-dpu-keep-sspps-with-their-crtc-across-commits.patch`
  source: https://github.com/retroforge-linux/os-build/blob/e765167cd4c7dad03a8ed1419260c638e60d4d09/kernel/patches/0397-drm-msm-dpu-keep-sspps-with-their-crtc-across-commits.patch
  upstream: unknown
  notes: Refreshed offsets for Armada.
- `patches/0113-drm-msm-dpu-sm8250-plane-igc-and-3d-lut-over-mmio.patch`
  source: armada
  upstream: local
- `patches/0062-gpu-drm-panel-add-wt0630-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0062-gpu-drm-panel-add-wt0630-panel.patch
  upstream: https://lore.kernel.org/r/20260625-topic-sm8650-ayaneo-pocket-s2-r63419-v8-2-8570e692143e@linaro.org
  notes: Ported to the managed DRM panel allocator and drm_of_get_panel_orientation().
- `patches/0063-gpu-drm-panel-add-wt0600-1k-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0063-gpu-drm-panel-add-wt0600-1k-panel.patch
  upstream: unknown
  notes: Standalone single-DSI driver for the 1080x1920 60Hz WT0600 panel (Pocket S 1K) from ROCKNIX PR #3007, ported to the managed DRM panel allocator and drm_of_get_panel_orientation().
- `patches/0104-drm-panel-Add-Retroid-Pocket-6-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0104-drm-panel-Add-Retroid-Pocket-6-panel.patch
  upstream: unknown
  notes: Ported to the managed DRM panel allocator and drm_of_get_panel_orientation(). Armada drops get_brightness, since a brightness read sent while the panel powers up makes its init fail, and returns 0 from disable, since an error there makes drm_panel_enable() skip the next enable.
- `patches/0104a-drm-panel-visionox-vtdr6130-add-sm8250.patch`
  source: https://github.com/armada-os/armada/issues/327
  upstream: unknown
  notes: Adds support for Visionox VTDR6130 panel revisions found in the Retroid Pocket Flip 2, derived from the affected device's live Android device tree. Reuses the Pocket 6 initialization sequence and DSC configuration with the Flip 2 regulator supplies.
- `patches/0064_Mangmi-Air-Y-Pro-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/807c74fc46c124891d8aa9b57a68533d38e9a6b2/projects/ROCKNIX/devices/SM8250/patches/linux/0064_Mangmi-Air-Y-Pro-panel.patch
  upstream: unknown
- `patches/0058_AYN-Odin2-Mini--backlight.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0058_AYN-Odin2-Mini--backlight.patch
  upstream: unknown
  notes: Armada refreshed only the Makefile context for Linux 7.1's backlight object list; driver behavior is unchanged.
- `patches/0060-backlight-sy7758-make-the-enable-GPIO-optional.patch`
  source: armada
  upstream: local
- `patches/0054-regulator-add-sgm3804-i2c-regulator-for-panel-power-.patch`
  source: armada
  upstream: local
  notes: Armada adds compatibility for existing flat fixed-5-V nodes; child-regulator nodes use the upstream behavior unchanged.
- `patches/0056-backlight-aw99706-enable-hwen-before-chip-id-read.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0056-backlight-aw99706-enable-hwen-before-chip-id-read.patch
  upstream: unknown
- `patches/0057-backlight-aw99706-konkr-cfg7.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0057-backlight-aw99706-konkr-cfg7.patch
  upstream: unknown
- `patches/0066-regulator-add-qcom-pm8150l-lcdb.patch`
  source: https://github.com/ROCKNIX/distribution/blob/807c74fc46c124891d8aa9b57a68533d38e9a6b2/projects/ROCKNIX/devices/SM8250/patches/linux/0066-regulator-add-qcom-pm8150l-lcdb.patch
  upstream: unknown
- `patches/0015-touchscreen-edt-ft5x06-allow-to-override-input-name.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0015-touchscreen-edt-ft5x06-allow-to-override-input-name.patch
  upstream: https://lore.kernel.org/r/20260409-ft5x06-label-v1-1-21e8a9ae9a60@gmail.com
- `patches/0030-input-rmi4-add-reset-gpio.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0030-input-rmi4-add-reset-gpio.patch
  upstream: https://lore.kernel.org/r/20250210050220.634497-2-felix@kaechele.ca
- `patches/0032-rmi4-silence-spam-irq-errors.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0032-rmi4-silence-spam-irq-errors.patch
  upstream: unknown
- `patches/0053-add-hynitron-touchscreen.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0053-add-hynitron-touchscreen.patch.disabled
  upstream: unknown
  notes: Armada retains this disabled ROCKNIX driver for the Pocket DMG and refreshed only its Makefile context for Linux 7.1's Himax entry; driver behavior is unchanged.
- `patches/0053a-input-hynitron-port-to-gpiod.patch`
  source: armada
  upstream: local
  notes: Armada added this follow-up because Linux 7.1 removed the legacy OF GPIO-number API; it ports the retained Hynitron driver to GPIO descriptors.
- `patches/0053b-input-hynitron-restore-gpio-init-order.patch`
  source: armada
  upstream: local
  notes: Armada added this follow-up to preserve the vendor driver's pinctrl, GPIO-direction, power, and reset ordering after the GPIO-descriptor port.
- `patches/0065-input-touchscreen-add-hynitron-cst66xx.patch`
  source: https://github.com/ROCKNIX/distribution/blob/807c74fc46c124891d8aa9b57a68533d38e9a6b2/projects/ROCKNIX/devices/SM8250/patches/linux/0065-input-touchscreen-add-hynitron-cst66xx.patch
  upstream: unknown
- `patches/0054-input-goodix-override-resolution-from-dt.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0054-input-goodix-override-resolution-from-dt.patch
  upstream: unknown
  notes: Armada replaced ROCKNIX's automatic resolution-mismatch heuristic and hardcoded fallback with explicit `goodix,native-size-x` and `goodix,native-size-y` properties. Scaling is dormant unless a device opts in with both native and standard touchscreen dimensions.
- `patches/0054a-dt-bindings-input-goodix-document-input-device-label.patch`
  source: armada
  upstream: local
  notes: Documents the optional Goodix `label` property used to name the input device.
- `patches/0054b-input-goodix-allow-overriding-input-device-name.patch`
  source: armada
  upstream: local
  notes: Allows the Pocket DS lower GT911 to expose its `bottom_touchscreen` label as the input device name.
- `patches/0029-Input-edt-ft5x06-add-no_regmap_bulk_read-option.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0029-Input-edt-ft5x06-add-no_regmap_bulk_read-option.patch
  upstream: https://lore.kernel.org/r/20260723-b4-ft5426-v1-3-d4b4e32be042@gmail.com
- `patches/0030-input-edt-ft5x06-thor-release-contacts-a-frame-leaves-out.patch`
  source: https://github.com/hashtagbasit/SteamOS-ARM-Port/blob/e54dac93afccf76e5fefe998399b6c1b1a23f3a1/external-and-mods/kernel-sm8550/patches/0030-input-edt-ft5x06-thor-release-contacts-a-frame-leaves-out.patch
  upstream: local
  notes: Scoped to focaltech,ft5452 on ayn,thor (lower touchscreen only) instead of all edt-ft5x06 devices on ayn,thor.
- `patches/0059_AYN-Odin2-Mini--hynitron--cstxxx.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0059_AYN-Odin2-Mini--hynitron--cstxxx.patch
  upstream: unknown
- `patches/0060-input-touchscreen-add-synaptics-dsx-kconfig.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0060-input-touchscreen-add-synaptics-dsx-kconfig.patch
  upstream: unknown
- `patches/0060-input-touchscreen-add-synaptics-dsx-driver.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0060-input-touchscreen-add-synaptics-dsx-driver.patch
  upstream: unknown
- `patches/0058-input-joystick-add-ayaneo-mcu-joystick.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0058-input-joystick-add-ayaneo-mcu-joystick.patch
  upstream: unknown
- `patches/0069-input-misc-add-konkr-sysbtn-MCU-system-buttons.patch`
  source: https://github.com/ROCKNIX/distribution/blob/024028b4f3fdd139ae1e575efb25914b8f76595d/projects/ROCKNIX/devices/SM8750/patches/linux/0069-input-misc-add-konkr-sysbtn-MCU-system-buttons.patch
  upstream: unknown
  notes: Updated to ROCKNIX #3089, which adds the MCU-rendered stick lighting effects (sysfs "effect": static/breath/rainbow) and fixes the PM notifier to replay the active lighting mode after resume instead of only the last static colour.
- `patches/0069a-input-konkr-sysbtn-add-pocket-fit-mcu.patch`
  source: armada
  upstream: local
- `patches/0541-input-joystick-mcu-joystick-power-the-mcu-off-in-suspend.patch`
  source: armada
  upstream: local
- `patches/0060_Mangmi-Pocket-Max-SPI-joypad.patch`
  source: https://github.com/ROCKNIX/distribution/blob/807c74fc46c124891d8aa9b57a68533d38e9a6b2/projects/ROCKNIX/devices/SM8250/patches/linux/0060_Mangmi-Pocket-Max-SPI-joypad.patch
  upstream: unknown
- `patches/0060b-input-mangmi-pocket-max-keep-trigger-conversion-independent-of-calibration.patch`
  source: armada
  upstream: local
- `patches/0031_input--Add-driver-for-RSInput-Gamepad.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0031_input--Add-driver-for-RSInput-Gamepad.patch
  upstream: unknown
- `patches/0508-input-rsinput-add-pm-resume-to-reinit-mcu-after-suspend.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0508-input-rsinput-add-pm-resume-to-reinit-mcu-after-suspend.patch
  upstream: unknown
- `patches/0515-input-rsinput-reassemble-uart-frames-instead-of-dropping-them.patch`
  source: armada
  upstream: not submitted
  notes: serdev delivers arbitrary byte batches and the old parser dropped any batch that was not exactly one frame, visible as resume-correlated checksum mismatches on the rsinput gamepad devices.
- `patches/0504-Enable-64-bit-processes-to-use-compat-input-syscalls.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0504-Enable-64-bit-processes-to-use-compat-input-syscalls.patch
  upstream: unknown
  notes: Armada rebased the unchanged compat-input prctl behavior onto Linux 7.1's current task-structure, UAPI, and prctl switch layout.
- `patches/0506-usbcore-add-interrupt-interval-override.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0506-usbcore-add-interrupt-interval-override.patch
  upstream: unknown
- `patches/1008-HID-uhid-read-the-output-queue-under-qlock.patch`
  source: armada
  upstream: local
  notes: Fixes a NULL dereference in `uhid_char_read()` on arm64 that orphans InputPlumber's virtual controller and stalls Steam's controller thread until reboot. Mainline carries the same lockless read; this is a candidate for upstream submission.
- `patches/1009-HID-steam-support-the-InputPlumber-steam-deck.patch`
  source: armada
  upstream: local
- `patches/0071-HACK-fix-usb-boot-hang.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0071-HACK-fix-usb-boot-hang.patch
  upstream: unknown
  notes: ROCKNIX carries this workaround in its SM8550 and SM8650 kernels. Armada preserves the normal xHCI readiness handshake on every other SoC.
- `patches/1000-input-misc-qcom-hv-haptics-sm8750.patch`
  source: https://github.com/ROCKNIX/distribution/blob/47e077d0bbc714abb05afea6b68144b6f28ee19a/projects/ROCKNIX/devices/SM8750/patches/linux/1000-input-misc-qcom-hv-haptics-sm8750.patch
  upstream: unknown
  notes: Armada removes a debug register read that logged every rumble start and stop as an error, and no longer logs a deferred probe as one.
- `patches/1001-input-qcom-haptics-update-assign-str.patch`
  source: armada
  upstream: local
  notes: Armada updates the vendored driver for Linux 7.1's one-argument `__assign_str()` API.
- `patches/1001-haptics-driver-support-periodic-sine-and-fixes.patch`
  source: https://github.com/ROCKNIX/distribution/blob/47e077d0bbc714abb05afea6b68144b6f28ee19a/projects/ROCKNIX/devices/SM8750/patches/linux/1001-haptics-driver-support-periodic-sine-and-fixes.patch
  upstream: unknown
  notes: Armada refreshed one hunk's context after the debug read was removed from 1000.
- `patches/1002-input-rsinput-sm8750-ff.patch`
  source: https://github.com/ROCKNIX/distribution/blob/47e077d0bbc714abb05afea6b68144b6f28ee19a/projects/ROCKNIX/devices/SM8750/patches/linux/1002-input-rsinput-sm8750-ff.patch
  upstream: unknown
  notes: Armada rebased ROCKNIX's force-feedback bridge because its final hunk is malformed and it targets a different RSInput revision. ROCKNIX enables rumble for every RSInput device; Armada gates it with a DT property set only by the supported SM8550 and SM8750 trees that also instantiate the Qualcomm haptics device. The SM8550 common tree intentionally covers both AYN and Retroid products.
- `patches/1003-input-haptics-fix-rumble-bridge-atomic-sleep.patch`
  source: armada
  upstream: local
  notes: The imported bridge called the haptics driver's sleeping upload, playback, and erase callbacks under spin_lock_irq, which emitted "BUG: scheduling while atomic" on every rumble stop and intermittently hard-locked the Odin 3 (reproduced on hardware). The bridge now serializes with a mutex and is process-context only, RSInput defers its atomic playback callback to a work item, and the haptics suspend path cancels the pending stop and set-gain workers so they cannot fire into resume. ROCKNIX carries the identical bug as of 2026-08-04; worth upstreaming once soak-tested.
- `patches/1004-input-haptics-stop-zero-amplitude-immediately.patch`
  source: armada
  upstream: local
  notes: The imported periodic-sine compatibility patch changed zero-amplitude updates to gain 1, then stopped the motor five seconds later. The configured brake pattern made that stop a distinct delayed tap. Zero-amplitude updates now erase immediately, a following playback request cannot restart stale motor state when no effect is loaded, and in-place gain updates balance their transient runtime-PM reference.
- `patches/1005-input-rsinput-quiesce-the-mcu-across-system-sleep.patch`
  source: https://github.com/shuuri-labs/pocknix-os/blob/d2544c1481b55e9dec18ff74a8751d4a67b351f8/kernel/sm8550/patches/20-sm8550/1004-input-rsinput-suspend-resume-gamepad-mcu.patch
  upstream: local
  notes: Carries only the suspend-side MCU quiesce from the source patch; the source's resume and pm_ops additions are omitted because this tree already has both and rsinput_init_commands() performs the full power-on itself.
- `patches/1006-tty-serial-qcom-geni-mask-non-console-irq-on-suspend.patch`
  source: https://github.com/thorch-os/thorch/blob/2614a262d7de3f31bd47a0c92981461146663847/packages/linux-thorch/patches/0010-tty-serial-qcom-geni-mask-non-console-irq-on-suspend.patch
  upstream: unknown
  notes: Re-enables the IRQ when a suspend or resume step fails.
- `patches/1007-input-rsinput-drop-the-mcu-supply-across-system-sleep.patch`
  source: armada
  upstream: local
- `patches/1300-input-rsinput-axis-deadzone.patch`
  source: armada
  upstream: local
  notes: Armada replaced ROCKNIX's global experimental Odin 3 range and deadzone defaults with a per-device `axis-deadzone` property. The Odin 3 DTS supplies its range and deadzone explicitly.
- `patches/1301-input-rsinput-decouple-trigger-reference-from-calibration.patch`
  source: armada
  upstream: local
  notes: Keeps the RSInput MCU trigger release reference independent of the calibrated evdev maximum, fixing incomplete travel and deteriorating repeated calibration on AYN devices (issue #423).
- `patches/0059-ASoC-aw88395-lib-skip-monitor-sections-in-V1-ACF-parse.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0059-ASoC-aw88395-lib-skip-monitor-sections-in-V1-ACF-parse.patch
  upstream: unknown
- `patches/0063-ASoC-wcd939x-route-usbss-on-integrated-jack-insert.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0063-ASoC-wcd939x-route-usbss-on-integrated-jack-insert.patch
  upstream: unknown
- `patches/0064-ASoC-wcd-mbhc-clear-stale-jack-report-on-mechanical-removal.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0064-ASoC-wcd-mbhc-clear-stale-jack-report-on-mechanical-removal.patch
  upstream: unknown
- `patches/0036_ASoC--qcom--sc8280xp-Add-support-for-Primary-I2S.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0036_ASoC--qcom--sc8280xp-Add-support-for-Primary-I2S.patch
  upstream: https://lore.kernel.org/r/20251008-topic-sm8x50-next-hdk-i2s-v2-3-6b7d38d4ad5e@linaro.org
- `patches/0032-ASoC-codecs-aw88166-AYN-Products-Specific-modificati.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0032-ASoC-codecs-aw88166-AYN-Products-Specific-modificati.patch
  upstream: unknown
- `patches/0121-ASoC-codecs-aw88166-start-the-amplifier-before-the-stream.patch`
  source: armada
  reference: https://github.com/torvalds/linux/commit/caea99ac809dfba58b3d2db60ae101c627cec889
  upstream: local
- `patches/0030-leds-Add-driver-for-HEROIC-HTR3212.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0030-leds-Add-driver-for-HEROIC-HTR3212.patch
  upstream: unknown
- `patches/0061_leds-aw200xx-vdd-supply.patch`
  source: https://github.com/ROCKNIX/distribution/blob/807c74fc46c124891d8aa9b57a68533d38e9a6b2/projects/ROCKNIX/devices/SM8250/patches/linux/0061_leds-aw200xx-vdd-supply.patch
  upstream: unknown
- `patches/0061a-leds-core-remember-a-brightness-set-while-another-is-pending.patch`
  source: armada
  upstream: local
- `patches/0054_sn3112-pwm-driver.patch`
  source: https://github.com/ROCKNIX/distribution/blob/4609c5017f350e6e2307ec909e328454d5bec062/projects/ROCKNIX/devices/SM8550/patches/linux/0054_sn3112-pwm-driver.patch
  upstream: https://lore.kernel.org/r/20240424-ayn-odin2-initial-v1-2-e0aa05c991fd@gmail.com
  notes: Includes ROCKNIX #3110's fix for the arm64 probe crash: set_bit()/clear_bit() on a cast uint8_t[3] alignment-faults under LSE atomics, replaced with plain bitwise ops under priv->lock. The matching Odin 2 DTS change re-enables the sn3112 nodes that were disabled to dodge the crash.
- `patches/0054c-pwm-sn3112-power-down-across-system-suspend.patch`
  source: armada
  upstream: local
- `patches/0569-soc-qcom-smp2p-reset-inbound-state-only-on-restart.patch`
  source: armada
  upstream: local
- `patches/0504-mailbox-qcom-ipcc-mask-summary-irq-for-suspend-to-ram.patch`
  source: https://github.com/ROCKNIX/distribution/commit/f955f5b6137554253e4d52bbe72f9b4936fb253d
  upstream: not submitted
  notes: Reworked from ROCKNIX's blanket IRQF_NO_SUSPEND removal: the summary
  irq is masked (unlazy) only for suspend-to-RAM on the SM8550/SM8750
  compatibles, so suspend-to-idle keeps the doorbell live and charging can
  start while asleep.
- `patches/0505-msm_gem-lock-before-put_iova_spaces.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0505-msm_gem-lock-before-put_iova_spaces.patch
  upstream: unknown
- `patches/0505b-drm-msm-gem-deal-with-partial-mmaps-in-fault-path.patch`
  source: https://github.com/torvalds/linux/commit/417c66eeebc96421b0001542c5b8bb21f51860e9
  upstream: https://github.com/torvalds/linux/commit/417c66eeebc96421b0001542c5b8bb21f51860e9
  notes: Rebased onto Linux 7.4, which still has the older lock and unlock code around the changed lines.
- `patches/0204-thermal-qcom-tsens-mask-lower-threshold-irqs-across-suspend.patch`
  source: armada
  upstream: local
  notes: Lower threshold crossings during the suspend transition cannot be serviced while thermal zones are quiesced, so the level IRQ storms and aborts suspend; masking LOWER across the transition removes the cause and keeps upper/critical wake armed.
- `patches/0510-soc-qcom-ice-unwind-clocks-on-resume-failure.patch`
  source: armada
  upstream: local
- `patches/0511-scsi-ufs-qcom-reenable-irq-on-host-reset-failure.patch`
  source: armada
  upstream: local
- `patches/0516-scsi-ufs-qcom-check-for-the-phy-before-powering-up-the-host.patch`
  source: https://github.com/retroforge-linux/os-build/blob/aca478a26d5c8506c4c2e1b66e8698e2ff94b272/kernel/patches/1092-scsi-ufs-qcom-check-for-the-phy-before-powering-up-the-host.patch
  upstream: unknown
- `patches/0537-usb-xhci-pci-renesas-let-the-controller-power-off-in-suspend.patch`
  source: armada
  upstream: local
- `patches/0566-clk-qcom-gcc-sm8550-let-the-pcie-gdscs-collapse-in-suspend.patch`
  source: armada
  upstream: local
- `patches/0567-clk-qcom-gcc-sm8650-let-the-pcie-gdscs-collapse-in-suspend.patch`
  source: armada
  upstream: local
- `patches/0568-arm64-dts-qcom-sm8250-cpu-ddr-votes-active-only.patch`
  source: https://github.com/kettlelinux/kettlelinux/blob/c2849b95b3af9bf6d1d52cefa1e66167a22c86b4/kernel/patches/21-sm8250/0114-arm64-dts-qcom-sm8250-cpu-ddr-votes-active-only.patch
  upstream: unknown
- `patches/0571-arm64-dts-qcom-disable-the-crypto-engine.patch`
  source: armada
  upstream: local
  notes: Derived from Kettle Linux, https://github.com/kettlelinux/kettlelinux/commit/3e53af75e7396c1985ac38413f47e1919d57e5a2, which disables the node per board; Armada disables it in the SoC device trees.
- `patches/0572-arm64-dts-qcom-sm8250-drop-the-pcie0-WAKE-gpio.patch`
  source: armada
  upstream: local
  notes: Extends the PCIe WAKE# removal in Kettle Linux, https://github.com/kettlelinux/kettlelinux/commit/80becb9a74697f00f052441f17c414c7bc7bb29c, to SM8250.
- `patches/0573-nvmem-qcom-spmi-sdam-register-the-whole-register-range.patch`
  source: armada
  upstream: local
- `patches/0512-PCI-qcom-skip-L23-ready-poll-on-SM8550.patch`
  source: armada
  upstream: local
- `patches/0513-PCI-qcom-honour-an-opp-suspend-opp-as-the-non-s2ram-memory-floor.patch`
  source: armada
  upstream: not submitted
  notes: On OPP-scaling platforms the OPP carries the only PCIe memory-path votes, so dropping it to NULL on non-S2RAM suspend leaves the RPMh sleep set with no DDR/LLCC contract and the AOP never resumes. Deliberately does not populate `pcie->icc_mem` on OPP platforms: `qcom_pcie_icc_opp_update()` prefers an `icc_mem` handle over the OPP branch, so providing one silently disables the post-link-training OPP update and pins the OPP at the probe-time maximum.
- `patches/0556-remoteproc-qcom-pas-manage-the-sm8750-soccp.patch`
  source: armada
  upstream: local
- `patches/0522-PCI-host-common-let-only-endpoints-veto-d3cold.patch`
  source: armada
  upstream: local
- `patches/0523-regulator-qcom-rpmh-add-suspend-state-support.patch`
  source: https://github.com/thorch-os/thorch/blob/82e7472e6cad5c08a55c3aef92ef5be218621b2c/packages/linux-thorch/patches/0218-regulator-qcom-rpmh-add-suspend-state-support.patch
  upstream: unknown
  notes: Uses the PMIC's own bypass mode (`pmic_bypass_mode`) instead of `PMIC4_BOB_MODE_PASS`, which is wrong on PMIC5.
- `patches/0524-regulator-core-apply-mem-state-for-s2idle.patch`
  source: https://github.com/thorch-os/thorch/blob/82e7472e6cad5c08a55c3aef92ef5be218621b2c/packages/linux-thorch/patches/0219-regulator-core-apply-mem-state-for-s2idle.patch
  upstream: unknown
- `patches/0525-regulator-core-log-missing-suspend-configuration-at-debug.patch`
  source: armada
  upstream: local
- `patches/0526-regulator-apply-state-mem-in-s2idle-only-for-opted-in-drivers.patch`
  source: armada
  upstream: local
- `patches/0514a-of-property-honor-iommu-cells-in-iommu-map-devlinks.patch`
  source: armada
  upstream: local
- `patches/0120-20250728_konradybcio_gpu_cc_power_requirements_reality_check.patch`
  source: https://github.com/ROCKNIX/distribution/blob/ef264a238d5e2ba960145e3fda663dc27de49a80/projects/ROCKNIX/devices/SM8550/patches/linux/0120-20250728_konradybcio_gpu_cc_power_requirements_reality_check.patch
  upstream: https://lore.kernel.org/r/20250728-topic-gpucc_power_plumbing-v1-22-09c2480fe3e6@oss.qualcomm.com
- `patches/0122-interconnect__qcom__sm8550__Enable_QoS_configuration.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0122-interconnect__qcom__sm8550__Enable_QoS_configuration.patch
  upstream: unknown
- `patches/0200-ASoC-wcd938x-add-DMIC-DAPM-inputs.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0200-ASoC-wcd938x-add-DMIC-DAPM-inputs.patch
  upstream: unknown
- `patches/1020-wifi-ath12k-send-the-computed-scan-priority-to-the-f.patch`
  source: https://github.com/ROCKNIX/distribution/blob/10b09e8df73b2b07ff04a243ded7425e41cd67fa/projects/ROCKNIX/devices/SM8550/patches/linux/1020-wifi-ath12k-send-the-computed-scan-priority-to-the-f.patch
  upstream: unknown
- `patches/1021-wifi-ath12k-convert-scan-timeout-to-wiphy-delayed-work.patch`
  source: https://lkml.iu.edu/2609.1/17957.html
  upstream: https://lkml.iu.edu/2609.1/17957.html
- `patches/1187-wifi-ath12k-MAC-buffer-ring-back-to-2048-entries.patch`
  source: https://github.com/kettlelinux/kettlelinux/blob/d7bb46ef63c4b79bbd51049e74c6ca9b3c90f6fd/kernel/patches/40-kettle/1466-wifi-ath12k-MAC-buffer-ring-back-to-2048-entries.patch
  upstream: unknown
  notes: Context refreshed.
- `patches/1030-media-iris-send-the-stream-POC-type.patch`
  source: armada
  upstream: local
- `patches/1031-media-iris-stop-AV1-tier-overwriting-HEVC-tier.patch`
  source: armada
  upstream: local
- `patches/1032-media-iris-count-CABAC-cost-in-the-decoder-VSP-clock.patch`
  source: armada
  upstream: local
- `patches/1033-media-iris-add-decoder-display-delay-controls.patch`
  source: armada
  upstream: local
- `patches/1034-media-iris-decode-in-stage-1-for-decode-order.patch`
  source: armada
  upstream: local
- `patches/1035-media-iris-run-decode-order-sessions-at-the-highest-clock.patch`
  source: armada
  upstream: local
- `patches/1036-media-iris-only-rescale-decoder-power-on-bitstream-queue.patch`
  source: armada
  upstream: local
- `patches/1037-media-iris-decode-in-stage-1-at-the-top-clock-by-default.patch`
  source: armada
  upstream: local
- `patches/1370-media-iris-a-resolution-change-last-buffer-is-not-an-error.patch`
  source: https://github.com/kettlelinux/kettlelinux/blob/2b7661b4d937d7efbb487c4bba84f8705be7cc5d/kernel/patches/40-kettle/1370-media-iris-a-resolution-change-last-buffer-is-not-an-error.patch
  upstream: unknown
- `patches/1087-media-iris-release-gen1-input-internal-buffers-when-stopping-before-decode.patch`
  source: https://github.com/shuuri-labs/pocknix-os/blob/97ee6429d6e68f82d10309aeae390b9d2fa4a220/kernel/common/patches/1087-media-iris-release-gen1-input-internal-buffers-when-stopping-before-decode.patch
  upstream: unknown
- `patches/1088-media-iris-defer-gen1-capture-setup-until-the-sequence-is-known.patch`
  source: https://github.com/shuuri-labs/pocknix-os/blob/97ee6429d6e68f82d10309aeae390b9d2fa4a220/kernel/common/patches/1088-media-iris-defer-gen1-capture-setup-until-the-sequence-is-known.patch
  upstream: unknown
- `patches/1089-media-iris-never-return-a-gen1-decoded-frame-stamped-zero.patch`
  source: https://github.com/shuuri-labs/pocknix-os/blob/00f393be748c778d117fd98e38b42533785d6b74/kernel/common/patches/1089-media-iris-never-return-a-gen1-decoded-frame-stamped-zero.patch
  upstream: unknown
- `patches/1038-media-iris-allow-larger-capture-buffer-pools-on-HFI-gen2.patch`
  source: https://github.com/radxa-pkg/qcom-va-driver/blob/38b59e5ed90dc64520ac550f05f6230e48d9f441/patches/0002-media-iris-allow-larger-capture-buffer-pools-on-HFI-.patch
  upstream: unknown
- `patches/1039-media-iris-add-deblocking-filter-controls-for-HFI-gen2.patch`
  source: https://github.com/radxa-pkg/qcom-va-driver/blob/38b59e5ed90dc64520ac550f05f6230e48d9f441/patches/0003-media-iris-Add-deblocking-filter-controls-for-HFI-ge.patch
  upstream: unknown
  notes: Dropped the inst_fw_cap_milos_enc hunk, as no Armada device uses Milos.
- `patches/1040-media-iris-preserve-timestamps-on-error-buffers.patch`
  source: https://github.com/radxa-pkg/qcom-va-driver/blob/38b59e5ed90dc64520ac550f05f6230e48d9f441/patches/0004-media-iris-Preserve-timestamps-on-error-buffers.patch
  upstream: unknown
- `patches/1041-media-iris-recycle-decoder-buffers-for-non-display-pictures.patch`
  source: https://github.com/radxa-pkg/qcom-va-driver/blob/38b59e5ed90dc64520ac550f05f6230e48d9f441/patches/0005-media-iris-Recycle-decoder-buffers-for-non-display-p.patch
  upstream: unknown
  notes: Rebased onto 1370: the empty-buffer check tests V4L2_BUF_FLAG_LAST, which already covers PSC_LAST.
- `patches/1042-media-iris-leave-the-SM8750-core-on-when-no-session-is-open.patch`
  source: armada
  upstream: local
- `patches/1043-media-iris-do-not-power-up-on-open-once-initialized.patch`
  source: armada
  upstream: local
- `patches/1044-media-v4l2-mem2mem-cancel-the-job-work-on-release.patch`
  source: armada
  upstream: local
- `patches/1046-media-iris-stop-gen1-rate-control-reading-buffer-timestamps.patch`
  source: https://github.com/Nova-Deck/os-build/blob/fa988acd7b045473031ae447f412d162ec4fc802/kernel/patches/1098-media-iris-stop-gen1-rate-control-reading-buffer-timestamps.patch
  upstream: unknown
- `patches/1047-media-iris-accept-PREPEND-SPSPPS-TO-IDR-on-gen1.patch`
  source: https://github.com/Nova-Deck/os-build/blob/964e83d9c1f6fb61ee5597396c42991fc591fb23/kernel/patches/1104-media-iris-accept-prepend-spspps-to-idr-on-gen1.patch
  upstream: unknown
- `patches/1048-media-iris-give-the-gen1-encoder-the-visible-frame-size.patch`
  source: https://lore.kernel.org/r/20261206-b4-iris-gen1-10bit-v1-1-a01a8b901ce1@oss.qualcomm.com
  upstream: https://lore.kernel.org/r/20261206-b4-iris-gen1-10bit-v1-1-a01a8b901ce1@oss.qualcomm.com
- `patches/1090-media-iris-decode-10-bit-streams-on-HFI-gen1-platforms.patch`
  source: https://lore.kernel.org/lkml/20261206-b4-iris-gen1-10bit-v1-2-a01a8b901ce1@oss.qualcomm.com/
  upstream: https://lore.kernel.org/lkml/20261206-b4-iris-gen1-10bit-v1-2-a01a8b901ce1@oss.qualcomm.com/
  notes: Adapted to retain progressive-only decoding, update BIT_DEPTH and serialize the negotiated plane constraints.
- `patches/1091-media-iris-support-decode-order-on-HFI-gen1.patch`
  source: armada
  upstream: local
- `patches/1092-media-iris-hold-gen1-capture-buffers-that-are-too-small.patch`
  source: armada
  upstream: local
- `patches/1061-media-iris-don-t-wait-for-the-interrupt-thread-with-the-core-lock-held.patch`
  source: https://lore.kernel.org/r/20261218-iris-gen1-fixes-v2-6-5eaaf1d8b652@oss.qualcomm.com
  upstream: https://lore.kernel.org/r/20261218-iris-gen1-fixes-v2-6-5eaaf1d8b652@oss.qualcomm.com
  notes: Rebased onto the carried iris patches; context only.
- `patches/1094-media-iris-always-stop-failed-firmware-before-loading-it-again.patch`
  source: armada
  upstream: local
- `patches/0500-ROCKNIX-set-boot-fanspeed.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0500-ROCKNIX-set-boot-fanspeed.patch
  upstream: unknown
- `patches/0501-ROCKNIX-fix-wifi-and-bt-mac.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0501-ROCKNIX-fix-wifi-and-bt-mac.patch
  upstream: unknown
  notes: Armada refreshed only the ath12k insertion context for Linux 7.1's rate-table macros; MAC derivation behavior is unchanged.
- `patches/0503-ROCKNIX-battery-name.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0503-ROCKNIX-battery-name.patch
  upstream: unknown
- `patches/0901-power-supply-qcom-battmgr-fix-charge-unit.patch`
  source: https://lkml.iu.edu/2608.3/10893.html
  upstream: https://lkml.iu.edu/2608.3/10893.html
  notes: Carries the upstream SM8350-class fix that initializes the charge unit to mAh so CHARGE_FULL* is available to userspace.
- `patches/0902-power-supply-qcom-battmgr-expose-charge-now.patch`
  source: https://lkml.iu.edu/2608.3/10890.html
  upstream: https://lkml.iu.edu/2608.3/10890.html
  notes: Carries the upstream SM8350/SM8550 mapping of the firmware remaining-charge counter to CHARGE_NOW.
- `patches/0903-power-supply-qcom-battmgr-expose-the-charge-current-limit.patch`
  source: armada
  upstream: local
- `patches/0904-power-supply-qcom-battmgr-report-charge-threshold-set-failures.patch`
  source: armada
  upstream: local
- `patches/0908-power-supply-qcom-battmgr-drop-power_now-on-SM8550.patch`
  source: armada
  upstream: local
- `patches/0909-power-supply-qcom-battmgr-hide-the-charge-thresholds-on-SM8550.patch`
  source: armada
  upstream: local
- `patches/0910-firmware-qcom-scm-allow-QSEECOM-on-OpenABL-s-platforms.patch`
  source: https://github.com/OpenHandheldCollective/OpenABL/blob/8f09253f8f93e7d9ff0b5baf3bda87976f0c54ac/Linux/0001-firmware-qcom-scm-allow-QSEECOM-on-OpenABL-s-platforms.patch
  upstream: unknown
  notes: Upstream tested it on SM6115 only. Armada needs it for SM8250, SM8550, SM8650 and SM8750, where OpenABL keeps its settings in UEFI variables.
- `patches/0006-add-hw_params-callback-function-to-drm_connector_hdmi_audio_ops.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0006-add-hw_params-callback-function-to-drm_connector_hdmi_audio_ops.patch
  upstream: https://lore.kernel.org/r/20250925040530.20731-1-liujianfeng1994@gmail.com
- `patches/0010-ASoC-qcom-add-KONKR-Pocket-FIT-WSA2-card.patch`
  source: armada
  upstream: local
  notes: Pocket FIT uses the same WSA2-only speaker wiring as Pocket S2. Armada adds a board-specific compatible backed by the accepted Pocket S2 channel mapping.
- `patches/0011-ASoC-qcom-audioreach-use-wsa-interface-for-sm8650-wsa2.patch`
  source: armada
  upstream: local
  notes: Restores the WSA2-to-WSA interface rewrite that ROCKNIX bundled inside its replaced channel-map workaround; the SM8650 topology declares the speaker backend as WSA2, which the shipped ADSP firmware rejects. Gated to `qcom,sm8650`; remove once a corrected topology stops declaring WSA2.
- `patches/0063-gpu-drm-panel-add-pocket-fit-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/5cff2f7918ca6bd56d8a884f0837309529a058bc/projects/ROCKNIX/devices/SM8750/patches/linux/0055-gpu-drm-panel-add-pocket-fit-panel.patch
  upstream: unknown
  notes: Uses the four-mode SM8750 variant, ported to the managed DRM panel allocator and drm_of_get_panel_orientation().
- `patches/0064-input-touchscreen-add-rocknix-chipone-tddi.patch`
  source: https://github.com/ROCKNIX/chipone_tddi/commit/af27029fa2b27c4a77d16809298ed5d03c9da5a6
  upstream: unknown
  notes: ROCKNIX ships this full driver as an out-of-tree module for the SM8650 KONKR Pocket FIT. Armada converts the pinned fork to an in-tree patch; its C and header files are unchanged, while Kconfig and Kbuild are adapted for the combined kernel. The fork includes ROCKNIX's Linux 7.1 GPIO compatibility update.
- `patches/0014-sm8250-ath11k-fix-wifi-mac.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0014-fix-wifi-and-bt-mac.patch
  upstream: unknown
  notes: Armada carries only the ath11k portion of the shared ROCKNIX patch; the Bluetooth and SoC-serial changes are supplied by `0501-ROCKNIX-fix-wifi-and-bt-mac.patch`.
- `patches/0067-arm64-dts-qcom-pm8150l-add-lcdb-node.patch`
  source: https://github.com/ROCKNIX/distribution/blob/063e530e58d380aa17a7c608f0853898cc3911a5/projects/ROCKNIX/devices/SM8250/patches/linux/0067-arm64-dts-qcom-pm8150l-add-lcdb-node.patch
  upstream: unknown
- `patches/0004-pm8150b.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0004-pm8150b.patch
  upstream: unknown
- `patches/0009-qcom-spmi-haptics.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0009-qcom-spmi-haptics.patch
  upstream: unknown
  notes: Armada refreshed only the Kconfig insertion context so the SM8250 haptics driver follows Linux 7.1's high-voltage haptics entry; driver behavior is unchanged.
- `patches/0008-retroid-gamepad.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0008-retroid-gamepad.patch
  upstream: unknown
- `patches/0013-add-force-feedback.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0013-add-force-feedback.patch
  upstream: unknown
- `patches/0008a-input-retroid-keep-trigger-conversion-independent-of-calibration.patch`
  source: armada
  upstream: local
- `patches/0063_Mangmi-Pocket-Max-HL7139-charge-pump.patch`
  source: https://github.com/ROCKNIX/distribution/blob/807c74fc46c124891d8aa9b57a68533d38e9a6b2/projects/ROCKNIX/devices/SM8250/patches/linux/0063_Mangmi-Pocket-Max-HL7139-charge-pump.patch
  upstream: unknown
- `patches/0011-qcom-pm8150b-charger.patch`
  source: https://github.com/ROCKNIX/distribution/blob/7b4da83200a051c27b691f4b86c0e06bb79d2bdb/projects/ROCKNIX/devices/SM8250/patches/linux/0011-qcom-pm8150b-charger.patch
  upstream: unknown
  notes: Armada refreshed the Makefile context, reports `online` as 0 or 1 and charging current as positive, and waits up to 3 seconds for charger type detection before restarting it (cause also described at https://www.mail-archive.com/phone-devel@vger.kernel.org/msg01821.html).
- `patches/0114-power-supply-qcom-fg-read-the-battery-capacity-from-Gen4-gauges.patch`
  source: armada
  upstream: local
- `patches/0005-sm8250-uart.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0005-sm8250-uart.patch
  upstream: unknown
- `patches/9998-sm8250-gpu-tuning.patch`
  source: https://github.com/ROCKNIX/distribution/blob/f3e2b6187cd2ae2dc5122edfebe84228a314f2c5/projects/ROCKNIX/devices/SM8250/patches/linux/9998-gpu-tuning.patch
  upstream: unknown
  notes: Contents are verbatim; Armada renamed the file from the ROCKNIX `9998-gpu-tuning.patch`.
- `patches/0001-msm-dsi-restore-wide_bus-bpp-calculation.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0001-msm-dsi-restore-wide_bus-bpp-calculation.patch
  upstream: unknown
  notes: Armada limited the ROCKNIX change to SM8250 so it does not alter the shared DSI path on other supported SoCs.
- `patches/0012-ASoC-qcom-q6asm-dai-Change-some-default-periods.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0012-ASoC-qcom-q6asm-dai-Change-some-default-periods.patch
  upstream: unknown
- `patches/0096-ASoC-qcom-q6asm-fix-24-bit-PCM-level-via-media-format.patch`
  source: https://github.com/torvalds/linux/commit/f29b683543cca614be3c9d5d02a0034c7617f60a
  upstream: https://github.com/torvalds/linux/commit/f29b683543cca614be3c9d5d02a0034c7617f60a
- `patches/0099-ASoC-qcom-q6dsp-add-S24_LE-and-S32_LE-to-MI2S-playback-DAIs.patch`
  source: https://github.com/torvalds/linux/commit/e03e85ff75004587a5cf516b155f5b9cb2275e90
  upstream: https://github.com/torvalds/linux/commit/e03e85ff75004587a5cf516b155f5b9cb2275e90
- `patches/0101-ASoC-qdsp6-q6afe-dai-set-the-HDMI-port-width-for-32-bit-streams.patch`
  source: armada
  upstream: local
- `patches/0097-ASoC-qcom-sm8250-let-the-DisplayPort-port-prepare-without-a-display.patch`
  source: armada
  reference: https://github.com/pulpoff/linux-gts4lv/commit/939ada8d2e2ec8f263013ad2c737589f94fb2a5e
  upstream: local
- `patches/0637-ASoC-hdmi-codec-Clear-the-parsed-ELD-on-unplug.patch`
  source: https://git.kernel.org/pub/scm/linux/kernel/git/broonie/sound.git/commit/?id=6c397da8ecfe8e021a6af2cac4faaf5892acac0b
  upstream: https://git.kernel.org/pub/scm/linux/kernel/git/broonie/sound.git/commit/?id=6c397da8ecfe8e021a6af2cac4faaf5892acac0b
- `patches/0638-ASoC-hdmi-codec-Hold-the-lock-while-the-ELD-is-updated-or-read.patch`
  source: https://git.kernel.org/pub/scm/linux/kernel/git/broonie/sound.git/commit/?id=4fdb265083992c80e44393158462cbcc958367a5
  upstream: https://git.kernel.org/pub/scm/linux/kernel/git/broonie/sound.git/commit/?id=4fdb265083992c80e44393158462cbcc958367a5
- `patches/0639-ASoC-hdmi-codec-restart-a-running-stream-when-the-sink-is-plugged-again.patch`
  source: https://lore.kernel.org/all/20261208-upstream-hdmi-codec-replug-v2-1-e483dddb7ac7@gmail.com/
  upstream: https://lore.kernel.org/all/20261208-upstream-hdmi-codec-replug-v2-1-e483dddb7ac7@gmail.com/
  notes: Armada also restarts a stream that is prepared but not started, because PipeWire often prepares it after a wake before the display is back.
- `patches/0640-drm-msm-dp-let-DisplayPort-audio-close-before-the-main-link-goes-idle.patch`
  source: https://github.com/gaokun3-dev/linux-patches/blob/fe37edf81839f1e9ec79858e28126ed5d6a9e31e/patches/drm/0026-drm-msm-dp-let-DisplayPort-audio-close-before-the-main-link-goes-idle.patch
  upstream: https://lore.kernel.org/all/20261208-upstream-dp-audio-order-v1-1-95a3565d0e47@gmail.com/
  notes: Context adjusted to this series.
- `patches/0641-drm-msm-dp-don-t-wait-for-audio-at-system-suspend.patch`
  source: armada
  upstream: local
- `patches/0642-ASoC-qcom-sm8250-stop-the-DisplayPort-port-when-the-display-goes-off.patch`
  source: armada
  upstream: local
- `patches/0643-drm-msm-dp-turn-audio-off-and-on-with-the-display.patch`
  source: armada
  upstream: local
- `patches/0644-ASoC-qcom-q6afe-dai-stop-the-DisplayPort-port-before-the-codec.patch`
  source: armada
  reference: https://github.com/gaokun3-dev/linux-patches/pull/20
  upstream: local
- `patches/0100-revert-force-16bit-audio.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0100-revert-force-16bit-audio.patch
  upstream: unknown
- `patches/0300-batocera-fix-headphone-jack-detection.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0300-batocera-fix-headphone-jack-detection.patch
  upstream: unknown
  notes: Armada limited the ROCKNIX headphone-jack workaround to SM8250 so it does not alter shared codec behavior on other supported SoCs.
- `patches/0102-arm64-dts-qcom-pm8150-Add-nvmem-support-for-PM8150-R.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/0102-arm64-dts-qcom-pm8150-Add-nvmem-support-for-PM8150-R.patch
  upstream: unknown
- `patches/9999-sm8250-disable-coresight-stm.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/patches/linux/9999-remove-log-spam.patch
  upstream: unknown
  notes: Armada carries only the ROCKNIX device-tree change that disables CoreSight STM and omits the broader log-suppression changes from the source patch.
- `patches/0301-drm-panel-add-ayaneo-ar18-panel.patch`
  source: https://github.com/ROCKNIX/distribution/blob/aa418ad72e3e661b3834f46168bdf183276df2ac/projects/ROCKNIX/devices/SM8550/patches/linux/0064-gpu-drm-panel-add-ar16-4inch-panel.patch
  upstream: not submitted
  notes: Rewritten for the AYANEO Pocket MICRO 2 ST7123 panel on the mipi_dsi_multi_context API; timings and init sequence from the vendor device tree.
- `patches/0302-input-touchscreen-add-sitronix-st7123.patch`
  source: https://github.com/raspberrypi/linux/commit/6d4adb6bfea64581dff1c670a17333b63b8ba05d
  upstream: not submitted
  notes: Waveshare's Sitronix ST7123 driver from the Raspberry Pi kernel (rpi-6.18.y), with chip id 0x87 accepted for the AYANEO Pocket MICRO 2.
- `patches/0303-hid-add-ayaneo-pocket-micro2-force-feedback.patch`
  source: armada
  upstream: local
  notes: Rumble report format from the stock Android kernel's hid-ayaneo. Binds on every AYANEO 4001:0428 pad, rumble only on the Pocket MICRO 2.
- `patches/0304-ASoC-wcd938x-treat-failed-zdet-ramp-as-floating.patch`
  source: armada
  upstream: local
- `patches/0026-dt-bindings-arm-qcom-ids-Add-SoC-ID-for-CQ8725S.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0026-dt-bindings-arm-qcom-ids-Add-SoC-ID-for-CQ8725S.patch
  upstream: https://lore.kernel.org/r/20260605-cq8725s-soc-id-v1-1-bb1ef93de649@gmail.com
- `patches/0027-soc-qcom-socinfo-Add-CQ8725S-SoC-ID.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0027-soc-qcom-socinfo-Add-CQ8725S-SoC-ID.patch
  upstream: https://lore.kernel.org/r/20260605-cq8725s-soc-id-v1-2-bb1ef93de649@gmail.com
- `patches/0038b-arm64-dts-qcom-sm8750-keep-the-A830-chip-id-0x44050000.patch`
  source: armada
  upstream: local
- `patches/0038c-arm64-dts-qcom-sm8750-poll-the-GPU-thermal-zones-while-throttling.patch`
  source: armada
  upstream: local
- `patches/0038d-arm64-dts-qcom-sm8750-Fix-xo-clock-supply-of-SD-host.patch`
  source: armada
  upstream: local
- `patches/0035-arm64-dts-qcom-sm8750-set-CPU-capacity-dmips-mhz.patch`
  source: https://github.com/ROCKNIX/distribution/blob/f3e2b6187cd2ae2dc5122edfebe84228a314f2c5/projects/ROCKNIX/devices/SM8750/patches/linux/0076-arm64-dts-qcom-sm8750-set-CPU-capacity-dmips-mhz.patch
  upstream: unknown
- `patches/0037-arm64-dts-qcom-sm8750-add-CPU-thermal-cooling.patch`
  source: https://github.com/ROCKNIX/distribution/blob/b1e9d07b251c5a013d303a518106c547db001b74/projects/ROCKNIX/devices/SM8750/patches/linux/0075-arm64-dts-qcom-sm8750-add-CPU-thermal-cooling.patch
  upstream: unknown
  notes: Upstream supplies the CPU cooling-cell properties; Armada retains the missing passive trips and cooling maps.
- `patches/0556a-arm64-dts-qcom-sm8750-add-the-soccp.patch`
  source: armada
  upstream: local
- `patches/0049c-drm-msm-a8xx-accept-the-A830-chip-id-0x44050000.patch`
  source: armada
  upstream: local
- `patches/0039-wifi-ath12k-add-initial-hardware-definition-for-WCN7.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0039-wifi-ath12k-add-initial-hardware-definition-for-WCN7.patch
  upstream: unknown
  notes: Sets the QMI chunk size limit to WCN7850's; other behaviour is unchanged.
- `patches/0040-wifi-ath12k-send-QDSS-config-when-CNSS_QDSS_CFG_MISS.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0040-wifi-ath12k-send-QDSS-config-when-CNSS_QDSS_CFG_MISS.patch
  upstream: unknown
- `patches/0041-wifi-ath12k-disable-CNSS_QDSS_CFG_MISS_V01-for-the-W.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0041-wifi-ath12k-disable-CNSS_QDSS_CFG_MISS_V01-for-the-W.patch
  upstream: unknown
- `patches/0042-PCI-pwrctrl-pwrseq-add-support-for-WCN7860.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0042-PCI-pwrctrl-pwrseq-add-support-for-WCN7860.patch
  upstream: unknown
- `patches/0043-power-sequencing-qcom-wcn-add-support-for-WCN7860.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0043-power-sequencing-qcom-wcn-add-support-for-WCN7860.patch
  upstream: unknown
- `patches/0045-Bluetooth-qca-add-WCN7860-support.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0045-Bluetooth-qca-add-WCN7860-support.patch
  upstream: unknown
  notes: Armada rebased ROCKNIX's WCN7860 additions onto Linux 7.1 after upstream restructured the QCA Bluetooth switch cases and renamed the power-off helper.
- `patches/0066-scsi-ufs-ufs-qcom-add-sm8750-compatible.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0066-scsi-ufs-ufs-qcom-add-sm8750-compatible.patch
  upstream: unknown
- `patches/0509-soc-qcom-pmic_glink_altmode-defer-until-mux-switch-ready.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0509-soc-qcom-pmic_glink_altmode-defer-until-mux-switch-ready.patch
  upstream: unknown
  notes: Armada gates both deferrals on `qcom,sm8750`. ROCKNIX runs this only in its SM8750 kernel, where the mode-switch supplier registers late. Boards that declare no mode-switch at all (the AYANEO SM8550 family) would defer forever, which blocks the DP aux bridges, keeps the msm DRM aggregate from binding, and leaves the internal panel dark. Hardware-confirmed on the Pocket EVO. Upstream, a declared-but-late provider already returns `-EPROBE_DEFER` through the `IS_ERR()` path ahead of these NULL checks, so the gated checks are ROCKNIX's SM8750 fallback on top of that distinction rather than the primary defer mechanism.
- `patches/0519-usb-typec-ucsi-clear-USB-role.patch`
  source: https://github.com/ROCKNIX/distribution/commit/c9629c95a5655dcfb68e8f3aaf75f9967a9e9656
  upstream: unknown
- `patches/0647-usb-typec-ucsi-Clear-the-connector-state-on-unregist.patch`
  source: https://lore.kernel.org/all/a4d060a57849c9830981217edbd5e6ec203a349e.1798025833.git.tvlad744@gmail.com/
  upstream: https://lore.kernel.org/all/a4d060a57849c9830981217edbd5e6ec203a349e.1798025833.git.tvlad744@gmail.com/
- `patches/0648-usb-typec-ucsi-Disable-notifications-after-unregiste.patch`
  source: https://lore.kernel.org/all/e3e6175614d3b51ae83f81de942a016692b6fc32.1798025833.git.tvlad744@gmail.com/
  upstream: https://lore.kernel.org/all/e3e6175614d3b51ae83f81de942a016692b6fc32.1798025833.git.tvlad744@gmail.com/
- `patches/0649-usb-typec-ucsi-glink-Handle-a-restart-of-the-remote-.patch`
  source: https://lore.kernel.org/all/2bda33da3cbcb4e0a0452027c801bf1cf661b795.1798025833.git.tvlad744@gmail.com/
  upstream: https://lore.kernel.org/all/2bda33da3cbcb4e0a0452027c801bf1cf661b795.1798025833.git.tvlad744@gmail.com/
- `patches/0650-soc-qcom-pmic_glink-Deliver-notifications-from-a-fre.patch`
  source: https://lore.kernel.org/all/f858301c7c31644b9a5da7bf21afd5d997beb38b.1798025833.git.tvlad744@gmail.com/
  upstream: https://lore.kernel.org/all/f858301c7c31644b9a5da7bf21afd5d997beb38b.1798025833.git.tvlad744@gmail.com/
  notes: Refreshed qcom_battmgr_probe() context against 7.4.
- `patches/0517-usb-typec-mux-dont-swallow-EPROBE_DEFER.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0517-usb-typec-mux-dont-swallow-EPROBE_DEFER.patch
  upstream: unknown
  notes: Retains only the mux array initialization; upstream has the rest.
- `patches/0603-ASoC-codecs-wcd939x-keep-the-codec-resumed-while-a-ja.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0603-ASoC-codecs-wcd939x-keep-the-codec-resumed-while-a-ja.patch
  upstream: unknown
- `patches/0060-ASoC-qcom-sc8280xp-enable-MI2S-bit-clock-on-BE-startup.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0060-ASoC-qcom-sc8280xp-enable-MI2S-bit-clock-on-BE-startup.patch
  upstream: unknown
  notes: Armada combined ROCKNIX's SM8750 clock-reference fix with Armada's Primary-MI2S clock handling while rebasing the shared driver onto Linux 7.1.
- `patches/0072-ASoC-lpass-rx-macro-add-HPH-PCM-mode.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0072-ASoC-lpass-rx-macro-add-HPH-PCM-mode.patch
  upstream: unknown
- `patches/0073-ASoC-wcd939x-add-HPH-PCM-HiFi-mode.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0073-ASoC-wcd939x-add-HPH-PCM-HiFi-mode.patch
  upstream: unknown
  notes: Armada keeps the HPH PCM remap off the TX device, whose channel ids overlap the HPH ones, reads the channel mask after the remap, and writes the crosstalk coefficients before the compander-off return.
- `patches/0081-ASoC-wcd939x-fix-headphone-analog-volume-controls.patch`
  source: armada
  upstream: local
- `patches/0082-ASoC-wcd939x-sdw-program-the-class-H-port-window.patch`
  source: armada
  upstream: local
  notes: Declares only the class-H port SDW_DPN_FULL; the SM8550, SM8650 and SM8750 RX masters all give port 2 hstart 3 and hstop 6. Hardware-confirmed on the KONKR Pocket FIT.
- `patches/0083-ASoC-wcd-clsh-run-the-class-H-start-up-only-once.patch`
  source: armada
  upstream: local
  notes: Matches Qualcomm's downstream wcd-clsh.c, whose stereo state does nothing when the second headphone channel joins. Hardware-confirmed on the KONKR Pocket FIT.
- `patches/0084-ASoC-wcd-common-skip-the-interrupt-loop-without-a-regmap.patch`
  source: armada
  upstream: not submitted
  notes: The WCD937x/8x/9x RX SoundWire device has no regmap, but shares wcd_interrupt_callback(); an interrupt from it NULL-derefs in regmap_read() and kills the SoundWire IRQ thread. Return early without a regmap.
- `patches/0074-soundwire-qcom-PCM-data-port-format-enable.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0074-soundwire-qcom-PCM-data-port-format-enable.patch
  upstream: unknown
- `patches/0086-soundwire-qcom-add-an-optional-SSP-period.patch`
  source: armada
  upstream: local
  notes: Optional qcom,ssp-period for the master FRAME_CTRL. The WCD939x class-H port (interval 64) does not divide the 50x16 RX frame; without an SSP its stream starts at a random phase and about half of the Odin 3's headphone streams are fuzzy.
- `patches/0087-ASoC-wcd939x-read-the-codec-version-once-it-is-on-the-bus.patch`
  source: armada
  upstream: local
  notes: Reads the codec version in the component probe, after the TX device has enumerated, and keeps it in the driver data; a failed read warns and assumes v2.0. The bind-time read could run before the codec was on the bus and returned garbage (an Odin 3 Portal's v2.0 part reported v1.0). 0088 and 0089 depend on the stored version.
- `patches/0088-ASoC-wcd939x-fix-the-first-impedance-ramp-on-HPH_L.patch`
  source: armada
  upstream: local
  notes: On v2.0 WCD9395s, brings up the ZDET negative supply (vendor sequence) and discards the first HPH_L impedance ramp, which reads low and made stereo headphones detect as mono. Also reads the HPH_R trim from EFUSE_REG_21 + 4.
- `patches/0089-ASoC-wcd939x-reset-an-untrimmed-codec-once-the-SoundWire-bus-runs.patch`
  source: armada
  upstream: local
  notes: Resets an untrimmed WCD9395 (BIAS_VBG_FINE_ADJ not 0xa5) once the TX device is on the bus, holding reset until the core sees it leave, so the codec gets its power-on trims; fixes the per-boot HPH cut-out on the KONKR Pocket FIT and Odin 3 Portal.
- `patches/0612-ROCKNIX-odin3-q6apm-start-mi2s-port-at-prepare.patch`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/patches/linux/0612-ROCKNIX-odin3-q6apm-start-mi2s-port-at-prepare.patch
  upstream: unknown
- `patches/0613-ASoC-q6apm-scope-prepare-start-to-MI2S.patch`
  source: armada
  upstream: local
  notes: Armada added this follow-up to limit `0612` to playback MI2S DAIs; without it, the ROCKNIX change would affect every playback DAI using the shared q6apm driver.
- `patches/0528-ASoC-qcom-sc8280xp-suspend-the-card-and-its-streams.patch`
  source: armada
  upstream: local
- `patches/0528a-ASoC-qcom-sm8250-suspend-the-card-and-its-streams.patch`
  source: armada
  upstream: local
- `patches/0528b-ASoC-qcom-sm8250-limit-the-headphone-amplifier-to-0-dB.patch`
  source: armada
  upstream: local
- `patches/0528c-ASoC-qcom-sm8250-limit-the-speaker-gain-to-0-dB.patch`
  source: armada
  upstream: local
- `patches/0528d-ASoC-qcom-sc8280xp-limit-the-headphone-gain-to-0-dB.patch`
  source: armada
  upstream: local
- `patches/0529-ASoC-qdsp6-q6apm-fail-the-graph-open-when-the-DSP-rejects-it.patch`
  source: armada
  upstream: local
- `patches/0530-ASoC-qdsp6-release-AudioReach-graphs-across-system-suspend.patch`
  source: armada
  upstream: local
  notes: Reopens the capture stream at prepare as in https://github.com/kettlelinux/kettlelinux/blob/099c314fad9ac25e7c0f71157b76d918201e107a/kernel/patches/40-kettle/1387-ASoC-qdsp6-q6apm-dai-reopen-a-capture-stream-after-its-port.patch.
- `patches/0531-ASoC-qcom-sc8280xp-release-the-board-i2s-clock-across-system-suspend.patch`
  source: armada
  upstream: local
- `patches/0532-hwmon-pwm-fan-optionally-run-the-fan-while-charging-in-s2idle.patch`
  source: armada
  upstream: local
- `patches/0533-soc-qcom-apr-publish-the-GPR-callback-before-client-probe.patch`
  source: https://lore.kernel.org/r/20261022144130.2443667-3-mohit.sharma@oss.qualcomm.com
  upstream: https://lore.kernel.org/r/20261022144130.2443667-3-mohit.sharma@oss.qualcomm.com
- `patches/0534-ASoC-qdsp6-q6apm-ask-for-the-spf-state-again-until-the-dsp-answers.patch`
  source: https://github.com/retroforge-linux/os-build/blob/de3e9b084a785b49e679855a0ca4900eb387b8b4/kernel/patches/0868-asoc-qdsp6-q6apm-ask-for-the-spf-state-again-until-the-dsp-answers.patch
  upstream: unknown
- `patches/0535-misc-fastrpc-fix-use-after-free-of-fastrpc_user-in-dma-buf-ops.patch`
  source: https://lore.kernel.org/r/20261213144138.99522-2-shengchao.guo@oss.qualcomm.com
  upstream: https://lore.kernel.org/r/20261213144138.99522-2-shengchao.guo@oss.qualcomm.com
- `patches/0536-dmaengine-qcom-gpi-set-IEOB-on-linked-I2C-GO-TRE.patch`
  source: https://git.kernel.org/pub/scm/linux/kernel/git/next/linux-next.git/commit/?id=f7d9c8c1bd779dadb8ea5e6225a5ed2c301abdb2
  upstream: https://lore.kernel.org/r/20260909175332.304767-1-sevanevorotov29@gmail.com
- `patches/0538-dmaengine-qcom-gpi-order-ring-writes-before-the-doorbell.patch`
  source: armada
  upstream: local
- `patches/0539-dmaengine-qcom-gpi-read-events-after-the-ring-pointer.patch`
  source: armada
  upstream: local
- `patches/0540-arm64-signal-reapply-the-ssbs-policy-on-sigreturn.patch`
  source: armada
  upstream: local
- `patches/0620-drm-msm-a6xx-hfi-irq-clears-only-the-cm3-fault.patch`
  source: https://github.com/kettlelinux/kettlelinux/blob/d379ae1d0efeb8dd282647a1598efd719c6ecd4d/kernel/patches/40-kettle/1350-drm-msm-a6xx-hfi-irq-clears-only-the-cm3-fault.patch
  upstream: unknown
- `patches/0621-drm-msm-a6xx-bound-the-gmu-wait-for-a-fault-devcoredump.patch`
  source: https://github.com/kettlelinux/kettlelinux/blob/d379ae1d0efeb8dd282647a1598efd719c6ecd4d/kernel/patches/40-kettle/1351-drm-msm-a6xx-bound-the-gmu-wait-for-a-fault-devcoredump.patch
  upstream: unknown
- `patches/0622-drm-msm-a6xx-mask-the-hfi-interrupt-before-booting-the-gmu.patch`
  source: armada
  upstream: local
- `patches/0623-arm64-dts-qcom-sm8550-sm8650-add-the-ADSP-FastRPC-remote-heap.patch`
  source: https://github.com/hashtagbasit/SteamOS-ARM-Port/blob/162a3d97e61d94e0740193a8af49fc95de408439/external-and-mods/kernel-sm8550/dts/qcs8550-ayn-odin2-gyro.dtsi
  upstream: not submitted
  notes: justjoseorg's heap node, memory-region and qcom,vmids, moved from a board file into the SM8550, QCS8550 and SM8650 SoC dtsi so every board on those SoCs has them; qcom,fastrpc-adsp-sensors-pdr is dropped because this kernel does not read it.
- `dts/qcs8550-ayaneo-pocketace.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayaneo-pocketace.dts
- `dts/qcs8550-ayaneo-pocket-common.dtsi`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayaneo-pocket-common.dtsi
- `dts/qcs8550-ayaneo-pocketdmg.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayaneo-pocketdmg.dts
- `dts/qcs8550-ayaneo-pocketds.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayaneo-pocketds.dts
- `dts/qcs8550-ayaneo-pocketevo.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayaneo-pocketevo.dts
- `dts/qcs8550-ayaneo-pockets1k.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayaneo-pockets1k.dts
- `dts/qcs8550-ayaneo-pockets2k.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayaneo-pockets2k.dts
- `dts/qcs8550-ayn-common.dtsi`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayn-common.dtsi
- `dts/qcs8550-ayn-odin2.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayn-odin2.dts
- `dts/qcs8550-ayn-odin2mini.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayn-odin2mini.dts
- `dts/qcs8550-ayn-odin2portal.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayn-odin2portal.dts
- `dts/qcs8550-ayn-odin2portal-vtdr6130.dts`
  source: https://github.com/jsmith13/armada/blob/40a46ad4e8877f4f102ba5a42ccb296efd5e1b85/packages/kernel/dts/qcs8550-ayn-odin2portal-vtdr6130.dts
  notes: Sets a distinct model string so OpenABL can select the display variant.
- `dts/qcs8550-ayn-thor.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-ayn-thor.dts
- `dts/qcs8550-retroidpocket-rp6.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-retroidpocket-rp6.dts
- `dts/qcs8550-retroidpocket-rp6-top-dpad.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-retroidpocket-rp6-top-dpad.dts
- `dts/qcs8550-retroidpocket-rpnova.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8550/linux/dts/qcom/qcs8550-retroidpocket-rpnova.dts
- `dts/sm8650-ayaneo-common.dtsi`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8650/linux/dts/qcom/sm8650-ayaneo-common.dtsi
- `dts/sm8650-ayaneo-ps2.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8650/linux/dts/qcom/sm8650-ayaneo-ps2.dts
- `dts/sm8650-konkr-pf.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8650/linux/dts/qcom/sm8650-konkr-pf.dts
- `dts/sm8250-retroidpocket-common.dtsi`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-retroidpocket-common.dtsi
  notes: Armada powers the internal microphones of the Retroid Pocket 5 from MIC BIAS4 and of the Flip 2 and Mini from MIC BIAS3; the Flip 2 wiring comes from https://github.com/ROCKNIX/distribution/commit/a6d5a6a8e6d5ef954d71270bafe4c3fda6c33c1f.
- `dts/sm8250-ayaneo-pocket-micro2.dts`
  source: armada
  notes: Board file for the AYANEO Pocket MICRO 2; fan is left to armada-powerd (no thermal-zone include).
- `dts/sm8250-ayn-thorlite.dts`
  source: https://github.com/ROCKNIX/distribution/blob/dbea089dd83e156babbbcabc677117cef08f1148/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-ayn-thorlite.dts
  notes: Imported verbatim from ROCKNIX; SHA-256 `62a06545c46fe052c69699c20c8c6b330c4b64a3ecdb6b5ba99420868a78597d`. Authored by Philippe Simons; retains the original BSD-3-Clause SPDX identifier and Retroid Pocket copyright notice.
- `dts/sm8250-ayn-thorlite.dts.patch`
  source: armada
  notes: Armada removes the kernel touchscreen coordinate transforms after copying `dts/sm8250-ayn-thorlite.dts`; Gamescope/libinput maps the native digitizer coordinates to the rotated outputs, and applying both transforms makes the right edge behave as the top edge. This matches Armada's full Thor handling. Also enables the AYN button and lets the speaker amplifiers keep their settings between sounds.
- `dts/sm8250-mangmi-air-y-pro.dts`
  source: https://github.com/ROCKNIX/distribution/blob/7b4da83200a051c27b691f4b86c0e06bb79d2bdb/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-mangmi-air-y-pro.dts
  notes: Imported verbatim from ROCKNIX; SHA-256 `8cabaea29f2f810429a25e38a2eab2c3cb14eba365c060cc4e640d5f9c68efc7`.
- `dts/sm8250-mangmi-air-y-pro.dts.patch`
  source: armada
  notes: Exposes the two centre-logo RGB LEDs on left AW20036 channels 24–29, verified on Air Y Pro hardware.
- `dts/sm8250-mangmi-pocket-max.dts`
  source: https://github.com/ROCKNIX/distribution/blob/7b4da83200a051c27b691f4b86c0e06bb79d2bdb/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-mangmi-pocket-max.dts
  notes: Imported verbatim from ROCKNIX; SHA-256 `4728ff1b354bdad3ceb27299552a2faeb5594a0fca173cceba8ed8697bcbdfb0`.
- `dts/sm8250-mangmi-pocket-max.dts.patch`
  source: armada
  notes: Drops ROCKNIX's kernel thermal-zone fan include after copying the DTS; Armada powerd owns the PWM fan curve and must not race a second controller.
- `dts/sm8250-sde-rotator.dtsi`
  source: https://github.com/ROCKNIX/distribution/blob/0ecdf311d929cd4ec16941c97835e1a8ecf38583/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-sde-rotator.dtsi
- `dts/sm8250-sde-rotator-boards.patch`
  source: armada
- `dts/sm8250-retroidpocket-flip2.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-retroidpocket-flip2.dts
- `dts/sm8250-retroidpocket-flip2-visionox.dts`
  source: armada
  notes: Support for Visionox display panel models
- `dts/sm8250-retroidpocket-rp5.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-retroidpocket-rp5.dts
  notes: Armada exchanges the power-down lines of the two speaker amplifiers, also for the Flip 2.
- `dts/sm8250-retroidpocket-rp5-visionox.dts`
  source: armada
  notes: Support for Visionox display panel models
- `dts/sm8250-retroidpocket-rpmini.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-retroidpocket-rpmini.dts
- `dts/sm8250-retroidpocket-rpminiv2.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8250/linux/dts/qcom/sm8250-retroidpocket-rpminiv2.dts
- `dts/sm8750-konkr-pf-elite.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/linux/dts/qcom/sm8750-konkr-pf-elite.dts
- `dts/sm8750-konkr-pf-elite.dts.patch`
  source: armada
  notes: Armada adapts the Elite touchscreen node to the full ROCKNIX Chipone fork shared with the SM8650 Pocket FIT, keeps volume-up from waking the system, and adds the DisplayPort playback link required for USB-C DP Alt Mode audio; the touchscreen driver is selected only by those two device-tree nodes. Armada also drops PCIe WAKE#, since the PCI core arms it as a wakeup interrupt that can end suspend, keeps USB from waking the system, idles the codec rails in LPM during s2idle, marks the USB controller as a Type-C mode switch for patch 0631, and points the SoCCP remoteproc at the Elite's own firmware. The WAKE# and USB wakeup removals follow Kettle Linux, https://github.com/kettlelinux/kettlelinux/commit/80becb9a74697f00f052441f17c414c7bc7bb29c.
- `dts/cq8725s-ayn-common.dtsi`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0046-arm64-dts-qcom-Add-AYN-CQ8725S-Common.patch
  notes: Maintained directly by Armada. Shares clocks, regulators, ADSP and CDSP enablement, PMIC-GLINK, speaker I2S wiring and amplifiers, Adreno 830, WCN7860 Wi-Fi, RSInput controller and back paddles, SD, display/touch wiring, keys, fan wiring and USB2 between Odin 3 and Portal. Drops PCIe WAKE# and USB wakeup, following Kettle Linux, https://github.com/kettlelinux/kettlelinux/commit/80becb9a74697f00f052441f17c414c7bc7bb29c, since both can end suspend. Marks the USB controller as a Type-C mode switch for patch 0631.
- `dts/cq8725s-ayn-odin3.dts`
  source: https://github.com/ROCKNIX/distribution/blob/bcf3b5bc574990b96543484575b06f912153a715/projects/ROCKNIX/devices/SM8750/patches/linux/0047-arm64-dts-qcom-Add-AYN-Odin3.patch
  notes: Maintained directly by Armada with later ROCKNIX updates, including haptics from commit `81a31e3d0f`. Carries Odin 3 peripherals and Armada display, audio, gamepad and suspend settings.
- `dts/qcs8550-ayaneo-pocket-common.dtsi.patch`
  source: armada
  notes: Armada keeps volume-up from waking the system, removes the SDHCI capability mask, drops the unused IPA node and PCIe WAKE#, since the PCI core arms it as a wakeup interrupt that can end suspend, uses the SoC's UART11 node, routes the microphone bias to DMIC2 and DMIC3 for the Pocket EVO's second microphone, idles the codec rail in LPM during s2idle, loads the combined ADSP images, and marks `usb_1` as a Type-C mode switch for patch 0631 after copying `dts/qcs8550-ayaneo-pocket-common.dtsi`. The WAKE# removal follows Kettle Linux, https://github.com/kettlelinux/kettlelinux/commit/80becb9a74697f00f052441f17c414c7bc7bb29c.
- `dts/qcs8550-ayaneo-pocketace.dts.patch`
  source: armada
  notes: Armada applies this local patch after copying `dts/qcs8550-ayaneo-pocketace.dts`.
- `dts/qcs8550-ayaneo-pocketdmg.dts.patch`
  source: armada
  notes: Describes the touchscreen with the binding of the built-in cst66xx driver,
  following SteamOS-ARM-Port, https://github.com/hashtagbasit/SteamOS-ARM-Port/commit/65fc560b9153707bbd7c30e2920102597091be4a.
- `dts/qcs8550-ayaneo-pockets1k.dts.patch`
  source: armada
  notes: Armada applies this local patch after copying `dts/qcs8550-ayaneo-pockets1k.dts`.
- `dts/qcs8550-ayaneo-pockets2k.dts.patch`
  source: armada
  notes: Armada applies this local patch after copying `dts/qcs8550-ayaneo-pockets2k.dts`.
- `dts/qcs8550-ayaneo-pocketds.dts.patch`
  source: armada
  notes: Armada applies this local patch after copying `dts/qcs8550-ayaneo-pocketds.dts`. It labels the lower GT911 input device as `bottom_touchscreen` and moves the lower panel onto the ST7703 driver contract: `vcc-supply` for the SGM3804 charge pump, and the former `enable-gpio` on TCA6408 GPIO0 re-modeled as a fixed regulator consumed as `iovcc-supply`. It also declares `vin-supply = <&tca6424_vcc>` on both expander-switched fixed regulators (`vdd_ts`, `panel1-iovcc`): the pca953x suspend callback disables its own VCC, and without the vin link the regulator core would cut the expander while the GT911 still holds VDDIO enabled, aborting async deep suspend mid Goodix screen-off write. It also adds a `gpio-keys-lid` node for the hinge hall sensor: stock Android reads it as a ROHM BU52053NVx (`qti.sensor.hall_effect`) through the SLPI sensor HAL rather than any Linux input driver, with no devicetree node of its own — its GPIO (TLMM 166, active-low, no internal pull; confirmed live via `/sys/kernel/debug/gpio` while toggling the lid) came from `dri_irq_num` in the vendor's `/vendor/etc/sensors/config/kailua_bu52053nvx_0.json` on-device.
- `dts/qcs8550-ayaneo-pocketevo.dts.patch`
  source: armada
  notes: Armada keeps the AYA Space, Menu, LC, and RC auxiliary keys from waking the system.
- `dts/qcs8550-ayn-common.dtsi.patch`
  source: armada
  notes: Armada keeps volume-up from waking the system, removes the SDHCI capability mask, and marks the shared RSInput node as connected to the PM8550B haptics device declared in the same common tree; this covers the AYN and Retroid products that inherit both nodes, including Pocket 6 and Nova. Armada also drops the unused IPA node, drops PCIe WAKE#, since the PCI core arms it as a wakeup interrupt that can end suspend, idles the codec rails in LPM during s2idle, and powers RSInput from `vdd_mcu_3v3` instead of the shared `vreg_bob2`, without always-on, so the driver can cut the MCU in suspend. It also sets `link-frequencies` on the DisplayPort output so the link can train at HBR3; without it the msm DP driver caps it at HBR2. It marks `usb_1` as a Type-C mode switch for patch 0631. It routes the internal microphone and its bias supply, and lets the speaker amplifiers keep their settings between sounds. The WAKE# removal follows Kettle Linux, https://github.com/kettlelinux/kettlelinux/commit/80becb9a74697f00f052441f17c414c7bc7bb29c.
- `dts/qcs8550-ayn-odin2.dts.patch`
  source: armada
  upstream: local
- `dts/qcs8550-ayn-odin2portal.dts.patch`
  source: armada
  notes: Adds the back buttons from the Odin 2 DTS into the Odin 2 Portal DTS
- `dts/qcs8550-retroidpocket-rp6.dts.patch`
  source: armada
  reference: https://github.com/RetroidPocket/linux/blob/2209a42da1a891d0d140293f5831c50e4aa9cc61/arch/arm64/boot/dts/qcom/qcs8550-retroidpocket-rp6.dts
  notes: The panel uses Retroid's supplies (found by @zrprod9-cmyk) and no PWM backlight, because the panel driver has its own (@cassidyjames). Armada switches Pocket 6 from ROCKNIX's Odin 2 fallback to Retroid's own audio firmware, numbers the two amplifiers as Retroid's amplifier file does, and drives its haptics actuator as an LRA with the stock Android values (board-id 0x1001f overlay) instead of the inherited Odin 2 ERM config. It also routes the internal microphone, which Android reads as `DMIC6` on `SWR_MIC10`, instead of the Odin 2 one.
- `dts/qcs8550-retroidpocket-rpnova.dts.patch`
  source: armada
  reference: https://github.com/RetroidPocket/linux/blob/2209a42da1a891d0d140293f5831c50e4aa9cc61/arch/arm64/boot/dts/qcom/qcs8550-retroidpocket-rpnova.dts
  notes: Uses Armada's Nova panel driver with DPU dithering and rotation 0, the Pocket 6 panel supplies, and Nova's own ADSP firmware. The ROCKNIX Nova → RP6 → AYN common inheritance remains unchanged for other systems.
- `dts/qcs8550-ayn-thor.dts.patch`
  source: armada
  notes: Armada fixes the hall-sensor pinctrl, makes only the lid-open edge wake, corrects touch orientation, and enables DPU dithering on the top panel after copying `dts/qcs8550-ayn-thor.dts`. It also sets `lid-switch` on the power key so it can't wake the device with the lid closed (patches 1306 and 1307). The two amplifiers are numbered as AYN's amplifier file does.
- `dts/qcs8550-ayn-thor-haptics.patch`
  source: armada
  upstream: local
- `dts/sm8650-ayaneo-common.dtsi.patch`
  source: armada
  notes: Armada keeps volume-up from waking the system, wires the upstream SY7758 driver, drops the unused IPA node, drops PCIe WAKE#, since the PCI core arms it as a wakeup interrupt that can end suspend, idles the codec rails in LPM during s2idle, keeps the RTC offset in an SDAM cell with the alarm enabled, and marks `usb_1` as a Type-C mode switch for patch 0631 after copying `dts/sm8650-ayaneo-common.dtsi`. It points the capture link at the TX SoundWire master's first capture DAI, as upstream did for X1E80100 (https://git.kernel.org/linus/74de2ecf1c418c96d2bffa7770953b8991425dd2), and routes the internal microphone with its bias supply. The WAKE# removal follows Kettle Linux, https://github.com/kettlelinux/kettlelinux/commit/80becb9a74697f00f052441f17c414c7bc7bb29c.
- `dts/sm8650-ayaneo-ps2.dts.patch`
  source: armada
  notes: Armada selects the accepted Pocket S2 WSA2 sound-card mapping after copying the ROCKNIX DTS.
- `dts/sm8650-konkr-pf.dts.patch`
  source: armada
  notes: Armada selects the shared WSA2 channel mapping through a Pocket FIT-specific sound-card compatible and binds `konkr_sysbtn` to the controller MCU UART, and loads its own ADSP firmware, marks the WCD939x headphone jack switches normally-closed so MBHC detects a plug (without them the jack never reports inserted), and sets up RX SoundWire port 9 (PCM timing and format enable) for the HPH PCM path the UCM profile uses. The class-H port (2) is programmed as on stock Android: PCM format, a 64-slot sample interval and a 6-frame SSP period (0086), so its stream starts in phase. The gamepad runs off the fan supply, so its USB controller node takes that supply too: it stays on when the fan stops and goes off with the controller in sleep.

- `patches/0505-arm64-emulate-unaligned-atomics.patch`
  source: https://github.com/bylaws/linux/commit/7ae989a43ae7e3cb8007ac21c28dacc24c9d8320
  upstream: unknown
  notes: Rebased onto Armada's compat-input patch; the strict split-lock semaphore is a mutex that fails page faults fast, split operations probe both halves for write first and undo the first half when the second cannot be stored, and the backpatch cache maintenance is fault-safe as in https://github.com/kettlelinux/kettlelinux/blob/099c314fad9ac25e7c0f71157b76d918201e107a/kernel/patches/40-kettle/1389-arm64-unaligned-atomics-fault-safe-cache-maintenance-for-backpatching.patch.
- `patches/0505a-arm64-unaligned-atomics-cover-the-load128-store-exclusive.patch`
  source: armada
  upstream: local
- `patches/0563-ASoC-codecs-lpass-macro-force-runtime-suspend-across-system-sleep.patch`
  source: armada
  upstream: local
- `patches/0080-ASoC-codecs-lpass-tx-macro-track-every-active-decimator.patch`
  source: armada
  upstream: local
- `patches/0564-soundwire-qcom-force-runtime-suspend-across-system-sleep.patch`
  source: armada
  upstream: local
- `patches/0570-soundwire-qcom-skip-the-clock-stop-handshake-for-the-pmic-haptics-port.patch`
  source: armada
  upstream: local
- `patches/0090-soundwire-qcom-wait-for-the-link-to-stop-before-gating-the-clock.patch`
  source: armada
  upstream: local
  notes: After the ClockStopNow broadcast, keeps the clock on until the controller reports the link stopped (up to about 50 ms), as the vendor driver does, and warns if it does not; skipped when no device acknowledged the clock stop and on v1.5.1 and older controllers, which do not report it. Mainline gated the clock while the link was often still running, so the devices lost sync on resume, dropped to device number 0 and were enumerated again, now and then failing or hanging and leaving the headphones silent. On the KONKR Pocket FIT's WCD9395 RX bus this took drops from 19 of 40 resumes to none, with no bus clashes or parity errors.
- `patches/0091-soundwire-qcom-restart-the-enumeration-when-it-fails.patch`
  source: armada
  upstream: local
  notes: Handles the controller's AUTO_ENUM_FAILED interrupt, which mainline logs as "SWR unknown interrupt value: 2048", by restarting the hardware enumeration as the vendor driver does (v2.0 and later controllers only, where the bit has that meaning; at most five restarts per runtime resume). A safety net for devices that still lose sync; before 0090 it brought the KONKR Pocket FIT's WCD9395 RX device back after resumes where it would otherwise have stayed unattached.
- `patches/0092-soundwire-qcom-fix-off-by-one-error-in-port-exhaustion-check.patch`
  source: https://git.kernel.org/pub/scm/linux/kernel/git/vkoul/soundwire.git/commit/?id=14dd733a0ca53afed6e867773856df518f5a8432
  upstream: https://git.kernel.org/pub/scm/linux/kernel/git/vkoul/soundwire.git/commit/?id=14dd733a0ca53afed6e867773856df518f5a8432
  notes: Adapted to 7.4, which has neither the second exhaustion check nor the rollback next to it.
- `patches/0115-soundwire-qcom-clear-the-attach-interrupt-before-handling-it.patch`
  source: armada
  upstream: local
- `patches/0093-ASoC-codecs-lpass-tx-macro-fix-SWR_MIC10-11-routes-of-TX-SMIC-MUX0.patch`
  source: https://github.com/portare-ch/portareos/blob/0eebe13357cf608c28f406d502c5a4f4af725b36/projects/PortareOS/devices/SM8550/patches/linux/1136-ASoC-codecs-lpass-tx-macro-fix-SWR_MIC10-11-routes-of-TX-SMIC-MUX0.patch
  upstream: unknown
- `patches/0098-ASoC-codecs-lpass-tx-macro-keep-the-capture-muted-while-it-settles.patch`
  source: armada
  upstream: local
- `patches/0103-ASoC-codecs-lpass-va-macro-keep-the-capture-muted-while-it-settles.patch`
  source: armada
  upstream: local
- `patches/0565-pinctrl-qcom-sm8650-lpass-lpi-force-runtime-suspend-across-system-sleep.patch`
  source: armada
  upstream: local

- `patches/1021-wifi-ath12k-fix-single-pdev-frequency-ranges.patch`
  source: https://lore.kernel.org/r/20260715065218.41232-1-gsh20040816@gmail.com
  upstream: https://lore.kernel.org/r/20260715065218.41232-1-gsh20040816@gmail.com
  notes: Backports Shenghan Gao's proposed single-pdev range fix. The upstream discussion identifies this as a local workaround pending a per-radio regulatory-state redesign; it is not a merged upstream architectural fix.
- `patches/1022-wifi-ath12k-split-WCN7860-scans-by-firmware-ranges.patch`
  source: armada
  upstream: local
  notes: Splits WCN7860 scans by firmware range, preserving one overall timeout and completion. Tested on KONKR Pocket FIT Elite.
- `patches/1023-wifi-ath12k-protect-TX-during-associated-range-scans.patch`
  source: armada
  upstream: local
  notes: Uses single-channel associated scans with TX draining and home-channel rest. Tested on KONKR Pocket FIT Elite.
- `patches/1025-wifi-ath12k-settle-the-country-after-a-split-scan.patch`
  source: armada
  upstream: local
- `patches/1026-wifi-ath12k-finish-an-aborted-scan-on-disconnect.patch`
  source: armada
  upstream: local

- `patches/1303-serial-qcom-geni-allow-shorter-rx-dma-transfer.patch`
  source: armada
  upstream: local
  notes: Adds an optional qcom,rx-dma-len DT property to shorten GENI UART RX DMA transfers. The Duo gamepad MCU streams without idle gaps, so the default 2048-byte transfer delivered input in ~245 ms bursts.

- `patches/1306-input-gpio-keys-let-other-drivers-read-a-button-state.patch`
  source: armada
  upstream: local
  notes: Lets another driver read a gpio-keys button or switch through a DT phandle, including from hard IRQ context. gpio-keys still owns the GPIO. Used by 1307 to read the lid during suspend.

- `patches/1307-input-pm8941-pwrkey-ignore-presses-while-lid-is-closed.patch`
  source: armada
  upstream: local
  notes: Adds an optional lid-switch phandle so the power key can't wake the device while the lid is closed (lid sensors only wake on open). Reads the lid through 1306. Enabled on the Duo and Thor.

- `patches/0626-drm-msm-dp-mask-link-interrupts-while-link-clocks-are-off.patch`
  source: armada
  upstream: local
  notes: Fixes a livelock on the AYN Thor when a late IDLE_PATTERN_SENT interrupt latches after a DP unplug has gated the link clocks (#957).
- `patches/0627-phy-qcom-qmp-combo-leave-the-USB-PCS-alone-in-DP-only-mode.patch`
  source: https://lore.kernel.org/all/20261103135051.1668-1-26rote@gmail.com/
  upstream: https://lore.kernel.org/all/20261103135051.1668-1-26rote@gmail.com/
- `patches/0628-phy-qcom-qmp-combo-dont-disable-the-pipe-clock-when-USB-power-on-fails.patch`
  source: armada
  upstream: local
  notes: Fixes the pipe clock being disabled twice when the USB PCS times out (#959).
- `patches/0629-usb-dwc3-qcom-check-for-hcd-in-dwc3_qcom_read_usb2_speed.patch`
  source: https://lore.kernel.org/all/20261126051958.2983579-1-prashanth.k@oss.qualcomm.com/
  upstream: https://lore.kernel.org/all/20261126051958.2983579-1-prashanth.k@oss.qualcomm.com/

- `patches/0630-usb-dwc3-qcom-restore-UTMI-PIPE-clock-on-resume.patch`
  source: https://lore.kernel.org/all/20261027-dwc3-utmi-resume-v1-1-ca9f0aa65783@gmail.com/
  upstream: https://lore.kernel.org/all/20261027-dwc3-utmi-resume-v1-1-ca9f0aa65783@gmail.com/
  notes: Prerequisite for 0631, which is based on it.

- `patches/0631-usb-dwc3-qcom-use-the-UTMI-clock-as-PIPE-clock-in-DisplayPort-only-modes.patch`
  source: https://lore.kernel.org/all/20261119124558.1548-3-26rote@gmail.com/
  upstream: https://lore.kernel.org/all/20261119124558.1548-3-26rote@gmail.com/
  notes: v4, applied unchanged. The author withdrew the series on 3 December 2026: upstream wants the PHY to notify the controller instead, without a device tree property. When this patch is replaced, remove `mode-switch` from the USB controller nodes in the same change, or DisplayPort never starts. Only boards with `mode-switch` in the USB controller node use it. The SM8250 boards must not get the property: their legacy dwc3-qcom driver registers no mode switch, so the Type-C port would wait for it forever. The dt-binding patch (1/2) is not needed to build. With 0627 the PHY stops the USB3 PIPE clock in DP-only mode; without this the controller then faults on the first s2idle resume (SMMU fault, xHCI Host System Error) and USB stays down until reboot (#959).

- `patches/0632-usb-dwc3-tell-xHCI-that-it-lost-its-state-when-the-core-is-powered-off.patch`
  source: https://lore.kernel.org/all/20261125181116.121-1-26rote@gmail.com/
  upstream: https://lore.kernel.org/all/20261125181116.121-1-26rote@gmail.com/
- `patches/0645-usb-dwc3-notify-the-glue-of-role-changes-from-the-mode-switch-work.patch`
  source: https://lore.kernel.org/all/20261111090122.134-1-tvlad744@gmail.com/
  upstream: https://lore.kernel.org/all/20261111090122.134-1-tvlad744@gmail.com/
- `patches/0633-drm-msm-dp-shut-the-PHY-down-when-the-controller-is-.patch`
  source: https://github.com/darknagel/oneplus-instantnoodlep-nura-unofficial/blob/246dbe0967e26b9255f3faaa9505f49b4cf98d69/kernel-patches/0144-drm-msm-dp-shut-the-PHY-down-when-the-controller-is-.patch
  upstream: https://lore.kernel.org/r/20261225232936.23323-4-gianfranco.mariotti94@gmail.com
  notes: Gianfranco Mariotti's posting contains the same change and more.
- `patches/0634-drm-msm-dp-handle-hotplug-after-system-sleep-not-dur.patch`
  source: armada
  upstream: local

- `patches/0635-drm-msm-dp-skip-the-link-teardown-after-a-failed-enable.patch`
  source: https://github.com/torvalds/linux/commit/190629f1cdcd980652030435df917bd394109b1b
  upstream: https://github.com/torvalds/linux/commit/190629f1cdcd980652030435df917bd394109b1b
- `patches/0646-drm-msm-dp-abort-link-training-early-when-AUX-writes-fail.patch`
  source: armada
  upstream: local

- `patches/0636-usb-typec-qcom-pmic-typec-recheck-the-port-on-resume.patch`
  source: https://github.com/shuuri-labs/pocknix-os/blob/756c208f6cacc35fe09ca490d09a8aa574ec76d6/kernel/sm8250/patches/30-sm8250/1120-usb-typec-qcom-pmic-typec-recheck-the-port-on-resume.patch
  upstream: unknown

- `dts/sm7750-retroidpocket-duo.dts`
  source: armada
  upstream: local
  notes: Standalone Duo board description using the shared IL97680A driver for the bottom panel, with three supplies and normal orientation.

- `dts/sm7750-retroidpocket-duo-lite-plus.dts`
  source: https://github.com/spycat88/os-build/blob/a1d66cddb35e90c4160afcb53f1ff874a9bfcdbd/kernel/dts/qcom/sm7750-retroidpocket-duo-lite-plus.dts
  upstream: unknown
  notes: Use Armada's Duo fallback, Android panel supply limits, a driver-managed touchscreen supply and distinct backlight names.

- `patches/1309-clk-qcom-eliza-support-pwm-on-gp1-and-gp3.patch`
  source: armada
  upstream: local

- `patches/1310-dt-bindings-describe-retroid-pocket-duo-lite-plus-and-touch.patch`
  source: armada
  upstream: local

- `patches/1311-drm-panel-add-the-retroid-pocket-duo-lite-plus-top-panel.patch`
  source: https://github.com/spycat88/os-build/blob/1d4ab5e4884522cb6e9755979778eb30caa12d07/kernel/patches/0563-drm-panel-add-the-retroid-pocket-duo-lite-plus-top-panel.patch
  upstream: unknown
  notes: Ported to the managed DRM panel allocator and drm_of_get_panel_orientation(), with shorter vendor sequence comments.

- `patches/1312-drm-panel-add-the-retroid-pocket-duo-lite-plus-bottom-panel.patch`
  source: https://github.com/spycat88/os-build/blob/1d4ab5e4884522cb6e9755979778eb30caa12d07/kernel/patches/0564-drm-panel-add-the-retroid-pocket-duo-lite-plus-bottom-panel.patch
  upstream: unknown
  notes: Ported to the managed DRM panel allocator and drm_of_get_panel_orientation(), with shorter vendor sequence comments.

- `patches/1313-pwm-clk-park-the-line-in-its-sleep-state-at-zero-duty.patch`
  source: https://github.com/spycat88/os-build/blob/1d4ab5e4884522cb6e9755979778eb30caa12d07/kernel/patches/0695-pwm-clk-park-the-line-in-its-sleep-state-at-zero-duty.patch
  upstream: unknown

- `patches/1314-input-himax_hx83112b-add-hx83112a.patch`
  source: https://github.com/ROCKNIX/distribution/blob/19d2594377f2a5bc529918278f33d40edf2c2c62/projects/ROCKNIX/devices/SM6115/patches/linux/0064-input-himax_hx83112b-add-hx83112a.patch
  upstream: unknown

- `patches/1315-input-himax-hx83112b-follow-the-panel.patch`
  source: https://github.com/spycat88/os-build/blob/a1d66cddb35e90c4160afcb53f1ff874a9bfcdbd/kernel/patches/0734-input-himax-hx83112b-follow-the-panel.patch
  upstream: unknown

- `patches/1316-input-himax-support-vdd-and-label.patch`
  source: armada
  upstream: local

- `patches/1317-input-rsinput-add-digital-triggers.patch`
  source: https://github.com/ROCKNIX/distribution/blob/19d2594377f2a5bc529918278f33d40edf2c2c62/projects/ROCKNIX/devices/SM4450/patches/linux/0059-input-rsinput-add-digital-triggers.patch
  upstream: unknown
  notes: Rebase the receive buffer and force feedback context onto Armada's rsinput stack.

- `patches/1318-input-aw86927-support-the-aw8692x-family-and-vendor-waveform-libraries.patch`
  source: https://github.com/spycat88/os-build/blob/1d4ab5e4884522cb6e9755979778eb30caa12d07/kernel/patches/0772-input-aw86927-support-the-aw8692x-family-and-vendor-waveform-libraries.patch
  upstream: unknown

- `patches/1111-drm-panel-vtdr6130-add-pocket-duo.patch`
  source: Armada implementation from the unit's Android panel properties.
  upstream: No.



- `patches/1114-remoteproc-qcom-add-eliza-wpss.patch`
  source: Armada; existing Linux Milos/SC7280 WPSS support and Qualcomm Kera downstream sources, checked against the Duo Android FDT.
  upstream: No.
  notes: Reuses the PAS driver with auto_boot=false. Adds the WPSS firmware processor support used by the WCN7750 ath12k backport.

- `patches/1115-drm-msm-a6xx-mask-unhandled-rbbm-interrupts.patch`
  source: armada
  upstream: local
  notes: A6XX/A7XX_INT_MASK enable sources a6xx_irq() never handles; one re-asserting on a hung A722 stormed CPU0 and froze the Duo. Masks each unhandled bit the first time it fires, with a rate-limited warning; hw_init restores the mask.

- `patches/1116-drm-msm-a6xx-set-up-a722-without-a-bv-pipe.patch`
  source: armada
  upstream: local
  notes: Follows KGSL's gen7 no-concurrent-binning setup: GRAS/SP_NC_MODE_CNTL restored from the static list, no per-pipe GRAS entries, no BV/LPAC registers.

- `patches/1117-drm-msm-a6xx-fall-back-to-MX-when-gmxc.lvl-has-no-levels.patch`
  source: https://github.com/torvalds/linux/commit/ccf17fee1636d8bad77b28a0a2d2cebc201b6d90
  upstream: https://github.com/torvalds/linux/commit/ccf17fee1636d8bad77b28a0a2d2cebc201b6d90

- `patches/1118-drm-msm-a6xx-give-long-running-submits-more-hangcheck-time.patch`
  source: armada
  upstream: local

- `patches/1140-wifi-ath12k-move-MSI-state-from-ath12k-pci-to-ath12k-base.patch`
  source: https://github.com/RetroidPocket/linux/commit/be7f234a62cd0a47ce043fa9329faaef509eb030
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support. Move the existing WCN7860 MSI reference as well.

- `patches/1141-wifi-ath12k-share-the-register-window-geometry-with-the-core.patch`
  source: https://github.com/RetroidPocket/linux/commit/d1ef16ccc3d1c67d590986e51f15d3cbb5797942
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1142-wifi-ath12k-let-the-MSI-CE-DP-IRQ-setup-serve-platform-devices.patch`
  source: https://github.com/RetroidPocket/linux/commit/f2c4631acf1e6a497cee3610d1bcddbe13d1a75c
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1143-wifi-ath12k-allow-receive-only-services-in-map-service-to-pipe.patch`
  source: https://github.com/RetroidPocket/linux/commit/7dae8198ef2133b30fadc1f2ac312031dab3d2ee
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1144-wifi-ath12k-keep-the-CE-interrupt-mask-balanced-across-restarts.patch`
  source: https://github.com/RetroidPocket/linux/commit/ca800f8cd0e2b19ffca0df6a5fdbeea312ddb479
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1145-wifi-ath12k-add-an-optional-cfg-static-window-hif-op.patch`
  source: https://github.com/RetroidPocket/linux/commit/bdbf8cc0bb5a31a32251f9cdc8718fba2c500373
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1146-wifi-ath12k-take-the-shadow-register-base-from-hw-params.patch`
  source: https://github.com/RetroidPocket/linux/commit/7d9b6f2688952f71b4125cdb2974054330823609
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1147-wifi-ath12k-support-targets-with-fixed-firmware-memory.patch`
  source: https://github.com/RetroidPocket/linux/commit/444bb9b352908ce84ab7425a1e747772bc7ec6da
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1148-wifi-ath12k-cap-the-shadow-register-configuration-at-38-entries.patch`
  source: https://github.com/RetroidPocket/linux/commit/364880382bfaa6ed1c96522dd9070dfd8ebc6d94
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1149-wifi-ath12k-add-the-QMI-device-info-request.patch`
  source: https://github.com/RetroidPocket/linux/commit/c8d5b4abbc9af8fa3e1d4fc8fd530bb3f6353677
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1150-wifi-ath12k-send-ddr-range-and-gpio-info-in-host-cap.patch`
  source: https://github.com/RetroidPocket/linux/commit/814e706988b98ca39714133980021b39ae3f7403
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backported to Armada's kernel; retains existing WCN7860 and QDSS support.

- `patches/1151-wifi-ath12k-support-cold-boot-calibration.patch`
  source: https://github.com/RetroidPocket/linux/commit/2f10dd06904a0af0897bdaa00dcb2e17cffe6b0d
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backported to Armada's kernel; retains existing WCN7860 and QDSS support, uses the upstream QMI mode enum and reuses 0040 for the QDSS download.

- `patches/1152-wifi-ath12k-track-the-firmware-generation-across-recovery.patch`
  source: https://github.com/RetroidPocket/linux/commit/f23d44355701c909ab63a3253644af114eb0427c
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1153-wifi-ath12k-add-ath12k-core-firmware-crashed.patch`
  source: https://github.com/RetroidPocket/linux/commit/ef330ed2a7cdbd5ae20ee89ec26f62dda1623822
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1154-wifi-ath12k-stop-touching-srngs-after-the-HAL-is-torn-down.patch`
  source: https://github.com/RetroidPocket/linux/commit/5c301a42fc1d833eca66ed8dc5d58a650b3bd66c
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1155-wifi-ath12k-tolerate-a-missing-hwmon-device-on-thermal-cleanup.patch`
  source: https://github.com/RetroidPocket/linux/commit/ecda60ed15f6d05dc2648bf28eb50e0bef800f73
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1156-wifi-ath12k-guard-the-link-peer-table-against-concurrent-teardown.patch`
  source: https://github.com/RetroidPocket/linux/commit/1877d7230554c26f9558b215d0349253df378f5e
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1157-wifi-ath12k-add-the-WCN7750-copy-engine-configuration.patch`
  source: https://github.com/RetroidPocket/linux/commit/c560f20177338be2a376b24e927574e1e0e207f2
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backport to Armada's kernel; retain existing WCN7860 and QDSS support.

- `patches/1158-wifi-ath12k-add-WCN7750-hw1-0.patch`
  source: https://github.com/RetroidPocket/linux/commit/a432a615be0498793cde6a7524a2746e547c87e6
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backported to Armada's kernel; retains existing WCN7860 and QDSS support and sets the QMI chunk size limit to WCN7850's.

- `patches/1159-wifi-ath12k-ahb-add-the-WCN7750-hybrid-bus-transport.patch`
  source: https://github.com/RetroidPocket/linux/commit/69b93ff4671eb07c1e81015ed3a0ccc106486a02
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Backported to Armada's kernel; retains existing WCN7860 and QDSS support. Keeps the upstream IPQ probe and UserPD paths and adds only the WCN7750 branch.

- `patches/1160-wifi-ath12k-unwind-WCN7750-probe-failures.patch`
  source: Armada; review of the RetroidPocket hybrid-bus transport.
  upstream: No.
  notes: Propagates PDC errors and unmaps MSI on probe failure.

- `patches/1161-dt-bindings-net-wireless-describe-WCN7750-resources.patch`
  source: Armada; RetroidPocket WCN7750 driver and board resources.
  upstream: No.
  notes: Documents the hybrid-bus resources in place of the experimental supplies-only binding.

- `patches/1162-scsi-ufs-ufs-qcom-add-Eliza-match-data.patch`
  source: https://github.com/RetroidPocket/linux/commit/1213eb175774de1f4ba6577a4329bba58729840d
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Reuses SM8550 match data for Eliza's lack of PHY retention and legacy-doorbell capability quirk. Refreshed context for Armada's SM8750 entry; driver change otherwise unchanged.

- `patches/1163-dt-bindings-ufs-allow-Eliza-legacy-doorbell-mode.patch`
  source: Armada; RetroidPocket Duo UFS configuration.
  upstream: No.
  notes: Allows the Eliza board to omit MCQ resources while preserving Nord's requirement.

- `patches/1164-arm64-dts-qcom-eliza-add-i2c6.patch`
  source: https://github.com/RetroidPocket/linux/commit/aaa9c19f21f7c651f4a5dd270170f5862b6cabc0
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.

- `patches/1166-Bluetooth-qca-add-WCN7750-support.patch`
  source: https://github.com/RetroidPocket/linux/commit/762bc03f0c4863bad8b935e844cc570517314784
  upstream: RetroidPocket downstream tree, not confirmed merged in mainline.
  notes: Context refreshed for Armada's WCN7860 support, which is retained. Uses ORN firmware from the existing atheros-firmware package.

- `patches/1167-drm-msm-dpu-enable-eliza-inline-rotation.patch`
  source: armada
  upstream: local
  notes: Adds inline rotation for Eliza

- `patches/1168-drm-msm-dpu-enable-eliza-lutdma.patch`
  source: armada
  upstream: local
  notes: Enables LUTDMA for Eliza, matching downstream kera (https://git.codelinaro.org/clo/la/platform/vendor/opensource/display-devicetree/-/blob/1c5de2a5c1743f0693d3b0ca5ff7ca158627fc6b/display/kera-sde-common.dtsi). Needs `0068`.

- `patches/1168a-drm-msm-dpu-leave-the-only-dspp-pair-to-crtcs-that-need-it.patch`
  source: armada
  upstream: local
  notes: Workaround until the DPU picks its mixers by their real limits, which Mahadevan P's series does: https://lore.kernel.org/r/20261008-lm_fixes_final-v4-1-fa986071c3c1@oss.qualcomm.com. Drop this patch when that lands. The function name and the clock formula come from it; using one mixer to spare the pair with a DSPP is ours.

- `patches/1169-arm64-dts-qcom-eliza-dpu-lutdma.patch`
  source: armada
  upstream: local
  notes: Maps the Eliza DPU LUTDMA registers. Needs `0069`.

- `patches/1174-ASoC-qcom-enable-quaternary-jack.patch`
  source: https://github.com/RetroidPocket/linux/commit/19e15b7d6f340dd636e54eb5b39a2991453d8ad5
  upstream: unknown
  notes: Context refreshed; Armada lacks the newer LPI_MI2S_RX_0 case.

- `patches/1175-ASoC-qcom-configure-eliza-mi2s-clocks.patch`
  source: https://github.com/RetroidPocket/linux/commit/592a27a5a0376a80db2271c6e97c4f7643b279d8
  upstream: unknown
  notes: Adapts the reference hw_params clock/codec setup to the existing machine driver as Eliza match data. Configures both speaker codecs; retains the existing 48 kHz stereo S16_LE backend format.

- `patches/1176-ASoC-es8326-enable-codec-supplies.patch`
  source: https://github.com/RetroidPocket/linux/commit/f8dfc9104b7c24de07fd839c1cc6468640f2e2a1
  upstream: unknown
  notes: Uses managed bulk regulator enable, propagating probe deferral and unwinding on probe failure/unbind.

- `patches/1177-dt-bindings-describe-eliza-audio-resources.patch`
  source: https://github.com/RetroidPocket/linux/commit/e192bf797bdb8edb6a422239e585d9930807c323
  upstream: unknown

- `patches/1179-ASoC-qcom-fix-duo-speaker-slot-width.patch`
  source: armada; register definitions from https://github.com/awinic-driver/aw883xx/blob/main/aw883xx_pid_2066_reg.h
  upstream: local
- `patches/0085-ASoC-qcom-sc8280xp-restart-SoundWire-streams-across-system-suspend.patch`
  source: armada
  upstream: local
  notes: qcom_snd_sdw_prepare() skips a stream still marked prepared, so a SoundWire stream open across s2idle is never re-enabled and headphones come back thin and distorted. Tear the streams down in suspend_post and re-enable them in resume_pre. Needs 0528 and 0530.
- `patches/0085a-ASoC-core-leave-DAIs-that-unmute-on-trigger-muted-on-resume.patch`
  source: armada
  upstream: local

- `patches/1180-ASoC-qcom-q6apm-allow-s32-playback.patch`
  source: armada
  upstream: local
- `patches/0106-ASoC-qcom-q6apm-dai-queue-playback-buffers-only-while-the-graph-runs.patch`
  source: https://github.com/torvalds/linux/commit/a81d29df131fa3f8b3777f3b8118d6c964af731f
  upstream: https://github.com/torvalds/linux/commit/a81d29df131fa3f8b3777f3b8118d6c964af731f
- `patches/0107-ASoC-codecs-aw88395_lib-Reset-the-profile-info-on-each-load.patch`
  source: https://github.com/torvalds/linux/commit/64ee142146ba8c857c57e7d0ca8dfc3ee15878a7
  upstream: https://github.com/torvalds/linux/commit/64ee142146ba8c857c57e7d0ca8dfc3ee15878a7
- `patches/0112-ASoC-qcom-common-report-line-out-plugs-on-the-Headphone-Jack-pin.patch`
  source: https://github.com/torvalds/linux/commit/b610f9cd00f4eb4da2fd3f77bf6ec507b49e4765
  upstream: https://github.com/torvalds/linux/commit/b610f9cd00f4eb4da2fd3f77bf6ec507b49e4765

- `patches/1181-cpufreq-dt-platdev-blocklist-eliza.patch`
  source: Armada
  upstream: local

- `patches/1182-arm64-dts-qcom-eliza-add-cpu-l3-scaling.patch`
  source: Armada
  upstream: local

- `patches/1183-wifi-ath12k-associate-WCN7750-as-HE-on-6-GHz.patch`
  source: armada
  upstream: local

- `patches/1184-arm64-dts-qcom-eliza-add-adsp-fastrpc.patch`
  source: armada
  upstream: local

- `patches/1186-remoteproc-qcom-add-the-eliza-cdsp.patch`
  source: armada
  upstream: local

- `patches/1188-dt-bindings-media-qcom-sm8550-iris-document-eliza.patch`
  source: https://lore.kernel.org/r/20261117-add_iris_for_eliza-v3-1-02a55a9272ef@oss.qualcomm.com
  upstream: https://lore.kernel.org/r/20261117-add_iris_for_eliza-v3-1-02a55a9272ef@oss.qualcomm.com

- `patches/1189-media-iris-add-support-for-eliza.patch`
  source: https://lore.kernel.org/r/20261117-add_iris_for_eliza-v3-2-02a55a9272ef@oss.qualcomm.com
  upstream: https://lore.kernel.org/r/20261117-add_iris_for_eliza-v3-2-02a55a9272ef@oss.qualcomm.com
  notes: Sets slice_caps, wd_intr_mask and icc_ib_multiplier in the Eliza platform data to the values of the other VPU3x platforms; as posted they are unset, so an encode with more than one slice per frame dereferences NULL, a firmware watchdog interrupt is never reported and the peak bandwidth vote is zero.

- `patches/1191-arm64-dts-qcom-eliza-add-iris-video-codec-node.patch`
  source: https://lore.kernel.org/r/20261117-add_iris_for_eliza-v3-3-02a55a9272ef@oss.qualcomm.com
  upstream: https://lore.kernel.org/r/20261117-add_iris_for_eliza-v3-3-02a55a9272ef@oss.qualcomm.com
  notes: Uses one iommus property, as sm8650.dtsi does, in place of the non-pixel and pixel subnodes and their #address-cells, #size-cells and dma-ranges, because the subnodes need the context bank series (https://lore.kernel.org/r/20261120-vpu_iommu_iova_handling-v7-0-25a771235a7f@oss.qualcomm.com), which is not merged. Lists each required-opps pair in the order of the power domains, MX then CX; as posted the pairs are reversed, which leaves CX at svs_l1 where the top clock needs turbo.

- `patches/0515a-input-rsinput-accept-large-uart-batches.patch`
  source: armada
  upstream: local
  notes: Feed large UART receive batches through the existing frame reassembly buffer without dropping complete frames.

- `patches/1302-input-rsinput-support-retroid-pocket-duo.patch`
  source: armada
  upstream: local
  notes: Add configurable ADC references and share reset and supply sequencing between probe and resume; existing board defaults are retained.

- `dts/cq8725s-ayn-odin3portal.dts`
  source: Armada; includes the shared `cq8725s-ayn-common.dtsi` base derived from Teguh Sobirin's Odin 3 work.
  upstream: local
  notes: Speaker playback reuses the Odin 3 topology and amplifier firmware. The Portal stock ACF has identical DSP firmware and tuning, differing only in I2SCTRL1 framing and checksums; Odin 3's 16-bit settings match the current Linux MI2S stream. The Wi-Fi node selects the Portal's own board data, the `bdwlan.elf` from one unit's `persist` partition.

- `patches/1304-drm-panel-vtdr6130-add-odin3portal.patch`
  source: Armada
  upstream: local

- `patches/1305-drm-panel-vtdr6130-allow-calibrating-the-odin3portal-frame-length.patch`
  source: https://github.com/ROCKNIX/distribution/blob/abfdcfb57ff42180a50fca60a2a150641608d57e/projects/ROCKNIX/devices/SM8550/patches/linux/0508-ROCKNIX-rp6-panel-frame-length-calibration.patch
  upstream: local
  notes: Armada reimplements the RP6 interface for the Odin 3 Portal, whose init sequence reaches B1 through offset writes. Its init-done flag also keeps brightness writes and the disable sequence away from a panel that is not up, where they time out.

- `patches/1308-drm-panel-vtdr6130-add-odin2portal.patch`
  source: https://github.com/Eterst/armada/blob/4cb4a03b19f630e4f39ca666f153a1d0aeb0760b/packages/kernel/patches/1308-drm-panel-vtdr6130-add-odin2portal.patch
  upstream: local
  notes: Removes a redundant comment from the panel descriptor patch.

- `patches/1319-power-supply-charging-led-brightness.patch`
  source: armada
  upstream: local
- `patches/1320-soc-qcom-llcc-qcom-Fix-SM8750-settings.patch`
  source: https://github.com/AYNTechnologies/linux/commit/56a10a50bc1e01026ad6f301a07efbe75b28fa8c
  upstream: https://patch.msgid.link/20261113-topic-8750_llcc-v1-1-6536cb46d7fe@oss.qualcomm.com
- `patches/1321-dt-bindings-PCI-qcom-pcie-sm8550-Add-state-manager-r.patch`
  source: https://github.com/AYNTechnologies/linux/commit/210cbcc46a7a0b146dd799a4937a8091dd554b8d
  upstream: unknown
- `patches/1322-PCI-qcom-Override-the-power-control-of-the-unused-st.patch`
  source: https://github.com/AYNTechnologies/linux/commit/4d1bbfe61f25d501c10460fe9f63755ab83eae20
  upstream: unknown
- `patches/1323-arm64-dts-qcom-sm8750-Add-the-PCIe-state-manager-reg.patch`
  source: https://github.com/AYNTechnologies/linux/commit/841bb41b20fe257160d1c43fb082106778e76366
  upstream: unknown
- `patches/1324-drm-msm-dsi-phy-Release-the-interface-clock-in-syste.patch`
  source: https://github.com/AYNTechnologies/linux/commit/96cdd6a4e445bbb1d34e770c42c76fbbceaf156d
  upstream: unknown
- `patches/1325-dt-bindings-display-msm-qcom-sm8650-dpu-Add-SM8750-d.patch`
  source: https://github.com/AYNTechnologies/linux/commit/dc2c56a19304c5de78f1966bdcc3972609ad784f
  upstream: unknown
  notes: The display RSC registers follow the LUTDMA region that 0069 adds, so they are the fourth entry and the other chipsets keep three.
- `patches/1326-clk-qcom-dispcc-sm8750-Don-t-let-the-hardware-contro.patch`
  source: https://github.com/AYNTechnologies/linux/commit/06b916e098c88ea0c7b26466240a213432601f5b
  upstream: unknown
- `patches/1327-drm-msm-dpu-Collapse-the-display-RSC-on-SM8750.patch`
  source: https://github.com/AYNTechnologies/linux/commit/badde38ecabeb12712ca35768a425710aeb12613
  upstream: unknown
  notes: The AXI port is halted after the offline rotator is suspended and released before it resumes.
- `patches/1328-arm64-dts-qcom-sm8750-Add-the-display-RSC-registers.patch`
  source: https://github.com/AYNTechnologies/linux/commit/f3ee62aebc7c047120993b161ea472056b858e3d
  upstream: unknown
  notes: Added after the LUTDMA region from 0070.
- `patches/1329-usb-typec-mux-wcd939x-Enter-standby-in-system-suspen.patch`
  source: https://github.com/AYNTechnologies/linux/commit/1322df229eafe5d40d92cf6972d99ca8d3bb07a4
  upstream: unknown
  notes: Resume leaves standby and sets the switches also when a cable was plugged in during suspend.
- `patches/1330-Bluetooth-qca-set-up-the-Peripheral-subsystem-of-the.patch`
  source: https://github.com/AYNTechnologies/linux/commit/d768da36f87377eca621ee01a56c17ccbe441903
  upstream: unknown
  notes: Only the Peripheral subsystem setup is taken, applied to the WCN7860 chip type from 0045 instead of a new Peach type; the device trees keep their compatibles, and the pre-shutdown command is skipped, because it keeps the audio DSP awake while Bluetooth is off.
- `patches/1331-Input-edt-ft5x06-wake-the-system-with-a-double-tap.patch`
  source: https://github.com/AYNTechnologies/linux/commit/c7146d9278aaaf2882cf858dacc05dcbcfae89c3
  upstream: unknown
  notes: The controller only looks for a double tap during system suspend instead of whenever the panel is off, because KWin needs the touches to turn the panel back on, and only the double tap is enabled, because any enabled gesture wakes the system.

- `patches/0654-drm-msm-dp-hold-one-runtime-PM-reference-per-plugged-state.patch`
  source: https://github.com/gaokun3-dev/linux-patches/blob/1462d7ae8dff08c10226b09cfbeb1f1171c1de5a/patches/drm/0047-drm-msm-dp-hold-one-runtime-PM-reference-per-plugged-state.patch
  upstream: https://patch.msgid.link/20261024051952.2006-1-26rote@gmail.com
  notes: Also drops the second reference that `msm_dp_hpd_plug_handle()` takes, which follows https://github.com/portare-ch/portareos/blob/53dff73a2690ff2fbd1c74a3ea069eae26fe1307/projects/PortareOS/devices/SM8550/patches/linux/1126-drm-msm-dp-one-runtime-pm-reference-while-plugged.patch.
- `patches/0655-drm-msm-dp-do-not-record-a-failed-phy-init-as-done.patch`
  source: https://github.com/portare-ch/portareos/blob/53dff73a2690ff2fbd1c74a3ea069eae26fe1307/projects/PortareOS/devices/SM8550/patches/linux/1093-drm-msm-dp-do-not-record-a-failed-phy-init-as-done.patch
  upstream: unknown
- `patches/0656-drm-msm-dp-release-the-PHY-after-a-failed-enable.patch`
  source: armada
  upstream: local
- `patches/0657-phy-qcom-qmp-combo-power-up-the-USB-PCS-in-usb_power_on.patch`
  source: armada
  upstream: local
- `patches/0658-phy-qcom-qmp-combo-don-t-lose-Type-C-mode-changes.patch`
  source: armada
  upstream: local
- `patches/0659-ASoC-qcom-q6apm-lpass-dais-stop-DisplayPort-graphs-before-the-codec-shuts-down.patch`
  source: https://github.com/gaokun3-dev/linux-patches/blob/1462d7ae8dff08c10226b09cfbeb1f1171c1de5a/patches/audio/0009-ASoC-qcom-q6apm-lpass-dais-stop-DisplayPort-graphs-before-the-codec-shuts-down.patch
  upstream: unknown
  notes: Context adjusted to this series.
- `patches/0660-ASoC-qcom-sc8280xp-don-t-start-DisplayPort-audio-without-a-display.patch`
  source: armada
  upstream: local
- `patches/0662-drm-msm-dp-power-off-the-PHY-when-the-link-clock-fails-to-start.patch`
  source: armada
  upstream: local
- `patches/0663-soc-qcom-pmic_glink_altmode-Report-HPD-low-when-leaving-DP-alt-mode.patch`
  source: https://lore.kernel.org/all/20261129232915.468-1-26rote@gmail.com/
  upstream: https://lore.kernel.org/all/20261129232915.468-1-26rote@gmail.com/
