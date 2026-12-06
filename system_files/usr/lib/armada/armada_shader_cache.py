"""Deleting the shader caches the driver built."""
import pathlib
import shutil

import armada_game_tweaks
import armada_shader_policy
import armada_shader_session
import armada_shader_state
import armada_steam_library

# Steam's downloaded and recorded pipelines are inputs, not caches the driver built;
# fex-emu holds FEX's translated game code, not shaders.
KEEP_IN_SHADERCACHE = ("fozpipelinesv6", "fozmediav1", "fex-emu")


def _size(path):
    if path.is_symlink() or not path.is_dir():
        try:
            return path.lstat().st_size
        except OSError:
            return 0
    return sum(_size(child) for child in path.iterdir())


def _remove(path):
    freed = _size(path)
    if path.is_symlink() or not path.is_dir():
        path.unlink(missing_ok=True)
    else:
        shutil.rmtree(path, ignore_errors=True)
    return freed


def _targets(home, appid):
    """What erasing the caches of one game, or of all games, removes."""
    libraries = armada_steam_library.libraries(armada_steam_library.steam_root(home))
    scskiller = home / ".local/share/SCSKiller/games"
    if appid is None:
        # Only the games Armada compiles for; other games' caches are left to Steam.
        tweaks = armada_game_tweaks.load()
        names = {name for name in armada_steam_library.installed(libraries)
                 if armada_shader_policy.enabled_settings(tweaks, name) is not None}
        names |= {child.name for child in armada_shader_state.root(home).glob("[0-9]*")
                  if child.name.isdigit()}
        names |= {child.name.removeprefix("steam_") for child in scskiller.glob("steam_*")}
        appids = sorted(name for name in names if name.isdigit())
    else:
        appids = [str(appid)] if str(appid).isdigit() else []
    found = []
    for appid in appids:
        steam_dirs = armada_steam_library.cache_dirs(libraries, appid)
        for directory in armada_shader_policy.cache_dirs(home, libraries, appid):
            if directory.is_dir() and not directory.is_symlink():
                # a cache folder the user chose may hold more than shaders
                own = directory in steam_dirs
                for child in directory.iterdir():
                    if (child.name not in KEEP_IN_SHADERCACHE if own
                            else child.name.startswith(armada_steam_library.CACHE_PREFIX)):
                        found.append(child)
        record = scskiller / f"steam_{appid}"
        if record.exists() or record.is_symlink():
            found.append(record)
    return appids, found


def size(home, appid=None):
    """The bytes erase would free."""
    return sum(_size(path) for path in _targets(pathlib.Path(home), appid)[1])


def erase(home, appid=None):
    """Deletes the shader caches of one game, or of all games, so the next launch
    builds them again. Returns the bytes freed, or None while a game runs."""
    if armada_shader_session.game_running():
        return None
    home = pathlib.Path(home)
    appids, found = _targets(home, appid)
    freed = sum(_remove(path) for path in found)
    for appid in appids:
        armada_shader_state.forget(home, appid)
    return freed
