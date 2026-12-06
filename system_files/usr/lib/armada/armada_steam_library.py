"""Where Steam keeps games and their shader caches."""
import os
import pathlib

# Steam lists these as apps, but they are tools, not games.
TOOL_INSTALL_DIRS = ("SteamLinuxRuntime", "Proton", "Steamworks Shared")
CACHE_PREFIX = "mesa_shader_cache"
STEAMWORKS_REDIST = "228980"


def steam_root(home):
    return pathlib.Path(os.environ.get("STEAM_ROOT") or os.path.join(home, ".local/share/Steam"))


def libraries(root):
    found = [pathlib.Path(root)]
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


def _manifest_value(library, appid, key):
    """None without a manifest, else the value of the key or an empty string."""
    try:
        text = (library / "steamapps" / f"appmanifest_{appid}.acf").read_text(
            encoding="utf-8", errors="replace")
    except OSError:
        return None
    for line in text.splitlines():
        fields = line.split('"')
        if len(fields) >= 4 and fields[1] == key:
            return fields[3]
    return ""


def buildid(libraries, appid):
    for library in libraries:
        value = _manifest_value(library, appid, "buildid")
        if value is not None:
            return value
    return None


def installed(libraries):
    """App ids of the installed games, without Proton, runtimes and redistributables."""
    found = set()
    for library in libraries:
        for manifest in (library / "steamapps").glob("appmanifest_*.acf"):
            appid = manifest.stem.split("_", 1)[1]
            folder = _manifest_value(library, appid, "installdir") or ""
            if appid.isdigit() and not folder.startswith(TOOL_INSTALL_DIRS) and appid != STEAMWORKS_REDIST:
                found.add(appid)
    return sorted(found)


def is_installed(libraries, appid):
    """False for a non-Steam shortcut, which has no manifest."""
    return buildid(libraries, appid) is not None


def cache_dirs(libraries, appid):
    return [library / "steamapps/shadercache" / str(appid) for library in libraries]


def has_driver_cache(libraries, appid):
    """True once a driver cache with something in it exists for the game."""
    for directory in cache_dirs(libraries, appid):
        try:
            for child in directory.iterdir():
                if child.name.startswith(CACHE_PREFIX) and child.is_dir() and any(child.iterdir()):
                    return True
        except OSError:
            continue
    return False
