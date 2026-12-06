"""armada-shaderd: the one place that compiles game shaders.

Clients (the game launch gate, Armada Control) ask it over a unix socket. It also compiles at idle when the user turned that on. See
armada_shaderd_protocol for the wire format."""
import os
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
CLAIM_SECONDS = compiler.STOP_TIMEOUT + 5
SD_LISTEN_FDS_START = 3


class Job:
    def __init__(self, appid, mode, inputs):
        self.appid, self.mode, self.inputs = appid, mode, inputs
        self.state = "checking"
        self.done = self.total = 0
        self.request = None  # why it was asked to stop: skipped, stopped, leave


class Daemon:
    def __init__(self, home):
        self.home = home
        self.jobs = {}
        self.mutex = threading.Lock()
        self.stopping = False

    # jobs

    def claim(self, appid, mode, inputs):
        """The job to run, or None while the game is busy. An idle-time compile of the
        same game gives way to a launch."""
        deadline = time.monotonic() + CLAIM_SECONDS
        while True:
            with self.mutex:
                current = self.jobs.get(appid)
                if current is None:
                    job = self.jobs[appid] = Job(appid, mode, inputs)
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

    def execute(self, job, environment, paths, libraries, should_stop, emit):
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
        recorded = state.settle(self.home, job.appid, job.inputs, outcome,
                                library.has_driver_cache(libraries, job.appid))
        if result.kind != "exit":
            log(f"app {job.appid}: stopped, {result.reason}")
        elif outcome == "failed":
            log(f"app {job.appid}: not compiled ({result.code}), see {logfile_path}")
        if recorded == state.FAILED:
            log(f"app {job.appid}: failed {config.MAX_FAILURES} times, not trying again until it changes")
        return {"event": "done", "outcome": outcome, "code": result.code,
                "started": result.started, "gave_up": recorded == state.FAILED}

    # requests

    def compile(self, channel, message):
        appid, mode = str(message.get("appid", "")), message.get("mode")
        if not appid.isdigit() or mode not in protocol.MODES:
            return channel.send({"event": "done", "outcome": "error", "code": None, "started": False})
        done = lambda outcome: channel.send(  # noqa: E731
            {"event": "done", "outcome": outcome, "code": None, "started": False})
        settings = policy.enabled_settings(armada_game_tweaks.load(), appid)
        if settings is None:
            return done("disabled")
        if not os.access(config.scskiller(), os.X_OK):
            return done("unavailable")
        libraries = library.libraries(library.steam_root(self.home))
        inputs = policy.signature(settings, appid, libraries, self.home)
        if policy.is_current(self.home, appid, inputs, libraries):
            return done("current")
        if mode == "launch" and state.take_attempt(self.home, appid, inputs):
            return done("unfinished")
        cache = message.get("cache") or str(library.steam_root(self.home) / "steamapps/shadercache" / appid)
        paths = (cache, self.home)
        if compiler.full_path(paths):
            return done("space")
        job = self.claim(appid, mode, inputs)
        if job is None:
            return done("busy")
        try:
            env = message.get("env")
            environment = ({k: v for k, v in env.items() if isinstance(k, str) and isinstance(v, str)}
                           if isinstance(env, dict) and env else compiler.compile_environment(os.environ))
            sent = [time.monotonic()]

            def emit(event):
                try:
                    channel.send(event)
                    sent[0] = time.monotonic()
                except OSError:
                    job.request = job.request or "client gone"

            def should_stop():
                if self.stopping:
                    return "shutting down"
                if job.request:
                    return job.request
                if _hung_up(channel.sock):
                    return "client gone"
                if time.monotonic() - sent[0] >= TICK_SECONDS:
                    emit({"event": "tick"})
                return None

            reply = self.execute(job, environment, paths, libraries, should_stop, emit)
        finally:
            self.release(job)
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

    def ask(self, appid, request):
        with self.mutex:
            job = self.jobs.get(str(appid))
            if job is None or job.mode != "launch":
                return {"ok": False}
            job.request = request
        return {"ok": True}

    def erase(self, appid):
        with self.mutex:
            busy = bool(self.jobs) if appid is None else str(appid) in self.jobs
        if busy:
            return {"ok": False, "reason": "compiling"}
        freed = armada_shader_cache.erase(self.home, appid)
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
    return daemon
