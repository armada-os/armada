# Kernel patches

Applied in order by `build-kernel.sh` on switchroot's Linux-NX (`nx/v7.4`,
commit pinned in `build-kernel.sh`). `source` is a URL pinned to a commit,
or `armada` for original work. `notes` say what a patch is for, or how an
imported one deviates from its source.

- `patches/0001-arm64-tegra-fric-enable-USB-device-mode.patch`
  source: armada
  notes: USB device mode on the OLED board (fric), for the USB gadget.
- `patches/0002-arm64-emulate-LSE-atomics-for-userspace.patch`
  source: armada
  notes: Emulates ARMv8.1 LSE atomics (and LDAPR) for EL0 on the Cortex-A57; current native ARM64 Steam needs them. Tested by `tests/lsetest.c`.
- `patches/0003-hwmon-pwm-fan-inverted-fans.patch`
  source: armada
  notes: `pwm-inverted` property: the Switch fan stops at full duty.
- `patches/0004-arm64-tegra-fric-enable-the-right-Joy-Con.patch`
  source: armada
  notes: Right Joy-Con rail on UART-B instead of the debug console.
- `patches/0005-soc-tegra-pmc-Unregister-the-wake-syscore-ops-when-p.patch`
  source: https://github.com/mojyack/linux/commit/ed27dac5c65718922049be1b1dd0943d76744e1b
- `patches/0006-soc-tegra-pmc-Add-power-button-wake-event-for-Tegra2.patch`
  source: https://github.com/mojyack/linux/commit/98c3c50d1d53dd3ebb7975f5c551b469b4c6a7a4
- `patches/0007-clk-tegra-dfll-Runtime-suspend-the-DFLL-across-syste.patch`
  source: https://github.com/mojyack/linux/commit/bcb2e6e065ce0a72a92d2b9e26f74a6399cfeefd
- `patches/0008-iommu-tegra-smmu-Restore-SMMU-state-after-SC7.patch`
  source: https://github.com/mojyack/linux/commit/255378a33387fd9da6ee6f0759c8b3ab84192cc4
- `patches/0009-clk-tegra-pll-Restore-a-PLL-that-came-back-at-the-wr.patch`
  source: https://github.com/mojyack/linux/commit/6b7682671e3652546e62c6d6d66677b7e3528388
- `patches/0010-soc-tegra-pmc-Add-a-helper-to-set-the-GPU-clamp.patch`
  source: https://github.com/mojyack/linux/commit/eee6f2ff5f4631203ce8608f342d5845bd6a9a5e
- `patches/0011-drm-nouveau-gk20a_devfreq-take-a-pointer-in-the-gk20.patch`
  source: https://github.com/mojyack/linux/commit/fefee627b0c518111edbd933b658ca6c4b1e1d9e
- `patches/0012-drm-nouveau-device-drop-a-client-s-device-reference-.patch`
  source: https://github.com/mojyack/linux/commit/e01d9984cd3922392e5be2d1229d4055b02d40b9
- `patches/0013-drm-nouveau-gr-count-the-units-before-answering-GETP.patch`
  source: https://github.com/mojyack/linux/commit/f3d7307618648da41de8c74b5e1f8fce31d5e81d
- `patches/0014-drm-nouveau-timer-gm20b-measure-in-kernel-time-in-re.patch`
  source: https://github.com/mojyack/linux/commit/adccd1c895185dd10b13ecfe7d1beea28523ec81
- `patches/0015-drm-nouveau-pmu-gm20b-wait-for-the-PMU-to-finish-set.patch`
  source: https://github.com/mojyack/linux/commit/8a76ac3be7aab2730460a78cce595f5762184deb
- `patches/0016-drm-nouveau-tegra-suspend-and-resume-the-GPU-across-.patch`
  source: https://github.com/mojyack/linux/commit/22eaccdac98243ed4d406336e8bb7449aa3a8de5
  notes: Merge resolution keeps the gk20a devfreq calls.
- `patches/0017-arm64-tegra-fric-run-the-SD-card-in-DDR200-mode.patch`
  source: armada
  notes: DDR200 for SD cards that accept the standard switch command.
- `patches/0018-Bluetooth-btbcm-Add-the-BCM4356A3-default-address.patch`
  source: https://github.com/mojyack/linux/commit/b110c9ab994d195ec281adc5dcc996c00e48c72e
- `patches/0019-Bluetooth-hci_bcm-Check-the-BD-address-when-no-patch.patch`
  source: https://github.com/mojyack/linux/commit/40c1128c1e649e65f12b399947460b0e009f44da
- `patches/0020-arm64-tegra-fric-give-Bluetooth-its-LPO-clock.patch`
  source: armada
  notes: 32 kHz LPO clock (PMC blink) for the BCM4356A3, as in mojyack/linux t210-develop.
- `patches/0021-iio-imu-inv_icm42607-add-a-triggered-buffer.patch`
  source: armada
  notes: Buffered sampling for the ICM-42607P, which InputPlumber needs for gyro.
