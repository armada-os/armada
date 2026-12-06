"""Compiles at game launch what Steam's shader step did not: pre-caching off, a step
Steam never ran, or inputs changed since."""
import os
import signal
import time

import armada_perf
import armada_shader_compiler as compiler
import armada_shader_config as config
import armada_shader_log
import armada_shader_policy as policy
import armada_shader_state as state
import armada_steam_library as library

log = armada_shader_log.logger("armada-game-launch")
STOPPED, SKIPPED = "launch stopped", "skipped"


def set_cache_dir(appid, env, home):
    """With Shader Pre-Caching off Steam gives the game no Mesa cache of its own."""
    if env.get("MESA_SHADER_CACHE_DIR") or not env.get("STEAM_COMPAT_SHADER_PATH"):
        return
    cache = library.steam_root(home) / "steamapps/shadercache" / appid
    cache.mkdir(parents=True, exist_ok=True)
    env["MESA_SHADER_CACHE_DIR"] = str(cache)
    env["MESA_DISK_CACHE_SINGLE_FILE"] = "1"


def precompile(settings, appid, env, home):
    """Never blocks a launch on a failure. Exits only if the launch itself is stopped."""
    if settings.get(config.SETTING) is not True or not appid:
        return
    if not os.access(config.scskiller(), os.X_OK):
        return
    set_cache_dir(appid, env, home)
    cache = env.get("MESA_SHADER_CACHE_DIR")
    if not cache:
        return
    libraries = library.libraries(library.steam_root(home))
    inputs = policy.signature(settings, appid, libraries, home)
    if policy.is_current(home, appid, inputs, libraries):
        return
    if state.take_attempt(home, appid, inputs):
        log(f"app {appid}: the last compile did not finish, launching without one")
        return
    full = compiler.full_path((cache, home))
    if full:
        log(f"app {appid}: not enough free space on {full}")
        return
    lock = state.lock(home, appid)
    if lock is None and state.stop_background(home, appid):
        log(f"app {appid}: waiting for the background compile to give way")
        deadline = time.monotonic() + compiler.STOP_TIMEOUT + 5
        while lock is None and time.monotonic() < deadline:
            time.sleep(0.5)
            lock = state.lock(home, appid)
    if lock is None:
        log(f"app {appid}: already compiling")
        return
    # A restrictive gamescope mask would leak into the compile; the game keeps its own.
    previous = None
    try:
        previous = os.sched_getaffinity(0)
        os.sched_setaffinity(0, armada_perf.online_cpus())
    except OSError:
        pass
    try:
        with lock:
            _compile(appid, inputs, env, home, (cache, home), libraries)
    finally:
        if previous:
            try:
                os.sched_setaffinity(0, previous)
            except OSError:
                pass


def _compile(appid, inputs, env, home, paths, libraries):
    stopping, skipping = [], []
    handlers = {number: signal.signal(number, lambda *_: stopping.append(True))
                for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP)}
    handlers[signal.SIGUSR1] = signal.signal(signal.SIGUSR1, lambda *_: skipping.append(True))

    def start():
        log(f"app {appid}: compiling before launch")
        state.begin_attempt(home, appid, inputs)
        state.write_status(home, appid, "compiling")

    try:
        state.write_status(home, appid, "checking")
        logfile_path = state.state_dir(home) / f"{appid}.log"
        with open(logfile_path, "w", encoding="utf-8") as logfile:
            result = compiler.run(
                appid, logfile, compiler.compile_environment(env), paths,
                should_stop=lambda: STOPPED if stopping else SKIPPED if skipping else None,
                on_start=start,
                on_progress=lambda done, total: state.write_status(home, appid, "compiling", done, total))
        if result.kind != "exit":
            log(f"app {appid}: {result.reason} during the compile")
        outcome = compiler.record(home, appid, inputs, result, libraries)
        if result.kind == "requested" and result.reason == STOPPED:
            raise SystemExit(0)
        if result.kind == "exit" and result.code not in (
                compiler.COMPILED, compiler.CURRENT, compiler.CANNOT):
            log(f"app {appid}: not compiled ({result.code}), see {logfile_path}")
        if outcome == state.FAILED:
            log(f"app {appid}: failed {config.MAX_FAILURES} times, not trying again until it changes")
    finally:
        state.clear_status(home, appid)
        for number, handler in handlers.items():
            signal.signal(number, handler)
