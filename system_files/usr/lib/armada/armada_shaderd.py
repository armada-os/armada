"""armada-shaderd: the one place that compiles game shaders.

Clients (the game launch gate, Armada Control) ask it over a unix socket. It also compiles at idle when the user turned that on. See
armada_shaderd_protocol for the wire format."""
import os
import pathlib
import select
import socket
import struct
import threading
import time

import armada_game_tweaks
import armada_shader_cache
import armada_shader_compiler as compiler
import armada_shader_config as config
import armada_shader_idle
import armada_shader_log
import armada_shader_policy as policy
import armada_shader_state as state
import armada_shaderd_protocol as protocol
import armada_steam_library as library

log = armada_shader_log.logger("armada-shaderd")
TICK_SECONDS = 5
WATCH_SECONDS = 0.5
# how long after Steam's launch step the launch's compile request may take to arrive
EXPECT_SECONDS = 5
SD_LISTEN_FDS_START = 3


class Job:
    def __init__(self, appid, mode, inputs=None, launch=None):
        self.appid, self.mode, self.inputs, self.launch = appid, mode, inputs, launch
        self.state = "checking"
        self.done = self.total = 0
        self.request = None  # why it was asked to stop: skipped, stopped, leave


class Daemon:
    def __init__(self, home):
        self.home = home
        self.jobs = {}
        self.erasing = False
        self.mutex = threading.Lock()
        self.stopping = False

    # jobs

    def claim(self, appid, mode, inputs, launch):
        """The job to run, or None while the game is busy. An idle-time compile of the
        same game gives way to a launch."""
        deadline = time.monotonic() + config.stop_seconds() + 5
        while True:
            with self.mutex:
                if self.erasing or self.stopping:
                    return None
                current = self.jobs.get(appid)
                if current is None:
                    job = self.jobs[appid] = Job(appid, mode, inputs, launch)
                    return job
                if current.mode != "idle" or mode == "idle":
                    return None
                current.request = "leave"
            if time.monotonic() > deadline:
                return None
            time.sleep(0.2)

    def release(self, job):
        with self.mutex:
            if self.jobs.get(job.appid) is job:
                del self.jobs[job.appid]

    def drain(self, timeout):
        """Waits for the jobs to wind down, so each one settles before the process ends."""
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self.mutex:
                if not self.jobs:
                    return True
            time.sleep(0.2)
        return False

    def execute(self, job, environment, paths, should_stop, emit):
        """Runs the job's compile; returns the final "done" event. A requested stop is
        answered at once, because the compiler takes a while to wind down."""
        def start():
            job.state = "compiling"
            state.begin_attempt(self.home, job.appid, job.inputs)
            emit({"event": "started"})

        def progress(done, total):
            job.done, job.total = done, total
            emit({"event": "progress", "done": done, "total": total})

        state.state_dir(self.home).mkdir(parents=True, exist_ok=True)
        logfile_path = state.state_dir(self.home) / f"{job.appid}.log"
        log(f"app {job.appid}: compiling ({job.mode})")
        with open(logfile_path, "w", encoding="utf-8") as logfile:
            result = compiler.run(job.appid, logfile, environment, paths, should_stop,
                                  on_start=start, on_progress=progress, idle=job.mode == "idle",
                                  on_stop=lambda reason, started: emit(
                                      {"event": "done", "outcome": reason, "code": None,
                                       "started": started, "gave_up": False}))
        outcome = compiler.outcome(result)
        # an idle compile starved by other work looks hung; only a launch counts that
        failures = ("failed", "stalled") if job.mode == "launch" else ("failed",)
        recorded = state.settle(self.home, job.appid, job.inputs, outcome,
                                library.has_driver_cache([paths[0]]),
                                job.launch, failures)
        if result.kind != "exit":
            log(f"app {job.appid}: stopped, {result.reason}")
        elif outcome == "failed":
            log(f"app {job.appid}: not compiled ({result.code}), see {logfile_path}")
        if recorded == state.FAILED:
            log(f"app {job.appid}: failed {config.MAX_FAILURES} times, not trying again until it changes")
        return {"event": "done", "outcome": outcome, "code": result.code,
                "started": result.started, "gave_up": recorded == state.FAILED}

    def run_job(self, appid, mode, inputs, launch, cache, environment, stop_check, emit):
        """Compiles one game into cache, the same way for a launch and at idle. stop_check(job)
        returns a reason to stop, or None. Returns the final "done" event."""
        def done(outcome):
            return {"event": "done", "outcome": outcome, "code": None, "started": False, "gave_up": False}

        cache = pathlib.Path(cache)
        if full := compiler.full_path((cache, self.home)):
            log(f"app {appid}: not enough free space on {full}")
            return done("space")
        job = self.claim(appid, mode, inputs, launch)
        if job is None:
            return done("busy")
        try:
            # checked once the game is ours: a running compile of it has its own marker
            if state.crashed(self.home, appid, inputs, launch):
                log(f"app {appid}: the last compile never ended, not compiling now")
                return done("unfinished")
            cache.mkdir(parents=True, exist_ok=True)
            environment = {**environment, "MESA_SHADER_CACHE_DIR": str(cache),
                           "MESA_DISK_CACHE_SINGLE_FILE": "1"}

            def should_stop():
                if self.stopping:
                    return "shutting down"
                return job.request or stop_check(job)

            return self.execute(job, environment, (cache, self.home), should_stop, emit)
        finally:
            self.release(job)

    # requests

    def compile(self, channel, message):
        appid, mode = str(message.get("appid", "")), message.get("mode")

        def done(outcome):
            channel.send({"event": "done", "outcome": outcome, "code": None, "started": False,
                          "gave_up": False})

        if not appid.isdigit() or mode not in protocol.MODES:
            return done("error")
        tweaks = armada_game_tweaks.load()
        settings = policy.enabled_settings(tweaks, appid)
        if settings is None:
            return done("disabled")
        if not os.access(config.scskiller(), os.X_OK):
            return done("unavailable")
        libraries = library.libraries(library.steam_root(self.home))
        inputs, launch = policy.inputs(tweaks, settings, appid, libraries, self.home)
        cache = message.get("cache")
        if isinstance(cache, str) and os.path.isabs(cache):
            # SCSKiller compiles only into a folder named for the game, else into Steam's
            if pathlib.Path(cache).name != appid:
                return done("cannot")
            state.remember_cache(self.home, appid, cache)
        else:
            cache = str(policy.game_cache(self.home, appid))
        if policy.is_current(self.home, appid, inputs, cache, launch):
            return done("current")
        env = message.get("env")
        environment = ({k: v for k, v in env.items() if isinstance(k, str) and isinstance(v, str)}
                       if isinstance(env, dict) and env else compiler.compile_environment(os.environ))
        sent = [time.monotonic()]

        def emit(event):
            try:
                channel.send(event)
                sent[0] = time.monotonic()
            except OSError:
                pass

        def stop_check(job):
            if _hung_up(channel.sock):
                return "client gone"
            if time.monotonic() - sent[0] >= TICK_SECONDS:
                emit({"event": "tick"})
            return None

        reply = self.run_job(appid, mode, inputs, launch, cache, environment, stop_check, emit)
        try:
            channel.send(reply)
        except OSError:
            pass

    def status(self):
        """The launch compile in progress, if any, and the game compiling at idle."""
        with self.mutex:
            jobs = list(self.jobs.values())
        launching = next((job for job in jobs if job.mode == "launch" and job.state == "compiling"), None)
        idle = next((job for job in jobs if job.mode == "idle"), None)
        return {
            "compiling": {"appid": launching.appid, "done": launching.done, "total": launching.total}
            if launching else None,
            "idle": idle.appid if idle else None,
        }

    def expect(self, appid):
        """Whether the game's launch is about to compile: "compiling" once it does, "none" when
        it will not. Steam ends its own launch step before the launch asks for a compile."""
        none = {"compile": "none"}
        tweaks = armada_game_tweaks.load()
        settings = policy.enabled_settings(tweaks, appid)
        libraries = library.libraries(library.steam_root(self.home))
        if (settings is None or not os.access(config.scskiller(), os.X_OK)
                or not library.is_installed(libraries, appid)):
            return none
        full, launch = policy.inputs(tweaks, settings, appid, libraries, self.home)
        if policy.is_current(self.home, appid, full, policy.game_cache(self.home, appid), launch):
            return none
        start = time.monotonic()
        seen = False
        while not self.stopping:
            with self.mutex:
                job = self.jobs.get(appid)
            waited = time.monotonic() - start
            if job is not None and job.mode == "launch":
                if job.state == "compiling":
                    return {"compile": "compiling"}
                seen = True
            elif job is not None and job.mode == "idle":
                pass  # the launch waits for it to give way
            elif seen or waited > EXPECT_SECONDS:
                return none
            if waited > EXPECT_SECONDS + config.stop_seconds():
                return none
            time.sleep(0.1)
        return none

    def ask(self, appid, request):
        with self.mutex:
            job = self.jobs.get(str(appid))
            if job is None or job.mode != "launch":
                return {"ok": False}
            job.request = request
        return {"ok": True}

    def erase(self, appid):
        """Holds every game, or the one game, while it erases, so no compile starts into
        a cache being deleted."""
        held = None
        with self.mutex:
            if self.erasing or (self.jobs if appid is None else appid in self.jobs):
                return {"ok": False, "reason": "compiling", "freed": 0}
            if appid is None:
                self.erasing = True
            else:
                held = self.jobs[appid] = Job(appid, "erase")
        try:
            freed = armada_shader_cache.erase(self.home, appid)
        finally:
            with self.mutex:
                self.erasing = False
                if held is not None and self.jobs.get(appid) is held:
                    del self.jobs[appid]
        return {"ok": freed is not None, "reason": None if freed is not None else "running",
                "freed": freed or 0}

    def size(self, appid):
        return {"bytes": armada_shader_cache.size(self.home, appid)}

    def watch(self, channel):
        """Sends the status each time it changes until the client hangs up."""
        last = None
        while not self.stopping and not _hung_up(channel.sock):
            current = self.status()
            if current != last:
                channel.send(current)
                last = current
            time.sleep(WATCH_SECONDS)

    def serve(self, channel):
        try:
            message = channel.receive(10)
            if message is None:
                return
            op = message.get("op")
            if op == "compile":
                self.compile(channel, message)
            elif op == "status":
                channel.send(self.status())
            elif op == "watch":
                self.watch(channel)
            elif op == "expect":
                appid = str(message.get("appid", ""))
                channel.send(self.expect(appid) if appid.isdigit() else {"compile": "none"})
            elif op in ("skip", "stop"):
                channel.send(self.ask(message.get("appid"), "skipped" if op == "skip" else "stopped"))
            elif op == "size":
                appid = message.get("appid")
                channel.send(self.size(None if appid is None else str(appid)))
            elif op == "erase":
                appid = message.get("appid")
                channel.send(self.erase(None if appid is None else str(appid)))
            else:
                channel.send({"error": "unknown op"})
        except (OSError, ValueError):
            pass
        except Exception as error:
            log(f"request failed: {error}")
        finally:
            channel.close()


def _hung_up(sock):
    try:
        if not select.select([sock], [], [], 0)[0]:
            return False
        return sock.recv(1, socket.MSG_PEEK | socket.MSG_DONTWAIT) == b""
    except (BlockingIOError, InterruptedError):
        return False
    except OSError:
        return True


def _allowed(sock):
    pid, uid, gid = struct.unpack("3i", sock.getsockopt(
        socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i")))
    return uid in (0, os.getuid())


def listener(path):
    """The socket systemd handed over, or a new one at the path."""
    if os.environ.get("LISTEN_PID") == str(os.getpid()) and os.environ.get("LISTEN_FDS") == "1":
        return socket.socket(fileno=SD_LISTEN_FDS_START)
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.bind(path)
    os.chmod(path, 0o600)
    sock.listen(16)
    return sock


current = []


def stop(*_):
    for daemon in current:
        daemon.stopping = True


def run(home, path):
    state.migrate(home)
    daemon = Daemon(home)
    current.append(daemon)
    server = listener(path)
    server.settimeout(1)
    idle = armada_shader_idle.Idle(daemon)
    threading.Thread(target=idle.run, daemon=True).start()
    while not daemon.stopping:
        try:
            connection, _ = server.accept()
        except socket.timeout:
            continue
        except OSError:
            break
        if not _allowed(connection):
            connection.close()
            continue
        channel = protocol.Channel(connection)
        threading.Thread(target=daemon.serve, args=(channel,), daemon=True).start()
    if not daemon.drain(config.stop_seconds() + 10):
        log("a compile did not wind down before exit")
    return daemon
