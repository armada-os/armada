"""Syncthing ignore patterns for the Emulation home's data, from each emulator's
layout.json: a .stignore in each data/<folder>, for a share of that emulator,
or one in data/ for a share of all of them, as the user chose. A .stignore is
Armada's while it holds only patterns of the kind Armada writes; one with
anything else is the user's and stays. Runs in the user worker."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from . import defs, layout

NAME = ".stignore"
# Where the .stignore files go: none, data/ only, or each data/<folder>.
MODES = ("off", "data", "emulator")
DEFAULT = "off"
# What earlier versions wrote, for a share's .stignore to #include.
EARLIER = ".stignore-armada"
EARLIER_HEADER = "// Written by Armada Emulation and rewritten when it updates."


def emulators() -> list[dict[str, Any]]:
    return [*defs.emulators(), layout.PICO8]


def item_patterns(item: dict[str, Any], states: bool = True) -> list[str]:
    """Paths under one layout entry to sync, relative to it, "" for all of it:
    what its sync names, else all of a saves or states entry (its globs for
    the emulator's whole folder)."""
    if item["holds"] == "states" and not states:
        return []
    sync = item.get("sync")
    if isinstance(sync, list):
        return list(sync)
    if item["path"] == ".":
        # The emulator's whole folder: only its save and state files.
        return [*(item.get("saves") or []), *((item.get("states") or []) if states else [])]
    return [""] if sync is True or item["holds"] in ("saves", "states") else []


def patterns(emulator: dict[str, Any]) -> list[str]:
    """Paths under data/<folder> to sync."""
    found = []
    for item in (emulator.get("home") or {}).get("folders") or []:
        base = "" if item["path"] == "." else item["path"]
        found += [f"{base}/{part}" if base and part else base or part for part in item_patterns(item)]
    return list(dict.fromkeys(found))


def unsynced(emulator: dict[str, Any]) -> list[str]:
    """Paths under data/<folder> left out of what patterns syncs: caches inside a synced folder."""
    found = []
    for item in (emulator.get("home") or {}).get("folders") or []:
        base = "" if item["path"] == "." else item["path"]
        found += [f"{base}/{part}" if base else part for part in item.get("nosync") or []]
    return list(dict.fromkeys(found))


def _text(left_out: list[str], synced: list[str]) -> str:
    # Syncthing takes the first pattern that matches: what is left out comes before what syncs.
    return "".join(f"/{path}\n" for path in left_out) + "".join(f"!/{path}\n" for path in synced) + "*\n"


def emulator_text(emulator: dict[str, Any]) -> str:
    return _text(unsynced(emulator), patterns(emulator))


def all_text(chosen: list[dict[str, Any]]) -> str:
    return _text([f"{layout.folder(emulator)}/{path}" for emulator in chosen for path in unsynced(emulator)],
                 [f"{layout.folder(emulator)}/{path}" for emulator in chosen for path in patterns(emulator)])


def _ours(text: str) -> bool:
    """Patterns as Armada writes them, or none: Syncthing can leave an empty file."""
    lines = text.splitlines()
    if not text.strip():
        return True
    return lines[-1] == "*" and all(line.startswith(("!/", "/")) for line in lines[:-1])


def _write(path: Path, text: str) -> bool:
    if path.is_symlink() or path.exists() and not path.is_file():
        return False
    if path.is_file():
        current = path.read_text(encoding="utf-8", errors="replace")
        if current == text or not _ours(current):
            return False
    scratch = path.with_name(path.name + ".tmp")
    scratch.write_text(text, encoding="utf-8")
    scratch.replace(path)
    return True


def _remove(path: Path) -> bool:
    """Armada's file goes; an empty one may be Syncthing's and stays."""
    if path.is_symlink() or not path.is_file():
        return False
    current = path.read_text(encoding="utf-8", errors="replace")
    if not current.strip() or not _ours(current):
        return False
    path.unlink()
    return True


def _earlier(folder: Path, text: str | None) -> None:
    """The file an earlier version wrote: kept up to date while the share's
    .stignore includes it, else removed."""
    earlier = folder / EARLIER
    if not earlier.is_file() or earlier.is_symlink():
        return
    current = earlier.read_text(encoding="utf-8", errors="replace")
    if not current.startswith(EARLIER_HEADER):
        return
    stignore = folder / NAME
    if stignore.is_file() and any(line.strip() == f"#include {EARLIER}"
                                  for line in stignore.read_text(encoding="utf-8", errors="replace").splitlines()):
        if text is None:
            return
        header = "".join(line + "\n" for line in current.splitlines() if line.startswith("//"))
        if current != header + text:
            scratch = earlier.with_name(earlier.name + ".tmp")
            scratch.write_text(header + text, encoding="utf-8")
            scratch.replace(earlier)
        return
    earlier.unlink()


def write(mode: str = DEFAULT) -> int:
    """For the data folders there are, where mode puts them; Armada's files
    elsewhere are removed. Returns how many files changed."""
    data = layout.emulation() / layout.DATA
    if not data.is_dir():
        return 0
    present = [emulator for emulator in emulators()
               if patterns(emulator) and (data / layout.folder(emulator)).is_dir() and not (data / layout.folder(emulator)).is_symlink()]
    changed = 0
    for folder, text, wanted in [*((data / layout.folder(emulator), emulator_text(emulator), mode == "emulator") for emulator in present),
                                 (data, all_text(present), mode == "data")]:
        changed += _write(folder / NAME, text) if wanted else _remove(folder / NAME)
        _earlier(folder, text if wanted else None)
    return changed
