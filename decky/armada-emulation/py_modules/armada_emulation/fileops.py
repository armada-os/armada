"""File operations that never lose the only copy. Run in the user worker."""

from __future__ import annotations

import ctypes
import errno
import filecmp
import os
import re
import shutil
import stat
from contextlib import suppress
from pathlib import Path
from typing import Iterable

SCRATCH = re.compile(r"\..+\.armada-\d+")


def is_scratch(path: Path) -> bool:
    """Half a copy: what a stopped copy leaves."""
    return SCRATCH.fullmatch(path.name) is not None


def clear_scratch(folder: Path) -> None:
    for path in folder.rglob(".*.armada-*") if folder.is_dir() else ():
        if is_scratch(path) and regular(path):
            path.unlink()


def regular(path: Path) -> bool:
    return path.is_file() and not path.is_symlink()


def existing(path: Path) -> Path:
    """path, or the nearest folder above it that is there."""
    while not path.exists():
        path = path.parent
    return path


def device(path: Path) -> int:
    return existing(path).stat().st_dev


def same_content(left: Path, right: Path) -> bool:
    return filecmp.cmp(left, right, shallow=False)


def same_place(left: Path, right: Path) -> bool:
    """Whether both lead to one file or folder, through links in either path."""
    try:
        return os.path.samefile(left, right)
    except OSError:
        return os.path.realpath(left) == os.path.realpath(right)


def stamp(path: Path) -> tuple[int, int] | None:
    """Changes when the file does; None once it is gone."""
    try:
        found = path.lstat()
    except FileNotFoundError:
        return None
    return found.st_size, found.st_mtime_ns


def free_name(path: Path) -> Path:
    """path, or path with a number when something has that name."""
    found, number = path, 2
    while found.exists() or found.is_symlink():
        found = path.with_name(f"{path.stem} ({number}){path.suffix}")
        number += 1
    return found


# sync_file_range: wait before, write, wait after.
WRITE_AND_WAIT = 1 | 2 | 4


def _write_out(path: Path) -> None:
    """The file's data, without its metadata: that takes a journal commit."""
    fd = os.open(path, os.O_RDONLY)
    try:
        libc = ctypes.CDLL(None, use_errno=True)
        libc.sync_file_range.argtypes = (ctypes.c_int, ctypes.c_int64, ctypes.c_int64, ctypes.c_uint)
        if libc.sync_file_range(fd, 0, 0, WRITE_AND_WAIT) != 0:
            code = ctypes.get_errno()
            if code not in (errno.EINVAL, errno.ENOSYS, errno.ESPIPE):
                raise OSError(code, os.strerror(code), str(path))
    finally:
        os.close(fd)


def _flush(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def sync(paths: Iterable[Path]) -> None:
    """These files are on the drive on return; raises when one is not. Not
    syncfs, which also waits for whatever else writes there, a Steam download for one."""
    found = list(paths)
    files = [path for path in found if not path.is_symlink()]
    # All data first: one commit then covers every file, not one commit each.
    for path in files:
        _write_out(path)
    for path in (*files, *sorted({path.parent for path in found})):
        _flush(path)


def make_folder(folder: Path, like: Path) -> None:
    """A new folder is as private as like; one already there stays as it is."""
    if folder.is_dir():
        return
    folder.mkdir(parents=True, exist_ok=True)
    # Not every card's file system has permissions. The owner can always write, for the files to come.
    with suppress(OSError):
        folder.chmod(stat.S_IMODE(like.stat().st_mode) | stat.S_IRWXU)


def copy(path: Path, target: Path) -> None:
    """target appears only once it is whole. Call sync before deleting path."""
    scratch = target.with_name(f".{target.name}.armada-{os.getpid()}")
    try:
        shutil.copy2(path, scratch)
        if scratch.stat().st_size != path.stat().st_size:
            raise OSError(f"copy of {path.name} is incomplete")
        os.replace(scratch, target)
    finally:
        scratch.unlink(missing_ok=True)


def move(path: Path, target: Path) -> None:
    """One file, to another drive too."""
    if device(path) == device(target):
        os.replace(path, target)
        return
    copy(path, target)
    sync([target])
    path.unlink()
