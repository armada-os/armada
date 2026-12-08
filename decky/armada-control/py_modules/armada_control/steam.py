import os
import re
import shutil
from pathlib import Path

STEAM_ROOT = Path("/var/home/armada/.local/share/Steam")
STEAM_APPS_DIR = STEAM_ROOT / "steamapps"
CONFIG_VDF = STEAM_ROOT / "config/config.vdf"


def _read_cstring(data, offset):
    end = data.index(b"\0", offset)
    return data[offset:end].decode("utf-8", errors="replace"), end + 1


def _read_binary_vdf_object(data, offset=0):
    values = {}
    while offset < len(data):
        value_type = data[offset]
        offset += 1
        if value_type == 8:
            return values, offset
        key, offset = _read_cstring(data, offset)
        if value_type == 0:
            value, offset = _read_binary_vdf_object(data, offset)
        elif value_type == 1:
            value, offset = _read_cstring(data, offset)
        elif value_type == 2:
            if offset + 4 > len(data):
                raise ValueError("truncated binary VDF integer")
            value = int.from_bytes(data[offset:offset + 4], "little")
            offset += 4
        else:
            raise ValueError(f"unsupported binary VDF type {value_type}")
        values[key] = value
    return values, offset


def _shortcut_games():
    games = []
    for shortcuts_file in sorted((STEAM_ROOT / "userdata").glob("*/config/shortcuts.vdf")):
        try:
            root, _ = _read_binary_vdf_object(shortcuts_file.read_bytes())
        except (OSError, ValueError):
            continue
        shortcuts = root.get("shortcuts", {})
        if not isinstance(shortcuts, dict):
            continue
        for raw in shortcuts.values():
            if not isinstance(raw, dict):
                continue
            shortcut = {k.lower(): v for k, v in raw.items()}
            appid = shortcut.get("appid")
            name = shortcut.get("appname")
            if isinstance(appid, int) and appid and isinstance(name, str) and name:
                games.append({"appid": str(appid), "name": name, "nonSteam": True})
    return games


def compat_mappings():
    # Steam reports an unresolvable tool as unset, so this is the only record of those pins.
    # A read failure must reach the caller: an empty result reads as "nothing is pinned".
    lines = CONFIG_VDF.read_text(encoding="utf-8", errors="replace").splitlines()
    mappings = {}
    stack = []
    pending = None
    for line in lines:
        text = line.strip()
        if text == "{":
            stack.append(pending)
            pending = None
            continue
        if text == "}":
            if stack:
                stack.pop()
            continue
        parts = text.split('"')
        if len(parts) >= 5:
            appid = stack[-1] if stack else None
            # "0" is the wildcard mapping, not a game.
            if (parts[1] == "name" and parts[3] and len(stack) >= 2
                    and stack[-2] == "CompatToolMapping"
                    and appid and appid.isdigit() and appid != "0"):
                mappings[appid] = parts[3]
        elif len(parts) >= 3:
            pending = parts[1]
    return mappings


def compat_mapped_appids(tool_name):
    if not tool_name:
        return []
    return [appid for appid, tool in compat_mappings().items() if tool == tool_name]


def steamapps_dirs():
    dirs = {STEAM_APPS_DIR}
    for library_file in (STEAM_APPS_DIR / "libraryfolders.vdf", STEAM_ROOT / "config/libraryfolders.vdf"):
        try:
            lines = library_file.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for line in lines:
            parts = line.strip().split('"')
            if len(parts) >= 4 and parts[1] == "path":
                dirs.add(Path(parts[3]) / "steamapps")
    return sorted(dirs)


def installed_games():
    games = []
    seen = set()
    for steamapps_dir in steamapps_dirs():
        for manifest in sorted(steamapps_dir.glob("appmanifest_*.acf")):
            values = {}
            try:
                lines = manifest.read_text(encoding="utf-8", errors="replace").splitlines()
            except OSError:
                continue
            for line in lines:
                parts = line.strip().split('"')
                if len(parts) >= 4 and parts[1] in ("appid", "name"):
                    values[parts[1]] = parts[3]
            appid = values.get("appid")
            name = values.get("name")
            if appid and name and appid not in seen:
                games.append({"appid": str(appid), "name": name})
                seen.add(appid)
    for game in _shortcut_games():
        if game["appid"] not in seen:
            games.append(game)
            seen.add(game["appid"])
    return sorted(games, key=lambda game: game["name"].casefold())


FEX_CACHE = "fex-emu"
PREFIX_FEX_CACHE = ("pfx", "drive_c", "users", "steamuser", "AppData", "Local", FEX_CACHE)
VKD3D_CACHE_FILES = {"vkd3d-proton.cache", "vkd3d-proton.cache.write"}
VKD3D_CACHE_DEPTH = 3


def _appid(appid):
    appid = str(appid)
    if not re.fullmatch(r"[1-9][0-9]*", appid):
        raise ValueError(f"invalid appid {appid!r}")
    return appid


def _plain_dir(path, *parts):
    # Deletes run as root inside user-writable libraries, so no symlink is followed below the appid.
    for part in parts:
        path = path / part
        if path.is_symlink() or not path.is_dir():
            return None
    return path


def _install_dir(steamapps_dir, appid):
    try:
        lines = (steamapps_dir / f"appmanifest_{appid}.acf").read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None
    for line in lines:
        parts = line.strip().split('"')
        if len(parts) >= 4 and parts[1] == "installdir" and parts[3] not in ("", ".", "..") and "/" not in parts[3]:
            return _plain_dir(steamapps_dir / "common", parts[3])
    return None


def _prefix_dirs(appid):
    for steamapps_dir in steamapps_dirs():
        prefix = _plain_dir(steamapps_dir / "compatdata", appid)
        if prefix:
            yield prefix


def _shader_caches(appid):
    for steamapps_dir in steamapps_dirs():
        cache = _plain_dir(steamapps_dir / "shadercache", appid)
        if cache:
            yield from (entry for entry in cache.iterdir() if entry.name != FEX_CACHE)
        install = _install_dir(steamapps_dir, appid)
        if install:
            # vkd3d-proton writes its pipeline cache to the working directory unless VKD3D_SHADER_CACHE_PATH is set.
            for root, dirs, files in os.walk(install):
                if len(Path(root).relative_to(install).parts) >= VKD3D_CACHE_DEPTH:
                    dirs.clear()
                for name in VKD3D_CACHE_FILES.intersection(files):
                    path = Path(root) / name
                    if not path.is_symlink() and path.is_file():
                        yield path


def _fex_caches(appid):
    for steamapps_dir in steamapps_dirs():
        cache = _plain_dir(steamapps_dir / "shadercache", appid, FEX_CACHE)
        if cache:
            yield cache
    for prefix in _prefix_dirs(appid):
        # FEX caches here when Steam does not pass STEAM_COMPAT_SHADER_PATH.
        cache = _plain_dir(prefix, *PREFIX_FEX_CACHE)
        if cache:
            yield cache


def _game_busy(appid):
    pattern = re.compile(rb"(?:compatdata|shadercache)/" + appid.encode() + rb"(?![0-9])")
    for proc in Path("/proc").iterdir():
        if not proc.name.isdigit():
            continue
        for name in ("environ", "cmdline"):
            try:
                if pattern.search((proc / name).read_bytes()):
                    return True
            except OSError:
                pass
    return False


def _size(paths):
    # Keyed by inode, since one library can be listed under several paths.
    sizes = {}
    for path in paths:
        files = [path] if path.is_symlink() or not path.is_dir() else (
            Path(root) / name for root, _, names in os.walk(path) for name in names)
        for file in files:
            try:
                stat = file.lstat()
            except OSError:
                continue
            sizes[stat.st_dev, stat.st_ino] = stat.st_size
    return sum(sizes.values())


def game_maintenance(appid):
    appid = _appid(appid)
    return {
        "shaderCache": _size(_shader_caches(appid)),
        "fexCache": _size(_fex_caches(appid)),
        "prefix": _size(_prefix_dirs(appid)),
        "busy": _game_busy(appid),
    }


def _delete(appid, find_paths):
    appid = _appid(appid)
    if not _game_busy(appid):
        # Generators recheck each path right before deleting, so a library listed twice is skipped.
        for path in find_paths(appid):
            if path.is_symlink() or not path.is_dir():
                path.unlink(missing_ok=True)
            else:
                shutil.rmtree(path)
    return game_maintenance(appid)


def clear_shader_cache(appid):
    return _delete(appid, _shader_caches)


def clear_fex_cache(appid):
    return _delete(appid, _fex_caches)


def delete_game_prefix(appid):
    return _delete(appid, _prefix_dirs)
