"""What armada-shaderd remembers about each game's compiles, under one directory.

<root>/<appid>             stamp: the inputs last compiled for, how that went, and the
                           part of the inputs a launch waits for
<root>/<appid>.attempt     a compile started and has not ended; kept if the machine died
<root>/<appid>.failures    consecutive failed compiles of the same inputs
<root>/<appid>.cache       the Mesa cache folder the game's launch used
<root>/<appid>.foreign     the last launch gave a Mesa cache that is not the game's own
<root>/run/<appid>.log     the last compile's output
"""
import collections
import pathlib

import armada_shader_config

COMPILED, CANNOT, FAILED = "compiled", "cannot", "failed"

# launch: the inputs without what only an idle compile picks up
Stamp = collections.namedtuple("Stamp", "inputs outcome launch")


def root(home):
    return pathlib.Path(home) / ".local/share/armada/shaders"


def state_dir(home):
    return root(home) / "run"


def stamp_path(home, appid):
    return root(home) / str(appid)


def read_stamp(home, appid):
    """The Stamp of the last compile, or None."""
    try:
        lines = stamp_path(home, appid).read_text(encoding="ascii").split()
    except (OSError, ValueError):
        return None
    return Stamp(*lines) if len(lines) == 3 else None


def _write(path, text):
    """Replaces the file whole, so a crash never leaves half of it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(text, encoding="utf-8")
    temporary.replace(path)


def write_stamp(home, appid, inputs, outcome, launch=None):
    _write(stamp_path(home, appid), f"{inputs}\n{outcome}\n{launch or inputs}\n")
    _attempt_path(home, appid).unlink(missing_ok=True)
    _failures_path(home, appid).unlink(missing_ok=True)


def forget(home, appid):
    """Drops what is remembered about the game's compiles. Whether its launch uses a
    foreign Mesa cache is kept: that is the launch's setting, not a compile's."""
    for path in (stamp_path(home, appid), _attempt_path(home, appid), _failures_path(home, appid),
                 _cache_path(home, appid)):
        path.unlink(missing_ok=True)


def _cache_path(home, appid):
    return root(home) / f"{appid}.cache"


def remember_cache(home, appid, cache):
    if read_cache(home, appid) != str(cache):
        _write(_cache_path(home, appid), f"{cache}\n")


def read_cache(home, appid):
    """The Mesa cache folder the game's last launch used, or None."""
    try:
        found = _cache_path(home, appid).read_text(encoding="utf-8").strip()
    except (OSError, ValueError):
        return None
    return found if pathlib.Path(found).is_absolute() else None


def _foreign_path(home, appid):
    return root(home) / f"{appid}.foreign"


def mark_foreign_cache(home, appid, foreign):
    """Records whether the game's last launch used a Mesa cache Armada cannot compile into,
    such as one set for every game. Such a game keeps Steam's own shader processing."""
    path = _foreign_path(home, appid)
    if foreign:
        _write(path, "")
    else:
        path.unlink(missing_ok=True)


def foreign_cache(home, appid):
    return _foreign_path(home, appid).exists()


def _attempt_path(home, appid):
    return root(home) / f"{appid}.attempt"


def begin_attempt(home, appid, inputs):
    _write(_attempt_path(home, appid), inputs + "\n")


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


def record_failure(home, appid, inputs, launch=None):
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
        write_stamp(home, appid, inputs, FAILED, launch)
    else:
        _write(path, f"{inputs} {count}\n")
    return count


def settle(home, appid, inputs, outcome, has_cache, launch=None, failures=("failed", "stalled")):
    """Remembers how a compile ended. Returns the stamp written (COMPILED, CANNOT or
    FAILED), or None when nothing was decided: stopped early, or not yet failed often
    enough to give up. failures: the outcomes that count towards giving up."""
    if outcome == "compiled":
        # a compile that left no driver cache has nothing to look for later
        decided = COMPILED if has_cache else CANNOT
        write_stamp(home, appid, inputs, decided, launch)
        return decided
    if outcome == "cannot":
        write_stamp(home, appid, inputs, CANNOT, launch)
        return CANNOT
    take_attempt(home, appid, inputs)
    if outcome in failures and record_failure(home, appid, inputs, launch) >= armada_shader_config.MAX_FAILURES:
        return FAILED
    return None


def crashed(home, appid, inputs, launch=None):
    """True once after a compile of these inputs started and the machine or the service
    died before it ended. Counted as a failure, so a compile that keeps taking the device
    down is given up."""
    if not take_attempt(home, appid, inputs):
        return False
    record_failure(home, appid, inputs, launch)
    return True
