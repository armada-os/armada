"""ES-DE's custom systems, find rules and settings, written in the user worker.

ES-DE reads its own es_systems.xml and es_find_rules.xml from inside its
AppImage, and an entry of the same name in ~/ES-DE/custom_systems replaces the
bundled one whole. So the custom files get only the entries that the installed
version lacks or that Armada changes, each built from that version's own entry,
data/es-de and the emulators' esde blocks. An entry is Armada's while it is as
Armada last wrote it, or as an earlier Armada version wrote it
(data/es-de/earlier); any other is the user's and is kept."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import xml.etree.ElementTree as ET
from copy import deepcopy
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape, quoteattr, unescape

from armada_apps.paths import plugin_dir, user_home

from . import defs
from .appimages import squashfs_offset
from .settings import replace_text

CUSTOM = ("ES-DE", "custom_systems")
SETTINGS = ("ES-DE", "settings", "es_settings.xml")
SETTINGS_FILE = "es_settings.xml"
# File: (root element, entry element).
FILES = {"es_find_rules.xml": ("ruleList", "emulator"), "es_systems.xml": ("systemList", "system")}
SYSTEM_FIELDS = ("name", "fullname", "path", "extension", "platform", "theme")
# What the linuxarm files run for a system no ARM emulator handles.
PLACEHOLDER = "PLACEHOLDER"
TIMEOUT = 30
HEADER = '<?xml version="1.0"?>\n'
_SETTING = r'<(bool|int|float|string)\s+name="{}"\s+value="([^"]*)"\s*/>'
# Put before the commands of emulators Armada installs as AppImages: runs them
# from a mount that outlasts Steam's exit signals.
PRECOMMAND = "ARMADA"
PRECOMMAND_PATH = "/usr/libexec/armada/armada-image-launch"
PRECOMMAND_RULE = {"staticpath": [PRECOMMAND_PATH]}


def _data_dir() -> Path:
    return defs.data_dir() / "es-de"


def data() -> dict[str, Any]:
    """What Armada adds to ES-DE: the shared systems data with each emulator's
    commands merged in, ahead of the shared ones, and the find rules."""
    spec = json.loads((_data_dir() / "custom_systems.json").read_text(encoding="utf-8"))
    shared = spec["es_systems.xml"]
    added: dict[str, dict[str, str]] = {}
    for emulator in defs.emulators():
        for esde, _ in defs.esde_blocks(emulator):
            for system, commands in (esde.get("commands") or {}).items():
                added.setdefault(system, {}).update(commands)
    # Systems by name, then the ones copied from another, as the shared data lists them.
    copies = [name for name, system in shared.items() if "from" in system]
    systems = {}
    for name in [*sorted(({*shared, *added} - set(copies))), *copies]:
        system = dict(shared.get(name) or {})
        commands = {**added.get(name, {}), **(system.get("commands") or {})}
        if commands:
            system["commands"] = commands
        systems[name] = system
    rules = {PRECOMMAND: PRECOMMAND_RULE} if os.access(PRECOMMAND_PATH, os.X_OK) else {}
    return {**spec, "es_systems.xml": systems, "es_find_rules.xml": {**rules, **find_rules()}}


def emulator_apps() -> dict[str, str]:
    """ES-DE's emulator variables (%EMULATOR_X%) and the app that provides each:
    the emulator's own id, or an app of it with an ES-DE emulator of its own."""
    return {esde["emulator"]: owner for emulator in defs.emulators() for esde, owner in defs.esde_blocks(emulator)}


def appimage_emulators() -> set[str]:
    """ES-DE's emulator variables of the emulators Armada installs as AppImages,
    whose commands get the precommand; none on a system without it, where ES-DE
    would refuse to run them."""
    if not os.access(PRECOMMAND_PATH, os.X_OK):
        return set()
    found = set()
    for emulator in defs.emulators():
        for esde, owner in defs.esde_blocks(emulator):
            # The emulator's own name goes with its apps that have none of their own.
            ours = [app for app in emulator.get("apps") or [] if (app.get("id") == owner if owner != emulator["id"] else "esde" not in app)]
            if any((app.get("install") or {}).get("type") == "appimage" for app in ours):
                found.add(esde["emulator"])
    return found


def find_rules() -> dict[str, Any]:
    """What each emulator adds to ES-DE's find rule of its name, by name so the
    file does not change with where an emulator's folder is."""
    found = {esde["emulator"]: esde["findRules"] for emulator in defs.emulators()
             for esde, _ in defs.esde_blocks(emulator) if "findRules" in esde}
    return dict(sorted(found.items()))


# Written while the Emulation home is in use, whatever the preference, and left
# as it is once it stops.
HOME_SETTINGS = {"ROMDirectory": "{emulation}/roms"}


def settings_keys() -> dict[str, Any]:
    return json.loads((_data_dir() / "es_settings.json").read_text(encoding="utf-8"))


def _parse(text: str) -> ET.Element:
    return ET.fromstring(text.encode("utf-8"))


def _name(tag: str, element: ET.Element) -> str:
    return ((element.findtext("name") if tag == "system" else element.get("name")) or "").strip()


def _canon(element: ET.Element) -> list[Any]:
    return [element.tag, sorted(element.attrib.items()), (element.text or "").strip(), [_canon(child) for child in element]]


def key(element: ET.Element) -> str:
    """Whitespace and layout do not count."""
    return hashlib.sha256(json.dumps(_canon(element)).encode("utf-8")).hexdigest()[:16]


def _xml(element: ET.Element, depth: int = 1) -> str:
    pad = "    " * depth
    attributes = "".join(f" {name}={quoteattr(value)}" for name, value in element.attrib.items())
    children = list(element)
    if not children:
        return f"{pad}<{element.tag}{attributes}>{escape((element.text or '').strip())}</{element.tag}>\n"
    return f"{pad}<{element.tag}{attributes}>\n" + "".join(_xml(child, depth + 1) for child in children) + f"{pad}</{element.tag}>\n"


def _tokens(tag: str) -> re.Pattern[str]:
    # Comments first, so an entry commented out stays a comment.
    return re.compile(r"<!--.*?-->|<%s\b[^>]*>.*?</%s\s*>" % (tag, tag), re.S)


def _entries(text: str, tag: str) -> dict[str, ET.Element]:
    found: dict[str, ET.Element] = {}
    for element in _parse(text).iter(tag):
        found.setdefault(_name(tag, element), element)
    return found


def _bundled(appimage: Path, folder: str) -> dict[str, str]:
    """Read from the squashfs without running the AppImage. Raises before
    anything is written when the image cannot be read."""
    offset = squashfs_offset(appimage)
    if offset is not None:
        with appimage.open("rb") as handle:
            handle.seek(offset)
            if handle.read(4) != b"hsqs":
                offset = None
    if offset is None:
        raise RuntimeError(f"{appimage.name} has no squashfs image to read ES-DE's systems from")
    texts = {}
    for name in FILES:
        inside = f"{folder.strip('/')}/{name}"
        try:
            result = subprocess.run(["unsquashfs", "-o", str(offset), "-cat", str(appimage), inside],
                                    capture_output=True, timeout=TIMEOUT, check=False)
        except FileNotFoundError:
            raise RuntimeError("unsquashfs is missing") from None
        if result.returncode != 0 or not result.stdout.strip():
            raise RuntimeError(f"{appimage.name} has no {inside}")
        texts[name] = result.stdout.decode("utf-8", "replace")
        try:
            _parse(texts[name])
        except ET.ParseError as error:
            raise RuntimeError(f"ES-DE's own {name} could not be read: {error}") from None
    return texts


def _defaults(spec: dict[str, Any]) -> list[str]:
    default = spec.get("default")
    return [default] if isinstance(default, str) else list(default or [])


def _available(command: ET.Element, installed: set[str] | None, apps: dict[str, str]) -> bool:
    """Whether the apps the command runs are installed; one ES-DE finds some
    other way (not an app Armada installs) counts as there."""
    if installed is None:
        return True
    return all(apps.get(used) in (None, *installed) for used in re.findall(r"%EMULATOR_([A-Z0-9_.!-]+)%", command.text or ""))


def _system(name: str, spec: dict[str, Any], bundled: dict[str, ET.Element],
            installed: set[str] | None = None, apps: dict[str, str] | None = None) -> ET.Element | None:
    """spec: from (the bundled system to copy), the fields to set, commands
    ({label: command}, first, replacing bundled ones of the same label) and
    default (a command's label, or labels in order of preference, moved first:
    the first whose app is installed, else the first there is)."""
    copied = spec.get("from")
    base = bundled.get(copied or name)
    if base is None:
        if copied or not all(spec.get(field) for field in ("fullname", "extension", "commands")):
            return None
        element = ET.Element("system")
        for field in SYSTEM_FIELDS:
            ET.SubElement(element, field).text = "%ROMPATH%/" + name if field == "path" else name
    else:
        element = deepcopy(base)
    fields = {"name": name, **({"path": "%ROMPATH%/" + name} if copied else {}),
              **{field: spec[field] for field in SYSTEM_FIELDS if field in spec}}
    for field, text in fields.items():
        child = element.find(field)
        if child is None:
            child = ET.SubElement(element, field)
        child.text = text
    ours = spec.get("commands") or {}
    commands = element.findall("command")
    added = [ET.Element("command", label=label) for label in ours]
    for command, text in zip(added, ours.values()):
        command.text = text
    # Armada's own commands stand in for bundled ones of the same label.
    offered = {command.get("label"): command for command in [*commands, *added]}
    # Without a default, the commands added are the order of preference.
    choices = [offered[label] for label in _defaults(spec) or list(ours) if label in offered]
    chosen = next((command for command in choices if _available(command, installed, apps or {})), choices[0] if choices else None)
    first = [chosen] if chosen is not None and chosen in commands else []
    if chosen in added:
        added = [chosen, *(command for command in added if command is not chosen)]
    rest = [command for command in commands if command not in first and command.get("label") not in ours
            and not (ours and (command.text or "").strip().startswith(PLACEHOLDER))]
    children = list(element)
    if commands:
        at = children.index(commands[0])
    else:
        at = next((index for index, child in enumerate(children) if child.tag in ("platform", "theme")), len(children))
    for command in commands:
        element.remove(command)
    for offset, command in enumerate(first + added + rest):
        element.insert(at + offset, command)
    return element


def _precommand(element: ET.Element, mounted: set[str]) -> None:
    """Armada's precommand before the first AppImage emulator a command runs,
    unless it already has a precommand."""
    for command in element.findall("command"):
        text = command.text or ""
        if "%PRECOMMAND_" in text:
            continue
        used = next((match for match in re.finditer(r"%EMULATOR_([A-Z0-9_.!-]+)%", text) if match.group(1) in mounted), None)
        if used is not None:
            command.text = text[:used.start()] + f"%PRECOMMAND_{PRECOMMAND}% " + text[used.start():]


def _rule(name: str, spec: dict[str, list[str]], bundled: dict[str, ET.Element]) -> ET.Element:
    """spec: entries per rule type, added to the bundled rule's."""
    base = bundled.get(name)
    element = deepcopy(base) if base is not None else ET.Element("emulator", name=name)
    for kind, entries in spec.items():
        rule = next((rule for rule in element.findall("rule") if rule.get("type") == kind), None)
        if rule is None:
            rule = ET.SubElement(element, "rule", type=kind)
        have = {(entry.text or "").strip() for entry in rule.findall("entry")}
        for entry in entries:
            if entry not in have:
                ET.SubElement(rule, "entry").text = entry
    return element


def wanted(name: str, bundled_text: str, specs: dict[str, Any], installed: set[str] | None = None,
           apps: dict[str, str] | None = None, mounted: set[str] | None = None
           ) -> tuple[dict[str, ET.Element], list[str], list[str]]:
    """The entries the custom file needs, those that could not be built, and
    systems whose default command this version lacks (left in its order). One
    no different from the bundled entry is not needed. mounted: emulator
    variables whose commands get Armada's precommand, in every system."""
    tag = FILES[name][1]
    bundled = _entries(bundled_text, tag)
    if tag == "system" and mounted:
        # Bundled systems that run an AppImage emulator, so they get the precommand too.
        specs = {**{system: {} for system, element in bundled.items() if not specs.get(system, {}).get("from")
                    and any(used in mounted for command in element.findall("command")
                            for used in re.findall(r"%EMULATOR_([A-Z0-9_.!-]+)%", command.text or ""))},
                 **specs}
    found, missing, lost = {}, [], []
    for entry_name, spec in specs.items():
        element = _system(entry_name, spec, bundled, installed, apps) if tag == "system" else _rule(entry_name, spec, bundled)
        if element is None:
            missing.append(entry_name)
            continue
        if tag == "system" and mounted:
            _precommand(element, mounted)
        labels = {command.get("label") for command in element.findall("command")}
        lost += [f"{entry_name} ({default})" for default in (_defaults(spec) if tag == "system" else []) if default not in labels]
        base = bundled.get(entry_name)
        if spec.get("from") and base is not None:
            continue
        if base is None or key(base) != key(element):
            found[entry_name] = element
    return found, missing, lost


def _earlier(name: str) -> tuple[dict[str, set[str]], set[str]]:
    """What earlier Armada versions wrote: entry keys per name, and comments."""
    path = _data_dir() / "earlier" / name
    if not path.is_file():
        return {}, set()
    text = path.read_text(encoding="utf-8")
    tag = FILES[name][1]
    keys: dict[str, set[str]] = {}
    comments = set()
    for match in _tokens(tag).finditer(text):
        block = match.group(0)
        if block.startswith("<!--"):
            comments.add(" ".join(block.split()))
        else:
            element = _parse(block)
            keys.setdefault(_name(tag, element), set()).add(key(element))
    return keys, comments


def _lines(text: str, start: int, end: int) -> tuple[int, int]:
    """A block's span with its indent and line break, when it has the lines to itself."""
    line = text.rfind("\n", 0, start) + 1
    if not text[line:start].strip():
        start = line
    after = text.find("\n", end)
    after = len(text) if after < 0 else after + 1
    if not text[end:after].strip():
        end = after
    return start, end


def _fresh(name: str, entries: dict[str, ET.Element]) -> str:
    root = FILES[name][0]
    return HEADER + f"<{root}>\n" + "".join(_xml(element) for element in entries.values()) + f"</{root}>\n"


def merge(name: str, text: str, entries: dict[str, ET.Element], recorded: dict[str, str] | None,
          touched: bool) -> tuple[str, dict[str, str], list[str]]:
    """The user's file with Armada's entries brought up to date: (text, record,
    names kept as the user's). recorded is None before this ever ran on the
    file; touched says an earlier version added systems to it."""
    root, tag = FILES[name]
    _parse(text)
    earlier, comments = _earlier(name)
    blocks = []
    for match in _tokens(tag).finditer(text):
        block = match.group(0)
        if block.startswith("<!--"):
            if " ".join(block.split()) in comments:
                blocks.append((match, None, True))
            continue
        element = _parse(block)
        entry_name = _name(tag, element)
        current = key(element)
        ours = (recorded or {}).get(entry_name) == current or current in earlier.get(entry_name, ())
        blocks.append((match, entry_name, ours))
    # With no record yet, what an earlier version wrote and is gone was removed by the user.
    migrating = recorded is None and (touched or any(ours for _, _, ours in blocks))
    removed = set(recorded or {}) | (set(earlier) if migrating else set())
    present = {entry_name for _, entry_name, _ in blocks if entry_name is not None}

    pieces, position, record, kept = [], 0, {}, []
    for match, entry_name, ours in blocks:
        if entry_name is not None and not ours:
            if entry_name in entries:
                kept.append(entry_name)
                if recorded and entry_name in recorded:
                    record[entry_name] = recorded[entry_name]
            continue
        start, end = _lines(text, match.start(), match.end())
        pieces.append(text[position:start])
        position = end
        if entry_name in entries and entry_name not in record and entry_name not in kept:
            record[entry_name] = key(entries[entry_name])
            pieces.append(text[start:end] if record[entry_name] == key(_parse(match.group(0))) else _xml(entries[entry_name]))
    pieces.append(text[position:])
    updated = "".join(pieces)

    for entry_name in entries:
        if entry_name in present:
            continue
        if entry_name in removed:
            record[entry_name] = (recorded or {}).get(entry_name, "")
            continue
        closing = updated.rfind(f"</{root}")
        empty = re.search(rf"<{root}\s*/>", updated)
        if closing >= 0:
            line = updated.rfind("\n", 0, closing) + 1
            at = line if not updated[line:closing].strip() else closing
            updated = updated[:at] + _xml(entries[entry_name]) + updated[at:]
        elif empty:
            updated = updated[:empty.start()] + f"<{root}>\n" + _xml(entries[entry_name]) + f"</{root}>" + updated[empty.end():]
        else:
            kept.append(entry_name)
            continue
        record[entry_name] = key(entries[entry_name])
    _parse(updated)
    return updated, record, kept


def _read(path: Path) -> str | None:
    """None when missing. Never opens what is not a regular file: a FIFO would block."""
    try:
        info = os.stat(path)
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode):
        raise RuntimeError("Not a regular file: " + str(path))
    return path.read_text(encoding="utf-8")


def _write(path: Path, text: str, backup: bool) -> None:
    target = path.resolve() if path.is_symlink() else path
    if backup and target.is_file():
        shutil.copy2(target, target.with_name(target.name + ".bak"))
    replace_text(target, text)


def _attribute(text: str) -> str:
    return '"' + escape(text, {'"': "&quot;"}) + '"'


def _fill(value: Any) -> tuple[str, str]:
    """(ES-DE's type, its text) for a value in es_settings.json."""
    if isinstance(value, bool):
        return "bool", "true" if value else "false"
    if isinstance(value, int):
        return "int", str(value)
    if isinstance(value, float):
        return "float", repr(value)
    home = user_home()
    return "string", str(value).replace("{emulation}", str(home / "Emulation")).replace("{home}", str(home))


def merge_settings(text: str, keys: dict[str, Any], recorded: dict[str, str],
                   overwrite: bool = False) -> tuple[str, dict[str, str], list[str]]:
    """A key is written where missing or still as Armada last wrote it."""
    record, kept = {}, []
    for name, value in keys.items():
        kind, wanted_text = _fill(value)
        line = f"<{kind} name={_attribute(name)} value={_attribute(wanted_text)} />"
        found = re.search(_SETTING.format(re.escape(escape(name, {'"': "&quot;"}))), text)
        if found is None:
            text = text + ("" if not text or text.endswith("\n") else "\n") + line + "\n"
        elif unescape(found.group(2), {"&quot;": '"'}) != wanted_text:
            if not overwrite and recorded.get(name) != unescape(found.group(2), {"&quot;": '"'}):
                kept.append(name)
                if name in recorded:
                    record[name] = recorded[name]
                continue
            text = text[:found.start()] + line + text[found.end():]
        record[name] = wanted_text
    return text, record, kept


def _stamp(appimage: Path, settings: bool, home: bool, installed: list[str], spec: dict[str, Any], mounted: set[str]) -> str:
    """Changes with the AppImage, the data, the plugin, the emulators installed and the Emulation home."""
    info = appimage.stat()
    digest = hashlib.sha256(f"{info.st_size}:{info.st_mtime_ns}:{settings}:{home}:{','.join(installed)}".encode("utf-8"))
    for path in [plugin_dir() / "package.json", *sorted(_data_dir().rglob("*"))]:
        if path.is_file():
            digest.update(path.name.encode("utf-8") + b"\0" + path.read_bytes())
    # In order: the order of commands is what ES-DE shows.
    digest.update(json.dumps([emulator_apps(), sorted(mounted), spec]).encode("utf-8"))
    return digest.hexdigest()[:16]


def apply(appimage: str, record: dict[str, Any], touched: bool = False, reset: bool = False, force: bool = True,
          settings: bool = False, installed: list[str] | None = None, home: bool = False) -> dict[str, Any]:
    """force: run even if nothing changed since the last run. reset: start the
    files over with Armada's entries, the old ones kept as .bak. Returns the
    new record, or None for it when nothing ran."""
    path = Path(appimage)
    if not path.is_file():
        if force or reset:
            raise RuntimeError(f"{path.name} is missing")
        return {"record": None}
    apps = emulator_apps()
    # Only the apps a default can depend on: others coming and going change nothing.
    relevant = None if installed is None else sorted(set(installed) & set(apps.values()))
    spec = data()
    mounted = appimage_emulators()
    stamp = _stamp(path, settings, home, relevant or [], spec, mounted)
    if not (force or reset) and record.get("stamp") == stamp:
        return {"record": None}
    texts = _bundled(path, spec["bundled"])
    built = {name: wanted(name, texts[name], spec.get(name) or {}, None if relevant is None else set(relevant), apps, mounted)
             for name in FILES}

    # Everything is read and merged before anything is written.
    outcome: dict[str, Any] = {"record": {"stamp": stamp}, "changed": [], "kept": [], "skipped": [], "nodefault": []}
    folder = user_home().joinpath(*CUSTOM)
    writes = []
    for name, (entries, missing, lost) in built.items():
        outcome["skipped"] += [f"{name}: {entry}" for entry in missing]
        outcome["nodefault"] += [f"{name}: {entry}" for entry in lost]
        target = folder / name
        current = _read(target)
        kept: list[str] = []
        if reset or current is None:
            updated = _fresh(name, entries) if entries or current is not None else None
            new_record = {entry: key(element) for entry, element in entries.items()}
        else:
            recorded = record.get(name) if isinstance(record.get(name), dict) else None
            try:
                updated, new_record, kept = merge(name, current, entries, recorded, touched and name == "es_systems.xml")
            except ET.ParseError as error:
                outcome["kept"].append(f"{name}: not valid XML ({error}), left as it is")
                if recorded is not None:
                    outcome["record"][name] = recorded
                continue
        outcome["record"][name] = new_record
        outcome["kept"] += [f"{name}: {entry}" for entry in kept]
        if updated is not None and updated != current:
            writes.append((target, updated, name))

    recorded_settings = record.get(SETTINGS_FILE) if isinstance(record.get(SETTINGS_FILE), dict) else {}
    outcome["record"][SETTINGS_FILE] = recorded_settings
    keys = {**(HOME_SETTINGS if home else {}), **(settings_keys() if settings else {})}
    if keys or reset:
        target = user_home().joinpath(*SETTINGS)
        current = _read(target)
        if reset:
            start = (plugin_dir() / "templates" / "es-de" / SETTINGS_FILE).read_text(encoding="utf-8")
        else:
            start = current if current is not None else HEADER
        updated, new_record, kept = merge_settings(start, keys, recorded_settings, overwrite=reset)
        # A key not written this time stays Armada's until it is.
        outcome["record"][SETTINGS_FILE] = {**{name: text for name, text in recorded_settings.items() if name not in keys}, **new_record}
        outcome["kept"] += [f"{SETTINGS_FILE}: {name}" for name in kept]
        if updated != current and (reset or keys):
            writes.append((target, updated, SETTINGS_FILE))

    for target, text, name in writes:
        target.parent.mkdir(parents=True, exist_ok=True)
        _write(target, text, backup=reset)
        outcome["changed"].append(name)
    return outcome
