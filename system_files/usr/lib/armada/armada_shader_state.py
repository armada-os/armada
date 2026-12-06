"""What the shader compilers remember and tell each other, under one directory.

<root>/<appid>             stamp: the inputs last compiled for, and how that went
<root>/<appid>.attempt     a compile started and has not ended; kept if the machine died
<root>/<appid>.failures    consecutive failed compiles of the same inputs
<root>/run/<appid>.*       status, lock, log and background marker of a compile in progress
"""
import fcntl
import json
import os
import pathlib
import signal
import stat

import armada_shader_config

COMPILED, CANNOT, FAILED = "compiled", "cannot", "failed"


def root(home):
    return pathlib.Path(home) / ".local/share/armada/shader-step"


def state_dir(home):
    return root(home) / "run"


def stamp_path(home, appid):
    return root(home) / str(appid)


def read_stamp(home, appid):
    """(inputs, outcome) of the last compile, or None."""
    try:
        lines = stamp_path(home, appid).read_text(encoding="ascii").split()
    except (OSError, ValueError):
        return None
    return (lines[0], lines[1] if len(lines) > 1 else COMPILED) if lines else None


def write_stamp(home, appid, inputs, outcome):
    path = stamp_path(home, appid)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"{inputs}\n{outcome}\n", encoding="ascii")
    _attempt_path(home, appid).unlink(missing_ok=True)
    _failures_path(home, appid).unlink(missing_ok=True)


def forget(home, appid):
    """Drops everything remembered about the game's compiles."""
    stamp_path(home, appid).unlink(missing_ok=True)
    _attempt_path(home, appid).unlink(missing_ok=True)
    _failures_path(home, appid).unlink(missing_ok=True)


def _attempt_path(home, appid):
    return root(home) / f"{appid}.attempt"


def begin_attempt(home, appid, inputs):
    path = _attempt_path(home, appid)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(inputs + "\n", encoding="ascii")


def take_attempt(home, appid, inputs):
    """True once after a compile of these inputs started and never ended."""
    path = _attempt_path(home, appid)
    try:
        found = path.read_text(encoding="ascii").strip()
        path.unlink()
    except (OSError, ValueError):
        return False
    return found == inputs


def _failures_path(home, appid):
    return root(home) / f"{appid}.failures"


def record_failure(home, appid, inputs):
    """Counts a failed compile; after enough of them the game is left alone until its
    inputs change. Returns the count."""
    path = _failures_path(home, appid)
    count = 0
    try:
        found, _, number = path.read_text(encoding="ascii").partition(" ")
        count = int(number) if found == inputs else 0
    except (OSError, ValueError):
        pass
    count += 1
    if count >= armada_shader_config.MAX_FAILURES:
        write_stamp(home, appid, inputs, FAILED)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"{inputs} {count}\n", encoding="ascii")
    return count


def _status_path(home, appid):
    return state_dir(home) / f"{appid}.status"


def write_status(home, appid, state, done=0, total=0):
    """The launch compile's progress, for the screen that shows it."""
    path = _status_path(home, appid)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".new")
    temporary.write_text(json.dumps(
        {"pid": os.getpid(), "state": state, "done": done, "total": total}), encoding="ascii")
    os.replace(temporary, path)


def clear_status(home, appid):
    _status_path(home, appid).unlink(missing_ok=True)


def _live(home, pid, program):
    # The files are user-writable and may be read by root: only this user's process counts.
    try:
        owner = state_dir(home).stat().st_uid
        info = pathlib.Path("/proc", str(pid)).stat()
        argv = pathlib.Path("/proc", str(pid), "cmdline").read_bytes().split(b"\0")
    except (OSError, ValueError):
        return False
    return info.st_uid == owner and any(arg.endswith(program) for arg in argv[:3])


def _read_status(home, appid):
    try:
        fd = os.open(_status_path(home, appid), os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return None
            found = json.loads(os.read(fd, 4096))
        finally:
            os.close(fd)
    except (OSError, ValueError):
        return None
    if not isinstance(found, dict) or not isinstance(found.get("pid"), int):
        return None
    return found


def compiling(home):
    """(appid, done, total) of a game being compiled before its launch, or None."""
    try:
        paths = sorted(state_dir(home).glob("*.status"))
    except OSError:
        return None
    for path in paths:
        found = _read_status(home, path.stem)
        if (found and path.stem.isdigit() and found.get("state") == "compiling"
                and isinstance(found.get("done"), int) and isinstance(found.get("total"), int)
                and _live(home, found["pid"], b"/armada-game-launch")):
            return path.stem, found["done"], found["total"]
    return None


def _signal_launch(home, appid, number):
    found = _read_status(home, appid)
    if not found or not _live(home, found["pid"], b"/armada-game-launch"):
        return False
    os.kill(found["pid"], number)
    return True


def request_skip(home, appid):
    """Asks the launch of this game to start without finishing its compile."""
    found = compiling(home)
    return bool(found and found[0] == str(appid)) and _signal_launch(home, appid, signal.SIGUSR1)


def request_stop(home, appid):
    """Asks the launch of this game to end, as a Force quit does. Steam kills the
    compiler's Wine processes but not the launcher, which would go on to start the game."""
    return _signal_launch(home, appid, signal.SIGTERM)


def _background_path(home, appid):
    return state_dir(home) / f"{appid}.background"


def mark_background(home, appid):
    path = _background_path(home, appid)
    path.write_text(str(os.getpid()), encoding="ascii")
    return path


def stop_background(home, appid):
    """Asks the idle-time compile of this game to give way to a launch."""
    try:
        pid = int(_background_path(home, appid).read_text(encoding="ascii"))
    except (OSError, ValueError):
        return False
    if not _live(home, pid, b"/armada-shader-background"):
        return False
    os.kill(pid, signal.SIGUSR2)
    return True


def lock(home, appid):
    """The open lock file, or None while another compile of the game holds it."""
    state_dir(home).mkdir(parents=True, exist_ok=True)
    handle = open(state_dir(home) / f"{appid}.lock", "w")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return None
    return handle
