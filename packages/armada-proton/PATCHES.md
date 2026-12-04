# Patches

Patches applied on top of BASE.env's sources. Each directory is named after the
source tree it patches:

- `patches/proton/`: the Proton repo itself (`proton` script, `Makefile.in`)
- `patches/<path>/`: the submodule at that path in the Proton repo (`wine`,
  `FEX`, `dxvk`, `vkd3d-proton`, ...), nested submodules included
  (`dxvk/subprojects/dxbc-spirv`), or `dxvk-sarek`, which `build.sh` clones

Patches apply in path order: directories by name, then files by name.

- `patches/FEX/0001-Windows-Track-executable-memory-when-a-guest-fetch-is-refused.patch`
  source: ours; replaces 0003 and 0006 of DroidDeck-Proton's FEX series, which pointed to the problem
  notes: Black Ops III and Diablo II: Resurrected
- `patches/FEX/0002-DiskCache-Only-copy-decoded-guest-code-when-storing-a-block.patch`
  source: ours; the same code is in FEX main
  notes: Diablo II: Resurrected hangs on a black screen with a cold code cache without it
- `patches/FEX/0003-ARM64EC-Pass-stack-arguments-correctly-when-the-caller-leaves-RSP-misaligned.patch`
  source: ours
  notes: x64 calls into ARM64EC code with more than four arguments made with RSP misaligned by 8, such as direct syscalls from protected games (Immortals Fenyx Rising)
- `patches/FEX/0004-Windows-Raise-the-divide-error-on-DIV-and-IDIV-with-a-zero-divisor.patch`
  source: based on the reference patch in https://github.com/FEX-Emu/FEX/issues/6097, reworked (register allocation and flag handling, config option, guest address built only on the fault path)
  notes: programs that catch the divide-by-zero exception, such as Enigma Protector (Breath of Fire IV); FEX_RAISEDIVIDEERRORS=0 turns it off
- `patches/dxvk-sarek/0001-util-Use-cdecl-calling-convention-for-__wine_dbg_output.patch`
  source: https://github.com/doitsujin/dxvk/commit/9077e5212d65277910ba06e810e46ee902fb5064
  notes: only the calling convention change; the rest does not apply to Sarek and affects only non-Windows builds
- `patches/proton/0001-proton-Add-DXVK-Sarek-fallback-for-GPUs-current-DXVK.patch`
  source: https://github.com/CachyOS/proton-cachyos/tree/cffffad374a5ed5b40ebe3aea6d6c2b5a0cfed23
  notes: only the DXVK-Sarek build rules, `vulkan.py`, the GPU probe and its `proton` hooks, ported
  to Valve's tree without the extras toggle, D7VK or `itertools.groupby`, with a
  `storageBuffer8BitAccess` check, the Sarek choice in the prefix config, a DXVK fallback when the
  probe fails, distinct PE timestamps and only the compiler thread option
- `patches/proton/0002-proton-Keep-per-game-FEX-profiles-with-a-launcher-config.patch`
  source: armada
- `patches/proton/0003-proton-Apply-game-fixes.patch`
  source: armada
- `patches/proton/0004-proton-Apply-launcher-game-fixes-first.patch`
  source: armada
- `patches/vkd3d-proton/0001-vkd3d-Grant-up-to-feature-level-12_2-on-Turnip.patch`
  source: armada
- `patches/wine/0001-kernelbase-Fix-GetNativeSystemInfo-in-an-x86_64-process-on-ARM64.patch`
  source: https://gitlab.winehq.org/wine/wine/-/commit/c5a96a0b6c635995718602ca0d0792833de1f46f
- `patches/wine/0002-ntdll-Pass-the-right-exception-record-to-the-ARM64EC-exception-hook.patch`
  source: ours; the same line is in WineHQ master, the mismatch came with a721639db8
  notes: Diablo II: Resurrected
- `patches/wine/0003-ntdll-Fail-NtGetContextThread-on-a-NULL-context-on-ARM64EC.patch`
  source: https://github.com/Droid-Deck/DroidDeck-Proton/pull/24
  notes: Crash Bandicoot N. Sane Trilogy
- `patches/wine/0004-ntdll-Fill-ARM64EC-dispatch-pointers-in-second-image-mappings.patch`
  source: https://github.com/Droid-Deck/DroidDeck-Proton/pull/34
  notes: Black Ops III, together with FEX 0001
- `patches/wine/0005-ntdll-Skip-guard-pages-when-copying-hybrid-pointers.patch`
  source: ours, on top of 0004
- `patches/wine/0006-dinput-Make-GetDeviceState-hotpatchable-on-ARM64EC.patch`
  source: https://github.com/ValveSoftware/Proton/issues/10167
  notes: RE Engine games with REFramework v1.5.9.1 or nightlies before 01437; `static` is dropped
  because clang emits no thunk for a static function
- `patches/wine/0007-ntdll-Let-system-calls-write-into-RWX-pages-the-emulator-write-protected.patch`
  source: https://github.com/GameNative/proton-wine/blob/a23e5548d1e4d8073f2a5a7ce5722cce05c4fda2/android/patches/arm64ec/dlls_ntdll_unix_virtual_c_emulated_code_write.patch
  notes: header added; extended to image sections marked writable and executable
- `patches/wine/0008-ntdll-Report-system-call-writes-into-emulated-code-to-the-emulator.patch`
  source: https://github.com/GameNative/proton-wine/blob/a23e5548d1e4d8073f2a5a7ce5722cce05c4fda2/android/patches/arm64ec/dlls_ntdll_unix_virtual_c_report_emulated_code_write.patch
  notes: header added
- `patches/wine/0009-ntdll-Apply-cross-process-emulator-work-inside-a-syscall-callback.patch`
  source: https://github.com/GameNative/proton-wine/blob/a23e5548d1e4d8073f2a5a7ce5722cce05c4fda2/android/patches/arm64ec/dlls_ntdll_signal_arm64ec_c_cross_process_work_callback.patch
  notes: header added
- `patches/wine/0010-msi-Report-the-real-Windows-version-to-64-bit-redists-on-ARM64.patch`
  source: ours; limits Valve's `msi: HACK: Report older Windows version for ... redists` commits
  (from https://github.com/ValveSoftware/wine/commit/faf0f71be9) to 32-bit packages on ARM64 hosts
  notes: Valve added them so these games use Microsoft's UCRT and avoid multiplayer desyncs
  (https://github.com/ValveSoftware/Proton/issues/2907#issuecomment-3168132553); x64 games on ARM64
  now use Wine's UCRT instead
- `patches/wine/0011-mmdevapi-Retrieve-the-period-from-the-device.patch`
  source: https://gitlab.winehq.org/wine/wine/-/commit/8891603b59c12a61b156e7b36499123dc1ad49ed
