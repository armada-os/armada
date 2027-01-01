# Emulator config layers

What Armada changes over each emulator's stock config. Each emulator's folder has a README listing every key with its stock and layer values.

Counts are config keys, plus whole files:

<!-- layers -->
| Emulator | Base | Emulation folder | Optimize | Controls |
|---|---|---|---|---|
| [ARMSX2](armsx2/README.md) | 24 | 4 | 9 | 32 |
| [Azahar](azahar/README.md) | 11 | 8 | 6 | 21 |
| [Azahar RF](azahar-rf/README.md) | 16 | 8 | 4 | 20 |
| [BigPEmu](bigpemu/README.md) | 8 | 1 | 6 | - |
| [Cemu](cemu/README.md) | 9 | 2 | 1 | 1 file |
| [Dolphin](dolphin/README.md) | 16 | 4 | 8 | 99 |
| [DuckStation](duckstation/README.md) | 21 | 4 | 16 | 34 |
| [Flycast](flycast/README.md) | 9 | 5 | 5 | 1 file |
| [MAME](mame/README.md) | 2 | 38 | 5 | - |
| [melonDS](melonds/README.md) | 6 | 11 | 2 | 14 |
| [mGBA](mgba/README.md) | 7 | 2 | 1 | 36 |
| [PPSSPP](ppsspp/README.md) | 6 | 2 | 12 | 10 |
| [PrimeHack](primehack/README.md) | 12 | 5 | 2 | 88 |
| [RetroArch](retroarch/README.md) | 39 | 4 | 6 | 13 + 1 file |
| [RPCS3](rpcs3/README.md) | 4 + 1 file | 1 file | 6 | 2 files |
| [ScummVM](scummvm/README.md) | 2 | 2 | - | - |
| [Vita3K](vita3k/README.md) | 6 | - | 3 | 2 |
| [xemu](xemu/README.md) | 9 | 5 | 2 | 3 |
| [Xenia Edge](xenia-edge/README.md) | 8 | 1 | 3 | 5 |
| [Ymir](ymir/README.md) | 12 | 6 | 3 | 25 |
<!-- /layers -->

## Layers

| Layer | File | For |
|---|---|---|
| Base | `base.json` | What every device gets whatever the switches: first-run prompts, fullscreen, UI, update checks, audio, renderer, threads, fixes for Turnip, other paths |
| Emulation folder | `home.json` | Paths into `~/Emulation/data/<folder>`; `layout.json` adds links from the emulators' own folders. Waits until the Files tab has set it up |
| Optimize | `optimize.json` | The Optimize Resolution, Quality and Latency switches' values, per screen class and SoC (`optimize.py`) |
| Controls | `controls/<profile>.json` | Bindings; the only profile is `steamos-handheld` |
| Cores | `cores.json` | RetroArch only: overrides and shader presets per core |

They apply in this order, later ones winning: base, home, optimize, controls.

Dual-screen devices (the device profile names a second screen, `ARMADA_SECONDARY_CONNECTOR`) also read `base-dual.json`, `home-dual.json` and `controls/steamos-handheld-dual.json`. Each holds only the keys that differ and replaces its own layer's values, so a later layer still wins over it. In Game mode the emulator still gets only the top screen.

`optimize.json` has a group per switch (`resolution`, `quality`, `latency`). A value is plain, per screen class (`1240x1080`, `1280x960`, `1920x1080`, `2560x1440`, listed in that order), per SoC (the same on every screen), or per screen class and SoC; a SoC takes the value of the nearest one at or below it (SM8250, SM7750, SM8550, SM8650, SM8750). A key can also be in `base.json`: its value there is the one a device gets while the switch is off, and the switch's value replaces it while on. A key cannot be in both `optimize.json` and the home or controls layer. A value in any other layer may be keyed by screen class and SoC the same way; a device whose screen it does not list leaves that key alone.

`cores.json` is not a key table. It has profiles (override keys and a shader), shaders, and each core's `profile`, keyed by screen class like the values in `optimize.json` (`1240x1080`, `1280x960`, `1920x1080`, `2560x1440`; `1920x1080` without a built-in screen). `shader` replaces the profile's (`null` for none), plain or keyed by screen class the same way, `keys` adds override keys over the profile's, and `folders` is for content folders, which inherit their core's, with a `profile` on every screen class or none (a folder's shader is turned on in its own override when the core has none). A shader is a `reference` to a preset plus its parameters, or, without `reference`, a whole preset, such as a chain of two. `options` lists core options by file, as the other layers do (`config/<core>/<name>.opt`, for the core or a content folder), only those that differ from the core's stock options in `retroarch/stock`. `py_modules/armada_emulation/cores.py` turns it into `config/<core>/<name>.cfg`, `.slangp` and `.opt`. A switch's core options go in `optimize.json` under the `config/<core>/<name>.opt` file, and any of these values may be per screen class and SoC. Reset All leaves the `config/` files to Reset RetroArch Core Settings, which takes every core's options back to stock plus these.

A layer file is `{config file: {section: {key: value}}}`. The config file is a name; the emulator's def gives its path. `{emulation}` and `{home}` in a value become `~/Emulation` and the user's home.

`layout.json` lists the emulator's folders in `~/Emulation/data/<folder>`, laid out like its own data folder. Each entry has its `path`, `by` (`setting`, where `home.json` points the emulator there, or `link`, where its own folder becomes a link), and `holds` (`saves`, `states` or `data`). Optional: `from`, the own folder's path when it differs (`null` for none); `file` for a single file; `files`, `saves` and `states`, globs for what counts as data in a shared folder; on any other entry, `saves` globs for the save files under it, which save backups take instead of all of a `saves` entry or none of a `data` one; `sync`, `true` or the paths under it to sync; and `nosync`, paths under a synced entry to leave out, such as caches. [EmulationFolder.md](../EmulationFolder.md) shows the result.

A folder with an `app.json` in place of `emulator.json` (`azahar-rf`) is not an emulator: it is another app of the emulator that file names. Its layers, settings and stock config are used in place of the emulator's while the app is installed. It has no `home.json` or `layout.json`: those are the emulator's.

Files under a folder named after the layer (`home/`, `controls/steamos-handheld/`) are written whole, at the same path under the user's home. They are for files the emulator does not create itself.

A JSON config needs values of the right type (numbers and booleans, not text): BigPEmu, for one, misreads or rejects others.

## When they apply

- After an install or update, only with "Set Up Emulators Automatically" on.
- The home layer, also after data is moved into the Emulation folder, whatever the preference: moved and not pointed at, the data would look lost.
- The home layer leaves data in the earlier layout (`saves`, `storage`) for the user to move in, then makes its `data` folders (some emulators ignore a folder that does not exist), then the links, then the settings.
- An entry whose data is still only in the emulator's own folder or in the earlier layout keeps its path until the data is moved (`layout.waiting`).
- An emulator whose data the user chose not to move keeps its own folders; its BIOS and ROM paths still apply.
- An open emulator, or the home layer without its folder, stays pending. It is retried when the plugin starts, when the catalog loads and after the Emulation folder is created. Turning the preference off drops it.
- Turning the preference off offers to put the home layer's paths back to stock.
- Reset Settings (one emulator) and Reset All Emulator Settings (every one installed or with a config) start each file over from stock, then all layers but Cores, whatever the preference. Without the Emulation folder, its paths are stock.
- Reset RetroArch Core Settings starts the Cores files over, whatever the preference.
- Reset All Controls overwrites with the controls layer. A file no other layer touches starts over from stock.
- All resets refuse while one of the emulators is open.
- Optimize: only the switches that are on, and none while "Set Up Emulators Automatically" is off. Turning a switch on writes its keys at once, replacing the user's values (old file kept as `.bak`); turning one off writes nothing. The guided setup does the same for every switch that is on, the first time or when it turns "Set Up Emulators Automatically" on. A button on an emulator's page writes one switch's keys into it the same way, whatever the switches say.

## What gets written

- A missing config starts from its copy in the emulator's `stock` folder, then the layers.
- A key is written if the file was just created, if it still has the value last written by a layer, or, when no layer wrote it before, if it is missing or stock. A value naming the earlier layout (`Emulation/saves`, `Emulation/storage`) is Armada's too, from this plugin or the earlier setup script. Anything else is the user's and is kept.
- A whole file is written if it is missing or still as last written.
- A reset or overwrite replaces the user's changes and keeps the old file as `.bak`.
- What was written is recorded in `/var/lib/armada-emulation/layers.json`.

The code is `py_modules/armada_emulation/layers.py`.

ES-DE is not a layer: what Armada adds to it is in `data/es-de` (see [ES-DE](../DEVELOPMENT.md#es-de)).

## Left out

The configs the layers were made from had more keys. Those left out stay at stock; each emulator's notes list them. Common reasons:

- **Default:** the template only wrote out the emulator's own default.
- **Not in this version:** stock for the current version has no such key.
- **State:** window sizes, last used folders, accounts, per-install IDs, debug options.

## Adding your own

Users add emulators in this same layout to `~/.local/share/armada/emulation`: see [CUSTOMIZING.md](../../CUSTOMIZING.md). These READMEs cover only the shipped emulators.

## Updating

Run `python3 scripts/layer-docs.py` from the plugin folder (Linux, Python 3.11 or newer) after changing a layer, a stock config or a def. Edit only the notes by hand. The package leaves these files out.
