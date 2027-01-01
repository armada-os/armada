"""Steam shortcuts for files the user picks with "Add Non-Steam Game"."""

import os
import re
import stat

from .catalog import DEFAULT_LAUNCH_OPTIONS
from .paths import user_ids


def ensure_user_executable(path):
    # Downloaded files often lack the exec bit. Checked and changed through
    # the fd so the ownership test and the chmod cannot race.
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        raise ValueError("File not found: " + path)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("Not a regular file: " + path)
        ids = user_ids()
        # Owner-execute only: widening to 0755 would expose a private file.
        if ids and info.st_uid == ids[0] and not info.st_mode & stat.S_IXUSR:
            try:
                os.fchmod(fd, stat.S_IMODE(info.st_mode) | stat.S_IXUSR)
            except OSError:
                pass
    finally:
        os.close(fd)


def check_path(path):
    path = str(path or "")
    if not path.startswith("/"):
        raise ValueError("Enter an absolute path")
    return path


def shortcut_spec(path):
    """A shortcut spec named after the file."""
    base = path.rsplit("/", 1)[-1]
    name = re.sub(r"\.(appimage|sh|bin|x86_64|aarch64|exe|apk)$", "", base, flags=re.I)
    name = re.sub(r"[-_.]+", " ", name).strip() or base
    return {"name": name, "exe": path, "startDir": path.rsplit("/", 1)[0] or "/",
            "launchOptions": DEFAULT_LAUNCH_OPTIONS}


def prepare_shortcut(path):
    """Validate a user-picked executable and return a Steam shortcut spec for it."""
    path = check_path(path)
    ensure_user_executable(path)
    return shortcut_spec(path)
