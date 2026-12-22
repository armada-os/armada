# AGENTS.md (Nintendo Switch port)

Rules for AI coding agents working in `devices/nintendo-switch/`. The
repository-wide rules in [../../AGENTS.md](../../AGENTS.md) apply too
(commits, comments, patch format).

## Scope

- Everything Switch-specific lives in this directory. Do not edit shared
  Armada code (`system_files/`, `packages/`, `build_files/` at the repository
  root) for the Switch. When an Armada file needs a change, add or update a
  patch in `armada-patches/` (applied by `build.sh` with `git apply`), never a
  full copy under `system_files/`.
- Mesa and gamescope patches for the Switch go in `packages/<name>/patches/`
  here, with an entry in that directory's `PATCHES.md`. `build-packages.sh`
  stages them only for the Switch build.
- Kernel changes are patches in `kernel/patches/` (git format-patch output),
  recorded in `kernel/PATCHES.md`; options go in `kernel/armada.config`.
- A shared hook in Armada's tree is acceptable only if it does nothing unless
  set (like `ARMADA_MARCH_OVERRIDE`).

## Models

- Four models share this directory: V1 (`tegra210-odin`), V2
  (`tegra210b01-odin`), Lite (`tegra210b01-vali`), OLED
  (`tegra210b01-fric`). Per-model settings are the
  `system_files/usr/lib/armada/devices/nintendo-switch-*.conf` profiles;
  shared ones are in `nintendo-switch-common.conf`.
- Only the OLED has been tested on hardware. Do not claim another model works
  unless someone tested it; keep the README's status table accurate.
- Device-tree patches name the board they change (`fric:` for the OLED).

## Hardware realities

- Four Cortex-A57 cores (ARMv8.0: no LSE atomics, no RCpc), 4 GB shared with
  the GPU, root filesystem on an SD card. Measure before optimizing: the
  debug-logs boot entry writes CPU, memory and I/O pressure, per-process I/O
  and the journal to `switchroot/armada/logs/` on the FAT32 partition.
- No software rendering fallback: graphics run on NVK and nouveau.
- Packages built for Armada's ARMv8.2 baseline crash here; rebuild them with
  `build-packages.sh`.

## Testing changes on a console

- An installed card takes development updates from its FAT32 partition
  (`fat-early`, see BUILDING.md): system extensions (`make-sysext.sh`),
  `/etc` files, `/run` files. Units shipped only in an extension join the boot
  too late to be started by `.wants` links: put the unit file in `/etc` too.
- A kernel shipped this way must ship its modules in the extension.
- Do not leave the FAT32 partition writable: the OS remounts it read-only
  after writing.

## Documentation

- Keep README.md (users), BUILDING.md (builders), HOW-IT-WORKS.md (design)
  and KNOWN-ISSUES.md current with any behavior change.
- Plain ASCII punctuation, no em or en dashes.
