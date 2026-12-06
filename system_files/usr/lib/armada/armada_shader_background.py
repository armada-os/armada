"""Compiles shaders at idle for the games that precompile them, so launches wait less."""
import os
import signal
import time

import armada_game_tweaks
import armada_shader_compiler as compiler
import armada_shader_config as config
import armada_shader_log
import armada_shader_policy as policy
import armada_shader_state as state
import armada_steam_library as library

log = armada_shader_log.logger("armada-shader-background")
SCAN_SECONDS = 600
WATCH_SECONDS = 1


def enabled(tweaks):
    return (tweaks.get("global") or {}).get(config.BACKGROUND_SETTING) is True


def low_battery():
    """True while running on a battery that is not charging and is below the limit."""
    try:
        supplies = list(config.power_supply().iterdir())
    except OSError:
        return False
    for supply in supplies:
        try:
            if (supply / "type").read_text().strip() != "Battery":
                continue
            status = (supply / "status").read_text().strip()
            capacity = int((supply / "capacity").read_text())
        except (OSError, ValueError):
            continue
        if status == "Discharging" and capacity < config.low_battery_percent():
            return True
    return False


class Background:
    def __init__(self, home):
        self.home = home
        self.skip = {}
        self.queue = []
        self.next_scan = 0
        self.idle_since = None
        self.leave = False
        self.exit = False
        signal.signal(signal.SIGUSR2, lambda *_: setattr(self, "leave", True))
        signal.signal(signal.SIGTERM, lambda *_: setattr(self, "exit", True))

    def blocked(self):
        """Why nothing should compile now, or None."""
        if not os.access(config.scskiller(), os.X_OK):
            return "SCSKiller is not installed"
        if not enabled(armada_game_tweaks.load()):
            return "turned off"
        steam, game = compiler.processes()
        if not steam:
            return "Steam is not running"
        if game:
            return "a game is running"
        if low_battery():
            return "the battery is low"
        return None

    def stale(self):
        return list(policy.stale(armada_game_tweaks.load(), self.home, self.skip))

    def compile(self, appid, inputs):
        libraries = library.libraries(library.steam_root(self.home))
        cache = library.steam_root(self.home) / "steamapps/shadercache" / appid
        full = compiler.full_path((cache, self.home))
        if full:
            log(f"app {appid}: not enough free space on {full}")
            return
        lock = state.lock(self.home, appid)
        if lock is None:
            return
        environment = compiler.compile_environment(os.environ)
        environment.update(MESA_SHADER_CACHE_DIR=str(cache), MESA_DISK_CACHE_SINGLE_FILE="1")
        cache.mkdir(parents=True, exist_ok=True)
        self.leave = False
        with lock:
            marker = state.mark_background(self.home, appid)
            try:
                self._run(appid, inputs, environment, (cache, self.home), libraries)
            finally:
                marker.unlink(missing_ok=True)

    def _run(self, appid, inputs, environment, paths, libraries):
        log(f"app {appid}: compiling at idle")
        logfile_path = state.state_dir(self.home) / f"{appid}.log"
        with open(logfile_path, "w", encoding="utf-8") as logfile:
            result = compiler.run(appid, logfile, environment, paths, self._reason)
        if result.kind != "exit":
            log(f"app {appid}: stopped, {result.reason}")
        outcome = compiler.record(self.home, appid, inputs, result, libraries)
        if result.kind == "exit" and result.code not in (compiler.COMPILED, compiler.CURRENT,
                                                         compiler.CANNOT):
            self.skip[appid] = inputs
            log(f"app {appid}: not compiled ({result.code}), see {logfile_path}")
        if outcome == state.FAILED:
            log(f"app {appid}: failed {config.MAX_FAILURES} times, not trying again until it changes")

    def _reason(self):
        time.sleep(WATCH_SECONDS)
        if self.exit:
            return "shutting down"
        if self.leave:
            return "a launch needs the game"
        return self.blocked()

    def step(self, now):
        """Does one unit of work and returns the seconds to wait before the next."""
        if self.blocked():
            self.idle_since, self.queue, self.next_scan = None, [], 0
            return 5
        if self.idle_since is None:
            self.idle_since = now
        if now - self.idle_since < config.idle_seconds():
            return 2
        if not self.queue and now >= self.next_scan:
            self.queue = self.stale()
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
    import syslog
    syslog.openlog("armada-shader-background")
    home = os.path.expanduser("~")
    background = Background(home)
    if "--once" in argv:
        if reason := background.blocked():
            log(f"nothing to do: {reason}")
            return 0
        for appid, inputs in background.stale():
            if background.exit or background.leave:
                break
            background.compile(appid, inputs)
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
