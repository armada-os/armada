# Armada on the Nintendo Switch

Armada (a SteamOS-like Linux for ARM handhelds: Steam in Game Mode, KDE Plasma
in Desktop Mode, Proton and FEX for Windows and x86 games) running on a
Nintendo Switch with switchroot's mainline Linux-NX kernel, booted from an SD
card by hekate.

This is an unofficial port. It is not made by, or supported by, the Armada
project, switchroot or Nintendo.

> **Tested only on the Nintendo Switch OLED.** Support for the original Switch
> (2017, "V1"), the 2019 revision ("V2", Mariko) and the Switch Lite is built
> in (same kernel, device trees for every model, per-model settings), but it
> has never run on those consoles. Expect problems there, and please report
> what you find.

> **Everything is slow.** The Switch has four 2015-era Cortex-A57 cores, 4 GB
> of memory shared with the GPU, and runs the whole system from an SD card.
> Booting takes about a minute; Steam's interface is sluggish; installing or
> starting a game can take several minutes, and the screen may look frozen
> while it does. Be patient before assuming something has hung.

> **Many games will not run, or need settings changed.** Windows games run
> through two translation layers (FEX turns x86 code into ARM code, Proton
> turns Windows calls into Linux ones) on an open-source GPU driver (NVK) that
> is still marked experimental. See [Game compatibility](#game-compatibility).

## Supported models

| Model | Device tree | Status |
| --- | --- | --- |
| Switch OLED (2021, "Aula") | `tegra210b01-fric` | Tested: boots, Game Mode, Desktop Mode, Wi-Fi, Bluetooth, audio, touch, Joy-Cons, gyro, fan, brightness |
| Switch V2 (2019, Mariko) | `tegra210b01-odin` | Untested |
| Switch Lite (2019) | `tegra210b01-vali` | Untested |
| Switch V1 (2017, Erista) | `tegra210-odin` | Untested |

U-Boot picks the right device tree at boot. A V1 console must be able to run
hekate (an unpatched, RCM-exploitable unit).

## What works (on the OLED)

- **Steam Game Mode** (gamescope) and **KDE Plasma Desktop Mode**, switchable
  from Steam's power menu.
- **Graphics**: Mesa NVK (Vulkan) and nouveau (OpenGL) on the Tegra X1 GPU.
  There is no software rendering fallback.
- **Joy-Cons**: on the rails they are one wired Nintendo Switch Pro Controller,
  so Steam uses Nintendo's layout, gyro, rumble and player lights. Detached,
  they connect over Bluetooth as Nintendo Joy-Cons (after the hekate pairing
  dump, see [Install](#install)). On a Lite the built-in controls are the Pro
  Controller.
- **Motion sensor** (gyro and accelerometer) with the console's factory
  calibration from hekate.
- **Wi-Fi, Bluetooth, audio** (speakers and headphones), **touchscreen**,
  **backlight**, **ambient light sensor** (optional auto brightness), **fan**,
  **battery**.
- **Power profiles** in Steam's quick access menu (CPU and GPU clocks, fan
  curve).
- **OS updates** through Armada's updater (see [Updates](#updates)).

## What does not work (yet)

- **Real sleep.** The power button blanks the screen and freezes the session;
  the console keeps drawing power. Mainline Tegra210 suspend does not resume
  yet.
- **Steam's "Adaptive brightness" switch** stays greyed out (Steam enables it
  on Valve hardware only); see auto brightness below.
- **Docked TV output** is not set up.
- Details and workarounds: [KNOWN-ISSUES.md](KNOWN-ISSUES.md).

## Install

You need: a Switch that runs hekate (6.0 or newer), an SD card of 64 GB or
more (128 GB or more recommended, games install to the Linux partition; a
fast, A2-rated card helps a lot), and the release files: the `l4t.XX` parts
and `armada-switch-sd-files.zip` from the
[releases page](https://github.com/ETCHDEV/armada/releases), or your own
build (`make-release.sh`, see [BUILDING.md](BUILDING.md)). No computer tools
are needed beyond copying files.

1. **Back up the SD card.** Partitioning erases it.
2. **Partition it in hekate**: Tools, Partition SD Card. Give the Linux (L4T)
   partition 32 GB or more and leave the rest as FAT32; Next Step, Start.
3. **Copy the files**: when partitioning finishes, tap SD UMS and connect the
   Switch to a computer. On the FAT32 drive, unzip
   `armada-switch-sd-files.zip` into the root (it adds `bootloader/` and
   `switchroot/`), and copy all `l4t.XX` files into `switchroot/install/`.
   Eject the drive, then close UMS.
4. **Flash Linux**: in Partition SD Card, tap Flash Linux and confirm. hekate
   writes the system to the Linux partition and deletes the `l4t.XX` files.
   The filesystem grows to fill the partition on first boot.
5. **Pair the Joy-Cons for Bluetooth** (optional, for using them detached):
   with both Joy-Cons on the rails, run "Dump Joy-Con BT" from hekate's
   Tools. It writes `switchroot/joycon_mac.ini` and `switchroot/switch.cal`;
   the OS reads both at boot. `switch.cal` also carries the motion sensor
   calibration.
6. **Boot**: hekate, More Configs, "Armada". The first boot sets up the
   system and Steam; give it several minutes.

With a computer instead of step 4: join the parts (`cat l4t.* > rootfs.img`)
and write `rootfs.img` to the card's second partition, for example
`sudo dd if=rootfs.img of=/dev/sdX2 bs=4M conv=fsync status=progress`.

The "Armada (debug logs)" entry boots the same system and writes logs to
`switchroot/armada/logs/` on the FAT32 partition, for bug reports. It is
slower; use the normal entry for playing.

## Game compatibility

Per-game settings are in the quick access menu (the "..." button), under
Armada's game settings:

- **FEX profile.** The Switch defaults to **Fast**, which skips emulating the
  x86 memory ordering (TSO). That makes games noticeably faster on the A57
  cores, but multithreaded games (often Unity or Unreal games) can crash or
  hang without it. If a game crashes, set its profile to **Default**, or
  **Compatible** if it still fails.
- **Proton version.** If a game does not start, try another Proton in the
  game's Steam properties (Compatibility).
- **Resolution and frame limit.** Lowering the game's resolution (for example
  960x540) and capping it at 30 fps helps most games on this hardware.
- **Memory.** 4 GB is shared by Steam, the game and the GPU. Large games may
  run out of memory; the system then closes the game instead of freezing.
  Close other apps before starting a big game.

Native ARM64 Linux games and light games (2D, older 3D) work best.

## Updates

The OS updates the Armada way (bootc images), and the boot files on the FAT32
partition are refreshed after each update. This needs a published image of
this port (see [BUILDING.md](BUILDING.md), "Publishing an image"). Steam,
Proton and games update themselves.

## Settings specific to the Switch

| File | Setting |
| --- | --- |
| `/etc/armada/auto-brightness.conf` | `enabled=1` turns on backlight control from the light sensor (off by default) |
| `/etc/armada-switch/joycon-procon.conf` | `imu_matrix=a,b,c,d,e,f,g,h,i` remaps the motion sensor's axes if gyro aiming moves the wrong way |
| `/etc/armada/sleep.conf` | `suspend_mode=deep` tries real (SC7) sleep; may not wake |

## More

- [BUILDING.md](BUILDING.md): building everything from source.
- [HOW-IT-WORKS.md](HOW-IT-WORKS.md): how the port is put together.
- [KNOWN-ISSUES.md](KNOWN-ISSUES.md): known problems.
- [AGENTS.md](AGENTS.md): rules for AI coding agents working on the port.
- [kernel/PATCHES.md](kernel/PATCHES.md) and
  [packages/](packages/): every patch, with its source.

## Credits

- [Armada](https://github.com/armada-os/armada), the distribution this is.
- [switchroot / L4T community](https://gitlab.com/l4t-community): Linux-NX
  kernel, U-Boot, hekate integration, L4T configs.
- [CTCaer](https://github.com/CTCaer/hekate): hekate.
- [mojyack](https://github.com/mojyack): Tegra210 kernel and Mesa patches.
- Mesa, NVK and nouveau developers; FEX; Valve (Steam, Proton, gamescope).

## License

Files written for this port follow the repository's
[LICENSE.md](../../LICENSE.md) (GPL-2.0-or-later). Imported patches keep their
authors' licenses (see each `PATCHES.md`). Third-party binaries are listed in
[NOTICE.md](NOTICE.md).
