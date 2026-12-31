"""Each emulator's captured default configs, in its folder's stock/."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from . import defs


def _paths(variant: Any) -> list[str]:
    values: list[str] = []
    for value in variant.values() if isinstance(variant, dict) else ():
        values += [item for item in (value if isinstance(value, list) else [value]) if isinstance(item, str)]
    return values


def relative(emulator: dict[str, Any], variant: str | None, name: str) -> str | None:
    """Where a variant keeps a file: a path it names, else beside its config."""
    chosen = (emulator.get("paths") or {}).get(variant) or {}
    named = next((path for path in _paths(chosen) if Path(path).name == name), None)
    if named is None and isinstance(chosen.get("config"), str):
        named = (Path(chosen["config"]).parent / name).as_posix()
    return named


def primary(emulator: dict[str, Any]) -> str | None:
    """The variant stock/ is laid out by."""
    variants = emulator.get("paths") or {}
    return next((key for key, value in variants.items() if isinstance(value, dict) and value.get("primary")), next(iter(variants), None))


def _place(emulator: dict[str, Any], name: str) -> Path | None:
    place = relative(emulator, primary(emulator), name)
    return defs.folder(emulator["id"]) / "stock" / place if place else None


def text(emulator: dict[str, Any], name: str) -> str | None:
    path = _place(emulator, name)
    return path.read_text(encoding="utf-8") if path is not None and path.is_file() else None


def names(emulator: dict[str, Any], folder: str) -> list[str]:
    """The stock files under a folder, as names beside the config."""
    root = _place(emulator, folder)
    if root is None or not root.is_dir():
        return []
    return sorted(f"{folder}/{path.relative_to(root).as_posix()}" for path in root.rglob("*") if path.is_file())
