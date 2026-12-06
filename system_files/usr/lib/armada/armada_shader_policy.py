"""Which games are due for a shader compile, and why."""
import hashlib
import json
import pathlib

import armada_game_tweaks
import armada_shader_config
import armada_shader_record
import armada_shader_state
import armada_steam_library
import armada_turnip

SYSTEM_TURNIP = pathlib.Path("/usr/lib64/libvulkan_freedreno.so")


def enabled_settings(tweaks, appid):
    settings = armada_game_tweaks.merged_settings(tweaks, appid)
    return settings if settings.get(armada_shader_config.SETTING) is True else None


_digests = {}


def _digest(path):
    # Deployed files all carry the same mtime, so only the content tells drivers apart.
    try:
        status = path.stat()
    except OSError:
        return None
    key = (str(path), status.st_size, status.st_mtime_ns, status.st_ino)
    if key not in _digests:
        digest = hashlib.sha256()
        try:
            with path.open("rb") as f:
                while block := f.read(1 << 20):
                    digest.update(block)
        except OSError:
            return None
        _digests[key] = digest.hexdigest()
    return _digests[key]


def _compiler_identity():
    """SCSKiller's planning code: a new build may plan pipelines the last one did not."""
    executable = pathlib.Path(armada_shader_config.scskiller())
    core = executable.parent / "SCSKiller.Core.dll"
    return _digest(core if core.exists() else executable)


def _driver_library(driver, home):
    if isinstance(driver, str):
        if driver.startswith(armada_turnip.USER_PREFIX):
            name = driver[len(armada_turnip.USER_PREFIX):]
            return armada_turnip.user_dir(home) / name / armada_turnip.LIBRARY
        if driver not in ("", armada_turnip.DEFAULT_DRIVER) and armada_turnip.system_manifests(driver):
            return armada_turnip.SYSTEM_DIR / driver / "aarch64" / armada_turnip.LIBRARY
    return SYSTEM_TURNIP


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


TRANSLATORS = ("dxvk", "vkd3d-proton")


def _translators(prefix):
    """DXVK and vkd3d-proton of the Proton that last ran the prefix: they turn the game's
    shaders into the ones the driver compiles. The rest of a Proton update changes no
    shader. Without them in reach, the Proton build named in config_info."""
    lines = _text(prefix / "config_info").splitlines()
    lib = pathlib.Path(lines[2]) if len(lines) > 2 and lines[2].startswith("/") else None
    files = sorted(path for name in TRANSLATORS for path in (lib / "wine" / name).rglob("*.dll")) if lib else []
    if files:
        return [[str(path.relative_to(lib)), _digest(path)] for path in files]
    return lines[:1]


def _steam_inputs(libraries, appid, downloads=True):
    """Valve's pipeline downloads, whether this machine recorded any pipelines, and the
    translators of the prefix's Proton. How much it recorded is left out: the game already
    built that into its cache. Only the first recording matters, for a game that could
    not compile without one."""
    found = []
    for library in libraries:
        apps = library / "steamapps"
        archives = apps / "shadercache" / str(appid) / "fozpipelinesv6"
        if downloads:
            for path in sorted(archives.rglob("steam_pipeline_cache.foz")):
                found.append([str(path), _identity(path)])
        found.append(any(archives.glob(armada_shader_record.RECORDED_GLOB)))
        found.append(_translators(apps / "compatdata" / str(appid)))
    return found


def signature(settings, appid, libraries, home, downloads=True):
    """Changes when the shaders a game builds, or what plans and builds them, change.
    The OS version is left out on purpose: the driver's content is what Mesa keys its
    cache on, so an update that leaves the driver alone needs no recompile.
    downloads=False leaves out Valve's pipeline downloads."""
    driver = settings.get("turnipDriver")
    env = settings.get("env") if isinstance(settings.get("env"), dict) else {}
    parts = [driver, _digest(_driver_library(driver, home)), _compiler_identity(), sorted(env.items()),
             settings.get("thunks"), armada_steam_library.buildid(libraries, appid),
             _steam_inputs(libraries, appid, downloads)]
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()


def inputs(tweaks, settings, appid, libraries, home):
    """(inputs, launch): what the game's compile is for, and the part of it a launch waits
    for. A newer Valve download only adds pipelines the game also builds while it plays,
    so with idle compiles on it is left to them."""
    full = signature(settings, appid, libraries, home)
    background = (tweaks.get("global") or {}).get(armada_shader_config.BACKGROUND_SETTING) is True
    return full, signature(settings, appid, libraries, home, downloads=False) if background else full


def cache_dirs(home, libraries, appid):
    """Where the game's Mesa cache may be: the folder its last launch used, then each
    library's shadercache."""
    remembered = armada_shader_state.read_cache(home, appid)
    first = [pathlib.Path(remembered)] if remembered else []
    return first + [d for d in armada_steam_library.cache_dirs(libraries, appid) if d not in first]


def game_cache(home, appid):
    """The Mesa cache folder the game reads: the one its last launch used, else the one
    Steam would give it."""
    remembered = armada_shader_state.read_cache(home, appid)
    return pathlib.Path(remembered) if remembered else armada_steam_library.game_shader_dir(appid, {}, home)


def is_current(home, appid, inputs, cache, launch=None):
    """False when the inputs changed, or when a compile left a cache in the game's folder
    that is gone since. With launch, only the part of the inputs a launch waits for counts."""
    stamp = armada_shader_state.read_stamp(home, appid)
    if not stamp or (stamp.launch != launch if launch else stamp.inputs != inputs):
        return False
    if stamp.outcome == armada_shader_state.COMPILED:
        return armada_steam_library.has_driver_cache([pathlib.Path(cache)])
    return True


def games(tweaks, home):
    """(appid, settings, libraries) of every installed game that precompiles shaders."""
    libraries = armada_steam_library.libraries(armada_steam_library.steam_root(home))
    for appid in armada_steam_library.installed(libraries):
        settings = enabled_settings(tweaks, appid)
        if settings is not None:
            yield appid, settings, libraries


def stale(tweaks, home, skip=None):
    """(appid, inputs, launch) of the games that need a compile; skip maps appid to inputs
    not to retry."""
    for appid, settings, libraries in games(tweaks, home):
        full, launch = inputs(tweaks, settings, appid, libraries, home)
        if not is_current(home, appid, full, game_cache(home, appid)) and (skip or {}).get(appid) != full:
            yield appid, full, launch
