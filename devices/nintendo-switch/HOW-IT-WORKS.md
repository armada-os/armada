# How the Switch port works

Armada is an image-based (bootc/ostree) Fedora derivative for ARM handhelds.
This port keeps Armada's image as it is and adds what the Switch needs on top,
in one directory (`devices/nintendo-switch/`). The rest of the repository is
upstream Armada; nothing here changes how other devices build or run.

## Boot chain

```
hekate (on the SD card) -> U-Boot (bl33.bin) with ARM Trusted Firmware (bl31.bin)
  -> boot.scr: picks the device tree for the model from nx-plat.dtimg
  -> Linux-NX kernel (uImage) + initramfs
  -> ostree/composefs root on the SD card's btrfs partition
  -> Armada (systemd, Steam in gamescope, or KDE Plasma)
```

hekate's `bootloader/ini/L4T-armada.ini` holds two entries, normal and debug
logs, with the kernel command line. Both are rewritten by
`armada-switch-boot-sync` (`usr/libexec/armada-switch/boot-update`) after each
OS update, together with the kernel and initramfs on the FAT32 partition. The
FAT32 partition stays read-only while the system runs, except for those
writes: a FAT left writable gets corrupted by a hard reset.

## Kernel

switchroot's Linux-NX (mainline Linux plus Tegra210/210B01 and Switch
support) at a pinned commit, with patches in `kernel/patches/`
([PATCHES.md](kernel/PATCHES.md)). The main ones:

- **LSE atomics emulation** (0002): current native ARM64 Steam uses ARMv8.1
  atomic instructions the Cortex-A57 lacks. The kernel traps and emulates them
  for user space, so Steam runs and updates unmodified.
- **Suspend and GPU fixes** from mojyack's Tegra210 tree (0005-0016).
- **OLED board** fixes: right Joy-Con rail, Bluetooth LPO clock, DDR200 SD.
- **Inverted fan PWM** (0003) and an **IIO buffer for the ICM-42607P**
  motion sensor (0021), which gyro controls need.

`kernel/armada.config` adds what Armada's userspace needs on top of the
Switch defconfig: composefs/EROFS, MGLRU (see Memory), IIO triggers, HID
drivers for controllers, and the LSE emulation.

## Packages rebuilt for the A57

Armada compiles a few packages (Mesa, gamescope, mangohud, FEX) for ARMv8.2
Snapdragon CPUs; on the Switch they crash with illegal instructions.
`build-packages.sh` rebuilds the same sources for ARMv8.0 using hooks in
Armada's package build (`ARMADA_MARCH_OVERRIDE`, `ARMADA_TUNE_CPU_OVERRIDE`,
which do nothing unless set). It adds:

- **Mesa**: mojyack's Tegra210 series for nouveau, the Tegra display wrapper
  and NVK on the GM20B GPU (`packages/mesa/patches/`). The GL compiler and
  texture compression patches from that series are left out: they garbled
  rendering on the OLED.
- **gamescope**: one patch to find the display controller when the Vulkan GPU
  has no display of its own (on Tegra they are separate devices).

## The device layer (`system_files/`)

Copied over Armada's root in the image build:

| Part | Files | Purpose |
| --- | --- | --- |
| Device profiles | `usr/lib/armada/devices/nintendo-switch-*.conf` | Model detection (by device-tree model), panel rotation and size, sleep mode, CPU layout |
| Controllers | `usr/libexec/armada-switch/joycon-procon` (from `src/`), `69-armada-switch-joycon.rules`, `joycon-rail` | Rail Joy-Cons as a Pro Controller; hide the raw devices; drop the Bluetooth link of a Joy-Con put back on its rail |
| Bluetooth | `bluetooth-setup`, `armada-switch-bluetooth.service` | Console Bluetooth address and Joy-Con pairings from hekate's dumps |
| Audio | `usr/share/alsa/ucm2/Tegra/rt5640/` | ALSA use-case config for the Switch's codec (speakers, headphones) |
| Sensors | `auto-brightness`, `armada-switch-auto-brightness.service` | Optional backlight control from the BH1730 light sensor |
| Memory | `game-memory`, MGLRU tmpfiles, journald, coredump | See Memory |
| Storage | `60-armada-switch-sdcard.rules`, sysctl | I/O scheduler, read-ahead and writeback tuned for an SD card |
| Boot | `boot-update`, `growfs`, `armada-switch-boot-sync` | FAT32 boot files, grow the root partition on first boot |

`armada-patches/` holds the few changes to Armada's own files, as patches the
image build applies with `git apply`:

- device-env: recognises the four Switch models; allows SC7 sleep;
- fake-suspend: the Switch's power key, faster wake;
- desktop scale for 720p panels;
- power profiles: Tegra210 clock caps, Balanced without a CPU cap, fan curves
  that start about 10 C earlier.

Patches rather than copies: when Armada updates one of those files, the
patch either applies to the new version or the build stops, instead of an old
copy silently replacing Armada's fixes.

`build.sh` also changes a few defaults in place (FEX profile, gamescope's
scheduling capability) and masks services the Switch has no use for (Qualcomm
sensor core, InputPlumber, modem, smart cards, tuned, and others).

## Joy-Cons as a Pro Controller

The rail driver (`joycon-serdev`) gives each Joy-Con a plain evdev device.
Steam, and the kernel's `hid-nintendo`, only treat a controller as a Nintendo
one if it speaks Nintendo's HID protocol. `joycon-procon` (C, about 1200
lines, `src/joycon-procon/`) creates a uhid device with the wired Pro
Controller's USB IDs and report descriptor and answers that protocol: USB
handshake, device info, SPI flash reads (stick and IMU calibration, colors),
input modes, player lights, rumble. It streams 0x30 input reports at 100 Hz,
built from:

- the rail Joy-Cons (or a Lite's controls), grabbed so nothing else reads them;
- the console's accelerometer and gyroscope through IIO buffers (an hrtimer
  trigger for the ICM-42607P, the sensor's FIFO for ST sensors), with the
  console's factory calibration from hekate's `switch.cal`.

It forwards rumble to the Joy-Cons' motors and player lights to their LEDs,
and keeps calibration Steam writes. The controller exists while a Joy-Con is
on a rail.

## Bluetooth Joy-Cons

`bluetooth-setup` runs before bluetoothd: it gives the BCM4356 the console's
Bluetooth address (hekate's `switch.cal`) and writes BlueZ pairing records for
the Joy-Cons in hekate's `joycon_mac.ini` (the format switchroot's L4T uses),
so detached Joy-Cons connect without pairing. Steam uses them through
`hid-nintendo` as Nintendo Joy-Cons.

## Memory and performance

4 GB is shared by the CPU and GPU, and the root filesystem is an SD card, so
the work went into keeping the game's working set in memory and the card
quiet:

- **MGLRU with a 1 s minimum working-set age**: under memory pressure the
  kernel ends the largest process instead of evicting everything and
  re-reading it from the card for minutes.
- **`game-memory`**: while a game runs, Steam's idle interface
  (steamwebhelper, Decky, mangoapp) is paged out to zram with
  `process_madvise(MADV_PAGEOUT)`; it pages back in when the Steam menu opens.
- **Journal in memory**, **no core dumps** (Proton helpers dump core at every
  game start), **no filesystem discards** (an SD card stalls on them).
- **CPU**: schedutil, no cap in Balanced (up to 1963.5 MHz on X1+); gamescope
  runs with `CAP_SYS_NICE` as on SteamOS.
- **FEX**: the "Fast" profile by default, see the README's Game compatibility.

## Debugging aids (`debug-addon/`)

Built into the initramfs:

- `fat-early` (every boot): applies development updates from the FAT32
  partition (system extensions, `/etc` and `/run` files), see
  [BUILDING.md](BUILDING.md).
- With `armada.debug` on the command line (the debug-logs entry): a logger
  writes the journal, kernel log and a system snapshot to the FAT32 partition
  every few seconds.
