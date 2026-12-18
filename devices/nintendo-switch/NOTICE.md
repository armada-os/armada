# Third-party files

| File | What it is | Source | License |
| --- | --- | --- | --- |
| `bl31.bin` | ARM Trusted Firmware (BL31) for Tegra210, prebuilt | switchroot's L4S boot stack ([l4s-pipeline](https://gitlab.com/l4t-community/l4s-pipeline)), built from switchroot's ATF fork | BSD-3-Clause ([text](https://github.com/ARM-software/arm-trusted-firmware/blob/master/docs/license.rst)) |

Fetched at build time, not stored here:

| Component | Source | License |
| --- | --- | --- |
| Linux-NX kernel | gitlab.com/l4t-community/kernel/linux-nx | GPL-2.0 |
| U-Boot | gitlab.com/l4t-community/bootstack/u-boot | GPL-2.0+ |
| BCM4356A3 Bluetooth patch RAM | switchroot's L4T kernel tree (pinned commit, checksum in `build.sh`) | Broadcom firmware license (redistributable) |
| GPU, USB and Wi-Fi firmware | Fedora `linux-firmware` packages, switchroot L4S BSP repository | Firmware licenses in those packages |
| Mesa, gamescope, FEX and other packages | Armada's package sources (`packages/`) | Their own licenses |

The Joy-Con pairing record layout follows switchroot's switch-l4t-configs
(public domain).
