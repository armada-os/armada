"""Runs SCSKiller for one game, and records how it went. The Steam shader step, the
game launch and the idle-time job all compile through here and differ only in when
they ask it to stop."""
import collections
import ctypes
import os
import pathlib
import platform
import signal
import subprocess
import threading
import time

import armada_shader_config as config
import armada_shader_state as state
import armada_steam_library

# scskiller steam-step exit codes
COMPILED, CURRENT, CANNOT = 0, 2, 3
STOP_TIMEOUT = 20
SPACE_CHECK_SECONDS = 2
PR_SET_PDEATHSIG = 1

# the share of the progress bar that the compile's planning steps take
WARM_START = 5
PLANNING_STAGES = {"Indexing": 1, "Materializing": 3}

# Steam gives its own shader step none of these.
GAME_ONLY_PREFIXES = ("LD_", "FOSSILIZE_", "STEAM_COMPAT_", "ENABLE_VK_LAYER_VALVE_",
                      "DXVK_", "VKD3D_", "PROTON_", "WINE")
GAME_ONLY = ("SteamAppId", "SteamGameId", "SteamOverlayGameId", "FEX_APP_CONFIG")

# kind: "exit" (code is set), "requested" (the caller's reason), "space" or "stall"
Result = collections.namedtuple("Result", "kind reason code started")


def compile_environment(env):
    return {key: value for key, value in env.items()
            if key not in GAME_ONLY and not key.startswith(GAME_ONLY_PREFIXES)}


def processes():
    """(steam is running, a game is running or starting)."""
    steam = game = False
    for entry in config.proc().glob("[0-9]*"):
        try:
            name = (entry / "comm").read_bytes().strip()
        except OSError:
            continue
        try:
            argv = (entry / "cmdline").read_bytes().split(b"\0")
        except OSError:
            argv = []
        steam = steam or name == b"steam"
        game = game or (name == b"reaper" and argv[1:2] == [b"SteamLaunch"]) or any(
            arg.endswith(b"/armada-game-launch") for arg in argv[:3])
    return steam, game


def full_path(paths, minimum=None):
    """The first of the paths whose filesystem is too full to compile into."""
    minimum = config.min_free_bytes() if minimum is None else minimum
    for original in paths:
        path = pathlib.Path(original)
        while not path.exists() and path != path.parent:
            path = path.parent
        status = os.statvfs(path)
        if status.f_bavail * status.f_frsize < minimum:
            return original
    return None


def die_with_parent():
    ctypes.CDLL(None).prctl(PR_SET_PDEATHSIG, signal.SIGTERM)


# ioprio_set(2) by architecture; the idle class is 3 shifted into the class bits
IOPRIO_SET = {"aarch64": 30, "x86_64": 251}
IOPRIO_IDLE = 3 << 13


def _idle_priority():
    """For a compile that must never get in the way: the idle CPU and IO classes, which
    the compile's own processes inherit."""
    die_with_parent()
    try:
        os.sched_setscheduler(0, os.SCHED_IDLE, os.sched_param(0))
        number = IOPRIO_SET.get(platform.machine())
        if number:
            ctypes.CDLL(None, use_errno=True).syscall(number, 1, 0, IOPRIO_IDLE)
    except OSError:
        pass


class Compiler:
    def __init__(self, appid, logfile, environment, idle=False):
        self.verdict = None
        self.counts = None
        self.last_output = time.monotonic()
        self.warming = False
        self.process = subprocess.Popen(
            [config.scskiller(), "steam-step", f"steam:{appid}"],
            env={**environment, "SCSKILLER_THREADS": str(config.compile_threads(idle))}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, errors="replace",
            start_new_session=True,
            preexec_fn=_idle_priority if idle else die_with_parent)
        self.reader = threading.Thread(target=self._read, args=(logfile,), daemon=True)
        self.reader.start()

    def _read(self, logfile):
        for line in self.process.stdout:
            self.last_output = time.monotonic()
            words = line.split()
            if words[:2] == ["steam-step", "compile"]:
                self.verdict = "compile"
            elif words[:2] == ["steam-step", "stage"] and len(words) == 3:
                self.counts = self._stage(words[2]) or self.counts
            elif words[:2] == ["steam-step", "progress"] and len(words) == 4:
                if words[2].isdigit() and words[3].isdigit() and int(words[3]) > 0:
                    self.counts = (WARM_START + int(words[2]) * (100 - WARM_START) // int(words[3]), 100)
                continue
            logfile.write(line)
            logfile.flush()

    @staticmethod
    def _stage(name):
        """The steps before the pipelines compile take about a minute and report no
        counts; they fill the first percents so the progress does not sit at 0."""
        found = PLANNING_STAGES.get(name)
        return None if found is None else (found, 100)

    def exited(self):
        code = self.process.poll()
        if code is not None:
            self.reader.join(timeout=2)
        return code

    def stop(self):
        """False if the compile outlives the wait. Never killed: SIGTERM lets in-flight
        compiles finish writing the cache."""
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=STOP_TIMEOUT)
            except subprocess.TimeoutExpired:
                return False
        return True


def run(appid, logfile, environment, paths, should_stop, on_start=None, on_progress=None, idle=False,
        on_stop=None):
    """Compiles until it ends or something asks it to stop.

    should_stop() returns a reason to stop, or None. on_start() is called once the
    compiler has decided there is something to compile; on_progress(done, total)
    whenever the counts change; on_stop(reason, started) when a request ends it, before
    the slow wait for the compiler to exit."""
    compiler = Compiler(appid, logfile, environment, idle)
    started, shown, checked = False, None, time.monotonic()

    def report():
        nonlocal started, shown
        if compiler.verdict == "compile" and not started:
            started = True
            if on_start:
                on_start()
        if started and compiler.counts != shown:
            shown = compiler.counts
            if on_progress:
                on_progress(*(shown or (0, 0)))

    while (code := compiler.exited()) is None:
        report()
        reason = should_stop()
        kind = "requested"
        if reason is None and time.monotonic() - checked >= SPACE_CHECK_SECONDS:
            checked = time.monotonic()
            if full := full_path(paths, config.abort_free_bytes()):
                reason, kind = f"out of space on {full}", "space"
        if reason is None and time.monotonic() - compiler.last_output > config.stall_seconds():
            reason, kind = f"no output for {config.stall_seconds():.0f} s", "stall"
        if reason is not None:
            if kind == "requested" and on_stop:
                on_stop(reason, started)
            compiler.stop()
            return Result(kind, reason, None, started)
        time.sleep(0.2)
    report()
    return Result("exit", None, code, started)


def record(home, appid, inputs, result, libraries):
    """Remembers how a compile went. Returns "compiled", "cannot", "failed" or None
    when nothing was decided (stopped early, or not yet failed often enough to give up)."""
    if result.kind != "exit":
        state.take_attempt(home, appid, inputs)
        if result.kind == "stall":
            state.record_failure(home, appid, inputs)
        return None
    if result.code in (COMPILED, CURRENT):
        # a compile that left no driver cache has nothing to look for later
        outcome = (state.COMPILED if armada_steam_library.has_driver_cache(libraries, appid)
                   else state.CANNOT)
        state.write_stamp(home, appid, inputs, outcome)
        return outcome
    if result.code == CANNOT:
        state.write_stamp(home, appid, inputs, state.CANNOT)
        return state.CANNOT
    state.take_attempt(home, appid, inputs)
    state.record_failure(home, appid, inputs)
    stamp = state.read_stamp(home, appid)
    return state.FAILED if stamp and stamp[0] == inputs and stamp[1] == state.FAILED else None
