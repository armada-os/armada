"""What armada-shaderd remembers about each game's compiles, under one directory.

<root>/<appid>             stamp: the inputs last compiled for, and how that went
<root>/<appid>.attempt     a compile started and has not ended; kept if the machine died
<root>/<appid>.failures    consecutive failed compiles of the same inputs
<root>/run/<appid>.log     the last compile's output
"""
import pathlib

import armada_shader_config

COMPILED, CANNOT, FAILED = "compiled", "cannot", "failed"


def root(home):
    return pathlib.Path(home) / ".local/share/armada/shaders"


def migrate(home):
    """Keeps what was remembered under the folder's old name."""
    old = pathlib.Path(home) / ".local/share/armada/shader-step"
    new = root(home)
    if old.is_dir() and not new.exists():
        old.rename(new)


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


def settle(home, appid, inputs, outcome, has_cache):
    """Remembers how a compile ended. Returns the stamp written (COMPILED, CANNOT or
    FAILED), or None when nothing was decided: stopped early, or not yet failed often
    enough to give up."""
    if outcome in ("compiled", "current"):
        # a compile that left no driver cache has nothing to look for later
        decided = COMPILED if has_cache else CANNOT
        write_stamp(home, appid, inputs, decided)
        return decided
    if outcome == "cannot":
        write_stamp(home, appid, inputs, CANNOT)
        return CANNOT
    take_attempt(home, appid, inputs)
    if outcome in ("failed", "stalled"):
        record_failure(home, appid, inputs)
        stamp = read_stamp(home, appid)
        return FAILED if stamp and stamp[0] == inputs and stamp[1] == FAILED else None
    return None
