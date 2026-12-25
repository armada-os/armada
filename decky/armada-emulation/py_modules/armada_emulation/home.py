"""The Emulation home: ~/Emulation, either a folder or a link to one on a card,
holding the BIOS and ROM folders and each emulator's data (layout.py)."""

from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Any, Iterable

from armada_apps.paths import user_home

from . import defs, layout, migrate
from .report import ProgressCallback, SetupReport, display_path, timestamp

TOP_LEVEL = ("bios", "roms", "data")


def default_home() -> Path:
    return user_home() / "Emulation"


def is_set_up() -> bool:
    """Whether the Files tab has set it up: a lone ~/Emulation some emulator
    created does not count, nor a link to a missing card."""
    return all((default_home() / name).is_dir() for name in TOP_LEVEL)


def in_use() -> bool:
    """Turned on, and its folders are there."""
    from . import prefs
    return prefs.get()["emulationHome"] and is_set_up()


def _link_broken() -> bool:
    current = default_home()
    try:
        return current.is_symlink() and not current.exists()
    except OSError:  # a card pulled out while mounted
        return True


def missing_target() -> str | None:
    """Where the Emulation home in use should be, while its card is not inserted."""
    from . import prefs
    if not _link_broken() or not prefs.get()["emulationHome"]:
        return None
    return str(default_home().resolve(strict=False))


def _ensure_dir(path: Path) -> None:
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        path.unlink(missing_ok=True)
    path.mkdir(parents=True, exist_ok=True)


# Armada mounts cards under /run/media, which /media links to; "armada" is the
# per-user folder udisks keeps beside the card links.
def _media_mounts() -> list[Path]:
    root = Path("/media")
    if not root.is_dir():
        return []
    mounts = [entry for entry in root.iterdir() if entry.is_dir() and entry.name.lower() != "armada"]
    return sorted(mounts, key=lambda path: path.name.lower())


def _targets() -> list[dict[str, Any]]:
    targets: list[dict[str, Any]] = [{"kind": "internal", "label": "Internal Storage", "path": str(default_home())}]
    for mount in _media_mounts():
        path = mount / "Emulation"
        targets.append({"kind": "external", "label": f"External Storage ({mount.name})", "path": str(path),
                        "existing": path.is_dir()})
    return targets


def _location(path: Path) -> str:
    # A card that is gone still counts as external through its mount path.
    resolved = path.resolve(strict=False)
    roots = {Path("/media"), Path("/run/media"), *(mount.resolve(strict=False) for mount in _media_mounts())}
    return "external" if any(resolved == root or root in resolved.parents for root in roots) else "internal"


def _active_target(current: Path, targets: list[dict[str, Any]]) -> str | None:
    # ~/Emulation resolves to the card when it links there, so only a real
    # folder counts as internal.
    if not current.is_symlink():
        return str(current)
    resolved = current.resolve(strict=False)
    for target in targets:
        if target["kind"] == "external" and Path(target["path"]).resolve(strict=False) == resolved:
            return target["path"]
    return None


def get_emulation_home_state(saves: list[str] | None = None) -> dict[str, Any]:
    """saves: migrate.pending's names, when the caller has them already."""
    from . import prefs
    enabled = prefs.get()["emulationHome"]
    if saves is None:
        saves = migrate.pending() if enabled else []
    targets = _targets()
    current = default_home()
    broken = _link_broken()
    # A ~/Emulation some emulator created is still to be set up, and so is a
    # card's Emulation folder until ~/Emulation links to it.
    if not enabled or (not broken and not is_set_up()):
        return {
            "state": "setup",
            "currentPath": None,
            "realPath": None,
            "physicalPath": None,
            "location": None,
            "isSymlink": False,
            "isSymlinkValid": True,
            "targets": targets,
            "activeTarget": None,
            "setUp": False,
            "saves": saves,
            "oldLayout": _old_layout(current if current.exists() else None),
        }

    is_symlink = current.is_symlink()
    return {
        "state": "info",
        "currentPath": display_path(current),
        "realPath": display_path(current.resolve(strict=False)) if is_symlink else None,
        "physicalPath": str(current.resolve(strict=False)),
        "location": _location(current),
        "isSymlink": is_symlink,
        "isSymlinkValid": not broken,
        "targets": targets,
        "activeTarget": None if broken else _active_target(current, targets),
        "setUp": not broken,
        "saves": saves,
        "oldLayout": False,
    }


def remove_emulation_home_link(*, dry_run: bool = False, progress: ProgressCallback | None = None) -> dict[str, Any]:
    link = default_home()
    report = SetupReport("remove_emulation_home_link", progress=progress)

    if not link.is_symlink() and not link.is_file():
        report.add("No Emulation symlink to remove")
        report.update(summary="No Emulation symlink to remove")
        return report.as_dict()

    report.add(f"Removing Emulation symlink: {display_path(link)}", percent=50)
    if not dry_run:
        link.unlink(missing_ok=True)
    report.add("Removed Emulation symlink", percent=100)
    report.update(summary="Removed Emulation symlink")
    return report.as_dict()


def _old_layout(current: Path | None) -> bool:
    """The earlier layout (saves and storage), which a new setup moves from."""
    return current is not None and all((current / name).is_dir() for name in ("bios", "roms")) and any(
        (current / name).is_dir() for name in migrate.OLD_ROOTS)


def create_emulation_folder(*, emulation_root: str | None = None, dry_run: bool = False,
                            installed: Iterable[str] = (), progress: ProgressCallback | None = None) -> dict[str, Any]:
    home = user_home()
    default = default_home()
    emu_home = Path(emulation_root) if emulation_root else default
    if emulation_root and emulation_root not in {target["path"] for target in _targets()}:
        raise ValueError("This location is no longer available. Insert its storage and try again.")

    report = SetupReport("create_emulation_folder", progress=progress)
    if dry_run:
        report.add("Mode: dry-run")
        report.add("Done", percent=100)
        report.update(summary=f"Dry run: would prepare {emu_home}")
        return report.as_dict()

    report.add(f"Preparing Emulation root: {emu_home}", percent=10)
    _ensure_dir(emu_home)
    if emu_home != default:
        if default.is_symlink() or default.is_file():
            default.unlink(missing_ok=True)
        elif default.exists():
            # Never delete what the user had: park it beside the new link.
            backup = home / f"Emulation_Backup_{timestamp()}"
            if backup.exists() or backup.is_symlink():
                backup = home / f"Emulation_Backup_{timestamp()}_2"
            shutil.move(str(default), str(backup))
            report.add(f"Moved existing Emulation folder to backup: {display_path(backup)}", percent=15)
            report.update(movedTo=display_path(backup))
        os.symlink(str(emu_home), str(default))

    for child in TOP_LEVEL:
        # roms may link to a folder the user picked.
        if not (emu_home / child).is_dir():
            _ensure_dir(emu_home / child)
    report.add("Created top-level directories", percent=40)

    made = layout.rom_folders(emulator for emulator in defs.emulators() if emulator["id"] in installed)
    report.add(f"Prepared ROM directories ({made})", percent=70)

    report.add("Done", percent=100)

    report.update(summary=f"Emulation folder prepared at {display_path(emu_home)}", path=display_path(emu_home))
    return report.as_dict()


MOVE_SCRATCH = ".Emulation.armada-move"
OLD_SCRATCH = ".Emulation.armada-old"


def _walk(root: Path) -> Iterable[tuple[Path, list[str], list[str]]]:
    for folder, dirs, names in os.walk(root):
        # A link to a folder is copied as a link, never followed.
        links = [name for name in dirs if os.path.islink(os.path.join(folder, name))]
        dirs[:] = sorted(name for name in dirs if name not in links)
        yield Path(folder), dirs, sorted(names + links)


def _copy_file(path: Path, target: Path) -> None:
    scratch = target.with_name(f".{target.name}.armada-{os.getpid()}")
    try:
        shutil.copy2(path, scratch)
        if scratch.stat().st_size != path.stat().st_size:
            raise OSError(f"copy of {path.name} is incomplete")
        os.replace(scratch, target)
    finally:
        scratch.unlink(missing_ok=True)


def _same_file(left: Path, right: Path) -> bool:
    import filecmp
    return left.stat().st_size == right.stat().st_size and filecmp.cmp(left, right, shallow=False)


def _copy_tree(source: Path, target: Path, conflicts: Path, step: Any) -> tuple[int, list[str]]:
    """Every file of source into target, which may hold files already: where
    both have a file and they differ, the newer one is used and the other goes
    to conflicts. Returns the clashes and what failed."""
    clashes, problems = 0, []
    for folder, _dirs, names in _walk(source):
        there = target / folder.relative_to(source)
        try:
            there.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            problems.append(f"ERROR {display_path(there)}: {error}")
            continue
        for name in names:
            path, dest = folder / name, there / name
            try:
                if path.is_symlink():
                    if not (dest.exists() or dest.is_symlink()):
                        os.symlink(os.readlink(path), dest)
                elif path.is_file():
                    if dest.is_file() and not dest.is_symlink() and _same_file(path, dest):
                        pass
                    elif dest.exists() or dest.is_symlink():
                        parked = conflicts / dest.relative_to(target)
                        parked.parent.mkdir(parents=True, exist_ok=True)
                        if path.stat().st_mtime > dest.stat().st_mtime:
                            os.replace(dest, parked)
                            _copy_file(path, dest)
                        else:
                            _copy_file(path, parked)
                        clashes += 1
                    else:
                        _copy_file(path, dest)
            except OSError as error:
                problems.append(f"ERROR {display_path(path)}: {error}")
            step(1)
    return clashes, problems


def _remove(path: Path) -> bool:
    try:
        if path.is_symlink() or path.is_file():
            path.unlink()
        elif path.exists():
            shutil.rmtree(path)
    except OSError:
        return False
    return True


def move_home(*, emulation_root: str | None, mode: str, dry_run: bool = False, progress: ProgressCallback | None = None) -> dict[str, Any]:
    """~/Emulation to another location. move copies everything there, checks
    it and only then points ~/Emulation at it and deletes the old copy; a
    failure leaves the old one in use. link points ~/Emulation at a card's
    Emulation folder that is there already, as create_emulation_folder does."""
    targets = _targets()
    chosen = next((target for target in targets if target["path"] == emulation_root), None)
    if chosen is None:
        raise ValueError("This location is no longer available. Insert its storage and try again.")
    if mode == "link":
        if chosen["kind"] != "external" or not chosen.get("existing"):
            raise ValueError("There is no Emulation folder there to use.")
        return create_emulation_folder(emulation_root=emulation_root, dry_run=dry_run, progress=progress)
    if mode != "move":
        raise ValueError(f"Unknown mode: {mode}")

    current = default_home()
    if not current.exists():
        raise RuntimeError("The Emulation home is not available. Insert its storage and try again.")
    source = current.resolve()
    internal = chosen["kind"] == "internal"
    if internal and not current.is_symlink():
        raise ValueError("The Emulation home is already on internal storage.")
    dest = user_home() / MOVE_SCRATCH if internal else Path(chosen["path"])
    if not internal and dest.resolve(strict=False) == source:
        raise ValueError("The Emulation home is already there.")

    report = SetupReport("move_emulation_home", progress=progress)
    report.add("Counting files", percent=0)
    total = max(1, sum(len(names) for _folder, _dirs, names in _walk(source)))
    if dry_run:
        report.add(f"Mode: dry-run, would move {total} files to {display_path(Path(chosen['path']))}", percent=100)
        return report.as_dict()
    needed = sum((folder / name).stat().st_size for folder, _dirs, names in _walk(source) for name in names
                 if (folder / name).is_file() and not (folder / name).is_symlink())
    free_at = dest.parent if not dest.exists() else dest
    if shutil.disk_usage(free_at).free < needed:
        raise RuntimeError(f"Not enough space: {needed // (1 << 20)} MB needed")

    done = [0, -1]

    def step(count: int) -> None:
        done[0] += count
        percent = min(95, done[0] * 95 // total)
        if percent != done[1]:
            done[1] = percent
            report.add(f"Moved {done[0]} of {total} files", percent=percent)

    made = not dest.exists()
    if internal and not made:
        _remove(dest)
        made = True
    conflicts = Path(migrate.CONFLICTS) / f"move-{timestamp()}"
    conflicts_root = dest / conflicts
    clashes, problems = _copy_tree(source, dest, conflicts_root, step)
    if problems:
        if made:
            _remove(dest)
        for line in problems[:50]:
            report.add(line)
        raise RuntimeError(f"{len(problems)} files could not be copied. The Emulation home was not moved. " + problems[0].removeprefix("ERROR "))

    report.add("Switching to the new location", percent=96)
    if internal:
        current.unlink()
        os.rename(dest, current)
    elif current.is_symlink():
        scratch = user_home() / f".Emulation.armada-link-{os.getpid()}"
        scratch.unlink(missing_ok=True)
        os.symlink(str(dest), str(scratch))
        os.replace(scratch, current)
    else:
        parked = user_home() / OLD_SCRATCH
        _remove(parked)
        os.rename(current, parked)
        os.symlink(str(dest), str(current))
        source = parked

    report.add("Deleting the old copy", percent=98)
    left = [] if _remove(source) else [display_path(source)]
    report.add("Done", percent=100)
    report.update(summary=f"Moved to {display_path(Path(chosen['path']))}", path=chosen["path"], source=str(source),
                  conflicts=clashes, conflictsPath=display_path(current / conflicts) if clashes else None, left=left)
    return report.as_dict()
