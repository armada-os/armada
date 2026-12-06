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


def _steam_inputs(libraries, appid):
    """Valve's pipeline downloads, whether this machine recorded any pipelines, and the
    Proton that last ran the prefix. How much it recorded is left out: the game already
    built that into its cache. Only the first recording matters, for a game that could
    not compile without one."""
    found = []
    for library in libraries:
        apps = library / "steamapps"
        archives = apps / "shadercache" / str(appid) / "fozpipelinesv6"
        for path in sorted(archives.rglob("steam_pipeline_cache.foz")):
            found.append([str(path), _identity(path)])
        found.append(any(archives.glob(armada_shader_record.RECORDED_GLOB)))
        found.append(_text(apps / "compatdata" / str(appid) / "config_info"))
    return found


def signature(settings, appid, libraries, home):
    """Changes when the shaders a game builds, or what plans and builds them, change.
    The OS version is left out on purpose: the driver's content is what Mesa keys its
    cache on, so an update that leaves the driver alone needs no recompile."""
    driver = settings.get("turnipDriver")
    env = settings.get("env") if isinstance(settings.get("env"), dict) else {}
    parts = [driver, _digest(_driver_library(driver, home)), _compiler_identity(), sorted(env.items()),
             settings.get("thunks"), armada_steam_library.buildid(libraries, appid),
             _steam_inputs(libraries, appid)]
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()


def is_current(home, appid, inputs, libraries):
    """False when the inputs changed, or when a compile left a cache that is gone since."""
    stamp = armada_shader_state.read_stamp(home, appid)
    if not stamp or stamp[0] != inputs:
        return False
    if stamp[1] == armada_shader_state.COMPILED:
        return armada_steam_library.has_driver_cache(libraries, appid)
    return True


def games(tweaks, home):
    """(appid, settings, libraries) of every installed game that precompiles shaders."""
    libraries = armada_steam_library.libraries(armada_steam_library.steam_root(home))
    for appid in armada_steam_library.installed(libraries):
        settings = enabled_settings(tweaks, appid)
        if settings is not None:
            yield appid, settings, libraries


def stale(tweaks, home, skip=None):
    """(appid, inputs) of the games that need a compile; skip maps appid to inputs not to retry."""
    for appid, settings, libraries in games(tweaks, home):
        inputs = signature(settings, appid, libraries, home)
        if not is_current(home, appid, inputs, libraries) and (skip or {}).get(appid) != inputs:
            yield appid, inputs
