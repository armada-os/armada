"""Emulator definitions, one folder each: emulators/<id>/ in the plugin and,
laid out the same, ~/.local/share/armada/emulation/<id>/ for one a user adds.
A folder holds emulator.json, settings.json, layers/ (layout.json among them)
and stock/. A user's folder with a shipped emulator's id replaces it. One that
fails its check, or claims an id, name, data folder, ES-DE name or ES-DE
command another emulator has, is skipped and logged."""

from __future__ import annotations

import os
import stat
import threading
import time
from pathlib import Path
from typing import Any, Callable, Container

from armada_apps import user_catalogs
from armada_apps.paths import apps_dir, plugin_dir, user_home

from . import validate

EMULATOR_FILE = "emulator.json"
# Marks the folder of an emulator's other app.
APP_FILE = "app.json"
# The settings its page offers, beside emulator.json.
SETTINGS_FILE = "settings.json"
USER_FOLDER = "emulation"
# A user's folders are read as root: bounded so one cannot stall the plugin.
MAX_FOLDERS = 256
MAX_ENTRIES = 4096
MAX_DEPTH = 32
MAX_BYTES = 64 << 20
# How long what was loaded is trusted before the user's folders are walked again.
CACHE_SECONDS = 2.0
# emulator.json fields only the plugin uses: kept out of the panel's emulator list.
INTERNAL = ("apps", "esde", "backup", "stock", "art")
# Catalog fields an app takes from its emulator unless it gives its own.
INHERITED = ("name", "summary", "icon", "note", "art")
CATEGORY = "emulators"
# Emulators a user's folder cannot replace: the plugin itself is built on them.
# Code that tunes other emulators by id still runs on a replacement.
PROTECTED = ("retroarch",)

_lock = threading.Lock()
_cache: dict[str, Any] = {"at": None, "key": None, "value": None, "used": None, "view": None}


def data_dir() -> Path:
    """Data shared by every emulator: common settings, ES-DE, RetroArch cores."""
    return plugin_dir() / "data"


def shipped_dir() -> Path:
    return plugin_dir() / "emulators"


def user_dir() -> Path:
    return user_home().joinpath(*user_catalogs.PARTS, USER_FOLDER)


def user_path(path_value: str) -> Path:
    # Defs name paths relative to the user's home, sometimes as ~/...; Decky
    # runs as root, so ~ must never expand to root's home.
    text = path_value.strip()
    if text == "~":
        return user_home()
    if text.startswith("~/"):
        text = text[2:]
    candidate = Path(text)
    return candidate if candidate.is_absolute() else user_home() / candidate


setting_parts = validate.setting_parts
setting_key = validate.setting_key


def common_values() -> dict[str, dict[str, Any]]:
    return validate.common_values(validate.read_json(data_dir() / "common.json"))


def _folders(root: Path, limit: int | None = None) -> list[Path]:
    try:
        children = [] if root.is_symlink() else sorted(root.iterdir())
    except OSError:
        return []
    found = [child for child in children if child.is_dir() and not child.is_symlink()]
    for child in found[limit:] if limit else ():
        user_catalogs.log_skip(str(child), f"more than {limit} emulator folders")
    return found[:limit]


def _snapshot(folder: Path) -> tuple[Any, ...]:
    """Every entry under a user's folder with its time and size; Problem for a
    link, a special file, or more than the limits allow."""
    found: list[Any] = []
    total = 0
    start = len(str(folder)) + 1
    try:
        for top, dirs, files in os.walk(folder):
            base = top[start:]
            if base.count(os.sep) >= MAX_DEPTH:
                raise validate.Problem(f"{base} is more than {MAX_DEPTH} folders deep")
            for name in sorted(dirs) + sorted(files):
                relative = os.path.join(base, name)
                info = os.lstat(os.path.join(top, name))
                if not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)):
                    raise validate.Problem(f"{relative} is not a regular file or folder")
                total += info.st_size if stat.S_ISREG(info.st_mode) else 0
                found.append((relative, info.st_mtime_ns, info.st_size))
                if len(found) > MAX_ENTRIES or total > MAX_BYTES or info.st_size > validate.MAX_FILE_BYTES:
                    raise validate.Problem("larger than an emulator folder may be")
            dirs.sort()
    except OSError as error:
        raise validate.Problem(str(error)) from None
    return tuple(found)


def _load(folder: Path, common: dict[str, dict[str, Any]], user: bool) -> dict[str, Any]:
    """The folder's emulator, home folders from its layout.json and settings from
    its settings.json; Problem if unusable."""
    if user:
        _snapshot(folder)
        if (folder / "layers" / "cores.json").exists():
            raise validate.Problem("layers/cores.json is for RetroArch alone")
    emulator = validate.read_json(folder / EMULATOR_FILE)
    if not isinstance(emulator, dict):
        raise validate.Problem(f"{EMULATOR_FILE} must be an object")
    if emulator.get("id") != folder.name:
        raise validate.Problem(f"id {emulator.get('id')!r} is not the folder name {folder.name!r}")
    home = emulator.get("home")
    if not isinstance(home, (dict, type(None))):
        raise validate.Problem("home must be an object")
    if home and "folders" in home:
        raise validate.Problem("home folders belong in layers/layout.json")
    emulator["home"] = {**(home or {}), "folders": validate.read_json(folder / "layers" / "layout.json")}
    if "settings" in emulator:
        raise validate.Problem(f"settings belong in {SETTINGS_FILE}")
    if (folder / SETTINGS_FILE).exists():
        emulator["settings"] = validate.read_json(folder / SETTINGS_FILE)
    validate.name_common(emulator.get("settings"), common)
    validate.emulator_problem(emulator, common)
    validate.layers_problem(folder / "layers")
    for index, setting in enumerate(emulator.get("settings") or []):
        setting["key"] = setting_key(setting, index)
    if user:
        # An app this device would not offer would leave the emulator unlisted.
        from armada_apps import catalog, user_catalogs
        sections = {section.get("id") for section in validate.read_json(plugin_dir() / "catalog.json")["categories"]}
        for app in apps(emulator):
            problem = user_catalogs.allowed(app) or catalog.offer_problem(app, sections)
            if problem:
                raise validate.Problem(f"app {app['id']!r}: {problem}")
    return emulator


def _load_app(folder: Path, emulators: list[dict[str, Any]], common: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """The folder of an emulator's other app, named after the app's id: settings,
    layers and stock used in place of the emulator's while that app is installed.
    The config, home layer and data are the emulator's. Problem if unusable."""
    marker = validate.read_json(folder / APP_FILE)
    if not isinstance(marker, dict) or set(marker) != {"emulator"}:
        raise validate.Problem(f"{APP_FILE} must give its emulator and nothing else")
    if (folder / EMULATOR_FILE).exists():
        raise validate.Problem(f"{APP_FILE} and {EMULATOR_FILE} cannot be in one folder")
    owner = next((emulator for emulator in emulators if emulator["id"] == marker["emulator"]), None)
    if owner is None:
        raise validate.Problem(f"{APP_FILE} names {marker['emulator']!r}, not an emulator")
    app = next((app for app in apps(owner) if app["id"] == folder.name != owner["id"]), None)
    if app is None:
        raise validate.Problem(f"{owner['id']} has no other app {folder.name!r}")
    if app["install"].get("type") != "appimage" or not app["install"].get("filename"):
        raise validate.Problem("only an app installed as an AppImage can have a folder")
    for name in ("layout.json", "home.json", "home-dual.json", "home"):
        if (folder / "layers" / name).exists():
            raise validate.Problem(f"layers/{name} belongs in {owner['id']}")
    settings = validate.read_json(folder / SETTINGS_FILE)
    validate.name_common(settings, common)
    validate.emulator_problem({**owner, "settings": settings}, common)
    validate.layers_problem(folder / "layers")
    for index, setting in enumerate(settings):
        setting["key"] = setting_key(setting, index)
    return {"id": folder.name, "name": app["name"], "emulator": owner["id"], "filename": app["install"]["filename"],
            "folder": folder, "settings": settings}


def _claims(emulator: dict[str, Any]) -> dict[str, set[Any]]:
    """What an emulator takes for itself. Emulator and app ids share one
    namespace, as an app id names the emulator it sets up."""
    blocks = [esde for esde, _ in esde_blocks(emulator)]
    return {"id": {emulator["id"], *(app["id"] for app in apps(emulator))}, "name": {emulator["name"]},
            "folder": {emulator["home"].get("folder") or emulator["id"]},
            "ES-DE name": {esde.get("emulator") for esde in blocks} - {None},
            "ES-DE command": {(system, label) for esde in blocks for system, commands in (esde.get("commands") or {}).items()
                              for label in commands}}


def _reserved() -> dict[str, set[Any]]:
    """What no emulator folder may claim: catalog.json's apps, PICO-8, which
    has no folder, and the commands of the shared ES-DE data."""
    from .layout import PICO8
    found = {kind: set(values) for kind, values in _claims(PICO8).items()}
    found["id"] |= {app["id"] for app in validate.read_json(plugin_dir() / "catalog.json")["apps"]}
    systems = validate.read_json(data_dir() / "es-de" / "custom_systems.json")["es_systems.xml"]
    found["ES-DE command"] |= {(system, label) for system, spec in systems.items() for label in spec.get("commands") or {}}
    return found


def _collect(groups: list[tuple[list[Path], bool]], common: dict[str, dict[str, Any]],
             problem: Callable[[Path, bool, Exception], None]) -> dict[str, Any]:
    """The emulators of (folders, from a user) groups in order, each claiming what
    it uses so a later one cannot take it. A user's folder with a shipped
    emulator's id replaces it in place, unless that one is PROTECTED or of
    another version; problem hears of each folder that cannot load, which
    leaves the shipped one in use."""
    reserved = _reserved()
    claims: dict[str, dict[str, set[Any]]] = {}
    emulators: list[dict[str, Any]] = []
    roots: dict[str, Path] = {}
    users: set[str] = set()
    app_folders: list[dict[str, Any]] = []
    for folders, user in groups:
        for folder in folders:
            if not (folder / EMULATOR_FILE).is_file():
                continue
            try:
                emulator = _load(folder, common, user)
                app_id = emulator["id"]
                replaced = next((other for other in emulators if other["id"] == app_id), None) if user and app_id not in users else None
                if replaced is not None and app_id in PROTECTED:
                    raise validate.Problem(f"Armada's own {app_id} cannot be replaced")
                if replaced is not None and emulator.get("version", 1) != replaced.get("version", 1):
                    raise validate.Problem(f"version {emulator.get('version', 1)} is not Armada's {replaced.get('version', 1)}")
                mine = _claims(emulator)
                for kind, values in mine.items():
                    taken = reserved[kind].union(*(other[kind] for other_id, other in claims.items()
                                                   if other_id != (app_id if replaced is not None else None)))
                    if values & taken:
                        raise validate.Problem(f"its {kind} {sorted(values & taken)[0]!r} is already in use")
            except Exception as error:  # noqa: BLE001 - one folder must not take the rest down
                problem(folder, user, error)
                continue
            if replaced is not None:
                emulators[emulators.index(replaced)] = emulator
                user_catalogs.log_once(f"{folder} replaces Armada's {app_id}")
            else:
                emulators.append(emulator)
            claims[app_id] = mine
            roots[app_id] = folder
            if user:
                users.add(app_id)
        for folder in folders if not user else ():
            if (folder / APP_FILE).is_file():
                try:
                    app_folders.append(_load_app(folder, emulators, common))
                except Exception as error:  # noqa: BLE001 - as above
                    problem(folder, user, error)
    # An emulator a user's folder replaced comes with its own files.
    return {"emulators": emulators, "roots": roots, "users": users, "apps": [app for app in app_folders if app["emulator"] not in users]}


def _signature() -> tuple[Any, ...]:
    found: list[Any] = []
    for folder in _folders(user_dir(), MAX_FOLDERS):
        try:
            found.append((folder.name, _snapshot(folder)))
        except Exception as error:  # noqa: BLE001 - _read reports it
            found.append((folder.name, repr(error)))
    return tuple(found)


def _read() -> dict[str, Any]:
    """Shipped folders, then the user's. Shipped data that fails is a bug and
    raises; a user's folder is skipped and logged."""
    common_list = validate.read_json(data_dir() / "common.json")
    common = validate.common_values(common_list)

    def problem(folder: Path, user: bool, error: Exception) -> None:
        if not user:
            raise error
        user_catalogs.log_skip(str(folder), str(error) or type(error).__name__)
    found = _collect([(_folders(shipped_dir()), False), (_folders(user_dir(), MAX_FOLDERS), True)], common, problem)
    return {**found, "common": common_list}


def check(folders: list[Path]) -> list[tuple[Path, str]]:
    """Every problem of the shipped emulator folders, and of these loaded after
    them the way a user's are."""
    shipped_folders = _folders(shipped_dir())
    known = {folder.resolve() for folder in shipped_folders}
    found: list[tuple[Path, str]] = []
    _collect([(shipped_folders, False), ([folder for folder in folders if folder.resolve() not in known], True)],
             common_values(), lambda folder, user, error: found.append((folder, str(error) or type(error).__name__)))
    return found


def app_installed(app: dict[str, Any]) -> bool:
    """Whether the app of an app folder is installed: the plugin and the user
    worker both see its file."""
    return (apps_dir() / app["filename"]).is_file()


def _view(loaded: dict[str, Any], used: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """The emulators with the settings and folder of the app in use."""
    return {**loaded, "own": loaded["roots"], "roots": {**loaded["roots"], **{app_id: app["folder"] for app_id, app in used.items()}},
            "emulators": [{**emulator, "settings": used[emulator["id"]]["settings"]} if emulator["id"] in used else emulator
                          for emulator in loaded["emulators"]]}


def _loaded() -> dict[str, Any]:
    with _lock:
        now = time.monotonic()
        if _cache["value"] is None or _cache["at"] is None or now - _cache["at"] >= CACHE_SECONDS:
            key = _signature()
            if _cache["key"] != key or _cache["value"] is None:
                _cache.update(key=key, value=_read(), view=None)
            _cache["at"] = now
        # Looked up every time: an install must get its own layers at once.
        used = {app["emulator"]: app for app in reversed(_cache["value"]["apps"]) if app_installed(app)}
        names = {app_id: app["id"] for app_id, app in used.items()}
        if _cache["view"] is None or _cache["used"] != names:
            _cache.update(used=names, view=_view(_cache["value"], used))
        return _cache["view"]


def reload() -> None:
    """Walk the user's folders on the next call rather than within CACHE_SECONDS."""
    with _lock:
        _cache["at"] = None


def layer_json(app_id: str, path: Path) -> dict[str, Any]:
    """One of the emulator's layer files, {} without it. It is read as it is now,
    which can be newer than what was checked: a user's that no longer parses
    reads as empty until the next walk skips its folder."""
    if not path.is_file():
        return {}
    try:
        value = validate.read_json(path)
    except validate.Problem:
        if shipped(app_id):
            raise
        return {}
    return value if isinstance(value, dict) or shipped(app_id) else {}


def load_defs() -> dict[str, Any]:
    loaded = _loaded()
    return {"emulators": loaded["emulators"], "common": loaded["common"]}


def payload() -> dict[str, Any]:
    """The emulator list for the panel."""
    loaded = _loaded()
    return {"emulators": [{**{key: value for key, value in emulator.items() if key not in INTERNAL}, "appIds": sorted(app_ids(emulator))}
                          for emulator in loaded["emulators"]], "common": loaded["common"]}


def emulators() -> list[dict[str, Any]]:
    return _loaded()["emulators"]


def get(app_id: str) -> dict[str, Any] | None:
    return next((emulator for emulator in emulators() if emulator.get("id") == app_id), None)


def folder(app_id: str) -> Path:
    """The folder with the emulator's settings, layers and stock: its own, or that
    of its app in use; for one without a def, a path that does not exist."""
    return _loaded()["roots"].get(app_id) or shipped_dir() / app_id


def own_folder(app_id: str) -> Path:
    """The emulator's own folder, whichever app is in use: the home layer is there."""
    return _loaded()["own"].get(app_id) or shipped_dir() / app_id


def app_folders() -> list[dict[str, Any]]:
    """The emulators' other apps with a folder of their own."""
    return _loaded()["apps"]


def shipped(app_id: str) -> bool:
    return app_id not in _loaded()["users"]


def apps(emulator: dict[str, Any]) -> list[dict[str, Any]]:
    """The emulator's catalog entries, with what they take from it filled in.
    A null field drops the one it would inherit; an app's own esde is not the
    catalog's."""
    found = []
    for entry in emulator.get("apps") or []:
        app = {"id": emulator["id"], "category": CATEGORY,
               **({"desktopCategory": "Game"} if (entry.get("install") or {}).get("type") == "appimage" else {}),
               **{key: emulator[key] for key in INHERITED if key in emulator}, **entry}
        found.append({key: value for key, value in app.items() if value is not None and key != "esde"})
    return found


def esde_blocks(emulator: dict[str, Any]) -> list[tuple[dict[str, Any], str]]:
    """Each esde block with the id of what it runs: the emulator's own, and
    those of apps that are an emulator of their own to ES-DE."""
    found = [(emulator["esde"], emulator["id"])] if isinstance(emulator.get("esde"), dict) else []
    return found + [(entry["esde"], entry["id"]) for entry in emulator.get("apps") or []
                    if isinstance(entry, dict) and isinstance(entry.get("esde"), dict) and isinstance(entry.get("id"), str)]


def app_ids(emulator: dict[str, Any]) -> list[str]:
    """Every app id that installs the emulator, its own first."""
    return list(dict.fromkeys([emulator["id"], *(app["id"] for app in apps(emulator))]))


def emulator_of(app_id: str) -> str | None:
    """The emulator an app installs, by the app's id."""
    return next((emulator["id"] for emulator in emulators() if app_id in app_ids(emulator)), None)


def find_emulator(name: str) -> dict[str, Any] | None:
    return next((emulator for emulator in emulators() if emulator.get("name") == name), None)


def settings_of(emulator: dict[str, Any]) -> list[dict[str, Any]]:
    return [setting for setting in emulator.get("settings") or [] if isinstance(setting, dict)]


def offered_settings(emulator: dict[str, Any], installed: Container[str]) -> list[dict[str, Any]]:
    """The settings and options for the emulator's apps that are installed: one
    with apps is shown only while one of them is."""
    mine = {app_id for app_id in app_ids(emulator) if app_id in installed}

    def offered(item: dict[str, Any]) -> bool:
        return "apps" not in item or bool(mine & set(item["apps"]))

    return [{**setting, "options": [option for option in setting["options"] if offered(option)]} if "options" in setting else setting
            for setting in settings_of(emulator) if offered(setting)]


def config_type(emulator: dict[str, Any], setting: dict[str, Any] | None = None) -> str:
    declared = (setting or {}).get("configType") or emulator.get("configType")
    return declared if isinstance(declared, str) else ""


def _usable(value: Any) -> bool:
    return isinstance(value, str) and bool(value) and "*" not in value


def emulator_variant(emulator: dict[str, Any]) -> tuple[str | None, dict[str, str]]:
    """The install variant in use (flatpak, appimage, ...) and its paths: the
    primary one, unless only another has a config on disk."""
    variants = [(name, variant) for name, variant in (emulator.get("paths") or {}).items() if isinstance(variant, dict)]
    if not variants:
        return None, {}

    def has_config(variant: dict[str, Any]) -> bool:
        return _usable(variant.get("config")) and user_path(variant["config"]).is_file()

    primary = next(((name, variant) for name, variant in variants if variant.get("primary") is True), None)
    existing = next(((name, variant) for name, variant in variants if has_config(variant)), None)
    if primary is not None and (existing is None or has_config(primary[1])):
        name, selected = primary
    else:
        name, selected = existing or variants[0]
    return name, {key: value for key, value in selected.items() if isinstance(value, str)}


def emulator_paths(emulator: dict[str, Any]) -> dict[str, str]:
    return emulator_variant(emulator)[1]


def find_file(paths: dict[str, str], name: str) -> Path | None:
    """The path named like name: the one on disk, else the first."""
    candidates = list(dict.fromkeys(user_path(value) for value in paths.values()
                                    if _usable(value) and Path(value).name == Path(name).name))
    return next((path for path in candidates if path.is_file()), candidates[0] if candidates else None)


def setting_file(emulator: dict[str, Any], setting: dict[str, Any]) -> Path | None:
    name = setting.get("file")
    return find_file(emulator_paths(emulator), name) if isinstance(name, str) and name else None


def config_file(emulator: dict[str, Any]) -> Path | None:
    config = emulator_paths(emulator).get("config")
    return user_path(config) if _usable(config) else None


def config_exists(emulator: dict[str, Any]) -> bool:
    path = config_file(emulator)
    return path is not None and path.is_file()
