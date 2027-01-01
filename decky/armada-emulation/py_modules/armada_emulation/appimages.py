"""The version an AppImage carries inside, read from its squashfs without
running it. Runs in the user worker: the files are the user's."""

from __future__ import annotations

import re
import shutil
import struct
import subprocess
from pathlib import Path

_TIMEOUT = 10


def squashfs_offset(path: Path) -> int | None:
    """Where the image starts: right after the ELF runtime, at its section headers' end."""
    with path.open("rb") as handle:
        header = handle.read(64)
    if len(header) < 64 or header[:4] != b"\x7fELF":
        return None
    order = "<" if header[5] == 1 else ">"
    if header[4] == 2:
        (start,) = struct.unpack_from(order + "Q", header, 0x28)
        size, count = struct.unpack_from(order + "HH", header, 0x3A)
    else:
        (start,) = struct.unpack_from(order + "I", header, 0x20)
        size, count = struct.unpack_from(order + "HH", header, 0x2E)
    return start + size * count


def _unsquashfs(*args: str) -> str:
    result = subprocess.run(["unsquashfs", *args], capture_output=True, text=True, timeout=_TIMEOUT, check=False)
    return result.stdout if result.returncode == 0 else ""


def embedded_version(path: Path) -> str | None:
    """X-AppImage-Version from the .desktop file, else the newest AppStream release."""
    if not shutil.which("unsquashfs") or not path.is_file():
        return None
    offset = squashfs_offset(path)
    if offset is None:
        return None
    names = [line.strip().removeprefix("squashfs-root/") for line in _unsquashfs("-o", str(offset), "-l", str(path)).splitlines()]
    desktop = [name for name in names if name.endswith(".desktop") and "/" not in name]
    metainfo = [name for name in names if re.search(r"(metainfo|appdata)/[^/]+\.xml$", name)]
    for name in desktop:
        found = re.search(r"^X-AppImage-Version=(\S+)", _unsquashfs("-o", str(offset), "-cat", str(path), name), re.MULTILINE)
        if found:
            return found.group(1)
    for name in metainfo:
        # AppStream lists releases newest first.
        found = re.search(r"<release\b[^>]*\bversion=\"([^\"]+)\"", _unsquashfs("-o", str(offset), "-cat", str(path), name))
        if found:
            return found.group(1)
    return None


def versions(paths: dict[str, str]) -> dict[str, str]:
    """Embedded version per id, for the AppImages that carry one."""
    found = {}
    for key, value in paths.items():
        try:
            version = embedded_version(Path(value))
        except (OSError, subprocess.SubprocessError, struct.error):
            version = None
        # Some builds stamp a placeholder instead of their version.
        if version and version.lower() not in ("unknown", "none", "0"):
            found[key] = version
    return found
