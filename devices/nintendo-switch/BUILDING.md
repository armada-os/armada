# Building Armada for the Nintendo Switch

Everything is built from source in containers, from pinned or upstream
sources; nothing here needs a Switch until the last step. One build produces
one image for every Switch model.

## What you need

- An **aarch64 (ARM64) Linux** environment with **podman**, about 150 GB of
  free disk and 8 GB of memory or more. Any of these works:
  - an ARM64 Linux machine or VM;
  - a Mac with Apple silicon, using `podman machine` (rootful):
    `podman machine init --rootful --cpus 6 --memory 8192 --disk-size 150`
    then `podman machine start`. Run the steps below inside
    `podman machine ssh`, from a checkout under `/Users` (shared with the VM).
  - x86_64 hosts can build through QEMU user emulation, but expect it to be
    many times slower.
- `git`, `sudo`, and roughly half a day of build time the first time
  (Mesa, FEX and the kernel are the long ones).

## Get the sources

```bash
git clone -b nintendo-switch https://github.com/<you>/armada.git
cd armada
```

Paths below are relative to the repository root.

## 1. Kernel and U-Boot

The kernel is switchroot's Linux-NX (`nx/v7.4`) at the commit pinned in
`kernel/build-kernel.sh`, plus the patches in `kernel/patches/`
([PATCHES.md](kernel/PATCHES.md)) and `kernel/armada.config`. U-Boot is
switchroot's `linux-hekatf` branch.

```bash
D=devices/nintendo-switch
mkdir -p $D/kernel/out
podman run --rm -v $PWD/$D/kernel:/k:z -v $PWD/$D/kernel/out:/out:z \
    registry.fedoraproject.org/fedora:44 /k/build-kernel.sh
podman run --rm -v $PWD/$D/kernel:/k:z -v $PWD/$D/kernel/out:/out:z \
    registry.fedoraproject.org/fedora:44 /k/build-uboot.sh
```

Kernel first: it empties `kernel/out/`. Results: `Image`, `dtb/` (all four
Switch device trees), `mods/` (modules), `config`, `kernelrelease`,
`bl33.bin` (U-Boot) and the source commits used.

To keep a kernel source tree between builds (faster rebuilds), add
`-v /some/dir:/src` to the kernel command.

## 2. Packages for the Switch's CPU

Armada builds some packages (Mesa, gamescope, mangohud, FEX, ...) for the
ARMv8.2 CPUs of its Snapdragon handhelds; the Switch's Cortex-A57 is ARMv8.0
and crashes on those. This rebuilds the same packages, same versions, for
ARMv8.0, and adds the Switch's Mesa and gamescope patches
(`packages/*/patches/` in this directory, see their `PATCHES.md`):

```bash
devices/nintendo-switch/build-packages.sh
```

The RPMs land in `devices/nintendo-switch/rpms/`. The shared `packages/`
tree is left unchanged, so this does not affect other devices' builds.
Packages can be rebuilt one at a time: `build-packages.sh mesa`.

## 3. The image

```bash
podman build -f devices/nintendo-switch/Containerfile \
    -t localhost/armada-switch devices/nintendo-switch
```

This starts from Armada's published image (`ARMADA_IMAGE` in the
Containerfile, by default `ghcr.io/armada-os/armada:testing`, so the latest
Armada) and adds:

- the kernel, modules and firmware from step 1;
- the ARMv8.0 packages from step 2;
- `system_files/` (the Switch device layer);
- `armada-patches/` (small changes to Armada's own files, applied with
  `git apply`; the build stops if an Armada update conflicts with one);
- the C helpers in `src/` (built in a stage of the same Armada image);
- the boot files hekate and U-Boot read (`uImage`, `initramfs`,
  `nx-plat.dtimg`, `boot.scr`, `bl31.bin`, `bl33.bin`).

Use another Armada base with `--build-arg ARMADA_IMAGE=...`.

## 4. SD card files

```bash
sudo devices/nintendo-switch/make-disk.sh localhost/armada-switch /var/tmp/armada-out
```

Produces `/var/tmp/armada-out/rootfs.img` (btrfs, for the SD card's Linux
partition) and `/var/tmp/armada-out/sd/` (for the FAT32 partition: the boot
files under `switchroot/armada/` and hekate's `bootloader/ini/L4T-armada.ini`).
To make the release files (hekate's `l4t.XX` "Flash Linux" parts, a zip
of the FAT32 files and checksums):

```bash
devices/nintendo-switch/make-release.sh /var/tmp/armada-out /var/tmp/armada-release
```

Install as in the [README](README.md#install).

## Publishing an image (for OS updates)

Installed consoles update with `bootc` from a container registry. To give
yours updates, push the image and point the console at it once:

```bash
podman push localhost/armada-switch ghcr.io/<you>/armada-switch:latest
# on the Switch:
sudo bootc switch ghcr.io/<you>/armada-switch:latest
```

After that, Armada's updater pulls new versions, and
`armada-switch-boot-sync` copies the new kernel and initramfs to the FAT32
partition before the next boot. Rebuild and push whenever Armada or the
kernel changes; a CI job (for example GitHub Actions on an ARM64 runner) can
do this on a schedule.

## Updating an installed card without reflashing (development)

For trying changes quickly, the initramfs applies files from the FAT32
partition at every boot (`debug-addon/usr/lib/armada-switch-debug/fat-early`):

| On the FAT32 partition | Effect |
| --- | --- |
| `switchroot/armada/sysext/*.raw` | merged over `/usr` (systemd-sysext) |
| `switchroot/armada/etc/` | copied into `/etc` (an empty `.service` file masks that unit) |
| `switchroot/armada/runtime/` | copied into `/run` (udev rules, sysctl, tmpfiles) |

`make-sysext.sh` packs files into such an extension:

```bash
sudo devices/nintendo-switch/make-sysext.sh localhost/armada-switch armada-switch-fixes out.raw \
    /usr/libexec/armada-switch/game-memory \
    file:/usr/libexec/armada-switch/joycon-procon=/path/to/joycon-procon \
    tree:/usr/lib/modules/<release>=/path/to/modules
```

A new kernel (`uImage`) must ship with its modules (`tree:` above), or every
loadable driver (Wi-Fi among them) is refused. Remove the extension once a
full image with the same changes is installed.

## Debugging

Boot "Armada (debug logs)": the journal, kernel log and a system snapshot
(clocks, temperatures, memory and I/O pressure, busiest processes) are
written to `switchroot/armada/logs/` on the FAT32 partition. The normal entry
keeps the journal in memory and writes nothing to the card.

## Reproducibility notes

- Kernel: pinned commit (`kernel/build-kernel.sh`); U-Boot: branch head, the
  commit used is recorded in `kernel/out/uboot.commit`.
- Mesa and gamescope: the versions in `packages/*/BASE.env`, so the same as
  Armada's at the commit you build. If Armada moves to a newer Mesa, the
  Switch's Mesa patches may need refreshing; `build-packages.sh mesa` fails
  loudly if one no longer applies.
- `bl31.bin` (ARM Trusted Firmware) is a prebuilt binary, see
  [NOTICE.md](NOTICE.md).
- Bluetooth firmware is downloaded at a pinned commit and checksum-verified
  in `build.sh`.
