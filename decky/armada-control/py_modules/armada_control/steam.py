import os
import socket
import sys
import time
from pathlib import Path

sys.path.insert(0, os.environ.get("ARMADA_GAME_TWEAKS_LIB", "/usr/lib/armada"))
import armada_shaderd_protocol

USER_HOME = Path("/var/home/armada")
STEAM_ROOT = USER_HOME / ".local/share/Steam"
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


def compat_mapped_appids(tool_name):
    # Steam reports an unresolvable tool as unset, so this is the only record of those pins.
    if not tool_name:
        return []
    # A read failure must reach the caller: an empty result reads as "nothing is pinned".
    lines = CONFIG_VDF.read_text(encoding="utf-8", errors="replace").splitlines()
    appids = []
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
            if (parts[1] == "name" and parts[3] == tool_name and len(stack) >= 2
                    and stack[-2] == "CompatToolMapping"
                    and appid and appid.isdigit() and appid != "0"):
                appids.append(appid)
        elif len(parts) >= 3:
            pending = parts[1]
    return appids


def _shaderd(message):
    """The reply of the user's armada-shaderd, or None if it cannot be reached."""
    return armada_shaderd_protocol.request(
        message, armada_shaderd_protocol.socket_path(USER_HOME.stat().st_uid))


def _progress(status):
    found = (status or {}).get("compiling")
    return {"appid": found["appid"], "done": found["done"], "total": found["total"]} if found else None


def shader_compile_progress():
    return _progress(_shaderd({"op": "status"}))


def watch_shader_compile(emit, stopped, retry_seconds=5):
    """Calls emit with the launch compile in progress, or None, each time it changes,
    until stopped() returns True."""
    path = armada_shaderd_protocol.socket_path(USER_HOME.stat().st_uid)
    while not stopped():
        try:
            channel = armada_shaderd_protocol.connect(path)
        except OSError:
            channel = None
        if channel:
            try:
                channel.send({"op": "watch"})
                while not stopped():
                    try:
                        message = channel.receive(1)
                    except socket.timeout:
                        continue
                    if message is None:
                        break
                    emit(_progress(message))
            except (OSError, ValueError):
                pass
            finally:
                channel.close()
            emit(None)
        deadline = time.monotonic() + retry_seconds
        while not stopped() and time.monotonic() < deadline:
            time.sleep(0.5)


def skip_shader_compile(appid):
    return bool((_shaderd({"op": "skip", "appid": str(appid)}) or {}).get("ok"))


def expect_shader_compile(appid):
    """True when the game's launch is about to compile; waits until that is known."""
    reply = armada_shaderd_protocol.request(
        {"op": "expect", "appid": str(appid)},
        armada_shaderd_protocol.socket_path(USER_HOME.stat().st_uid), timeout=60)
    return (reply or {}).get("compile") == "compiling"


def stop_shader_compile(appid):
    return bool((_shaderd({"op": "stop", "appid": str(appid)}) or {}).get("ok"))


def shader_caches_size(appid=None):
    """Bytes erasing would free, or None if the shader service cannot be reached."""
    message = {"op": "size"}
    if appid is not None:
        message["appid"] = str(appid)
    reply = _shaderd(message)
    return None if reply is None else reply.get("bytes")


def erase_shader_caches(appid=None):
    """{"freed": bytes, "reason": None}, or the reason nothing was erased: "running" while
    a game runs, "compiling" while a compile runs."""
    message = {"op": "erase"}
    if appid is not None:
        message["appid"] = str(appid)
    reply = _shaderd(message)
    if reply is None:
        raise RuntimeError("the shader service is not running")
    if reply.get("ok"):
        return {"freed": reply.get("freed", 0), "reason": None}
    return {"freed": 0, "reason": reply.get("reason") or "running"}


def installed_games():
    steamapps_dirs = {STEAM_APPS_DIR}
    for library_file in (STEAM_APPS_DIR / "libraryfolders.vdf", STEAM_ROOT / "config/libraryfolders.vdf"):
        try:
            lines = library_file.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for line in lines:
            parts = line.strip().split('"')
            if len(parts) >= 4 and parts[1] == "path":
                steamapps_dirs.add(Path(parts[3]) / "steamapps")
    games = []
    seen = set()
    for steamapps_dir in sorted(steamapps_dirs):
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
