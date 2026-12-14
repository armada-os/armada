# Patches

Patches applied on top of BASE.env. Each entry's `source` is an upstream URL pinned
to a commit, or `armada` if it's original; a URL source with no `notes` is verbatim.
`notes` mean the file was modified.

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
- `patches/0013-freedreno-a7xx-gen1-no-early-preamble.patch`
  source: armada
  affects: A722, A725, A730
- `patches/0015-ir3-array-to-ssa-resolve-trivial-phi-chains.patch`
  source: https://github.com/armada-os/armada/issues/748#issuecomment-6373073950
  affects: all GPUs
  notes: comment shortened
- `patches/0016-freedreno-a8xx-wait-for-zpass-sample-counts.patch`
  source: armada
  affects: A8xx (freedreno GL only)
- `patches/0017-freedreno-a8xx-rb-done-ts-after-each-draw.patch`
  source: armada
  affects: A8xx (freedreno GL only)
- `patches/0018-dri3-gamescope-limiter-swap-interval-override.patch`
  source: https://steamdeck-packages.steamos.cloud/archlinux-mirror/sources/jupiter-main/mesa-26.1.2.221562.radeonsi_26.1.2-5.src.tar.gz (steamos-mesa commit `18b3910ac08ebf58e7f43ff1bcf864bee4a077ab`)
  affects: OpenGL over X11 (GLX/EGL DRI3), all GPUs
  notes: line offsets refreshed for 26.3.0. While gamescope's frame limiter is on
  (`GAMESCOPE_LIMITER_FILE` reads 1), GL windows swap with interval 1, so the
  limiter can pace games that turned vsync off.
- `patches/0019-tu-ir3-assume-speculatable-loads.patch`
  source: armada
  affects: all GPUs (Turnip only)
  notes: undoes the performance cost of https://gitlab.freedesktop.org/mesa/mesa/-/merge_requests/42159
  without reverting it; `TU_DEBUG=strictspec` restores upstream behavior
- `patches/0020-tu-a8xx-reset-lrz-cntl-after-lrz-flush.patch`
  source: https://github.com/Droid-Deck/Drivers/blob/b3b8cd7880b7bfa7ac79b8e2a92bca6999088491/patches/lrz/0001-tu-a8xx-lrz-reset-cntl-after-flush.patch
  affects: A8xx
  notes: header and description added
- `patches/0021-tu-enable-ssbo-emulation-for-memories-in-orbit-and-uncharted-4.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/a58e5881f5c5320da2f6efe32f2e139c1fa41e88.patch
  affects: A7xx (Turnip, MIO: Memories in Orbit and Uncharted 4 only)
- `patches/0022-driconf-allow-ranges-to-match-a-single-value.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/9bcbe5975033a663e05a019f4b827e683b884b42.patch
  affects: all GPUs (driconf version ranges)
- `patches/0023-driconf-support-application-versions-attribute-on-engine.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/d964945505d692d98b9508590cc2c04c6066829a.patch
  affects: all GPUs (driconf engine rules); 0024 needs it
- `patches/0024-tu-apply-tu-enable-ssbo-emulation-workaround-to-all-ue5-games.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/a799b0baca93870e722b12391a0c273d77023bf3.patch
  affects: A7xx (Turnip, D3D12 games vkd3d-proton reports as Unreal Engine 5 or Unreal Engine of unknown version)
- `patches/0025-tu-make-all-descriptor-sets-available-to-vkd3d-proton.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/39ab13b6159fea9831c1b7521f3ac72c3ce4e5e0.patch
  affects: all GPUs (Turnip, D3D12 games through vkd3d-proton)
- `patches/0026-tu-skip-flush-invalidate-of-host-coherent-memory.patch`
  source: armada
  affects: all GPUs (Turnip; games that flush or invalidate HOST_COHERENT memory, e.g. DOOM (2016))
- `patches/0027-ir3-dp4acc-const-src.patch`
  source: armada
  affects: A740 (a7xx gen2; tested on A740 only)
- `patches/0028-tu-expose-softfloat64.patch`
  source: armada
  affects: all GPUs (Turnip only)
- `patches/0029-ir3-implement-QCTDD07824087-quirk-on-a7xx-gen1.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/51310ddae8b374d1867ec062eb323eb22c01150b.patch
  affects: A710, A720, A722, A725, A730 (a7xx gen1)
  notes: context rebased for Mesa 26.3.1
- `patches/0030-tu-always-use-linear-fsr-attachments-on-a7xx-gen1.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/34ac5bb887d433d44b41193beafaaa910f52bf8b.patch
  affects: A710, A720, A722, A725, A730 (a7xx gen1)
  notes: context rebased for Mesa 26.3.1
- `patches/0031-tu-use-subpass-fence-only-on-a7xx-gen2-plus.patch`
  source: https://gitlab.freedesktop.org/mesa/mesa/-/commit/b3068ad7f048cfb68f4da8515b9a39b64b09627b.patch
  affects: A710, A720, A722, A725, A730 (a7xx gen1)
  notes: context rebased for Mesa 26.3.1
