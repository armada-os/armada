# Patches

Patches applied in order on top of BASE.env's Mesa main commit. Same fields as
`../mesa/PATCHES.md`. Patches shared with the image's stable Mesa are separate
copies, so each tracks its own Mesa.

- `patches/0001-disable-turnip-sparse-sync.patch`
  source: https://github.com/batocera-linux/batocera.linux/blob/bca5c05d90b606ad859ba2e4e82ab0a515ccb956/board/batocera/patches/mesa3d/001-fix-freedreno-vulkan.patch
  notes: temporary diagnostic workaround for A740 GPU translation-fault storms;
  disables the graphics/sparse-queue cross-sync introduced by Mesa commit
  `0cc0e786e096dca8cfd88d7088ab7e1a0147d045`; context trimmed to apply to both
  stable and Mesa main
- `patches/0005-freedreno-a722-blob-regs.patch`
  source: https://github.com/Vauzi-17/710/blob/5db89bde562d/add_710_720_722.py
  affects: A722
  notes: verified on device, adapted into patch
- `patches/0006-freedreno-a722-skip-bv-bin-preamble.patch`
  source: armada
  affects: A722
- `patches/0007-freedreno-a722-no-lpac.patch`
  source: armada
  affects: A722
- `patches/0009-freedreno-a722-tile-align-32.patch`
  source: armada
  affects: A722
- `patches/0010-tu-autotune-lower-gmem-bandwidth-multiplier.patch`
  source: https://github.com/WinNative-Emu/Drivers/blob/c71f600a2977a141f21a922c9ed2e14fb09b13d3/patches/apply_balance_variant.py
  affects: all GPUs
  notes: script converted to a patch
- `patches/0011-tu-z-mutable-ubwc.patch`
  source: https://github.com/Vauzi-17/710/blob/6828465a8bc2ae08b705e4a67a6a2bb76197e231/patches/30-tu-z-mutable.py
  affects: A6xx and A7xx up to A740 (not A750 or A8xx)
  notes: script converted to a patch; modified to allow RGBA-type images with no format list to
  go linear, so apps that view them as BGRA render red and blue correctly
- `patches/0012-tu-z-mutable-ubwc-copy-format.patch`
  source: armada
  affects: A740
- `patches/0019-tu-ir3-assume-speculatable-loads.patch`
  source: armada
  affects: all GPUs (Turnip only)
  notes: undoes the performance cost of https://gitlab.freedesktop.org/mesa/mesa/-/merge_requests/42159
  without reverting it; `TU_DEBUG=strictspec` restores upstream behavior
- `patches/0020-tu-emulate-mesh-shaders.patch`
  source: https://github.com/WinNative-Emu/Drivers/blob/c71f600a2977a141f21a922c9ed2e14fb09b13d3/linux/patches/0001-tu-Emulate-VK_EXT_mesh_shader-with-compute.patch
  affects: A7xx and A8xx
  notes: rebased onto the Mesa main pin; the mesh and task dispatches write `SP_CS_WGE_CNTL`
  themselves, as `tu_dispatch()` does since it left the compute program state
- `patches/0021-ir3-support-half-wave-subgroups.patch`
  source: https://github.com/WinNative-Emu/Drivers/blob/c71f600a2977a141f21a922c9ed2e14fb09b13d3/linux/patches/0002-tu-ir3-Support-a-required-subgroup-size-of-half-a-wa.patch
  affects: A722, A740, A750, A830 (not A650)
  notes: offsets updated for the Mesa main pin
- `patches/0022-ir3-sanitize-a8xx-cube-map-directions.patch`
  source: https://github.com/WinNative-Emu/Drivers/blob/c71f600a2977a141f21a922c9ed2e14fb09b13d3/linux/patches/0003-ir3-Sanitize-cube-map-directions-on-A8XX.patch
  affects: A8xx
  notes: rebased onto the Mesa main pin
- `patches/0023-tu-invalidate-a8xx-bindless-descriptors.patch`
  source: https://github.com/WinNative-Emu/Drivers/blob/c71f600a2977a141f21a922c9ed2e14fb09b13d3/linux/patches/0004-tu-Invalidate-bindless-descriptors-through-the-A8XX-.patch
  affects: A8xx
  notes: flush hunk dropped (upstream c88b6ebd3 covers it); rebased onto the Mesa main pin
- `patches/0024-tu-a8xx-reset-lrz-cntl-after-lrz-flush.patch`
  source: https://github.com/Droid-Deck/Drivers/blob/b3b8cd7880b7bfa7ac79b8e2a92bca6999088491/patches/lrz/0001-tu-a8xx-lrz-reset-cntl-after-flush.patch
  affects: A8xx
  notes: header and description added
- `patches/0025-tu-skip-flush-invalidate-of-host-coherent-memory.patch`
  source: armada
  affects: all GPUs (Turnip; games that flush or invalidate HOST_COHERENT memory, e.g. DOOM (2016))
- `patches/0026-freedreno-a7xx-gen1-no-scalar-predicates.patch`
  source: armada
  affects: A722
- `patches/0027-ir3-dp4acc-const-src.patch`
  source: armada
  affects: A740 (a7xx gen2; tested on A740 only)
- `patches/0028-tu-expose-softfloat64.patch`
  source: armada
  affects: all GPUs (Turnip only)
- `patches/0029-ir3-implement-QCTDD07824087-quirk-on-a7xx-gen1.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/51310ddae8b374d1867ec062eb323eb22c01150b.patch
  affects: A710, A720, A722, A725, A730 (a7xx gen1)
  notes: context rebased for Mesa main pin
- `patches/0030-tu-always-use-linear-fsr-attachments-on-a7xx-gen1.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/34ac5bb887d433d44b41193beafaaa910f52bf8b.patch
  affects: A710, A720, A722, A725, A730 (a7xx gen1)
  notes: context rebased for Mesa main pin
- `patches/0031-tu-use-subpass-fence-only-on-a7xx-gen2-plus.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/b3068ad7f048cfb68f4da8515b9a39b64b09627b.patch
  affects: A710, A720, A722, A725, A730 (a7xx gen1)
  notes: context rebased for Mesa main pin
