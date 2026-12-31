"""Armada's changes over each emulator's stock config. Its folder's layers/ holds
them: base, home (paths into the Emulation folder, once it is set
up), controls per profile, whole files the emulator does not create itself, and
cores (RetroArch's per-core overrides). A missing config starts from its stock/.

The values written are remembered, so a value the user changed since is left
alone. The plugin keeps that record; the files are handled in the user worker."""

from __future__ import annotations

import hashlib
import re
import shutil
import threading
from pathlib import Path
from typing import Any, Container, Iterable

from armada_apps import records
from armada_apps.paths import user_home

from . import cores, datalock, defs, downloads, fileops, home, layout, memcards, migrate, optimize, prefs, running, settings, useros
from .report import close_first, display_path, size_text
from .stock import names as stock_names, relative as _relative, text as _stock

STATE_FILE = "layers.json"
PROFILE = "steamos-handheld"
# The switches' values: after base, which they replace for their keys.
OPTIMIZE = "optimize"
LAYERS = ("base", "home", OPTIMIZE, "controls")
# base-dual.json and the like: on a device with a second screen, its keys replace its layer's.
DUAL = "-dual"
# Files of their own: a reset leaves them to the one that resets only these.
CORES = "cores"
# Only what follows a layer: _follow_up.
FOLLOW_UP = "follow-up"
# The result of an emulator whose layers could not be worked out at all.
EVERY_FILE = "layers"

_lock = threading.Lock()


def _state() -> dict[str, Any]:
    """owned: what was written, per emulator. pending: the layers waiting for an
    emulator to close or for the Emulation folder. kept: emulators whose saves the
    user chose not to migrate, so their save paths stay. switched: Optimize
    switches turned on while an emulator was open, which replace the user's values."""
    stored = records.read(STATE_FILE, None)
    stored = stored if isinstance(stored, dict) else {}
    state = {part: stored[part] if isinstance(stored.get(part), dict) else {} for part in ("owned", "pending", "kept", "switched")}
    state["pending"] = {app_id: found for app_id, found in state["pending"].items() if isinstance(found, list)}
    return state


def _save(state: dict[str, Any]) -> None:
    records.write(STATE_FILE, state)


def _running(emulators: list[str]) -> set[str]:
    return running.among([emulator for emulator in defs.emulators() if emulator.get("id") in emulators])


def _open(waiting: set[str]) -> RuntimeError:
    names = sorted(emulator.get("name") or emulator["id"] for emulator in defs.emulators() if emulator["id"] in waiting)
    return RuntimeError(close_first(names))


def require_closed(emulators: list[str]) -> None:
    waiting = _running(emulators)
    if waiting:
        raise _open(waiting)


def _apply(state: dict[str, Any], emulators: list[str], layers: tuple[str, ...], overwrite: bool, reset: bool = False,
           switches: dict[str, list[str]] | None = None) -> dict[str, Any]:
    outcome = useros.call("apply_layers", {
        "emulators": emulators, "layers": list(layers), "overwrite": overwrite, "reset": reset,
        "optimize": optimize.context(emulators, switches if OPTIMIZE in layers or CORES in layers else {}), "dual": optimize.dual_screen(),
        "syncIgnore": prefs.get()["syncIgnore"],
        "kept": [app_id for app_id in emulators if app_id in state["kept"]],
        "owned": {app_id: state["owned"][app_id] for app_id in emulators if app_id in state["owned"]}})
    state["owned"].update(outcome["owned"])
    return outcome["results"]


def run(emulators: list[str], *, layers: tuple[str, ...] | None = None, overwrite: bool = False, reset: bool = False,
        defer: bool = True, switches: dict[str, list[str]] | None = None) -> dict[str, Any]:
    """From the plugin. overwrite is for when the user asked: it replaces their
    changes, keeping the old file as .bak; reset starts every file over from
    stock. An open emulator is left for run_pending and has no result; so is the
    home layer without its folder or while data moves, unless defer is off."""
    if layers is None:
        layers = LAYERS if reset else (*LAYERS, CORES)
    with _lock, datalock.hold(wait=False) as free:
        state = _state()
        waiting = _running(emulators)
        if waiting and (overwrite or reset):
            raise _open(waiting)
        for app_id in waiting:
            _defer(state, app_id, layers)
        ready = [app_id for app_id in emulators if app_id not in waiting]
        usable = _usable(layers, free)
        results = _apply(state, ready, usable, overwrite or reset, reset, switches) if ready else {}
        for app_id in ready if defer else ():
            _defer(state, app_id, [layer for layer in layers if layer not in usable])
        _save(state)
        return results


def _usable(layers: Iterable[str], free: bool) -> tuple[str, ...]:
    ready = free and home.in_use()
    return tuple(layer for layer in layers if layer != "home" or ready)


def _defer(state: dict[str, Any], app_id: str, layers: Iterable[str]) -> None:
    found = sorted({*state["pending"].get(app_id, []), *(layer for layer in layers if layer == FOLLOW_UP or has(app_id, layer))})
    if found:
        state["pending"][app_id] = found


def defer_switches(turned: dict[str, list[str]]) -> None:
    with _lock:
        state = _state()
        for app_id, switches in turned.items():
            state["switched"][app_id] = sorted({*state["switched"].get(app_id, []), *switches})
        _save(state)


def has_pending() -> bool:
    state = _state()
    return bool(state["pending"] or state["switched"])


def run_pending(installed: Container[str]) -> dict[str, Any]:
    """One uninstalled while it waited is forgotten."""
    with _lock, datalock.hold(wait=False) as free:
        state = _state()
        pending, state["pending"] = state["pending"], {}
        switched, state["switched"] = state["switched"], {}
        results: dict[str, Any] = {}
        waiting = _running([*pending, *switched])
        for app_id, layers in pending.items():
            if app_id not in installed:
                continue
            usable = () if app_id in waiting else _usable(layers, free)
            if usable:
                results.update(_apply(state, [app_id], usable, False))
            _defer(state, app_id, [layer for layer in layers if layer not in usable])
        still_on = optimize.switches_on()
        for app_id, switches in switched.items():
            if app_id in waiting:
                state["switched"][app_id] = switches
            elif app_id in installed and (chosen := [switch for switch in switches if switch in still_on]):
                found = _apply(state, [app_id], (OPTIMIZE,), True, switches={app_id: chosen})
                results[app_id] = {**results.get(app_id, {}), **found.get(app_id, {})}
        if (state["pending"], state["switched"]) != (pending, switched):
            _save(state)
        return results


def drop_pending(keep: Container[str] = ()) -> None:
    """keep: layers that still wait."""
    with _lock:
        state = _state()
        pending = {app_id: kept for app_id, found in state["pending"].items() if (kept := [layer for layer in found if layer in keep])}
        if state["pending"] != pending:
            state["pending"] = pending
            _save(state)


def kept() -> set[str]:
    """Emulators the user keeps on their own folders: the home layer leaves their data paths alone."""
    return set(_state()["kept"])


def set_kept(emulators: Iterable[str], on: bool) -> None:
    with _lock:
        state = _state()
        found = dict(state["kept"])
        for app_id in emulators:
            if on:
                found[app_id] = True
            else:
                found.pop(app_id, None)
        if state["kept"] != found:
            state["kept"] = found
            _save(state)


def clear_kept() -> None:
    with _lock:
        state = _state()
        if state["kept"]:
            state["kept"] = {}
            _save(state)


def _restore(state: dict[str, Any], emulators: list[str], dry_run: bool) -> dict[str, Any]:
    return useros.call("restore_paths", {
        "emulators": emulators, "dryRun": dry_run,
        "owned": {app_id: state["owned"][app_id] for app_id in emulators if app_id in state["owned"]}})


def home_in_use() -> list[str]:
    """Emulators whose config has the Emulation folder's paths."""
    return _restore(_state(), [emulator["id"] for emulator in defs.emulators() if has(emulator["id"], "home")], True)["changed"]


def leave_home(emulators: list[str], move_back: bool, progress=None) -> dict[str, Any]:
    """Back to the stock paths, with the data moved back to the own folders
    when move_back. One whose data did not all move stays on the Emulation folder."""
    with _lock:
        state = _state()
        require_closed(emulators)
        outcome = useros.call("leave_home", {
            "emulators": emulators, "moveBack": move_back,
            "owned": {app_id: state["owned"][app_id] for app_id in emulators if app_id in state["owned"]}}, progress, timeout=None)
        state["owned"].update(outcome["owned"])
        _save(state)
        return outcome


def failures(results: dict[str, Any]) -> list[str]:
    """For the user: the emulator by name, with the file where there is one."""
    names = {emulator["id"]: emulator.get("name") for emulator in defs.emulators()}
    return [f"{names.get(app_id) or app_id}{'' if name in (EVERY_FILE, FOLLOW_UP, layout.DATA) else f' {name}'}: {result['error']}"
            for app_id, files in results.items() for name, result in files.items() if "error" in result]


def _root(app_id: str) -> Path:
    return defs.folder(app_id) / "layers"


def _home_root(app_id: str) -> Path:
    """The home layer is the emulator's, whichever of its apps is in use."""
    return _root(app_id) if defs.folder(app_id) == defs.own_folder(app_id) else defs.own_folder(app_id) / "layers"


def covers(app_id: str) -> bool:
    return _root(app_id).is_dir()


def has(app_id: str, layer: str) -> bool:
    if layer == "home" and any(emulator["id"] == app_id and (emulator.get("home") or {}).get("folders") for emulator in defs.emulators()):
        return True
    return bool(patches(app_id, [layer]) or whole_files(app_id, [layer]))


def _read(app_id: str, name: str) -> dict[str, dict[str, dict[str, Any]]]:
    root = _home_root(app_id) if name in ("home", "home" + DUAL) else _root(app_id)
    return defs.layer_json(app_id, root / (name + ".json"))


def _name(layer: str) -> str:
    return "controls/" + PROFILE if layer == "controls" else layer


def dual_patches(app_id: str, layer: str) -> dict[str, dict[str, dict[str, Any]]]:
    return _read(app_id, _name(layer) + DUAL) if layer != OPTIMIZE else {}


def patches(app_id: str, layers: list[str], switched: dict[str, Any] | None = None, dual: bool | None = None
            ) -> dict[str, dict[str, dict[str, Any]]]:
    """{file name: {section: {key: value}}}, later layers over earlier ones.
    switched: the switches on, screen and SoC, for the values to write; without
    it the optimize layer lists every key it has, and a value per screen or SoC
    stays as listed. dual: whether the device has a second screen; without it a
    layer lists the keys for both. The cores layer without the optimize layer
    brings the switches' keys for its own files, so a file it starts over keeps them."""
    merged: dict[str, dict[str, dict[str, Any]]] = {}
    for layer in (*LAYERS, CORES):
        if layer not in layers:
            continue
        if layer == OPTIMIZE:
            found = [optimize.patches(app_id, switched["switches"], switched["screen"], switched["soc"])
                     if switched is not None else optimize.keys(app_id)]
        elif layer == CORES:
            found = [cores.patches(app_id)]
            if switched is not None and OPTIMIZE not in layers:
                own = optimize.patches(app_id, switched["switches"], switched["screen"], switched["soc"])
                found.append({name: sections for name, sections in own.items() if cores.owns(app_id, name)})
        else:
            found = [_read(app_id, _name(layer)), dual_patches(app_id, layer) if dual is not False else {}]
        for part in found:
            for name, sections in part.items():
                for section, keys in sections.items():
                    if switched is not None and layer != OPTIMIZE:
                        keys = {key: chosen for key, value in keys.items()
                                if (chosen := optimize.resolve(value, switched["screen"], switched["soc"])
                                    if optimize.keyed(value) else value) is not optimize.SKIP}
                    merged.setdefault(name, {}).setdefault(section, {}).update(keys)
    return merged


def whole_files(app_id: str, layers: list[str]) -> dict[str, Path]:
    """{path under the home: source}"""
    found: dict[str, Path] = {}
    for layer in LAYERS:
        folder = (_home_root(app_id) if layer == "home" else _root(app_id)) / _name(layer)
        if layer in layers and folder.is_dir():
            found.update({path.relative_to(folder).as_posix(): path for path in sorted(folder.rglob("*")) if path.is_file()})
    return found


def files(emulator: dict[str, Any]) -> set[str]:
    """Every path its layers may write, in all its variants."""
    found = set(whole_files(emulator["id"], list(LAYERS)))
    for name in (*patches(emulator["id"], [*LAYERS, CORES]), *cores.presets(emulator["id"])):
        found.update(filter(None, (_relative(emulator, variant, name) for variant in emulator.get("paths") or {})))
    return found


def _fill(value: Any) -> Any:
    if isinstance(value, str):
        return value.replace("{emulation}", str(user_home() / "Emulation")).replace("{home}", str(user_home()))
    if isinstance(value, list):
        return [_fill(item) for item in value]
    if isinstance(value, dict):
        return {key: _fill(item) for key, item in value.items()}
    return value


def _same(left: Any, right: Any) -> bool:
    if isinstance(left, list) and isinstance(right, list):
        # Ymir swaps the inputs of a binding every time it saves.
        if all(isinstance(item, str) for item in left + right):
            return sorted(left) == sorted(right)
        return len(left) == len(right) and all(_same(a, b) for a, b in zip(left, right))
    if isinstance(left, (list, dict)) or isinstance(right, (list, dict)):
        return left == right
    return left is not None and right is not None and settings.text_value(left) == settings.text_value(right)


HOME_TILDE = re.compile(r"(^|[\s;=,\"'])~/", re.M)


def _home_form(value: Any) -> Any:
    """One spelling of the home for comparing: emulators save ~/ for the home
    Armada wrote out, and older templates had /home for the /var/home it links to."""
    if isinstance(value, str):
        home = str(user_home())
        return HOME_TILDE.sub(lambda match: match.group(1) + home + "/", value).replace("/var/home/", "/home/")
    if isinstance(value, list):
        return [_home_form(item) for item in value]
    return value


def _same_path(left: Any, right: Any) -> bool:
    return _same(_home_form(left), _home_form(right))


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# The earlier layout's paths, from this plugin or an earlier setup script: its
# data moves into data/, so a config still naming them is Armada's to change.
OLD_PATH = re.compile(r"Emulation/(?:saves|storage)/|Emulation/roms/xbox360/content")


def _old_path(value: Any) -> bool:
    return isinstance(value, str) and OLD_PATH.search(value) is not None


def _moves_saves(value: Any, folders: set[str]) -> bool:
    if not isinstance(value, str) or not folders:
        return False
    for path in re.findall(r"(?:\{emulation\}|~/Emulation)/([^\s;]+)", value):
        path = path.rstrip("/")
        if any(path == folder or path.startswith(folder + "/") or folder.startswith(path + "/") for folder in folders):
            return True
    return False


def _only_in(app_id: str, name: str, layers: list[str]) -> bool:
    return all(name not in patches(app_id, [layer]) for layer in LAYERS if layer not in layers)


def _patch(emulator: dict[str, Any], name: str, sections: dict[str, dict[str, Any]], owned: dict[str, Any], overwrite: bool, fresh: bool,
           kept_folders: set[str]) -> dict[str, Any]:
    """fresh starts over from stock."""
    from . import formats  # worker only: formats needs tomllib and xml.etree
    relative = _relative(emulator, defs.emulator_variant(emulator)[0], name)
    if relative is None:
        raise ValueError(f"No path for {name}")
    path = defs.user_path(relative)
    target = path.resolve() if path.is_symlink() else path
    kind = defs.config_type(emulator)
    stock = _stock(emulator, name)
    created = not target.is_file()
    fresh = fresh or created
    disk = "" if created else target.read_text(encoding="utf-8")
    before = (stock or "") if fresh else disk
    if fresh:
        owned["keys"].pop(relative, None)
    record = owned["keys"].setdefault(relative, {})

    text, kept = before, 0
    for section, keys in sections.items():
        known = record.setdefault(section, {})
        for key, value in keys.items():
            place = {"section": section, "property": key}
            wanted = _fill(value)
            if _moves_saves(value, kept_folders) and not (disk and _same_path(formats.get(kind, disk, place), wanted)):
                continue
            current = formats.get(kind, before, place) if before else None
            default = formats.get(kind, stock, place) if stock else None
            untouched = (_same_path(current, known[key]) if key in known else current is None or _same_path(current, default)) or _old_path(current)
            if not (overwrite or fresh or untouched or _same_path(current, wanted)):
                kept += 1
                continue
            if not _same_path(current, wanted):
                text = formats.set(kind, text, place, wanted, emulator.get("qtDefaults") is True)
            known[key] = wanted
    changed = created or (target.read_bytes() != text.encode("utf-8") if fresh else text != before)
    if changed:
        if overwrite and not created:
            shutil.copy2(target, target.with_name(target.name + ".bak"))
        settings.replace_text(target, text)
    return {"created": created, "changed": changed, "kept": kept}


def _place(relative: str, text: str, owned: dict[str, Any], overwrite: bool, kept_folders: set[str]) -> dict[str, Any]:
    target = defs.user_path(relative)
    data = _fill(text).encode("utf-8")
    current = target.read_bytes() if target.is_file() else None
    if _moves_saves(text, kept_folders) and current != data:
        return {"created": False, "changed": False, "kept": 1}
    ours = current is not None and (current == data or owned["files"].get(relative) == _digest(current)
                                    or _old_path(current.decode("utf-8", "replace")))
    if not (current is None or ours or overwrite):
        return {"created": False, "changed": False, "kept": 1}
    if current != data:
        if overwrite and current is not None and not ours:
            shutil.copy2(target, target.with_name(target.name + ".bak"))
        settings.replace_text(target, data.decode("utf-8"))
    owned["files"][relative] = _digest(data)
    return {"created": current is None, "changed": current != data, "kept": 0}


def _follow_up(emulator: dict[str, Any]) -> None:
    """What no config key can do."""
    work = {memcards.ARMSX2: ("PCSX2.ini", memcards.create), downloads.RETROARCH: ("retroarch.cfg", downloads.use)}.get(emulator["id"])
    relative = _relative(emulator, defs.emulator_variant(emulator)[0], work[0]) if work else None
    if work and relative:
        work[1](defs.user_path(relative), defs.config_type(emulator))


def _ours(current: Any, value: Any) -> bool:
    return _same_path(current, _fill(value))


def _restore_file(emulator: dict[str, Any], name: str, sections: dict[str, dict[str, Any]], record: dict[str, Any], dry_run: bool) -> bool:
    from . import formats
    relative = _relative(emulator, defs.emulator_variant(emulator)[0], name)
    path = defs.user_path(relative) if relative else None
    if path is None or not path.is_file():
        return False
    target = path.resolve()
    kind, qt = defs.config_type(emulator), emulator.get("qtDefaults") is True
    text = before = target.read_text(encoding="utf-8")
    stock = _stock(emulator, name)
    for section, keys in sections.items():
        mine = {key for key, value in keys.items() if _ours(formats.get(kind, before, {"section": section, "property": key}), value)}
        # A numbered list goes back whole or not at all: the user may have added to it.
        for listed in ("gamedirs", "ISOPath"):
            group = {key for key in keys if listed in key}
            checked = {key for key in group if not key.endswith(("deep_scan", "expanded"))}
            mine = mine | group if checked <= mine else mine - group
        for key in (key for key in keys if key in mine):
            place = {"section": section, "property": key}
            default = formats.get(kind, stock, place) if stock else None
            if default is None:
                text = formats.remove(kind, text, place, qt)
            else:
                default = default.replace("/var/home/armada", str(user_home())) if isinstance(default, str) else default
                text = formats.set(kind, text, place, default, qt)
            if not dry_run:
                record["keys"].get(relative, {}).get(section, {}).pop(key, None)
    if text != before and not dry_run:
        settings.replace_text(target, text)
    return text != before


def _restore_one(emulator: dict[str, Any], record: dict[str, Any], dry_run: bool, failed: list[str]) -> bool:
    """Whether anything of the emulator's was, or would be, put back."""
    app_id = emulator["id"]
    done = False
    for name, sections in patches(app_id, ["home"]).items():
        try:
            done = _restore_file(emulator, name, sections, record, dry_run) or done
        except Exception as error:  # noqa: BLE001 - reported per file
            failed.append(f"{emulator.get('name') or app_id} {name}: {error}")
    for relative, source in whole_files(app_id, ["home"]).items():
        target = defs.user_path(relative)
        try:
            if target.is_file() and _ours(target.read_text(encoding="utf-8"), source.read_text(encoding="utf-8")):
                done = True
                if not dry_run:
                    target.unlink()
                    record["files"].pop(relative, None)
        except Exception as error:  # noqa: BLE001 - reported per file
            failed.append(f"{emulator.get('name') or app_id} {relative}: {error}")
    if layout.linked(emulator):
        done = True
        if not dry_run:
            try:
                layout.unlink(emulator)
            except OSError as error:
                failed.append(f"{emulator.get('name') or app_id}: {error}")
    if done and not dry_run:
        try:
            _follow_up(emulator)
        except OSError as error:
            failed.append(f"{emulator.get('name') or app_id}: {error}")
    return done


def restore(emulators: list[str], owned: dict[str, Any], dry_run: bool) -> dict[str, Any]:
    """In the user's process. Only paths still as the home layer sets them."""
    changed, failed, records = [], [], {}
    for emulator in defs.emulators():
        app_id = emulator.get("id")
        if app_id not in emulators:
            continue
        record = owned.get(app_id) or {}
        records[app_id] = record = {part: record.get(part) or {} for part in ("keys", "files")}
        try:
            if _restore_one(emulator, record, dry_run, failed):
                changed.append(app_id)
        except Exception as error:  # noqa: BLE001 - one emulator failing does not stop the rest
            failed.append(f"{emulator.get('name') or app_id}: {error}")
    return {"changed": changed, "failed": failed, "owned": records}


def _off(emulator: dict[str, Any], linked: list[layout.Entry], failed: list[str]) -> bool:
    """Whether its links are all folders again. If not, those that are link in again: their data has not moved."""
    if all(entry.own.is_dir() and not entry.own.is_symlink() for entry in linked):
        return True
    _link_again(emulator, linked, failed)
    return False


def _link_again(emulator: dict[str, Any], linked: list[layout.Entry], failed: list[str]) -> None:
    others = {entry.relative for entry in layout.entries(emulator)} - {entry.relative for entry in linked}
    try:
        _, left = layout.link(emulator, others)
        failed += left
    except OSError as error:
        failed.append(f"{emulator.get('name') or emulator['id']}: {error}")


def leave(emulators: list[str], owned: dict[str, Any], move_back: bool, progress=None) -> dict[str, Any]:
    """In the user's process. Setting entries' data moves back before their
    paths do, linked entries' once their link is a folder again, so a failure
    before the paths change leaves the emulator on the Emulation folder. One with
    linked entries that fail gets its links again."""
    chosen = [emulator for emulator in migrate.emulators() if emulator["id"] in emulators]
    work = {emulator["id"]: [entry for entry in layout.entries(emulator) if entry.by != "link" or entry in layout.linked(emulator)
                                or entry.own is not None and not entry.own.is_symlink()]
            for emulator in chosen} if move_back else {}
    total = max(1, sum(migrate.back_count(entries) for entries in work.values()))
    done = [0, -1]

    def step(count: int) -> None:
        done[0] += count
        percent = min(99, done[0] * 100 // total)
        if progress and percent != done[1]:
            done[1] = percent
            progress(percent, f"Moved {done[0]} of {total} files")

    changed, failed, stayed, records = [], [], [], {}
    moved = conflicts = 0
    left: list[str] = []
    aside = layout.conflicts_folder()
    for emulator in chosen:
        app_id = emulator["id"]
        record = owned.get(app_id) or {}
        records[app_id] = record = {part: record.get(part) or {} for part in ("keys", "files")}
        entries = work.get(app_id, [])
        try:
            needed = migrate.back_size(entries)
            own = next((entry.own for entry in entries if entry.own is not None), None)
            if needed and own is not None and shutil.disk_usage(fileops.existing(own)).free < needed:
                raise RuntimeError(f"Not enough space: {size_text(needed)} needed.")
            count, clashes, problems = migrate.move_back(emulator, [entry for entry in entries if entry.by != "link"], aside, step)
            moved, conflicts = moved + count, conflicts + clashes
            if problems:
                failed += problems
                stayed.append(app_id)
                continue
            linked = layout.linked(emulator)
            if emulator is layout.PICO8:
                done_any = bool(linked)
                layout.unlink(emulator)
            else:
                done_any = _restore_one(emulator, record, False, failed)
            if not _off(emulator, linked, failed):
                stayed.append(app_id)
                continue
            count, clashes, problems = migrate.move_back(emulator, [entry for entry in entries if entry.by == "link"], aside, step)
            moved, conflicts, failed = moved + count, conflicts + clashes, failed + problems
            if problems:
                _link_again(emulator, linked, failed)
                stayed.append(app_id)
                continue
            left += [str(entry.target) for entry in layout.entries(emulator) if entry.own is None and layout.has_data(entry.target, entry)]
            if done_any:
                changed.append(app_id)
        except Exception as error:  # noqa: BLE001 - one emulator failing does not stop the rest
            failed.append(f"{emulator.get('name') or app_id}: {error}")
            stayed.append(app_id)
    if progress:
        progress(100, f"Moved {moved} files")
    return {"changed": changed, "failed": failed, "stayed": stayed, "owned": records, "moved": moved, "conflicts": conflicts,
            "conflictsPath": display_path(aside) if conflicts else None,
            "left": [display_path(Path(path)) for path in left]}


def _park(relative: str, owned: dict[str, Any]) -> dict[str, Any]:
    """A whole file of a layer that cannot apply: the emulator makes its own."""
    target = defs.user_path(relative)
    owned["files"].pop(relative, None)
    present = target.is_file()
    if present:
        target.replace(target.with_name(target.name + ".bak"))
    return {"created": False, "changed": present, "kept": 0}


def _apply_one(emulator: dict[str, Any], layers: list[str], record: dict[str, Any], files: dict[str, Any],
               overwrite: bool, reset: bool, kept: bool, switched: dict[str, Any] | None, dual: bool) -> None:
    app_id = emulator["id"]
    # Data still in the earlier layout keeps its paths until the user moves it in (migrate.run).
    kept_folders = layout.waiting(emulator, kept) if "home" in layers else set()
    if "home" in layers and migrate.has_old(emulator):
        kept_folders.add(f"{layout.DATA}/{layout.folder(emulator)}")
    if "home" in layers:
        try:
            layout.prepare(emulator, kept_folders)
            made, left = layout.link(emulator, kept_folders)
            files[layout.DATA] = {"created": False, "changed": bool(made), "kept": len(left), **({"left": left} if left else {})}
        except OSError as error:
            files[layout.DATA] = {"error": str(error)}
    given = switched or {}
    mine = {"screen": given.get("screen"), "soc": given.get("soc"), "switches": (given.get("switches") or {}).get(app_id, [])}
    wanted = {**(dict.fromkeys(patches(app_id, list(LAYERS)), {}) if reset else {}), **patches(app_id, layers, mine, dual)}
    if CORES in layers and overwrite:
        # Starting the cores layer over takes every core's options back to stock.
        wanted = {**dict.fromkeys((name for name in stock_names(emulator, "config") if cores.owns(app_id, name)), {}), **wanted}
    for name, sections in wanted.items():
        try:
            # A switch turned on replaces its keys, never a whole file. A reset
            # leaves the cores layer's files to Reset RetroArch Core Settings.
            core_file = cores.owns(app_id, name)
            fresh = (reset and not core_file) or (overwrite and layers != [OPTIMIZE] and (
                _only_in(app_id, name, layers) or (CORES in layers and core_file)))
            files[name] = _patch(emulator, name, sections, record, overwrite, fresh, kept_folders)
        except Exception as error:  # noqa: BLE001 - reported per file
            files[name] = {"error": str(error) or error.__class__.__name__}
    for relative, source in whole_files(app_id, layers).items():
        try:
            files[relative] = _place(relative, source.read_text(encoding="utf-8"), record, overwrite, kept_folders)
        except Exception as error:  # noqa: BLE001 - reported per file
            files[relative] = {"error": str(error) or error.__class__.__name__}
    for name, text in (cores.presets(app_id) if CORES in layers else {}).items():
        try:
            relative = _relative(emulator, defs.emulator_variant(emulator)[0], name)
            files[name] = _place(relative, text, record, overwrite, kept_folders)
        except Exception as error:  # noqa: BLE001 - reported per file
            files[name] = {"error": str(error) or error.__class__.__name__}
    for relative in whole_files(app_id, list(LAYERS)) if reset else ():
        if relative not in whole_files(app_id, layers):
            try:
                files[relative] = _park(relative, record)
            except OSError as error:
                files[relative] = {"error": str(error)}
    try:
        _follow_up(emulator)
    except Exception as error:  # noqa: BLE001 - reported like a file
        files[FOLLOW_UP] = {"error": str(error) or error.__class__.__name__}


def apply(emulators: list[str], layers: list[str], owned: dict[str, Any], overwrite: bool, reset: bool = False,
          kept: Container[str] = (), switched: dict[str, Any] | None = None, dual: bool = False,
          sync_ignore: str | None = None) -> dict[str, Any]:
    """In the user's process. One file failing does not stop the rest."""
    results: dict[str, Any] = {}
    records: dict[str, Any] = {}
    by_id = {emulator.get("id"): emulator for emulator in defs.emulators()}
    for app_id in emulators:
        emulator = by_id.get(app_id)
        if emulator is None:
            continue
        record = owned.get(app_id) or {}
        records[app_id] = record = {part: record.get(part) or {} for part in ("keys", "files")}
        files = results.setdefault(app_id, {})
        try:
            _apply_one(emulator, layers, record, files, overwrite, reset, app_id in kept, switched, dual)
        except Exception as error:  # noqa: BLE001 - one emulator failing does not stop the rest
            files[EVERY_FILE] = {"error": str(error) or error.__class__.__name__}
    if "home" in layers:
        from . import sync
        try:
            sync.write(sync_ignore or sync.DEFAULT)
        except Exception as error:  # noqa: BLE001 - the files are written; only the patterns are not
            print(f"armada-emulation: sync patterns: {error}", flush=True)
    return {"results": results, "owned": records}
