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
- `patches/FEX/0005-Windows-Keep-Wine-s-processor-count.patch`
  source: armada; partly reverts FEX eb7a9f23, keeping its CPUID HTT bit
  notes: Divinity: Original Sin Enhanced Edition crashed at start when games are limited to some of the CPUs, as Armada Control's Cores setting does
- `patches/FEX/0006-OpcodeDispatcher-Leave-the-block-on-a-jump-to-itself.patch`
  source: armada
  notes: Java games (HotSpot) hung on Steam's launch screen, such as Slay the Spire
- `patches/FEX/0007-Frontend-Write-protect-code-pages-before-decoding-them.patch`
  source: armada
  notes: Java games (HotSpot) crashed in compiled code, such as Slay the Spire
- `patches/FEX/0008-DiskCache-Write-protect-guest-code-before-hashing-it.patch`
  source: armada
  notes: the cache path of 0007
- `patches/FEX/0009-DiskCache-Key-the-machine-bucket-on-the-build-hash.patch`
  source: armada
  notes: without it, code cached before 0006 and 0007 kept the hang and the crash; `build.sh` commits the FEX patches so the hash changes with them; a game's cache is pruned when it starts under a different FEX build
- `patches/FEX/0010-JIT-Don-t-link-an-exit-to-an-invalidated-block.patch`
  source: armada
  notes: closes the remaining hole in 0006: a link to a block invalidated while it was being linked
- `patches/FEX/0011-Windows-Let-a-process-write-to-code-pages-FEX-write-protected.patch`
  source: armada
- `patches/FEX/0012-wow64-Lock-the-JIT-context-when-holding-the-ThreadCreationMutex.patch`
  source: https://github.com/FEX-Emu/FEX/commit/74270a77e87baa1d5b0b82c1405154f970c8ade8
- `patches/FEX/0013-WOW64-Lock-the-JIT-context-around-the-self-write-notification.patch`
  source: armada
- `patches/FEX/0014-WOW64-Leave-the-JIT-context-locked-for-notifications-run-during-compilation.patch`
  source: armada
- `patches/FEX/0015-WOW64-Take-a-due-suspend-while-a-notification-waits-for-the-thread-creation-mutex.patch`
  source: armada
- `patches/FEX/0016-JIT-Drop-the-guest-opcode-map-of-an-abandoned-compile-attempt.patch`
  source: armada
- `patches/FEX/0017-Frontend-Match-execute-breakpoints-at-instruction-boundaries.patch`
  source: armada
- `patches/FEX/0018-Core-Isolate-translations-for-threads-with-breakpoints.patch`
  source: armada
- `patches/FEX/0019-ARM64EC-Exchange-x64-debug-registers-with-Wine.patch`
  source: armada
- `patches/FEX/0020-Core-Resume-past-an-execute-breakpoint-with-EFLAGS.RF.patch`
  source: armada
- `patches/FEX/0021-OpcodeDispatcher-Keep-string-indices-relative-to-their-segments.patch`
  source: armada
- `patches/FEX/0022-Core-Raise-data-breakpoints-when-guest-instructions-retire.patch`
  source: armada
- `patches/FEX/0023-Windows-Skip-code-invalidation-for-zero-length-reads.patch`
  source: armada, based on K11MCH1's diagnosis in https://github.com/K11MCH1/DDO-Mobile/commit/f44e22a6ea523c444138234f5f0d8b33df52a018
- `patches/FEX/0024-FEXCore-Release-block-link-pages-on-allocator-destruction.patch`
  source: armada
- `patches/FEX/0025-ARM64EC-Don-t-hold-the-thread-creation-mutex-while-suspending-threads.patch`
  source: armada
- `patches/FEX/0026-LookupCache-Unmark-the-overcommit-range-before-freeing-it.patch`
  source: armada
- `patches/dxvk-sarek/0001-util-Use-cdecl-calling-convention-for-__wine_dbg_output.patch`
  source: https://github.com/doitsujin/dxvk/commit/9077e5212d65277910ba06e810e46ee902fb5064
  notes: only the calling convention change; the rest does not apply to Sarek and affects only non-Windows builds
- `patches/dxvk/0001-dxvk-Buffer-shader-cache-reads.patch`
  source: armada
- `patches/dxvk/0002-dxvk-Rebuild-the-shader-cache-after-a-read-failure.patch`
  source: armada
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
- `patches/proton/0005-Makefile.in-Ship-FFmpeg-with-every-native-decoder.patch`
  source: armada
  notes: configure options from Proton-CachyOS
- `patches/proton/0006-proton-Load-the-bundled-FFmpeg-instead-of-the-Steam-client-s.patch`
  source: armada
- `patches/proton/0007-Makefile.in-Build-the-GStreamer-plugins-that-games-media-can-need.patch`
  source: armada
  notes: plugin set from Proton-CachyOS, without adaptivedemux2
- `patches/proton/0008-proton-Install-game-fix-prerequisites-before-the-game.patch`
  source: armada
- `patches/proton/0009-FEX_Config.json-Lock-split-atomics-by-default.patch`
  source: armada
  notes: the kernel's unaligned-atomic emulation takes the lock; kernel patch 0505 makes it cheap under contention
- `patches/proton/0010-proton-Recopy-builtin-DLLs-that-a-crash-left-empty.patch`
  source: armada
- `patches/vkd3d-proton/0001-vkd3d-Grant-up-to-feature-level-12_2-on-Turnip.patch`
  source: armada
- `patches/vkd3d-proton/0002-vkd3d-Enable-fair-scheduling-for-UE5-Nanite-culling.patch`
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
- `patches/wine/0012-winedmo-Keep-the-media-converter-for-streams-without-a-Media-Foundation-decoder.patch`
  source: armada
- `patches/wine/0013-winedmo-Reverse-big-endian-PCM-without-a-custom-bitstream-filter.patch`
  source: armada
- `patches/wine/0014-winegstreamer-Register-the-audio-converter-only-when-PROTON_AUDIO_CONVERT-is-1.patch`
  source: armada
- `patches/wine/0015-mfreadwrite-Derive-decoded-audio-block-alignment-and-byte-rate-from-the-output-format.patch`
  source: https://github.com/CachyOS/wine-cachyos/commit/bc609553f21e5a0be066da4d653190bac286361b.patch
- `patches/wine/0016-winegstreamer-wma_decoder-Implement-GetInputCurrentType.patch`
  source: https://gitlab.winehq.org/wine/wine/-/commit/855d0d0d540cc5ac53b0a4b5d9ab6e05686c8f6f.patch
- `patches/wine/0017-winegstreamer-wma_decoder-Implement-GetOutputCurrentType.patch`
  source: https://gitlab.winehq.org/wine/wine/-/commit/809b858575f0f1e68502f13d49ae08f73238f75d.patch
- `patches/wine/0018-HACK-winegstreamer-Do-not-use-an-opengl-context-in-new-wow64-mode.patch`
  source: https://github.com/CachyOS/wine-cachyos/commit/0f1a1f69dfcc1cf718238dac672a62f200d0abf6.patch
  notes: debug FIXME traces dropped
- `patches/wine/0019-winegstreamer-Prefer-buffer-PTS-for-reordered-video-output.patch`
  source: https://github.com/CachyOS/wine-cachyos/commit/11712fc1ed65c7a35f81e84a50804f602d186bc7.patch
  notes: hunk context rebased onto Valve's tree
- `patches/wine/0020-Revert-ntdll-HACK-Allocate-64-bit-thread-stack-at-a-bit-higher-addresses.patch`
  source: armada; reverts Valve's wine commit afecae015a1835953502309b3800ec9e23e04e2f, which Valve marks "to be reconsidered on the next rebase"
  notes: Immortals Fenyx Rising stopped at start with it, through Ubisoft Connect's overlay; the game Valve made it for (CW bug 21305) is not known
- `patches/wine/0021-winevulkan-Make-the-loader-functions-hotpatchable-on-ARM64EC.patch`
  source: armada
  notes: Immortals Fenyx Rising: Ubisoft Connect's overlay wrote an x86-64 jump over the ARM64EC vkEnumeratePhysicalDevices
- `patches/wine/0022-ntdll-Leave-room-above-the-initial-stack-pointer-of-an-ARM64EC-thread.patch`
  source: armada
  notes: Immortals Fenyx Rising: Ubisoft Connect's overlay loader stored above StackBase from the redirected first thread; x86-64 starts 0x28 below it; needs 0021
- `patches/wine/0023-ntdll-Use-a-fixed-address-for-the-syscall-dispatcher-pointer-on-aarch64.patch`
  source: https://github.com/jareqpl/steam-frame-fixes/blob/e6e9bd2be71d6cbef7f0ca9808967b71dbf06be9/patches/wine/0001-ntdll-arm64-fixed-address-syscall-dispatcher.patch
  notes: World of Warcraft: Forever's native ARM64 client; needs 4K host pages, as Armada kernels use
- `patches/wine/0024-ntdll-Follow-x64-jumps-to-EC-code-in-the-ARM64EC-call-checker.patch`
  source: armada
  notes: Cyberpunk 2077 with Vela: its OptiScaler hooks winevulkan over 0021's fast-forward sequences and faulted when called through the emulator; needs 0021
- `patches/wine/0025-ntdll-Redirect-native-exports-of-hybrid-modules-in-x64-processes.patch`
  source: armada
  notes: Star Wars Jedi: Fallen Order: EA's Steam launcher started its overlay thread at kernel32's native LoadLibraryW, read from the DLL file, once 0001 reports an AMD64 machine; PROTON_NO_EXPORT_REDIRECT=1 turns it off
- `patches/wine/0026-ntdll-Do-not-write-above-rsp-in-ARM64EC-system-calls.patch`
  source: armada
  notes: Beyond Good & Evil 20th Anniversary Edition: Denuvo's inline syscalls lost their return slot above rsp and jumped to 0
- `patches/wine/0027-ntdll-Notify-the-emulator-of-writes-to-the-current-process.patch`
  source: armada
- `patches/wine/0028-ntdll-Pass-x64-debug-registers-to-the-emulator-on-ARM64EC.patch`
  source: armada
- `patches/wine/0029-ntdll-Don-t-raise-with-stale-debug-registers-under-wow64.dll.patch`
  source: armada
- `patches/wine/0030-ntdll-Report-the-emulated-CPU-s-cache-sizes-on-ARM64.patch`
  source: armada
- `patches/wine/0031-winebus-Block-signals-in-the-haptics-thread.patch`
  source: armada
- `patches/wine/0032-wineusb-Block-signals-in-the-libusb-event-thread.patch`
  source: armada
