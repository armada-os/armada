# Game fixes

Fixes Armada Proton applies by itself when a game starts. Each file in `fixes/` is
one fix. `compile.py` checks them and writes `game_fixes.json`, which ships beside
the `proton` script with `game_fixes.py` and `eac.py`. Patches `proton/0003` and
`proton/0004` apply them.

A fix is for one cause and can cover any number of games:

    {
      "id": "slay-the-spire-2-vulkan",
      "title": "Use Vulkan",
      "why": "Its D3D12 renderer asks for a composition swap chain, which Wine does not have",
      "when": { "game.steam_appid": ["2868840"], "program.name": ["slaythespire2.exe"] },
      "change": { "args": [{ "add": ["--rendering-driver", "vulkan"], "unless": ["--rendering-driver"] }] }
    }

The example is condensed. Files are written as `json.dumps(fix, indent=2)` writes
them, with a final newline, and the tests check that.

- `id`: the file name, never reused.
- `when`: one condition, or a list that must all hold.
- `except`: optional list of conditions; if one holds, the fix does not apply.

Conditions: every fact named must match one of its values.

| Fact | Match | Example |
|---|---|---|
| `game.steam_appid` | exact | `2868840` |
| `game.files` | pattern | `coreclr.dll` anywhere, `bin/x.dll` from the game folder, `**/d3d12/d3d12core.dll` |
| `program.name` | pattern | the program that runs; for a `skip_launcher` fix, the one Steam starts: `slaythespire2.exe`, `*-win64-shipping.exe` |
| `device.gpu` | exact | `adreno-650`, `adreno-740`, `adreno-830` (list in `game_fixes.py`) |

Facts are named by what they describe; a store's name appears only in values that
belong to one store. Patterns use `*` and `?`, are not case-sensitive, and follow
`.gitignore` for paths. `when` must name `game.steam_appid`, `game.files` or
`program.name`. A program name also limits a fix to the game itself, not the
installers and launchers Steam runs under the same app ID.

Changes: `env` (allowed names are in `game_fixes.py`; null removes),
`dll` (lower case names; `n`, `b`, `n,b`, `b,n`, `d`, or empty), `args` (added
unless one of `unless` was given), `fex` (FEX settings by their config name),
`skip_launcher` (a launcher kind from `LAUNCHERS` in `game_fixes.py`),
`install` (prerequisites from `PREREQS` in `prereqs.py`).
FEX settings are applied after everything else, so they go in a fix of their own.

`skip_launcher` starts the program a launcher would start, instead of the launcher.
Code beside `game_fixes.py` finds that program, so a fix never names one: for `eac`,
`eac.py` reads the `executable` in the launcher's Easy Anti-Cheat settings and drops
the launcher's own `-anticheat_settings=` option; for `2k`, `launcher2k.py` takes
the one program in the launcher's folder that the launcher names. A `skip_launcher`
fix has no other change, is matched against the program Steam starts, and is worked
out before the other fixes, which then match the new program. When that program
cannot be found, the fix is skipped and the log says why.

A fix wins over the user's own settings: a variable already set, a DLL in their
`WINEDLLOVERRIDES`, a `FEX_*` variable, Armada's FEX profile, and a per-program
override in the FEX config. Settings are often left over from an old tip, and a
fix that lost to them would never apply. Game arguments are the exception: an
option the launch already gives keeps its value, as two values would make a
broken command line. `PROTON_GAME_FIXES=0` turns fixes off, for one game in its
launch options or for all. Two fixes that set the same thing differently are both
left out: the same variable, DLL (`dxgi` and `dxgi.dll` are one), FEX setting or
option.

`install` installs prerequisites listed in `prereqs.py`, such as the WebView2
runtime, into the prefix before the game starts. Each launch installs any that
are missing, and the game starts even if one fails. Downloads are cached in
`~/.cache/armada-proton/prereqs/`. A fix with `install` can't have other changes.

Steam's log, and the `PROTON_LOG` file when one is written, show
`Game fix <id>: applied` or why not; for a variable, DLL or `FEX_*` setting the
user had set, it also names what it replaced. An error in the fixes
never stops the game: no fix applies and the log says why.

Before adding one, reproduce the failure on our hardware without it and the fix
with it, and say how in the commit message. A fix that is not only for one game
must do nothing where it is not needed.
