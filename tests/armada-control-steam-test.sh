#!/usr/bin/env bash

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

python3 - "$ROOT" "$WORK" <<'PYEOF'
import importlib.util
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
work = pathlib.Path(sys.argv[2])
spec = importlib.util.spec_from_file_location(
    "armada_control_steam",
    root / "decky/armada-control/py_modules/armada_control/steam.py",
)
steam = importlib.util.module_from_spec(spec)
spec.loader.exec_module(steam)


def cstring(value):
    return value.encode() + b"\0"


def string_field(key, value):
    return b"\x01" + cstring(key) + cstring(value)


def int_field(key, value):
    return b"\x02" + cstring(key) + int(value).to_bytes(4, "little")


def object_field(key, contents):
    return b"\x00" + cstring(key) + contents + b"\x08"


steam.STEAM_ROOT = work / "Steam"
steam.STEAM_APPS_DIR = steam.STEAM_ROOT / "steamapps"
steam.STEAM_APPS_DIR.mkdir(parents=True)
(steam.STEAM_APPS_DIR / "appmanifest_620.acf").write_text(
    '"AppState"\n{\n\t"appid"\t\t"620"\n\t"name"\t\t"Portal 2"\n\t"installdir"\t\t"Portal 2"\n}\n'
)

shortcut_dir = steam.STEAM_ROOT / "userdata/100/config"
shortcut_dir.mkdir(parents=True)
entries = object_field(
    "0",
    string_field("AppName", "Dolphin")
    + int_field("appid", 3929000724)
    + string_field("Exe", "flatpak")
    + string_field("LaunchOptions", "run org.DolphinEmu.dolphin-emu")
    + object_field("tags", string_field("0", "Emulator")),
)
(shortcut_dir / "shortcuts.vdf").write_bytes(object_field("shortcuts", entries) + b"\x08")

bad_dir = steam.STEAM_ROOT / "userdata/200/config"
bad_dir.mkdir(parents=True)
(bad_dir / "shortcuts.vdf").write_bytes(b"\x00shortcuts\0\xff")

games = steam.installed_games()
assert games == [
    {"appid": "3929000724", "name": "Dolphin", "nonSteam": True},
    {"appid": "620", "name": "Portal 2"},
], games

import os
import subprocess

sd = work / "sd"
(sd / "steamapps").mkdir(parents=True)
(work / "sd-alias").symlink_to(sd)
(steam.STEAM_APPS_DIR / "libraryfolders.vdf").write_text(
    f'"libraryfolders"\n{{\n\t"1"\n\t{{\n\t\t"path"\t\t"{sd}"\n\t}}\n'
    f'\t"2"\n\t{{\n\t\t"path"\t\t"{work / "sd-alias"}"\n\t}}\n}}\n'
)
outside = work / "outside"
(outside / "keep").mkdir(parents=True)
shader = steam.STEAM_APPS_DIR / "shadercache/620"
fex = shader / "fex-emu/DiskCache"
sd_shader = sd / "steamapps/shadercache/620/fozpipelinesv6"
prefix = steam.STEAM_APPS_DIR / "compatdata/620"
prefix_fex = prefix.joinpath(*steam.PREFIX_FEX_CACHE)
saves = prefix / "pfx/drive_c/users/steamuser/Documents"
for path in (shader / "fozpipelinesv6", fex, sd_shader, prefix_fex, saves):
    path.mkdir(parents=True)
(shader / "state.patch").write_text("x")
(sd_shader / "pipelines.foz").write_text("yy")
(fex / "code.foz").write_text("fff")
(prefix_fex / "code.foz").write_text("gggg")
(saves / "save.dat").write_text("ssssssss")
game = steam.STEAM_APPS_DIR / "common/Portal 2"
vkd3d = [game / "bin/x64/vkd3d-proton.cache", game / "bin/x64/vkd3d-proton.cache.write"]
too_deep = game / "a/b/c/d/vkd3d-proton.cache"
for path in (*vkd3d, too_deep, game / "portal2.exe"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("x")
(game / "vkd3d-proton.cache").symlink_to(outside / "keep")
(sd / "steamapps/compatdata").mkdir()
(sd / "steamapps/compatdata/620").symlink_to(outside)

everything = {"shaderCache": 5, "fexCache": 7, "prefix": 12, "busy": False}
assert steam.game_maintenance("620") == everything
assert steam.game_maintenance("440") == {"shaderCache": 0, "fexCache": 0, "prefix": 0, "busy": False}
for bad in ("0", "", "620/..", "../620", "-1"):
    try:
        steam.game_maintenance(bad)
    except ValueError:
        pass
    else:
        raise AssertionError(bad)


def sleeper(compat_path=None, arg=None):
    env = {key: value for key, value in os.environ.items() if not key.startswith("STEAM_COMPAT")}
    if compat_path:
        env["STEAM_COMPAT_DATA_PATH"] = str(compat_path)
    args = [str(arg)] if arg else []
    return subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)", *args], env=env)


for start, busy in ((lambda: sleeper(steam.STEAM_APPS_DIR / "compatdata/6200"), False), (lambda: sleeper(arg=shader), True)):
    proc = start()
    try:
        assert steam.game_maintenance("620")["busy"] is busy, busy
    finally:
        proc.kill()
        proc.wait()

running = sleeper(prefix)
try:
    for clear in (steam.clear_shader_cache, steam.clear_fex_cache, steam.delete_game_prefix):
        assert clear("620") == {**everything, "busy": True}
    assert sd_shader.is_dir() and fex.is_dir() and prefix.is_dir() and vkd3d[0].is_file()
finally:
    running.kill()
    running.wait()

assert steam.clear_shader_cache("620") == {**everything, "shaderCache": 0}
assert sorted(path.name for path in shader.iterdir()) == ["fex-emu"] and fex.is_dir()
assert not sd_shader.exists()
assert not any(path.exists() for path in vkd3d)
assert too_deep.is_file() and (game / "portal2.exe").is_file() and (game / "vkd3d-proton.cache").is_symlink()

assert steam.clear_fex_cache("620") == {"shaderCache": 0, "fexCache": 0, "prefix": 8, "busy": False}
assert not (shader / "fex-emu").exists() and not prefix_fex.exists() and saves.is_dir()

assert steam.delete_game_prefix("620") == {"shaderCache": 0, "fexCache": 0, "prefix": 0, "busy": False}
assert not prefix.exists()
assert (outside / "keep").is_dir() and (sd / "steamapps/compatdata/620").is_symlink()

(sd / "steamapps/shadercache/700").symlink_to(outside)
user = steam.STEAM_APPS_DIR / "compatdata/700/pfx/drive_c/users/steamuser"
user.mkdir(parents=True)
(user / "AppData").symlink_to(outside)
(outside / "Local/fex-emu").mkdir(parents=True)
(user / "user.reg").write_text("r")
assert steam.game_maintenance("700") == {"shaderCache": 0, "fexCache": 0, "prefix": 1, "busy": False}
steam.clear_shader_cache("700")
steam.clear_fex_cache("700")
assert (outside / "keep").is_dir() and (outside / "Local/fex-emu").is_dir()

steam.CONFIG_VDF = work / "config.vdf"
steam.CONFIG_VDF.write_text(
    '"InstallConfigStore"\n{\n\t"Software"\n\t{\n\t\t"Valve"\n\t\t{\n\t\t\t"Steam"\n\t\t\t{\n'
    '\t\t\t\t"CompatToolMapping"\n\t\t\t\t{\n'
    '\t\t\t\t\t"0"\n\t\t\t\t\t{\n\t\t\t\t\t\t"name"\t\t"proton_11"\n\t\t\t\t\t}\n'
    '\t\t\t\t\t"617290"\n\t\t\t\t\t{\n\t\t\t\t\t\t"name"\t\t"removed-proton"\n\t\t\t\t\t\t"priority"\t\t"250"\n\t\t\t\t\t}\n'
    '\t\t\t\t\t"620"\n\t\t\t\t\t{\n\t\t\t\t\t\t"name"\t\t"proton_11"\n\t\t\t\t\t}\n'
    '\t\t\t\t\t"440"\n\t\t\t\t\t{\n\t\t\t\t\t\t"name"\t\t""\n\t\t\t\t\t}\n'
    '\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n'
)
assert steam.compat_mappings() == {"617290": "removed-proton", "620": "proton_11"}
assert steam.compat_mapped_appids("proton_11") == ["620"]
assert steam.compat_mapped_appids("") == []
PYEOF

echo "Armada Control Steam discovery tests passed"
