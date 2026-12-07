"""The game launch's part in shader precompilation: it asks armada-shaderd to compile
before the game starts, and carries on without a compile whenever that does not work.
It also has Steam's Fossilize layer record the game's pipelines when Steam does not, so
games whose shaders cannot be read from their files have data for later compiles."""
import signal
import socket
import time

import armada_shader_compiler as compiler
import armada_shader_config as config
import armada_shader_log
import armada_shaderd_protocol as protocol
import armada_steam_library as library

log = armada_shader_log.logger("armada-game-launch")
POLL_SECONDS = 0.2

LAYER_ENABLE = "ENABLE_VK_LAYER_VALVE_steam_fossilize_1"
DUMP_PATH = "STEAM_FOSSILIZE_DUMP_PATH"
FILTER_PATH = "FOSSILIZE_APPLICATION_INFO_FILTER_PATH"
FILTER_FILE = "fossilize_engine_filters.json"


def set_cache_dir(appid, env, home):
    """With Shader Pre-Caching off Steam gives the game no Mesa cache of its own; it gets
    the one Steam would give it."""
    if env.get("MESA_SHADER_CACHE_DIR"):
        return
    cache = library.game_shader_dir(appid, env, home)
    cache.mkdir(parents=True, exist_ok=True)
    env["MESA_SHADER_CACHE_DIR"] = str(cache)
    env["MESA_DISK_CACHE_SINGLE_FILE"] = "1"


def steam_game(settings, appid, home):
    """Precompile is on and the game is Steam's own, not a non-Steam shortcut."""
    return (settings.get(config.SETTING) is True and bool(appid)
            and library.is_installed(library.libraries(library.steam_root(home)), appid))


def record(appid, env, home):
    """Sets the layer's variables unless Steam already records. Returns whether it did."""
    filters = library.steam_root(home) / FILTER_FILE
    # Without Steam's engine filter the layer writes outside the bucket folders SCSKiller reads.
    if env.get(DUMP_PATH) or not filters.is_file():
        return False
    archives = library.game_shader_dir(appid, env, home) / "fozpipelinesv6"
    archives.mkdir(parents=True, exist_ok=True)
    env[LAYER_ENABLE] = "1"
    env[DUMP_PATH] = str(archives / library.RECORDED_NAME)
    env.setdefault(FILTER_PATH, str(filters))
    return True


def _compile(appid, env, cache, deadline):
    """Streams a compile. Returns its final "done" event, or None when the daemon cannot
    be reached, goes silent or hangs up first, or past the deadline, when closing the
    connection stops the compile."""
    try:
        channel = protocol.connect()
    except OSError:
        return None
    heard = time.monotonic()
    try:
        channel.send({"op": "compile", "appid": str(appid), "mode": "launch", "env": env, "cache": cache})
        while time.monotonic() <= deadline:
            try:
                message = channel.receive(POLL_SECONDS)
            except socket.timeout:
                if time.monotonic() - heard > protocol.SILENCE_SECONDS:
                    return None
                continue
            if message is None or message.get("event") == "done":
                return message
            heard = time.monotonic()
        return None
    except (OSError, ValueError):
        return None
    finally:
        channel.close()


def _end_launch(*_):
    raise SystemExit(0)


def precompile(appid, env, home):
    """Never blocks a launch on a failure. Exits only if the launch itself is stopped."""
    set_cache_dir(appid, env, home)
    cache = env.get("MESA_SHADER_CACHE_DIR")
    # Stopping the launch ends this process; the closed connection stops the compile.
    handlers = {number: signal.signal(number, _end_launch)
                for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP)}
    deadline = time.monotonic() + config.launch_wait_seconds()
    log(f"app {appid}: waiting for the shader compile")
    try:
        done = _compile(appid, compiler.compile_environment(env), cache, deadline)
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


def prepare(settings, appid, env, home):
    """Compiles before the launch, then has the play record pipelines."""
    if steam_game(settings, appid, home):
        precompile(appid, env, home)
        record(appid, env, home)
