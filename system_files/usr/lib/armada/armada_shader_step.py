import hashlib
import json
import pathlib
import time

import armada_game_tweaks


SETTING = "precompileShaders"
OS_RELEASE = pathlib.Path("/usr/lib/os-release")
SYSTEM_TURNIP = pathlib.Path("/usr/lib64/libvulkan_freedreno.so")
USER_TURNIP_PREFIX = "user:"
DRIVER_ENV = ("VK_DRIVER_FILES", "VK_ICD_FILENAMES")
SHARED_RECHECK_SECONDS = 7 * 86400


def enabled_settings(tweaks, appid):
    settings = armada_game_tweaks.merged_settings(tweaks, appid)
    return settings if settings.get(SETTING) is True else None


def stamp_path(home, appid):
    return pathlib.Path(home) / ".local/share/armada/shader-step" / str(appid)


def _identity(path):
    try:
        status = path.stat()
    except OSError:
        return None
    return [status.st_size, int(status.st_mtime)]


def _text(path):
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _steam_inputs(libraries, appid):
    """Valve's pipeline downloads, and the Proton that last ran the prefix."""
    found = []
    for library in libraries:
        apps = library / "steamapps"
        archives = apps / "shadercache" / str(appid) / "fozpipelinesv6"
        for path in sorted(archives.rglob("steam_pipeline_cache.foz")):
            found.append([str(path), _identity(path)])
        found.append(_text(apps / "compatdata" / str(appid) / "config_info"))
    return found


def signature(settings, appid, libraries, home):
    """Changes when a game is due for another look by the compiler."""
    driver = settings.get("turnipDriver")
    library = SYSTEM_TURNIP
    if isinstance(driver, str) and driver.startswith(USER_TURNIP_PREFIX):
        name = driver[len(USER_TURNIP_PREFIX):]
        library = pathlib.Path(home) / ".local/share/armada/turnip" / name / SYSTEM_TURNIP.name
    env = settings.get("env") if isinstance(settings.get("env"), dict) else {}
    # Newly shared recordings cannot be seen from here, so every game is rechecked periodically.
    period = int(time.time() // SHARED_RECHECK_SECONDS)
    parts = [_text(OS_RELEASE), driver, _identity(library), [env.get(key) for key in DRIVER_ENV],
             buildid(libraries, appid), _steam_inputs(libraries, appid), period]
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def buildid(libraries, appid):
    for library in libraries:
        try:
            text = (library / "steamapps" / f"appmanifest_{appid}.acf").read_text(
                encoding="utf-8", errors="replace")
        except OSError:
            continue
        for line in text.splitlines():
            fields = line.split('"')
            if len(fields) >= 4 and fields[1] == "buildid":
                return fields[3]
        return ""
    return None


def libraries(steam_root):
    found = [pathlib.Path(steam_root)]
    try:
        text = (found[0] / "steamapps/libraryfolders.vdf").read_text(
            encoding="utf-8", errors="replace")
    except OSError:
        return found
    for line in text.splitlines():
        fields = line.split('"')
        if len(fields) >= 4 and fields[1] == "path":
            library = pathlib.Path(fields[3])
            if library not in found:
                found.append(library)
    return found


def read_stamp(home, appid):
    try:
        return stamp_path(home, appid).read_text(encoding="ascii").strip()
    except (OSError, ValueError):
        return None


def write_stamp(home, appid, value):
    path = stamp_path(home, appid)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value + "\n", encoding="ascii")
