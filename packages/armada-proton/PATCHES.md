# Patches

Patches applied on top of BASE.env's sources. Each directory is named after the
source tree it patches:

- `patches/proton/`: the Proton repo itself (`proton` script, `Makefile.in`)
- `patches/<path>/`: the submodule at that path in the Proton repo (`wine`,
  `FEX`, `dxvk`, `vkd3d-proton`, ...), nested submodules included
  (`dxvk/subprojects/dxbc-spirv`), or `dxvk-sarek`, which `build.sh` clones

Patches apply in path order: directories by name, then files by name.

- `patches/dxvk-sarek/0001-util-Use-cdecl-calling-convention-for-__wine_dbg_output.patch`
  source: https://github.com/doitsujin/dxvk/commit/9077e5212d65277910ba06e810e46ee902fb5064
  notes: only the calling convention change; the rest does not apply to Sarek and affects only non-Windows builds
- `patches/proton/0001-proton-Add-DXVK-Sarek-fallback-for-GPUs-current-DXVK.patch`
  source: https://github.com/CachyOS/proton-cachyos/tree/cffffad374a5ed5b40ebe3aea6d6c2b5a0cfed23
  notes: only the DXVK-Sarek build rules, `vulkan.py`, the GPU probe and its `proton` hooks, ported
  to Valve's tree without the extras toggle, D7VK or `itertools.groupby`, with a
  `storageBuffer8BitAccess` check, the Sarek choice in the prefix config, a DXVK fallback when the
  probe fails, distinct PE timestamps and only the compiler thread option
- `patches/wine/0001-kernelbase-Fix-GetNativeSystemInfo-in-an-x86_64-process-on-ARM64.patch`
  source: https://gitlab.winehq.org/wine/wine/-/commit/c5a96a0b6c635995718602ca0d0792833de1f46f
