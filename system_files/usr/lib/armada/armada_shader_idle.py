"""Compiles at idle for the games that precompile shaders, so launches wait less."""
import os
import time

import armada_game_tweaks
import armada_shader_compiler as compiler
import armada_shader_config as config
import armada_shader_log
import armada_shader_policy as policy
import armada_shader_session as session
import armada_steam_library as library

log = armada_shader_log.logger("armada-shaderd")
SCAN_SECONDS = 600
WATCH_SECONDS = 1
SETTINGS_SECONDS = 10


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


class Idle:
    def __init__(self, daemon):
        self.daemon = daemon
        self.skip = {}
        self.queue = []
        self.next_scan = 0
        self.idle_since = None
        self.slow = (None, 0.0)

    def _slow_checks(self):
        """The checks that read files, at most every SETTINGS_SECONDS."""
        reason, at = self.slow
        now = time.monotonic()
        if at and now - at < SETTINGS_SECONDS:
            return reason
        if not os.access(config.scskiller(), os.X_OK):
            reason = "SCSKiller is not installed"
        elif not enabled(armada_game_tweaks.load()):
            reason = "turned off"
        elif low_battery():
            reason = "the battery is low"
        else:
            reason = None
        self.slow = (reason, now)
        return reason

    def blocked(self):
        """Why nothing should compile now, or None."""
        reason = self._slow_checks()
        if reason:
            return reason
        steam, game, game_mode = session.state()
        if not steam:
            return "Steam is not running"
        if game:
            return "a game is running"
        if not game_mode:
            return "the desktop is in use"
        return None

    def compile(self, appid, inputs):
        daemon, home = self.daemon, self.daemon.home
        libraries = library.libraries(library.steam_root(home))
        cache = library.steam_root(home) / "steamapps/shadercache" / appid
        if full := compiler.full_path((cache, home)):
            log(f"app {appid}: not enough free space on {full}")
            return None
        job = daemon.claim(appid, "idle", inputs)
        if job is None:
            return None
        checked = [0.0]

        def should_stop():
            if daemon.stopping:
                return "shutting down"
            if job.request:
                return job.request
            if time.monotonic() - checked[0] >= WATCH_SECONDS:
                checked[0] = time.monotonic()
                return self.blocked()
            return None

        environment = compiler.compile_environment(os.environ)
        environment.update(MESA_SHADER_CACHE_DIR=str(cache), MESA_DISK_CACHE_SINGLE_FILE="1")
        try:
            cache.mkdir(parents=True, exist_ok=True)
            done = daemon.execute(job, environment, (cache, home), libraries, should_stop, lambda _: None)
        finally:
            daemon.release(job)
        if done["outcome"] == "failed":
            self.skip[appid] = inputs
        return done["outcome"]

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
            self.queue = list(policy.stale(armada_game_tweaks.load(), self.daemon.home, self.skip))
            self.next_scan = now + SCAN_SECONDS
        if not self.queue:
            return 10
        outcome = self.compile(*self.queue.pop(0))
        if outcome == "leave":
            self.idle_since, self.queue, self.next_scan = None, [], 0
        return 1

    def run(self):
        while not self.daemon.stopping:
            try:
                wait = self.step(time.monotonic())
            except Exception as error:
                log(f"idle compile skipped: {error}")
                wait = 30
            deadline = time.monotonic() + wait
            while not self.daemon.stopping and time.monotonic() < deadline:
                time.sleep(0.5)
