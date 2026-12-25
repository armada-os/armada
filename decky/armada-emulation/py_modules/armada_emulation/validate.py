"""Checks an emulator folder: emulator.json, settings.json, its layers and stock files. The
plugin runs it on every folder it loads, a user's included, and skips one that
fails; scripts/validate-emulators.py reports the problems of given folders."""

from __future__ import annotations

import json
import posixpath
import re
from pathlib import Path
from typing import Any

from armada_apps import user_catalogs

# The largest file an emulator folder may hold.
MAX_FILE_BYTES = 8 << 20

CONFIG_TYPES = ("ini", "cfg", "kv", "toml", "yaml", "xml", "json", "spaced")
EMULATOR_ID = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}")
ROM_FOLDER = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
ESDE_NAME = re.compile(r"[A-Z0-9_.!-]+")
ESDE_SYSTEM = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
LAYOUT_KEYS = {"path", "by", "holds", "from", "file", "files", "saves", "states", "sync", "nosync"}
RULE_KINDS = ("systempath", "staticpath")
SYSTEM_FIELDS = ("from", "default", "commands", "fullname", "path", "extension", "platform", "theme")
LAYER_FILE = re.compile(r"(base|home|optimize|controls/[a-z0-9-]+)(-dual)?\.json")
OPTIMIZE_SWITCHES = ("resolution", "quality", "latency")


class Problem(ValueError):
    pass


def _fail(message: str) -> None:
    raise Problem(message)


def _string(value: Any, label: str) -> None:
    if not isinstance(value, str) or not value.strip():
        _fail(f"{label} must be a non-empty string")


def _object(value: Any, label: str) -> None:
    if not isinstance(value, dict):
        _fail(f"{label} must be an object")


def _relative(value: Any, label: str) -> None:
    _string(value, label)
    if value.startswith(("/", "~")) or ".." in value.split("/"):
        _fail(f"{label} must stay inside its folder")
    # What every filesystem can hold, and a line in a sync ignore file.
    if len(value) > 1024 or not all(part.isprintable() and len(part.encode("utf-8", "surrogatepass")) <= 255
                                    for part in value.split("/")):
        _fail(f"{label} must be a path of printable names up to 255 bytes each")


def _list(value: Any, label: str) -> None:
    if value is None:
        return
    if not isinstance(value, list) or not value:
        _fail(f"{label} must be a non-empty array when present")
    for index, item in enumerate(value):
        _relative(item, f"{label}[{index}]")
        # What Path.glob refuses.
        if any(part in ("", ".") or ("**" in part and part != "**") for part in item.split("/")):
            _fail(f"{label}[{index}] must be a glob of named parts")


def _config_type(value: Any, label: str) -> None:
    if value is not None and value not in CONFIG_TYPES:
        _fail(f"{label} must be one of: {', '.join(CONFIG_TYPES)}")


def setting_parts(setting: dict[str, Any]) -> list[dict[str, Any]]:
    properties = setting.get("properties")
    if not isinstance(properties, list):
        return [setting]
    shared = {field: setting[field] for field in ("file", "section") if field in setting}
    return [{**shared, **part} for part in properties if isinstance(part, dict)]


def setting_key(setting: dict[str, Any], index: int) -> str:
    parts = setting_parts(setting)
    first = parts[0] if parts else {}
    named = [value for value in (first.get(field) for field in ("file", "section", "property"))
             if isinstance(value, str) and value.strip()]
    return "::".join(named) if named else f"setting::{index}"


def name_common(settings: Any, common: dict[str, dict[str, Any]]) -> None:
    """Names tagged settings as common.json does, and their tagged options that have
    no label of their own. An option for several values takes the last one's name."""
    for setting in settings if isinstance(settings, list) else []:
        tag = setting.get("common") if isinstance(setting, dict) else None
        shared = common.get(tag) if isinstance(tag, str) else None
        if shared is None:
            continue
        setting["label"] = shared["label"]
        options = setting.get("options")
        for option in options if isinstance(options, list) else []:
            tags = option.get("common") if isinstance(option, dict) else None
            value = tags[-1] if isinstance(tags, list) and tags else tags
            if isinstance(value, str) and value in shared["options"] and "label" not in option:
                option["label"] = shared["options"][value]


def _common_tags(setting: dict[str, Any], label: str, common: dict[str, dict[str, Any]], seen: set[str]) -> None:
    """A setting tagged common is one the General page sets for every emulator;
    its tagged options name which common value each stands for."""
    if "common" not in setting:
        return
    shared = common.get(setting["common"]) if isinstance(setting["common"], str) else None
    if shared is None:
        _fail(f"{label} common must be one of: {', '.join(common)}")
    values = shared["options"]
    if setting["common"] in seen:
        _fail(f"{label} maps common setting '{setting['common']}' a second time")
    seen.add(setting["common"])
    for option in setting.get("options") or []:
        tags = option.get("common")
        for value in tags if isinstance(tags, list) else ([] if tags is None else [tags]):
            if value not in values:
                _fail(f"{label} option '{option.get('label')}' common value must be one of: {', '.join(sorted(values))}")


def _properties(setting: dict[str, Any], label: str) -> None:
    """One option gives every key's value, in order; null leaves that key alone."""
    properties = setting.get("properties")
    if not isinstance(properties, list) or len(properties) < 2:
        _fail(f"{label} properties must list at least two keys")
    if "property" in setting or "defaultValue" in setting:
        _fail(f"{label} cannot mix properties with property or defaultValue")
    for part in properties:
        _object(part, f"{label} properties entry")
        _string(part.get("property"), f"{label} properties property")
        if "file" in part:
            _fail(f"{label} properties must share the setting's file")
    options = setting.get("options")
    if not isinstance(options, list) or not options:
        _fail(f"{label} needs options")
    seen = set()
    for option in options:
        _object(option, f"{label} option")
        _string(option.get("value"), f"{label} option '{option.get('label')}' value")
        if option["value"] == "custom" or option["value"] in seen:
            _fail(f"{label} option value '{option['value']}' is reserved or used twice")
        seen.add(option["value"])
        values = option.get("values")
        if (not isinstance(values, list) or len(values) != len(properties)
                or any(value is not None and not isinstance(value, str) for value in values)
                or all(value is None for value in values)):
            _fail(f"{label} option '{option.get('label')}' values must give each key a string or null")


def _paths(emulator: dict[str, Any]) -> set[str]:
    """The file names the emulator's paths give, which settings and migrations must use."""
    paths = emulator.get("paths")
    _object(paths, "paths")
    if not paths:
        _fail("paths must name at least one variant")
    names = set()
    for variant, values in paths.items():
        _object(values, f"paths {variant}")
        for key, value in values.items():
            if key == "primary":
                if value is not True:
                    _fail(f"paths {variant} primary must be true when present")
                continue
            if value == "":
                continue  # the variant has no such file
            for item in value if isinstance(value, list) else [value]:
                # Paths name places under the user's home; ~/ is allowed and means the same.
                _relative(item[2:] if isinstance(item, str) and item.startswith("~/") else item, f"paths {variant} {key}")
                if "*" not in item:
                    names.add(posixpath.basename(item))
    return names


def _home(emulator: dict[str, Any]) -> None:
    """Where the emulator's files go under ~/Emulation/data/<folder>."""
    home = emulator.get("home")
    _object(home, "home")
    if "folder" in home and not (isinstance(home["folder"], str) and ROM_FOLDER.fullmatch(home["folder"])):
        _fail("home folder must be lowercase letters, digits and dashes")
    if "roms" in home:
        if not isinstance(home["roms"], list) or not home["roms"]:
            _fail("home roms must be a non-empty array")
        for index, name in enumerate(home["roms"]):
            if not (isinstance(name, str) and ROM_FOLDER.fullmatch(name)):
                _fail(f"home roms[{index}] is not a ROM folder name")
    folders = home.get("folders")
    if not isinstance(folders, list) or not folders:
        _fail("layers/layout.json must be a non-empty array")
    seen = set()
    for index, entry in enumerate(folders):
        where = f"layers/layout.json[{index}]"
        _object(entry, where)
        _relative(entry.get("path"), f"{where} path")
        if entry["path"] in seen:
            _fail(f"{where} path is listed twice")
        seen.add(entry["path"])
        if entry.get("by") not in ("setting", "link"):
            _fail(f"{where} by must be setting or link")
        if entry.get("holds") not in ("saves", "states", "data"):
            _fail(f"{where} holds must be saves, states or data")
        if entry.get("from") is not None:
            _relative(entry["from"], f"{where} from")
        elif "from" in entry and entry.get("by") == "link":
            _fail(f"{where} has nothing to link from")
        if "file" in entry and entry["file"] is not True:
            _fail(f"{where} file must be true when present")
        if entry.get("sync") is not True:
            _list(entry.get("sync"), f"{where} sync")
        for key in ("files", "saves", "states", "nosync"):
            _list(entry.get(key), f"{where} {key}")
        unknown = set(entry) - LAYOUT_KEYS
        if unknown:
            _fail(f"{where} has unknown key {sorted(unknown)[0]}")
    # An emulator's own folders are found from each variant's data root.
    if any(entry.get("from") is not None or "from" not in entry for entry in folders):
        for variant, paths in emulator["paths"].items():
            _relative(paths.get("data"), f"paths {variant} data")


def _options(options: Any, label: str) -> None:
    if not isinstance(options, list):
        _fail(f"{label} options must be an array")
    for option in options:
        _object(option, f"{label} option")
        _string(option.get("label"), f"{label} option label")
        if "value" in option and not isinstance(option["value"], (str, int, float, bool)):
            _fail(f"{label} option {option['label']!r} value must be text, a number or true/false")


def _app_ids(emulator: dict[str, Any]) -> set[str]:
    apps = emulator.get("apps") if isinstance(emulator.get("apps"), list) else []
    return {emulator["id"], *(app.get("id", emulator["id"]) for app in apps if isinstance(app, dict))}


def _for_apps(item: dict[str, Any], label: str, app_ids: set[str]) -> None:
    """apps: the emulator's apps an entry or option is only for."""
    if "apps" not in item:
        return
    wanted = item["apps"]
    if not (isinstance(wanted, list) and wanted and all(isinstance(app, str) for app in wanted)):
        _fail(f"{label} apps must be a non-empty array of app ids")
    unknown = set(wanted) - app_ids
    if unknown:
        _fail(f"{label} apps names {sorted(unknown)[0]!r}, not one of the emulator's apps")


def _settings(emulator: dict[str, Any], names: set[str], common: dict[str, dict[str, Any]]) -> None:
    settings = emulator.get("settings")
    if settings is None:
        return
    if not isinstance(settings, list):
        _fail("settings.json must be an array")
    keys, seen_common, owners = set(), set(), {}
    for index, setting in enumerate(settings):
        _object(setting, "each setting entry")
        key = setting_key(setting, index)
        if key in keys:
            _fail(f"duplicate derived setting identity '{key}'")
        keys.add(key)
        label = f"setting '{key}'"
        _string(setting.get("label"), f"{label} label")
        if "category" in setting:
            _string(setting["category"], f"{label} category")
        if "options" in setting:
            _options(setting["options"], label)
        if "properties" in setting:
            _properties(setting, label)
        _for_apps(setting, label, _app_ids(emulator))
        for option in setting.get("options") or []:
            _for_apps(option, f"{label} option {option.get('label')!r}", _app_ids(emulator))
        for part in setting_parts(setting):
            owned = setting_key(part, index)
            if owned in owners:
                _fail(f"'{setting['label']}' and '{owners[owned]}' both write '{owned}'")
            owners[owned] = setting["label"]
        _config_type(setting.get("configType"), f"{label} configType")
        _common_tags(setting, label, common, seen_common)
        # Otherwise the setting would be written into the main config instead.
        if isinstance(setting.get("file"), str) and posixpath.basename(setting["file"]) not in names:
            _fail(f"{label} file is not one of the emulator's paths")


def _migrations(emulator: dict[str, Any], names: set[str]) -> None:
    """Migrations rerun after a restore, so each must leave a migrated config alone."""
    version = emulator.get("version", 1)
    if type(version) is not int or version < 1:
        _fail("version must be a positive integer")
    steps = emulator.get("migrations")
    if steps is None:
        return
    if not isinstance(steps, list):
        _fail("migrations must be an array")
    for index, step in enumerate(steps):
        where = f"migrations[{index}]"
        _object(step, where)
        if type(step.get("version")) is not int or not 2 <= step["version"] <= version:
            _fail(f"{where} version must be between 2 and the def's version ({version})")
        _string(step.get("file"), f"{where} file")
        _string(step.get("property"), f"{where} property")
        if posixpath.basename(step["file"]) not in names:
            _fail(f"{where} file is not one of the emulator's paths")
        if "section" in step and not isinstance(step["section"], str):
            _fail(f"{where} section must be a string")
        if "values" not in step and "moveTo" not in step:
            _fail(f"{where} needs values or moveTo")
        move = step.get("moveTo")
        if "moveTo" in step:
            if not isinstance(move, dict) or not ("property" in move or "section" in move):
                _fail(f"{where} moveTo must name a section or property")
            for key in ("section", "property"):
                if key in move:
                    _string(move[key], f"{where} moveTo {key}")
        if "values" in step:
            _object(step["values"], f"{where} values")
            section = (move or {}).get("section", step.get("section", ""))
            prop = (move or {}).get("property", step["property"])
            offered = set()
            for entry in emulator.get("settings") or []:
                for at, part in enumerate(setting_parts(entry)):
                    if ((part.get("section") or "") == section and part.get("property") == prop
                            and posixpath.basename(part.get("file") or "") == posixpath.basename(step["file"])):
                        offered |= {str(option["values"][at] if "properties" in entry else option.get("value"))
                                    for option in entry.get("options") or []}
            for old, new in step["values"].items():
                if not isinstance(new, str):
                    _fail(f"{where} values '{old}' must map to a string")
                if old in offered:
                    _fail(f"{where} remaps '{old}', which the setting still offers, so a rerun would change it again")


def _esde(value: Any) -> None:
    _object(value, "esde")
    if not (isinstance(value.get("emulator"), str) and ESDE_NAME.fullmatch(value["emulator"])):
        _fail("esde emulator must be ES-DE's emulator name, as in %EMULATOR_NAME%")
    if "findRules" in value:
        rules_problem(value["emulator"], value["findRules"])
    if "commands" in value:
        _object(value["commands"], "esde commands")
        for system, commands in value["commands"].items():
            if not (isinstance(system, str) and ESDE_SYSTEM.fullmatch(system)):
                _fail(f"esde commands has a bad system name {system!r}")
            _commands(commands, f"esde commands {system}")
            for label, command in commands.items():
                # Each command runs its own emulator, so whether it is installed says whether the command works.
                if set(re.findall(r"%EMULATOR_([^%]+)%", command)) != {value["emulator"]}:
                    _fail(f"esde commands {system} {label!r} must run %EMULATOR_{value['emulator']}% and no other emulator")
    unknown = set(value) - {"emulator", "findRules", "commands"}
    if unknown:
        _fail(f"esde has unknown key {sorted(unknown)[0]}")


def _commands(commands: Any, label: str) -> None:
    """{label: command line}, as ES-DE's own systems give them."""
    if not (isinstance(commands, dict) and commands and all(
            isinstance(text, str) and text.strip() and text.isprintable() and name.strip() and name.isprintable()
            for name, text in commands.items())):
        _fail(f"{label} commands must map printable labels to printable commands")


def rules_problem(name: str, rule: Any) -> None:
    if not isinstance(rule, dict) or not rule or not all(kind in RULE_KINDS for kind in rule):
        _fail(f"es-de rule {name} needs systempath or staticpath")
    if not all(isinstance(entries, list) and entries and all(isinstance(entry, str) and entry.strip() and entry.isprintable()
                                                             for entry in entries) for entries in rule.values()):
        _fail(f"es-de rule {name} entries must be non-empty printable strings")


def _apps(emulator: dict[str, Any]) -> None:
    """Catalog entries without the fields they share with the emulator; the
    catalog checks each one in full once filled in."""
    apps = emulator.get("apps")
    if apps is None:
        return
    if not isinstance(apps, list) or not apps:
        _fail("apps must be a non-empty array when present")
    names = {(emulator.get("esde") or {}).get("emulator")} - {None}
    for index, app in enumerate(apps):
        _object(app, f"apps[{index}]")
        if "id" in app:
            _string(app["id"], f"apps[{index}] id")
        _object(app.get("install"), f"apps[{index}] install")
        if "recommended" in app and not isinstance(app["recommended"], bool):
            _fail(f"apps[{index}] recommended must be a boolean")
        if "esde" in app:
            # One of the emulator's apps that ES-DE knows as an emulator of its own.
            if app.get("id") in (None, emulator["id"]):
                _fail(f"apps[{index}] esde needs the app's own id")
            _esde(app["esde"])
            if app["esde"]["emulator"] in names:
                _fail(f"apps[{index}] esde emulator {app['esde']['emulator']!r} is used twice")
            names.add(app["esde"]["emulator"])


def emulator_problem(emulator: Any, common: dict[str, dict[str, Any]]) -> None:
    """Raises Problem for a definition the plugin cannot use: home.folders
    already read from layers/layout.json."""
    _object(emulator, "emulator.json")
    if not (isinstance(emulator.get("id"), str) and EMULATOR_ID.fullmatch(emulator["id"])):
        _fail("id must be lowercase letters, digits, dots, dashes and underscores")
    _string(emulator.get("name"), "name")
    for key in ("system", "shortSystem", "summary", "icon", "note"):
        if key in emulator:
            _string(emulator[key], key)
    if "systems" in emulator:
        if not isinstance(emulator["systems"], list) or not emulator["systems"]:
            _fail("systems must be a non-empty array when present")
        for index, system in enumerate(emulator["systems"]):
            _string(system, f"systems[{index}]")
    _string(emulator.get("configType"), "configType")
    _config_type(emulator["configType"], "configType")
    if "qtDefaults" in emulator and not isinstance(emulator["qtDefaults"], bool):
        _fail("qtDefaults must be true or false")
    names = _paths(emulator)
    _home(emulator)
    _settings(emulator, names, common)
    _migrations(emulator, names)
    for index, core in enumerate(emulator.get("cores") or []):
        if not (isinstance(core, dict) and isinstance(core.get("roms"), list)
                and all(isinstance(name, str) and ROM_FOLDER.fullmatch(name) for name in core["roms"])):
            _fail(f"cores[{index}] roms must be ROM folder names")
    _apps(emulator)
    if "esde" in emulator:
        _esde(emulator["esde"])
    if "backup" in emulator:
        _list(emulator["backup"], "backup")
    if "stock" in emulator:
        _object(emulator["stock"], "stock")


def _keys(sections: Any, label: str) -> None:
    """{file: {section: {key: value}}}."""
    _object(sections, label)
    for name, by_section in sections.items():
        _relative(name, f"{label} file")
        _object(by_section, f"{label} {name}")
        for section, keys in by_section.items():
            _object(keys, f"{label} {name} {section}")


def layers_problem(folder: Path) -> None:
    """Raises Problem for layer files of the wrong shape."""
    for path in sorted(folder.rglob("*.json")):
        relative = path.relative_to(folder).as_posix()
        if relative in ("layout.json", "cores.json") or not LAYER_FILE.fullmatch(relative):
            continue
        _keys(read_json(path), f"layers/{relative}")
    optimize = folder / "optimize.json"
    if optimize.is_file():
        table = read_json(optimize)
        _object(table, "layers/optimize.json")
        for switch, sections in table.items():
            if switch not in OPTIMIZE_SWITCHES:
                _fail(f"layers/optimize.json has unknown switch {switch}")
            _keys(sections, f"layers/optimize.json {switch}")


def read_json(path: Path) -> Any:
    try:
        return json.loads(user_catalogs.read_file(path, MAX_FILE_BYTES).decode("utf-8"))
    except (OSError, ValueError, RecursionError) as error:
        raise Problem(f"{path.name}: {error}") from None


def common_values(common: Any) -> dict[str, dict[str, Any]]:
    """Each common setting's label, and its options' labels by value."""
    if not isinstance(common, list):
        _fail("common.json must be an array")
    found = {}
    for entry in common:
        _object(entry, "common setting")
        _string(entry.get("id"), "common setting id")
        _string(entry.get("label"), f"common setting '{entry['id']}' label")
        found[entry["id"]] = {"label": entry["label"], "options": {
            option.get("value"): option.get("label") for option in entry.get("options") or [] if isinstance(option, dict)}}
    return found


def esde_data_problem(custom: Any, settings: Any) -> None:
    """The plugin's own additions to ES-DE's systems, and its settings."""
    _object(custom, "custom_systems.json")
    _string(custom.get("bundled"), "es-de bundled")
    systems = custom.get("es_systems.xml")
    _object(systems, "es-de es_systems.xml")
    for name, system in systems.items():
        if not isinstance(system, dict) or not system or not all(field in SYSTEM_FIELDS for field in system):
            _fail(f"es-de system {name} has unknown fields")
        if "commands" in system:
            _commands(system["commands"], f"es-de system {name}")
        for field in SYSTEM_FIELDS:
            if field not in ("commands", "default") and field in system:
                _string(system[field], f"es-de system {name} {field}")
        default = system.get("default")
        if default is not None and not (isinstance(default, str) and default.strip()
                                        or isinstance(default, list) and all(isinstance(item, str) and item.strip() for item in default)):
            _fail(f"es-de system {name} default must be a label or a list of labels")
    _object(settings, "es_settings.json")
    for key, value in settings.items():
        if not isinstance(value, (bool, int, float, str)):
            _fail(f"es-de setting {key} must be a boolean, number or string")
