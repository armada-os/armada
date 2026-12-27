"""Moving data into ~/Emulation/data/<folder>: from the earlier layout (saves/
and storage/, also made by an earlier setup script) and from the emulators' own
folders. Runs in the user worker.

On one file system a move is a rename. Across file systems it is a copy,
checked by size; the originals go once every copy is on the drive, or stay
beside their link when the user asked. A folder the user linked elsewhere is
copied, never emptied. Where both places have a file and they differ, the newer
one is used and the other goes to ~/Emulation/conflicts/<time>/<id>."""

from __future__ import annotations

import filecmp
import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Iterator

from . import defs, fileops, layout, memcards
from .report import ProgressCallback, SetupReport, display_path

CONFLICTS = layout.CONFLICTS
KEPT_SUFFIX = ".before-emulation-home"

# (folder under the Emulation home in the earlier layout, emulator, where it goes
# under its data folder). Matched without regard to case: both MAME and mame exist.
OLD: tuple[tuple[str, str, str], ...] = (
    ("saves/pcsx2/saves", "armsx2", "memcards"),
    ("saves/pcsx2/states", "armsx2", "sstates"),
    # The earlier script moved them here, where its own config did not look.
    ("storage/pcsx2/saves", "armsx2", "memcards"),
    ("storage/pcsx2/states", "armsx2", "sstates"),
    # Likewise: Azahar kept using its own sdmc.
    ("storage/azahar/sdmc", "azahar", "sdmc"),
    ("saves/azahar/states", "azahar", "states"),
    ("storage/bigpemu", "bigpemu", "."),
    ("saves/bigpemu/saves", "bigpemu", "."),
    ("saves/bigpemu/states", "bigpemu", "."),
    ("storage/cemu/mlc01", "cemu", "mlc01"),
    ("saves/cemu/saves", "cemu", "mlc01/usr/save"),
    ("saves/dolphin/StateSaves", "dolphin", "StateSaves"),
    ("saves/dolphin/Wii", "dolphin", "Wii"),
    ("saves/duckstation/saves", "duckstation", "memcards"),
    ("saves/duckstation/states", "duckstation", "savestates"),
    ("saves/flycast/saves", "flycast", "."),
    ("saves/flycast/states", "flycast", "."),
    ("storage/mame", "mame", "."),
    ("saves/mame/saves", "mame", "nvram"),
    ("saves/mame/states", "mame", "sta"),
    ("saves/melonds/saves", "melonds", "saves"),
    ("saves/melonds/states", "melonds", "states"),
    ("storage/melonds/cheats", "melonds", "cheats"),
    ("saves/ppsspp/saves", "ppsspp", "PSP/SAVEDATA"),
    ("saves/ppsspp/states", "ppsspp", "PSP/PPSSPP_STATE"),
    ("storage/ppsspp/PSP", "ppsspp", "PSP"),
    ("saves/retroarch/saves", "retroarch", "saves"),
    ("saves/retroarch/states", "retroarch", "states"),
    ("storage/retroarch", "retroarch", "."),
    ("storage/rpcs3/dev_hdd0", "rpcs3", "dev_hdd0"),
    ("saves/rpcs3/saves", "rpcs3", "dev_hdd0/home/00000001/savedata"),
    ("saves/scummvm/saves", "scummvm", "saves"),
    ("storage/vita3k/ux0", "vita3k", "ux0"),
    ("storage/xemu", "xemu", "."),
    ("roms/xbox360/content", "xenia-edge", "content"),
    # Its data folder was named after its id.
    ("data/xenia-edge", "xenia-edge", "."),
    ("saves/ymir/saves", "ymir", "backup"),
    ("saves/ymir/states", "ymir", "savestates"),
    ("storage/pico-8", "pico-8", "."),
)
OLD_ROOTS = layout.EARLIER
# Links the earlier layout made in it, to the emulators' own folders or to other
# folders in it. Only these go; one the user made stays.
OLD_LINKS = (
    ("storage/bigpemu", "bigpemu"), ("storage/pico-8", "pico-8"), ("storage/vita3k/ux0", "vita3k"),
    ("saves/dolphin/GC", "dolphin"), ("saves/dolphin/StateSaves", "dolphin"), ("saves/dolphin/Wii", "dolphin"),
    ("saves/ppsspp/saves", "ppsspp"), ("saves/ppsspp/states", "ppsspp"),
    ("saves/azahar/saves", "azahar"), ("saves/bigpemu/saves", "bigpemu"), ("saves/bigpemu/states", "bigpemu"),
    ("saves/cemu/saves", "cemu"), ("saves/rpcs3/saves", "rpcs3"),
)
# The earlier script moved every .bin of Flycast's, not only the VMUs; the rest
# belong in its own folder.
FLYCAST_SAVES = ("*vmu_save_*.bin", "*.state")
# mGBA saves beside the ROM when no folder is set.
MGBA_ROMS = ("gb", "gbc", "gba", "gbh", "gbch", "gbah")
MGBA_FILES = {".sav": "saves", **{f".ss{slot}": "states" for slot in range(10)}}


@dataclass
class Move:
    source: Path
    target: Path
    # Relative globs to take from source; empty is all of it.
    only: tuple[str, ...] = ()
    # From the emulator's own folder: kept beside the link when asked.
    own: bool = False
    # From where the user linked the own folder: the files there stay.
    copy: bool = False
    # That link, when the emulator needs one into the Emulation home in its place.
    link: Path | None = None


@dataclass
class Plan:
    emulator: dict[str, Any]
    moves: list[Move] = field(default_factory=list)
    # Data left in the earlier layout, which reorganize moves.
    earlier: bool = False

    @property
    def id(self) -> str:
        return self.emulator["id"]


def emulators() -> list[dict[str, Any]]:
    return [*defs.emulators(), layout.PICO8]


def _find(root: Path, relative: str) -> Path | None:
    """relative under root, each part matched without regard to case. root
    itself may be a link (to a card); links below it are not followed."""
    path = root
    for part in relative.split("/"):
        if (path != root and path.is_symlink()) or not path.is_dir():
            return None
        match = next((child for child in sorted(path.iterdir()) if child.name.lower() == part.lower()), None)
        if match is None:
            return None
        path = match
    return path


def _regular(path: Path) -> bool:
    return path.is_file() and not path.is_symlink()


def _blank(path: Path) -> bool:
    """A new card's empty superblock: moved over a used card it would unformat it."""
    return path.name == memcards.SUPERBLOCK and path.stat().st_size == 0


def _find_all(root: Path, relative: str) -> list[Path]:
    """Every folder at relative under root whose parts match without regard to case."""
    found = [root]
    for part in relative.split("/"):
        found = [child for path in found if path.is_dir() and (path == root or not path.is_symlink())
                 for child in sorted(path.iterdir()) if child.name.lower() == part.lower()]
    return found


def _files(source: Path, only: Iterable[str] = ()) -> Iterator[Path]:
    """Regular files, links never followed."""
    for path in _all_files(source, only):
        if not _blank(path) and not fileops.is_scratch(path):
            yield path


def _all_files(source: Path, only: Iterable[str] = ()) -> Iterator[Path]:
    if source.is_symlink():
        return
    if source.is_file():
        yield source
        return
    patterns = tuple(only)
    if patterns:
        seen = set()
        for pattern in patterns:
            for path in sorted(source.glob(pattern)):
                if path.is_file() and not path.is_symlink() and path not in seen:
                    seen.add(path)
                    yield path
        return
    for folder, dirs, names in os.walk(source):
        dirs[:] = sorted(name for name in dirs if not os.path.islink(os.path.join(folder, name)))
        for name in sorted(names):
            path = Path(folder) / name
            if path.is_file() and not path.is_symlink():
                yield path


def _old(emulation: Path) -> dict[str, list[Move]]:
    found: dict[str, list[Move]] = {}
    for old, app_id, where in OLD:
        base = emulation / layout.DATA / layout.folder(next(e for e in emulators() if e["id"] == app_id))
        only = FLYCAST_SAVES if app_id == "flycast" else ()
        for source in _find_all(emulation, old):
            if any(True for _ in _files(source)):
                found.setdefault(app_id, []).append(Move(source, base if where == "." else base / where, only))
    return found


def _own(emulator: dict[str, Any]) -> list[Move]:
    moves = []
    for entry in layout.entries(emulator):
        source = layout.source(entry)
        if source is None or not layout.has_data(source, entry):
            continue
        only = entry.files if entry.path == "." and not entry.file and entry.by == "setting" else ()
        linked = entry.own.is_symlink()
        moves.append(Move(source, entry.target, only, True, linked, entry.own if linked and entry.by == "link" else None))
    return moves


def _mgba(emulation: Path) -> list[Move]:
    moves = []
    base = emulation / layout.DATA / "mgba"
    for system in MGBA_ROMS:
        folder = _find(emulation, f"roms/{system}")
        # Each folder listed once: ROM folders hold thousands of files.
        for root, dirs, names in os.walk(folder) if folder else ():
            dirs[:] = sorted(name for name in dirs if not os.path.islink(os.path.join(root, name)))
            stems = {Path(name).stem for name in names if Path(name).suffix.lower() not in MGBA_FILES}
            for name in sorted(names):
                kind = MGBA_FILES.get(Path(name).suffix.lower())
                path = Path(root) / name
                if kind and path.stem in stems and _regular(path):
                    moves.append(Move(path, base / kind / name))
    return moves


def plans(only: Iterable[str] | None = None, before: bool = False) -> list[Plan]:
    """before: for an Emulation home still to be set up."""
    emulation = layout.emulation()
    if not before and not (emulation / layout.DATA).is_dir():
        return []
    old = _old(emulation)
    chosen = set(only) if only is not None else None
    found = []
    for emulator in emulators():
        if chosen is not None and emulator["id"] not in chosen:
            continue
        gci = emulator["id"] in GCI_SETTINGS and _gci_left(emulator, emulation)
        plan = Plan(emulator, [*old.get(emulator["id"], []), *_own(emulator)], emulator["id"] in old or gci)
        if emulator["id"] == "mgba":
            plan.moves += _mgba(emulation)
        if plan.moves or plan.earlier:
            found.append(plan)
    return found


def offered(in_home: Iterable[str] | None = None, before: bool = False) -> list[Plan]:
    """The plans to offer: not for an emulator already on the Emulation home's
    paths, unless its own folders have data the Emulation home lacks or could not be
    linked, or there is data in the earlier layout."""
    found = plans(before=before)
    if found and in_home is None:
        from . import layers  # Imports this module.
        in_home = layers.home_in_use()
    mapped = set(in_home or ())
    return [plan for plan in found if plan.id not in mapped or plan.earlier
            or any(layout.lacking(entry) or layout.unlinked(entry) for entry in layout.entries(plan.emulator))]


def pending(found: Iterable[Plan] | None = None) -> list[str]:
    """Names of the emulators with data to move, cheaply: no sizes. found is
    what offered already returned."""
    return sorted((plan.emulator.get("name") or plan.id for plan in (offered() if found is None else found)), key=str.lower)


_device = fileops.device


def _crosses(move: Move) -> bool:
    return move.copy or _device(move.source) != _device(move.target)


def _relative(move: Move, path: Path) -> Path:
    return Path(path.name) if move.source == path else path.relative_to(move.source)


def summary(plan: Plan) -> dict[str, Any]:
    size = count = 0
    for move in plan.moves:
        for path in _files(move.source, move.only):
            size += path.stat().st_size
            count += 1
    return {"id": plan.id, "name": plan.emulator.get("name") or plan.id, "bytes": size, "files": count,
            "copies": any(_crosses(move) for move in plan.moves),
            "sources": sorted({display_path(move.source) for move in plan.moves})}


def preview(root: str | None = None) -> list[dict[str, Any]]:
    """root: where an Emulation home still to be set up would be."""
    device = _device(Path(root)) if root is not None else None
    found = []
    for plan in offered(before=root is not None):
        item = summary(plan)
        if device is not None:
            item["copies"] = any(move.copy or _device(move.source) != device for move in plan.moves)
        found.append(item)
    return sorted(found, key=lambda item: item["name"].lower())


def _same(left: Path, right: Path) -> bool:
    return left.stat().st_size == right.stat().st_size and filecmp.cmp(left, right, shallow=False)


def _place(path: Path, target: Path, cross: bool, keep: bool) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if keep:
        fileops.copy(path, target)
    elif cross:
        fileops.move(path, target)
    else:
        os.replace(path, target)


class _Originals:
    """Files whose copies are made. They are deleted together, once every copy
    is on the drive: a move that stops before that leaves them all in place."""

    def __init__(self) -> None:
        self.copied: list[tuple[Path, Path, tuple[int, int] | None]] = []

    def add(self, path: Path, target: Path, stamp: tuple[int, int] | None) -> None:
        """stamp: the file's from before it was copied."""
        self.copied.append((path, target, stamp))

    def delete(self, name: str) -> list[str]:
        problems = []
        try:
            for index, (path, target, stamp) in enumerate(self.copied):
                now = fileops.stamp(path)
                if now is not None and now != stamp:
                    _place(path, target, True, True)
                    self.copied[index] = (path, target, now)
            fileops.sync(target for _, target, _ in self.copied)
        except OSError as error:
            return [f"ERROR {name}: {error}"]
        for path, _, stamp in self.copied:
            now = fileops.stamp(path)
            if now is not None and now != stamp:
                problems.append(f"ERROR {name} {path.name}: it changed while it was moving")
                continue
            try:
                path.unlink(missing_ok=True)
            except OSError as error:
                problems.append(f"ERROR {name} {path.name}: {error}")
        return problems


def _prune(folder: Path, stop: Path) -> None:
    """Empty folders left by the moves, up to stop."""
    if folder.is_symlink() or not folder.is_dir():
        return
    # Tidying only: a folder that cannot go stays, and the move still succeeds.
    try:
        for path in sorted((Path(root) for root, _, _ in os.walk(folder)), key=lambda p: len(p.parts), reverse=True):
            if path.is_dir() and not path.is_symlink() and not any(path.iterdir()):
                path.rmdir()
        while folder != stop and folder.is_dir() and not folder.is_symlink() and not any(folder.iterdir()):
            folder.rmdir()
            folder = folder.parent
    except OSError:
        pass


def _move(plan: Plan, move: Move, keep: bool, emulation: Path, aside: Path, step: Callable[[int], None]) -> tuple[int, int, list[str]]:
    moved = conflicts = 0
    problems = []
    name = plan.emulator.get("name") or plan.id
    if fileops.same_place(move.source, move.target):
        return 0, 0, []
    cross = _crosses(move)
    keep = move.copy or (keep and move.own and cross)
    # A whole folder on one file system, with nothing yet where it goes: one rename.
    if not cross and not move.only and move.source.is_dir() and not move.target.exists():
        files = sum(1 for _ in _files(move.source))
        move.target.parent.mkdir(parents=True, exist_ok=True)
        os.rename(move.source, move.target)
        step(files)
        return files, 0, []
    fileops.clear_scratch(move.target)
    originals = _Originals()
    for path in list(_files(move.source, move.only)):
        target = move.target / _relative(move, path) if move.source.is_dir() else move.target
        try:
            if target.exists() and fileops.same_place(path, target):
                step(1)
                continue
            stamp = fileops.stamp(path)
            # A blank folder card gives way to a card file; a used one does not.
            if target.is_dir() and not target.is_symlink() and memcards.is_blank(target):
                shutil.rmtree(target)
            if target.is_dir():
                raise OSError(f"a folder by that name is already in {display_path(target.parent)}")
            if _regular(target) and _blank(target):
                target.unlink()
            there, copied = target, cross
            if target.exists() and _same(path, target):
                copied = True
            else:
                if target.exists():
                    parked = fileops.free_name(aside / plan.id / target.relative_to(emulation / layout.DATA / layout.folder(plan.emulator)))
                    if path.stat().st_mtime > target.stat().st_mtime:
                        _place(target, parked, _device(target) != _device(parked), False)
                    else:
                        there, copied = parked, _device(path) != _device(parked)
                    conflicts += 1
                if there == target and move.source.is_dir():
                    for parent in reversed(_relative(move, path).parents):
                        fileops.make_folder(move.target / parent, move.source / parent)
                _place(path, there, copied, keep or copied)
            if copied and not keep:
                originals.add(path, there, stamp)
            moved += 1
        except OSError as error:
            problems.append(f"ERROR {name} {path.name}: {error}")
        step(1)
    if not problems:
        problems += originals.delete(name)
    # Only what was taken: a folder that keeps other files keeps its empty folders too.
    if not keep and not move.only and move.source.is_dir():
        _prune(move.source, emulation if emulation in move.source.parents else move.source.parent)
    return moved, conflicts, problems


def _flycast_rest(emulation: Path) -> None:
    """Back to Flycast's own folder: the non-VMU .bin the earlier script moved."""
    old = _find(emulation, "saves/flycast/saves")
    own = next((entry.own for entry in layout.entries(next(e for e in defs.emulators() if e["id"] == "flycast")) if entry.own), None)
    for path in _files(old, ("*.bin",)) if old and own else ():
        if not path.match("*vmu_save_*.bin") and not (own / path.name).exists():
            own.mkdir(parents=True, exist_ok=True)
            fileops.move(path, own / path.name)


def _find_link(root: Path, relative: str) -> Path | None:
    parent = _find(root, relative.rsplit("/", 1)[0]) if "/" in relative else root
    name = relative.rsplit("/", 1)[-1].lower()
    if parent is None:
        return None
    return next((child for child in parent.iterdir() if child.name.lower() == name and child.is_symlink()), None)


def _moved_in(link: Path, emulation: Path) -> bool:
    """A link that leads nowhere, or into the data folder (through the
    emulator's own folder, which links there now)."""
    target = link.resolve()
    return not target.exists() or (emulation / layout.DATA).resolve() in (target, *target.parents)


def _clean_old(emulation: Path, chosen: Iterable[str]) -> list[str]:
    """The earlier layout's links of the chosen emulators, and any of them
    that lead into the data folder now, go; so do blank memory cards and
    folders left empty. Returns what is left."""
    for relative, app_id in OLD_LINKS:
        link = _find_link(emulation, relative)
        if link is not None and (app_id in chosen or _moved_in(link, emulation)):
            link.unlink()
    left = []
    for name in OLD_ROOTS:
        root = _find(emulation, name)
        if root is None:
            continue
        for path in list(_all_files(root)):
            if _blank(path):
                path.unlink()
        _prune(root, emulation)
        if root.exists():
            left.append(display_path(root))
    return left


def run(chosen: list[str], keep: list[str], *, dry_run: bool = False, progress: ProgressCallback | None = None) -> dict[str, Any]:
    """Moves the chosen emulators' data. keep: those whose originals stay when copied to another drive."""
    report = SetupReport("migrate_data", progress=progress)
    report.add("Counting files", percent=0)
    emulation = layout.emulation()
    work = plans(chosen)
    total = max(1, sum(summary(plan)["files"] for plan in work))
    done = [0, -1]

    def step(count: int) -> None:
        done[0] += count
        percent = min(99, done[0] * 100 // total)
        # Once per percent: a message per file would flood the panel's polls.
        if percent != done[1]:
            done[1] = percent
            report.add(f"Moved {done[0]} of {total} files", percent=percent)

    if dry_run:
        report.add("Mode: dry-run, would move: " + (", ".join(plan.id for plan in work) or "nothing"), percent=100)
        return report.as_dict()
    needed = sum(path.stat().st_size for plan in work for move in plan.moves if _crosses(move) for path in _files(move.source, move.only))
    if needed and shutil.disk_usage(_existing(emulation / layout.DATA)).free < needed:
        raise RuntimeError(f"Not enough space: {needed // (1 << 20)} MB needed")
    moved = conflicts = 0
    problems: list[str] = []
    aside = layout.conflicts_folder()
    if "flycast" in chosen:
        _flycast_rest(emulation)
    for plan in work:
        plan_keep = plan.id in keep
        kept = []
        earlier = _old(emulation).get(plan.id, []) if plan.earlier else []
        if plan.earlier:
            found = reorganize(plan.emulator, aside)
            moved, conflicts, problems = moved + found["moved"], conflicts + found["conflicts"], problems + found["failed"]
        for move in plan.moves:
            if move in earlier:
                continue
            crosses = _crosses(move)
            count, clashes, failed = _move(plan, move, plan_keep, emulation, aside, step)
            moved, conflicts, problems = moved + count, conflicts + clashes, problems + failed
            # Set aside only an original that copied in full: the link would hide the rest.
            if plan_keep and move.own and crosses and not move.copy and not failed:
                kept.append(move)
            if move.link is not None and not failed:
                move.link.unlink()
        _set_aside(kept)
        if plan.emulator is layout.PICO8:
            try:
                layout.link(plan.emulator, layout.waiting(plan.emulator))
            except OSError as error:
                problems.append(f"ERROR {plan.emulator['name']}: {error}")
    left = _clean_old(emulation, chosen)
    for line in problems:
        report.add(line)
    report.add(f"Moved {moved} files" + (f", {len(problems)} failed" if problems else ""), percent=100)
    report.update(moved=moved, failed=len(problems), conflicts=conflicts,
                  conflictsPath=display_path(aside) if conflicts else None, left=left,
                  emulators=[plan.emulator.get("name") or plan.id for plan in work])
    return report.as_dict()


def has_old(emulator: dict[str, Any]) -> bool:
    emulation = layout.emulation()
    return (emulation / layout.DATA).is_dir() and emulator["id"] in _old(emulation)


# An earlier version set these to a folder holding the cards without the
# default layout; the whole GC folder links in now, as on other platforms.
GCI_SETTINGS = {"dolphin": "GCIFolderAPath", "primehack": "GCIFolderAPathOverride"}
# GCI file names hold the game code, whose last letter is the region.
GCI_REGIONS = {"E": "USA", "J": "JAP", "N": "USA"}


def _gci_back(emulator: dict[str, Any], emulation: Path) -> int:
    """Cards in data/<folder>/GC as that setting left them go back to
    GC/<region>/Card A, and the setting goes from the config."""
    from . import formats  # worker only: formats needs tomllib and xml.etree
    gc = emulation / layout.DATA / layout.folder(emulator) / "GC"
    moved = 0
    found = [(path, path.parent.name) for path in gc.glob("*/*.gci")] + [(path, None) for path in gc.glob("*.gci")]
    for path, region in found:
        if not _regular(path):
            continue
        if region is None:
            code = path.name.split("-")[1] if path.name.count("-") >= 2 else ""
            region = GCI_REGIONS.get(code[3:4], "EUR" if code else "USA")
        target = gc / {"JPN": "JAP"}.get(region, region) / "Card A" / path.name
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            os.replace(path, target)
            moved += 1
    for region in gc.iterdir() if gc.is_dir() else ():
        if region.is_dir() and not region.is_symlink() and not any(region.iterdir()):
            region.rmdir()
    config = defs.find_file(defs.emulator_paths(emulator), "Dolphin.ini")
    place = {"section": "[Core]", "property": GCI_SETTINGS[emulator["id"]]}
    text = config.read_text(encoding="utf-8", errors="replace") if config is not None and config.is_file() else ""
    if place["property"] in text:
        try:
            value = formats.get("ini", text, place)
        except Exception:  # noqa: BLE001 - a config it cannot read is left as it is
            value = None
        if isinstance(value, str) and f"/{layout.DATA}/" in value:
            config.write_text(formats.remove("ini", text, place, False), encoding="utf-8")
    return moved


def _gci_left(emulator: dict[str, Any], emulation: Path) -> bool:
    """Cards outside the default layout, or the setting that put them there."""
    gc = emulation / layout.DATA / layout.folder(emulator) / "GC"
    if any(_regular(path) for pattern in ("*.gci", "*/*.gci") for path in gc.glob(pattern)):
        return True
    config = defs.find_file(defs.emulator_paths(emulator), "Dolphin.ini")
    text = config.read_text(encoding="utf-8", errors="replace") if config is not None and config.is_file() else ""
    return any(line.split("=")[0].strip() == GCI_SETTINGS[emulator["id"]] and f"/{layout.DATA}/" in line for line in text.splitlines())


def reorganize(emulator: dict[str, Any], aside: Path | None = None) -> dict[str, Any]:
    """The earlier layout's data of one emulator, into its data folder. It is
    Armada's own folder on the same drive, so nothing is asked: a rename."""
    emulation = layout.emulation()
    moves = _old(emulation).get(emulator["id"], []) if (emulation / layout.DATA).is_dir() else []
    plan = Plan(emulator, moves)
    moved = conflicts = 0
    problems: list[str] = []
    if emulator["id"] in GCI_SETTINGS:
        moved += _gci_back(emulator, emulation)
    if moves and emulator["id"] == "flycast":
        _flycast_rest(emulation)
    for move in moves:
        count, clashes, failed = _move(plan, move, False, emulation, aside or layout.conflicts_folder(), lambda count: None)
        moved, conflicts, problems = moved + count, conflicts + clashes, problems + failed
    if moves:
        _clean_old(emulation, [emulator["id"]])
    return {"moved": moved, "conflicts": conflicts, "failed": problems}


def _back_files(entry: layout.Entry) -> list[tuple[Path, Path]]:
    """(file in the Emulation home, where it goes in the own folder) for one entry.
    A setting's whole folder takes back only its globs; Syncthing's files stay."""
    if entry.own is None or fileops.same_place(entry.own, entry.target):
        return []
    if entry.file:
        return [(entry.target, entry.own)] if _regular(entry.target) else []
    if entry.target.is_symlink() or not entry.target.is_dir():
        return []
    globs = entry.files if entry.by == "setting" else ()
    return [(path, entry.own / path.relative_to(entry.target)) for path in _files(entry.target, globs)
            if not path.name.startswith(".stignore")]


def back_count(entries: Iterable[layout.Entry]) -> int:
    return sum(len(_back_files(entry)) for entry in entries)


def back_size(entries: Iterable[layout.Entry]) -> int:
    return sum(path.stat().st_size for entry in entries for path, own in _back_files(entry) if _device(path) != _device(own))


def move_back(emulator: dict[str, Any], entries: Iterable[layout.Entry], aside: Path, step: Callable[[int], None]) -> tuple[int, int, list[str]]:
    """These entries' data from the Emulation home to the own folders. Where
    both have a file and they differ, the newer one is used and the other goes
    to aside. Returns the files moved, the clashes and what failed."""
    emulation = layout.emulation()
    base = emulation / layout.DATA / layout.folder(emulator)
    name = emulator.get("name") or emulator["id"]
    moved = conflicts = 0
    problems = []
    for entry in entries:
        originals, failed = _Originals(), []
        if not entry.file and entry.own is not None:
            fileops.clear_scratch(entry.own)
        for path, own in _back_files(entry):
            try:
                if own.exists() and fileops.same_place(path, own):
                    step(1)
                    continue
                stamp = fileops.stamp(path)
                if own.is_dir() and not own.is_symlink():
                    raise OSError(f"a folder by that name is already in {display_path(own.parent)}")
                if _regular(own) and _blank(own):
                    own.unlink()
                there, copied = own, _device(path) != _device(own)
                if own.exists() and _same(path, own):
                    copied = True
                else:
                    if own.exists():
                        parked = fileops.free_name(aside / emulator["id"] / (path.relative_to(base) if base in path.parents else path.name))
                        if path.stat().st_mtime > own.stat().st_mtime:
                            _place(own, parked, _device(own) != _device(parked), False)
                        else:
                            there, copied = parked, _device(path) != _device(parked)
                        conflicts += 1
                    _place(path, there, copied, copied)
                if copied:
                    originals.add(path, there, stamp)
                moved += 1
            except OSError as error:
                failed.append(f"ERROR {name} {path.name}: {error}")
            step(1)
        problems += failed or originals.delete(name)
        if not entry.file:
            _prune(entry.target, emulation / layout.DATA)
        if not entry.target.exists():
            # _prune stops at a folder it removed itself.
            _prune(entry.target.parent, emulation / layout.DATA)
    return moved, conflicts, problems


def _existing(path: Path) -> Path:
    while not path.exists():
        path = path.parent
    return path


def _set_aside(moves: list[Move]) -> None:
    """Originals the user kept move beside their own folder, so the link or setting can take its place."""
    for move in moves:
        if move.source.exists() and not move.source.is_symlink() and not move.only:
            aside = move.source.with_name(move.source.name + KEPT_SUFFIX)
            if not aside.exists():
                move.source.rename(aside)
