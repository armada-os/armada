import hashlib
import json
import pathlib

import armada_game_tweaks


SETTING = "precompileShaders"
OS_RELEASE = pathlib.Path("/usr/lib/os-release")
SYSTEM_TURNIP = pathlib.Path("/usr/lib64/libvulkan_freedreno.so")
USER_TURNIP_PREFIX = "user:"
DRIVER_ENV = ("VK_DRIVER_FILES", "VK_ICD_FILENAMES")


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


def signature(settings, buildid, home):
    """Changes when a compile for the game would no longer match what it runs on."""
    driver = settings.get("turnipDriver")
    library = SYSTEM_TURNIP
    if isinstance(driver, str) and driver.startswith(USER_TURNIP_PREFIX):
        name = driver[len(USER_TURNIP_PREFIX):]
        library = pathlib.Path(home) / ".local/share/armada/turnip" / name / SYSTEM_TURNIP.name
    env = settings.get("env") if isinstance(settings.get("env"), dict) else {}
    try:
        release = OS_RELEASE.read_text(encoding="utf-8", errors="replace")
    except OSError:
        release = ""
    parts = [release, driver, _identity(library), [env.get(key) for key in DRIVER_ENV], buildid]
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
