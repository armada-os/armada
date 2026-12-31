"""RetroArch reads its assets from its Flatpak, which nothing can be added to.
Once the downloaded ones are there, it reads those."""

from __future__ import annotations

import json
from pathlib import Path

from . import defs, settings

RETROARCH = "retroarch"
INFO = "_libretro.info"
BUNDLED = "/app/share/libretro/"
# Key: (folder in the Flatpak, folder beside the config). Its filters and cursors
# are not downloaded.
FOLDERS = {
    "assets_directory": ("assets", "assets"),
    "cheat_database_path": ("database/cht", "database/cht"),
    "content_database_path": ("database/rdb", "database/rdb"),
    "libretro_info_path": ("info", "info"),
    "overlay_directory": ("overlays", "overlays"),
    "video_shader_dir": ("shaders", "shaders"),
}


def _release_info() -> set[str]:
    """Info files that come with one core, which say nothing about the rest."""
    cores = json.loads((defs.data_dir() / "retroarch-core-config.json").read_text(encoding="utf-8")).get("cores") or {}
    return {name for core in cores.values() for name in ((core.get("github") or {}).get("files") or {}) if name.endswith(INFO)}


def _ready(folder: Path) -> bool:
    if not folder.is_dir():
        return False
    ignored = _release_info() if folder.name == "info" else set()
    return any(path.name not in ignored for path in folder.iterdir())


def use(config: Path, kind: str) -> None:
    """In the user's process. A folder the user chose is left alone."""
    from . import formats  # worker only: formats needs tomllib and xml.etree
    if not config.is_file():
        return
    target = config.resolve()
    before = text = target.read_text(encoding="utf-8")
    for key, (bundled, own) in FOLDERS.items():
        place, folder = {"property": key}, config.parent / own
        current = formats.get(kind, text, place)
        if (current is None or str(current).rstrip("/") == BUNDLED + bundled) and _ready(folder):
            text = formats.set(kind, text, place, str(folder))
    if text != before:
        settings.replace_text(target, text)
