"""Runs SCSKiller for one game. The launch and the idle-time job compile through here
and differ only in when they ask it to stop and how much of the machine they take."""
import collections
import os
import pathlib
import shutil
import signal
import subprocess
import threading
import time

import armada_shader_config as config

# scskiller steam-step exit codes
COMPILED, CURRENT, CANNOT = 0, 2, 3
SPACE_CHECK_SECONDS = 2

# the share of the progress bar that the compile's planning steps take
WARM_START = 5
PLANNING_STAGES = {"Indexing": 1, "Materializing": 3}

# The compile runs outside the game and its Proton, so it takes none of these.
GAME_ONLY_PREFIXES = ("LD_", "FOSSILIZE_", "STEAM_COMPAT_", "ENABLE_VK_LAYER_VALVE_",
                      "DXVK_", "VKD3D_", "PROTON_", "WINE")
GAME_ONLY = ("SteamAppId", "SteamGameId", "SteamOverlayGameId", "FEX_APP_CONFIG")

# kind: "exit" (code is set), "requested" (the caller's reason), "space" or "stall"
Result = collections.namedtuple("Result", "kind reason code started")


def compile_environment(env):
    return {key: value for key, value in env.items()
            if key not in GAME_ONLY and not key.startswith(GAME_ONLY_PREFIXES)}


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


def _command(appid, idle):
    """SCSKiller's command line, under setpriv so it ends with the caller, and for an idle
    compile under the idle CPU and IO classes, which its processes inherit. Run as
    commands, since a preexec_fn can deadlock a child of a threaded process."""
    command = [config.scskiller(), "steam-step", f"steam:{appid}"]
    if idle and shutil.which("chrt") and shutil.which("ionice"):
        command = ["chrt", "--idle", "0", "ionice", "-c", "3", *command]
    if shutil.which("setpriv"):
        command = ["setpriv", "--pdeathsig", "TERM", *command]
    return command


class Compiler:
    def __init__(self, appid, logfile, environment, idle=False):
        self.verdict = None
        self.counts = None
        self.last_output = time.monotonic()
        environment = {**environment, "SCSKILLER_THREADS": str(config.compile_threads(idle))}
        self.process = subprocess.Popen(
            _command(appid, idle), env=environment, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
            start_new_session=True)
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
            try:
                logfile.write(line)
                logfile.flush()
            except (OSError, ValueError):
                pass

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
        """SIGTERM first, so in-flight compiles finish writing the cache; past the wait
        the whole process group is killed, so the game is never compiled twice at once."""
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=config.stop_seconds())
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(self.process.pid, signal.SIGKILL)
                except OSError:
                    pass
                self.process.wait()
        self.reader.join(timeout=2)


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

    try:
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
    finally:
        # an error in a callback must not leave SCSKiller running once the game is released
        compiler.stop()


def outcome(result):
    """The protocol's name for how a compile ended (armada_shaderd_protocol.OUTCOMES)."""
    if result.kind == "space":
        return "space"
    if result.kind == "stall":
        return "stalled"
    if result.kind == "requested":
        return result.reason
    if result.code in (COMPILED, CURRENT):
        return "compiled"
    return "cannot" if result.code == CANNOT else "failed"
