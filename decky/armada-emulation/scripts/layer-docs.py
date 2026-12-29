#!/usr/bin/env python3
"""Writes emulators/<id>/README.md from the layers, stock configs and defs, and
the table in emulators/README.md. Text under "## Notes" is kept. --check only
reports what is out of date. Needs Linux and Python 3.11."""

import json
import os
import re
import sys
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent.parent
os.environ["DECKY_PLUGIN_DIR"] = str(PLUGIN)
sys.dont_write_bytecode = True
sys.path[:0] = [str(PLUGIN.parent / "shared/armada-apps/py_modules"), str(PLUGIN / "py_modules")]

from armada_emulation import cores, defs, formats, layers, optimize  # noqa: E402

ROOT = PLUGIN / "emulators"
TITLES = {"base": "Base", "home": "Emulation home","optimize": "Optimize", "controls": "Controls"}
SWITCH_TITLES = {"resolution": "Optimize Resolution", "quality": "Optimize Quality", "latency": "Optimize Latency"}
NOTES = "## Notes"
TABLE = ("<!-- layers -->\n", "<!-- /layers -->")


def show(value):
    if value is None:
        return "not set"
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    text = re.sub(r"/(?:var/)?home/armada(?=/|\b)", "{home}", text).replace("{home}/Emulation", "{emulation}")
    if not text:
        return "empty"
    return text.replace("|", "\\|").replace("\n", " ")


def settings_by_key(emulator):
    return {(part.get("file"), part.get("section", ""), part.get("property")): (setting, part)
            for setting in emulator.get("settings") or [] for part in defs.setting_parts(setting)}


def named(setting, value):
    """The value with its option's label, for a setting of one key."""
    text = show(value)
    if setting and "properties" not in setting and value is not None:
        for option in setting.get("options") or []:
            if isinstance(option, dict) and str(option.get("value")).lower() == str(value).lower():
                return f"{text} ({option['label']})" if option["label"].lower() != text.lower() else text
    return text


def screen_rows(head, setting, value):
    """A row per screen listed, with the value each SoC gets."""
    return [f"{head} {screen} | " + " | ".join(named(setting, optimize.resolve(value, screen, chip)) for chip in optimize.SOCS) + " |"
            for screen in (("any",) if optimize.per_soc(value) else optimize.SCREENS) if screen == "any" or screen in value]


def screen_table(rows):
    if not rows:
        return []
    return ["| Key | Setting | Stock | Screen | " + " | ".join(optimize.SOCS) + " |", "|---" * (4 + len(optimize.SOCS)) + "|", *rows, ""]


def key_tables(emulator, layer, found=None):
    known = settings_by_key(emulator)
    kind = defs.config_type(emulator)
    lines = []
    for name, sections in (layers.patches(emulator["id"], [layer], dual=False) if found is None else found).items():
        variants = emulator.get("paths") or {}
        primary = next((key for key, value in variants.items() if isinstance(value, dict) and value.get("primary")), next(iter(variants), None))
        stock = layers._stock(emulator, name)
        lines += [f"`~/{layers._relative(emulator, primary, name)}`" + ("" if stock else " (no stock copy)"), ""]
        rows, screens = [], []
        for section, keys in sections.items():
            for key, value in keys.items():
                default = formats.get(kind, stock, {"section": section, "property": key}) if stock else None
                setting, _ = known.get((name, section, key), (None, None))
                label = setting["label"] if setting else ""
                cell = f"`{(section + ' ' + key).strip()}`".replace("|", "\\|")
                if optimize.keyed(value):
                    screens += screen_rows(f"| {cell} | {label} | {named(setting, default)} |", setting, value)
                    continue
                rows.append(f"| {cell} | {label} | {named(setting, default)} | {named(setting, value)} |")
        if any(row.split(" | ")[1].strip() for row in rows):
            lines += ["| Key | Setting | Stock | Layer |", "|---|---|---|---|", *rows, ""]
        elif rows:
            rows = [re.sub(r"^(\| `.*?` \|)  \|", r"\1", row) for row in rows]
            lines += ["| Key | Stock | Layer |", "|---|---|---|", *rows, ""]
        lines += screen_table(screens)
    files = layers.whole_files(emulator["id"], [layer]) if found is None else {}
    if files:
        lines += ["Whole files:", "", *(f"- `~/{relative}`" for relative in files), ""]
    return lines


def optimize_tables(emulator):
    """A section per switch: plain values as a list, values per screen as a row
    per screen with the value each SoC gets."""
    known = settings_by_key(emulator)
    kind = defs.config_type(emulator)
    variants = emulator.get("paths") or {}
    primary = next((key for key, value in variants.items() if isinstance(value, dict) and value.get("primary")), next(iter(variants), None))
    lines = []
    for switch, group in optimize.table(emulator["id"]).items():
        lines += [f"## {SWITCH_TITLES[switch]}", ""]
        for name, sections in group.items():
            stock = layers._stock(emulator, name)
            lines += [f"`~/{layers._relative(emulator, primary, name)}`" + ("" if stock else " (no stock copy)"), ""]
            plain, screens = [], []
            for section, keys in sections.items():
                for key, value in keys.items():
                    default = formats.get(kind, stock, {"section": section, "property": key}) if stock else None
                    setting, _ = known.get((name, section, key), (None, None))
                    cell = f"`{(section + ' ' + key).strip()}`".replace("|", "\\|")
                    head = f"| {cell} | {setting['label'] if setting else ''} | {named(setting, default)} |"
                    if not isinstance(value, dict):
                        plain.append(f"{head} {named(setting, value)} |")
                        continue
                    screens += screen_rows(head, setting, value)
            if plain:
                lines += ["| Key | Setting | Stock | Value |", "|---|---|---|---|", *plain, ""]
            lines += screen_table(screens)
    return lines


def core_table(emulator):
    found = cores.table(emulator["id"])
    if not found:
        return []
    lines = ["## Cores", "", "From `cores.json`. A profile's shader needs the downloaded shaders.", "", "| Profile | Keys | Shader |", "|---|---|---|"]
    for name, profile in found["profiles"].items():
        lines.append(f"| {name} | {', '.join(f'`{key}` {show(value)}' for key, value in profile['keys'].items())} | {profile.get('shader', '')} |")
    lines += ["", "Profiles by screen class.", "", f"| Core | {' | '.join(optimize.SCREENS)} | Shader |", "|---|" + "---|" * (len(optimize.SCREENS) + 1)]
    for core, choice in found["cores"].items():
        for name, entry in ((core, choice), *((f"{core}, {folder} folder", value) for folder, value in (choice.get("folders") or {}).items())):
            profiles = " | ".join(str((entry.get("profile") or {}).get(screen) or "") for screen in optimize.SCREENS)
            shader = entry.get("shader", "")
            if isinstance(shader, dict):
                groups = {}
                for screen, value in shader.items():
                    groups.setdefault(value or "none", []).append(screen)
                shader = "; ".join(f"{value} on {', '.join(screens)}" for value, screens in groups.items())
            lines.append(f"| {name} | {profiles} | {shader or ('none' if 'shader' in entry else '')} |")
    lines.append("")
    options = {name: sections for name, sections in cores.patches(emulator["id"]).items() if name.endswith(".opt")}
    if options:
        lines += ["## Core options", "", "From `cores.json`, over each core's stock options.", "", *key_tables(emulator, "cores", options)]
    return lines


def page(emulator, app=None):
    lines = [f"# {app['name'] if app else emulator.get('name') or emulator['id']}", "", "Generated by `scripts/layer-docs.py`, except the notes.", ""]
    if app:
        lines += [f"An app of [{emulator['name']}](../{emulator['id']}/README.md), not an emulator of its own (`{defs.APP_FILE}`). While it is installed, "
                  f"its settings, layers and stock config are used in place of {emulator['name']}'s; the home layer and the data folders are {emulator['name']}'s.", ""]
    for layer, title in TITLES.items():
        if layer == "optimize":
            lines += optimize_tables(emulator)
            continue
        table = key_tables(emulator, layer)
        if table:
            lines += [f"## {title}", "", *table]
        found = layers.dual_patches(emulator["id"], layer)
        if found:
            lines += [f"## {title} on dual-screen devices", "", f"Replaces {title}'s values with these.", "", *key_tables(emulator, layer, found)]
    lines += core_table(emulator)
    return "\n".join(lines).rstrip() + "\n"


def counts(emulator, layer):
    keys = sum(len(keys) for sections in layers.patches(emulator["id"], [layer]).values() for keys in sections.values())
    files = len(layers.whole_files(emulator["id"], [layer]))
    parts = ([str(keys)] if keys else []) + ([f"{files} file{'s' if files > 1 else ''}"] if files else [])
    return " + ".join(parts) or "-"


def update(path, text, stale):
    if path.is_file() and path.read_text(encoding="utf-8") == text:
        return
    stale.append(path.relative_to(PLUGIN).as_posix())
    if "--check" not in sys.argv[1:]:
        path.write_text(text, encoding="utf-8", newline="\n")


def main():
    stale, rows = [], []
    found = [(emulator["id"], None) for emulator in defs.emulators() if defs.shipped(emulator["id"]) and layers.covers(emulator["id"])]
    found += [(app["id"], app) for app in defs.app_folders()]
    for folder, app in sorted(found, key=lambda item: item[0]):
        # Each page is written as if only its app were installed.
        defs.app_installed = lambda other, app=app: app is not None and other["id"] == app["id"]
        emulator = defs.get(app["emulator"] if app else folder)
        path = ROOT / folder / "README.md"
        old = path.read_text(encoding="utf-8") if path.is_file() else ""
        notes = old[old.index("\n" + NOTES + "\n"):] if "\n" + NOTES + "\n" in old else ""
        update(path, page(emulator, app) + notes, stale)
        rows.append(f"| [{app['name'] if app else emulator.get('name') or emulator['id']}]({folder}/README.md) | " + " | ".join(counts(emulator, layer) for layer in TITLES) + " |\n")
    index = ROOT / "README.md"
    text = index.read_text(encoding="utf-8")
    start, end = text.index(TABLE[0]) + len(TABLE[0]), text.index(TABLE[1])
    header = "| Emulator | " + " | ".join(TITLES.values()) + " |\n" + "|---" * (len(TITLES) + 1) + "|\n"
    update(index, text[:start] + header + "".join(rows) + text[end:], stale)
    print("\n".join(stale) or "Up to date")
    return 1 if stale and "--check" in sys.argv[1:] else 0


if __name__ == "__main__":
    sys.exit(main())
