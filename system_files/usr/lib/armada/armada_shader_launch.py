"""The game launch's part in shader precompilation: it asks armada-shaderd to compile
before the game starts, and carries on without a compile whenever that does not work."""
import signal
import time

import armada_shader_client as client
import armada_shader_compiler as compiler
import armada_shader_config as config
import armada_shader_log
import armada_shader_record
import armada_steam_library as library

log = armada_shader_log.logger("armada-game-launch")


def set_cache_dir(appid, env, home):
    """With Shader Pre-Caching off Steam gives the game no Mesa cache of its own."""
    if env.get("MESA_SHADER_CACHE_DIR") or not env.get("STEAM_COMPAT_SHADER_PATH"):
        return
    cache = library.steam_root(home) / "steamapps/shadercache" / appid
    cache.mkdir(parents=True, exist_ok=True)
    env["MESA_SHADER_CACHE_DIR"] = str(cache)
    env["MESA_DISK_CACHE_SINGLE_FILE"] = "1"


def _steam_game(settings, appid, home):
    """Precompile is on and the game is Steam's own, not a non-Steam shortcut."""
    return (settings.get(config.SETTING) is True and bool(appid)
            and library.is_installed(library.libraries(library.steam_root(home)), appid))


def record(settings, appid, env, home):
    """Has the game's pipelines recorded for later compiles, with Pre-Caching on or off."""
    if _steam_game(settings, appid, home):
        armada_shader_record.enable(appid, env, home)


def _end_launch(*_):
    raise SystemExit(0)


def precompile(settings, appid, env, home):
    """Never blocks a launch on a failure. Exits only if the launch itself is stopped."""
    if not _steam_game(settings, appid, home):
        return
    set_cache_dir(appid, env, home)
    cache = env.get("MESA_SHADER_CACHE_DIR")
    if not cache:
        return
    # Stopping the launch ends this process; the closed connection stops the compile.
    handlers = {number: signal.signal(number, _end_launch)
                for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP)}
    deadline = time.monotonic() + config.launch_wait_seconds()
    log(f"app {appid}: waiting for the shader compile")
    try:
        done = client.compile(appid, "launch", compiler.compile_environment(env), cache,
                              on_event=lambda event: None,
                              should_abort=lambda: time.monotonic() > deadline)
    finally:
        for number, handler in handlers.items():
            signal.signal(number, handler)
    if done is None and time.monotonic() > deadline:
        log(f"app {appid}: compile took over {int(config.launch_wait_seconds())} s, launching without it")
    elif done is None:
        log(f"app {appid}: the shader service did not answer, launching without a compile")
    elif done["outcome"] == "stopped":
        log(f"app {appid}: launch stopped during the compile")
        raise SystemExit(0)
    else:
        log(f"app {appid}: shader compile ended ({done['outcome']})")
