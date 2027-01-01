"""ARMSX2 has no setting for folder memory cards: a slot is one when its path is
a folder. Otherwise it makes a file there, so the folders are made first."""

from __future__ import annotations

from pathlib import Path

ARMSX2 = "armsx2"
SUPERBLOCK = "_pcsx2_superblock"
MISSING = {"MemoryCards": "memcards", "Slot1_Filename": "Mcd001.ps2", "Slot2_Filename": "Mcd002.ps2"}


def is_blank(card: Path) -> bool:
    """Nothing but the empty superblock a new card has."""
    return card.is_dir() and not card.is_symlink() and all(
        path.name == SUPERBLOCK and path.is_file() and path.stat().st_size == 0 for path in card.iterdir())


def create(config: Path, kind: str) -> None:
    """In the user's process. A card that exists, file or folder, is left alone."""
    from . import formats  # worker only: formats needs tomllib and xml.etree
    if not config.is_file():
        return
    config = config.resolve()
    text = config.read_text(encoding="utf-8")

    def value(section: str, key: str) -> str:
        found = formats.get(kind, text, {"section": section, "property": key})
        return MISSING.get(key, "") if found is None else str(found).strip()

    folder = Path(value("[Folders]", "MemoryCards"))
    if not folder.is_absolute():
        folder = config.parent.parent / folder
        folder.mkdir(parents=True, exist_ok=True)
    if not folder.is_dir():
        return  # an unplugged card
    for slot in ("Slot1", "Slot2"):
        name = value("[MemoryCards]", slot + "_Filename")
        card = folder / name
        if not name or Path(name).name != name or value("[MemoryCards]", slot + "_Enable").lower() == "false" or card.exists() or card.is_symlink():
            continue
        card.mkdir()
        (card / SUPERBLOCK).touch()
