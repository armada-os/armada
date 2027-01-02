# Patches

Patches applied on top of the gamescope-session commit that Terra packages at
`TERRA_COMMIT` in `../gamescope/TERRA.env`. Each entry's `source` is an upstream URL
pinned to a commit, or `armada` if it is original; a URL source with no `notes` is verbatim.
`notes` mean the file was modified.

- `patches/0001-Disable-session-launcher-xtrace.patch`
  source: armada
- `patches/0002-Extend-the-startup-socket-timeout.patch`
  source: armada
- `patches/0003-Add-an-independent-HDR-ITM-target-option.patch`
  source: armada
- `patches/0004-source-armada-specific-quirks.patch`
  source: armada
- `patches/0005-add-drm-lease-functions.patch`
  source: armada
- `patches/0006-armada-force-vulkan-realtime-option.patch`
  source: armada
- `patches/0007-rp5-rpf2-visionox-panel-quirks.patch`
  source: armada
- `patches/0008-fix-konkr-fit-elite-scaling.patch`
  source: armada
  notes: Corrects the KONKR Pocket FIT Elite quirk from `OUTPUT_MM` to
  `FAKE_OUTPUT_MM`, which is the variable forwarded to Gamescope for SteamUI
  physical-size scaling.
- `patches/0010-add-retroid-pocket-duo-quirks.patch`
  source: armada
- `patches/0011-add-ayn-odin-3-portal-quirks.patch`
  source: armada
- `patches/0012-skip-libdecor-plugins-when-nested.patch`
  source: armada
- `patches/0013-add-odin-2-portal-v2-display.patch`
  source: armada
- `patches/0014-add-duo-lite-plus-60-hz-display-quirks.patch`
  source: armada
- `patches/0015-add-missing-refresh-rates.patch`
  source: armada
- `patches/0016-add-ayaneo-pocket-s-mini-quirks.patch`
  source: armada
