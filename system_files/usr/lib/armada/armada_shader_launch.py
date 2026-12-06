"""Compiles at game launch what Steam's shader step did not: pre-caching off, a step
Steam never ran, or a driver changed since."""
import os
import signal
import sys
import syslog
import time

import armada_perf
import armada_shader_step


# Steam gives its own shader step none of these.
GAME_ONLY_PREFIXES = ("LD_", "FOSSILIZE_", "STEAM_COMPAT_", "ENABLE_VK_LAYER_VALVE_",
                      "DXVK_", "VKD3D_", "PROTON_", "WINE")
GAME_ONLY = ("SteamAppId", "SteamGameId", "SteamOverlayGameId", "FEX_APP_CONFIG")


def log(message):
    syslog.syslog(f"armada-game-launch: {message}")
    try:
        print(f"armada-game-launch: {message}", file=sys.stderr, flush=True)
    except OSError:
        pass


def set_cache_dir(appid, env, home):
    """With Shader Pre-Caching off Steam gives the game no Mesa cache of its own."""
    if env.get("MESA_SHADER_CACHE_DIR") or not env.get("STEAM_COMPAT_SHADER_PATH"):
        return
    cache = armada_shader_step.steam_root(home) / "steamapps/shadercache" / appid
    cache.mkdir(parents=True, exist_ok=True)
    env["MESA_SHADER_CACHE_DIR"] = str(cache)
    env["MESA_DISK_CACHE_SINGLE_FILE"] = "1"


def compile_environment(env):
    return {key: value for key, value in env.items()
            if key not in GAME_ONLY and not key.startswith(GAME_ONLY_PREFIXES)}


def precompile(settings, appid, env, home):
    """Never blocks a launch on a failure. Exits only if the launch itself is stopped."""
    if settings.get(armada_shader_step.SETTING) is not True or not appid:
        return
    if not os.access(armada_shader_step.SCSKILLER, os.X_OK):
        return
    set_cache_dir(appid, env, home)
    cache = env.get("MESA_SHADER_CACHE_DIR")
    if not cache:
        return
    libraries = armada_shader_step.libraries(armada_shader_step.steam_root(home))
    signature = armada_shader_step.signature(settings, appid, libraries, home)
    if armada_shader_step.read_stamp(home, appid) == signature:
        return
    if armada_shader_step.take_attempt(home, appid, signature):
        log(f"app {appid}: the last compile did not finish, launching without one")
        return
    full = armada_shader_step.full_path((cache, home))
    if full:
        log(f"app {appid}: not enough free space on {full}")
        return
    lock = armada_shader_step.lock(home, appid)
    if lock is None and armada_shader_step.stop_background(home, appid):
        log(f"app {appid}: waiting for the background compile to give way")
        deadline = time.monotonic() + armada_shader_step.STOP_TIMEOUT + 5
        while lock is None and time.monotonic() < deadline:
            time.sleep(0.5)
            lock = armada_shader_step.lock(home, appid)
    if lock is None:
        log(f"app {appid}: already compiling")
        return
    try:
        # a restrictive gamescope mask would leak into the compile
        os.sched_setaffinity(0, armada_perf.online_cpus())
    except OSError:
        pass
    with lock:
        _compile(appid, signature, env, home, (cache, home))


def _compile(appid, signature, env, home, paths):
    stopping, skipping = [], []
    handlers = {number: signal.signal(number, lambda *_: stopping.append(True))
                for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP)}
    handlers[signal.SIGUSR1] = signal.signal(signal.SIGUSR1, lambda *_: skipping.append(True))
    state = armada_shader_step.state_dir(home)
    try:
        armada_shader_step.write_status(home, appid, "checking")
        with open(state / f"{appid}.log", "w", encoding="utf-8") as logfile:
            compiler = armada_shader_step.Compiler(appid, logfile, compile_environment(env))
            compiling, shown, checked = False, False, time.monotonic()
            while (code := compiler.exited()) is None and not stopping and not skipping:
                if compiler.verdict == "compile" and not compiling:
                    compiling = True
                    log(f"app {appid}: compiling before launch")
                    armada_shader_step.begin_attempt(home, appid, signature)
                if compiling and compiler.counts != shown:
                    shown = compiler.counts
                    armada_shader_step.write_status(home, appid, "compiling", *(shown or (0, 0)))
                if time.monotonic() - checked >= armada_shader_step.SPACE_CHECK_SECONDS:
                    checked = time.monotonic()
                    if full := armada_shader_step.full_path(paths, armada_shader_step.ABORT_FREE_BYTES):
                        log(f"app {appid}: out of space on {full}, compile stopped")
                        compiler.stop()
                        armada_shader_step.take_attempt(home, appid, signature)
                        return
                time.sleep(0.2)
            if stopping or skipping:
                # Stopped, a launch goes no further; skipped, it starts. Either way the
                # next launch compiles again.
                log(f"app {appid}: {'launch stopped' if stopping else 'skipped'} during the compile")
                if not compiler.stop():
                    log(f"app {appid}: compile is still finishing")
                armada_shader_step.take_attempt(home, appid, signature)
                if stopping:
                    raise SystemExit(0)
                return
        if code in (armada_shader_step.COMPILED, armada_shader_step.CURRENT,
                    armada_shader_step.CANNOT):
            armada_shader_step.write_stamp(home, appid, signature)
        if code not in (armada_shader_step.COMPILED, armada_shader_step.CURRENT):
            log(f"app {appid}: not compiled ({code}), see {state / f'{appid}.log'}")
    finally:
        armada_shader_step.clear_status(home, appid)
        for number, handler in handlers.items():
            signal.signal(number, handler)
