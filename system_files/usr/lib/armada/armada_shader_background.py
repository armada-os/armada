"""Compiles shaders at idle for the games that precompile them, so launches wait less."""
import os
import pathlib
import signal
import sys
import syslog
import time

import armada_game_tweaks
import armada_shader_launch
import armada_shader_step


SETTING = "backgroundShaders"
PROC = pathlib.Path(os.environ.get("ARMADA_PROC", "/proc"))
# A game that just closed is still saving and suspending.
IDLE_SECONDS = float(os.environ.get("ARMADA_SHADER_IDLE", "60"))
SCAN_SECONDS = 600
WATCH_SECONDS = 1


def log(message):
    syslog.syslog(f"armada-shader-background: {message}")
    try:
        print(f"armada-shader-background: {message}", file=sys.stderr, flush=True)
    except OSError:
        pass


def enabled(tweaks):
    return (tweaks.get("global") or {}).get(SETTING) is True


def processes():
    """(steam is running, a game is running or starting)."""
    steam = game = False
    for entry in PROC.glob("[0-9]*"):
        try:
            name = (entry / "comm").read_bytes().strip()
            argv = (entry / "cmdline").read_bytes().split(b"\0")
        except OSError:
            continue
        steam = steam or name == b"steam"
        game = game or (name == b"reaper" and argv[1:2] == [b"SteamLaunch"]) or any(
            arg.endswith(b"/armada-game-launch") for arg in argv[:3])
    return steam, game


def stale_games(tweaks, home, failed):
    libraries = armada_shader_step.libraries(armada_shader_step.steam_root(home))
    found = []
    for appid in armada_shader_step.installed(libraries):
        settings = armada_shader_step.enabled_settings(tweaks, appid)
        if settings is None or not appid.isdigit():
            continue
        signature = armada_shader_step.signature(settings, appid, libraries, home)
        if armada_shader_step.read_stamp(home, appid) != signature and failed.get(appid) != signature:
            found.append((appid, signature))
    return found


class Background:
    def __init__(self, home):
        self.home = home
        self.failed = {}
        self.queue = []
        self.next_scan = 0
        self.idle_since = None
        self.leave = False
        self.exit = False
        signal.signal(signal.SIGUSR2, lambda *_: setattr(self, "leave", True))
        signal.signal(signal.SIGTERM, lambda *_: setattr(self, "exit", True))

    def blocked(self):
        """Why nothing should compile now, or None."""
        if not os.access(armada_shader_step.SCSKILLER, os.X_OK):
            return "SCSKiller is not installed"
        if not enabled(armada_game_tweaks.load()):
            return "turned off"
        steam, game = processes()
        if not steam:
            return "Steam is not running"
        if game:
            return "a game is running"
        return None

    def compile(self, appid, signature):
        root = armada_shader_step.steam_root(self.home)
        cache = root / "steamapps/shadercache" / appid
        full = armada_shader_step.full_path((cache, self.home))
        if full:
            log(f"app {appid}: not enough free space on {full}")
            return
        lock = armada_shader_step.lock(self.home, appid)
        if lock is None:
            return
        environment = armada_shader_launch.compile_environment(os.environ)
        environment.update(MESA_SHADER_CACHE_DIR=str(cache), MESA_DISK_CACHE_SINGLE_FILE="1")
        cache.mkdir(parents=True, exist_ok=True)
        marker = armada_shader_step.background_path(self.home, appid)
        with lock:
            marker.write_text(str(os.getpid()), encoding="ascii")
            try:
                self._run(appid, signature, environment, (cache, self.home))
            finally:
                marker.unlink(missing_ok=True)

    def _run(self, appid, signature, environment, paths):
        state = armada_shader_step.state_dir(self.home)
        with open(state / f"{appid}.log", "w", encoding="utf-8") as logfile:
            compiler = armada_shader_step.Compiler(appid, logfile, environment)
            log(f"app {appid}: compiling at idle")
            while (code := compiler.exited()) is None:
                time.sleep(WATCH_SECONDS)
                reason = ("shutting down" if self.exit else "a launch needs the game" if self.leave
                          else self.blocked())
                if reason is None and armada_shader_step.full_path(
                        paths, armada_shader_step.ABORT_FREE_BYTES):
                    reason = "out of space"
                if reason:
                    log(f"app {appid}: stopped, {reason}")
                    compiler.stop()
                    self.leave = False
                    return
        if code in (armada_shader_step.COMPILED, armada_shader_step.CURRENT,
                    armada_shader_step.CANNOT):
            armada_shader_step.write_stamp(self.home, appid, signature)
        else:
            self.failed[appid] = signature
            log(f"app {appid}: not compiled ({code}), see {state / f'{appid}.log'}")

    def step(self, now):
        """Does one unit of work and returns the seconds to wait before the next."""
        if self.blocked():
            self.idle_since, self.queue, self.next_scan = None, [], 0
            return 5
        if self.idle_since is None:
            self.idle_since = now
        if now - self.idle_since < IDLE_SECONDS:
            return 2
        if not self.queue and now >= self.next_scan:
            self.queue = stale_games(armada_game_tweaks.load(), self.home, self.failed)
            self.next_scan = now + SCAN_SECONDS
        if not self.queue:
            return 10
        self.compile(*self.queue.pop(0))
        if self.leave:
            self.leave = False
            self.idle_since, self.queue, self.next_scan = None, [], 0
        return 1


def main(argv):
    """With --once, compiles what is stale now and exits instead of waiting for idle."""
    syslog.openlog("armada-shader-background")
    home = os.path.expanduser("~")
    background = Background(home)
    if "--once" in argv:
        if reason := background.blocked():
            log(f"nothing to do: {reason}")
            return 0
        for appid, signature in stale_games(armada_game_tweaks.load(), home, background.failed):
            if background.exit or background.leave:
                break
            background.compile(appid, signature)
        return 0
    while not background.exit:
        try:
            wait = background.step(time.monotonic())
        except Exception as error:
            log(f"skipped: {error}")
            wait = 30
        deadline = time.monotonic() + wait
        while not background.exit and time.monotonic() < deadline:
            time.sleep(0.5)
    return 0
