#!/usr/bin/env python3
"""Check Armada Store catalogs the way a Store built from this checkout reads
them: every category and entry must pass, every bundled icon must be a
usable SVG, and every art slot must be one a device would use, with
Armada's own art committed. Merging publishes, so a rejected entry would
vanish from every Store. The Emulation catalog gets the same checks, and
no app, package or folder may belong to two entries across them and the
emulators' own apps.
Usage: tools/check-store-catalog.py [catalog ...]"""
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "decky/armada-store"
EMULATION = ROOT / "decky/armada-emulation"
LOCALES = ROOT / "decky/shared/armada-apps/src/locales"
DEVICE_ENV = ROOT / "system_files/usr/libexec/armada/device-env"
DEVICE_DIR = ROOT / "system_files/usr/lib/armada/devices"
SSC_DATA = ROOT / "packages/armada-ssc/data"
DSP_CONF = ROOT / "system_files/usr/share/hexagon-dsp/conf.d/armada.yaml"
RGB_PROFILES = ROOT / "packages/armada-rgb/profiles.json"
os.environ["DECKY_PLUGIN_DIR"] = str(STORE)
sys.path[:0] = [str(ROOT / "decky/shared/armada-apps/py_modules"), str(STORE / "py_modules")]

import armada_store  # noqa: E402,F401  configures the engine as the Store
from armada_apps import art, catalog, icons, target  # noqa: E402

# A feature no profile exports yet still needs its name here.
FEATURES = frozenset(("dual-screen", "hdr", "gyro", "npu", "rgb"))
# Stores skip what they don't know, so a misspelled key would pass unnoticed.
CATEGORY_KEYS = {"id", "name", "icon", "minStoreVersion"}
APP_KEYS = {"id", "name", "summary", "category", "icon", "iconFile", "confirmation", "install", "conflicts",
            "art", "desktopOnly", "desktopCategory", "recommended", "controllerTemplate", "minStoreVersion", "devices"}
TEXT_KEYS = ("name", "summary", "confirmation")
# Desktop menus have no section for an entry with any other category.
MAIN_CATEGORIES = ("AudioVideo", "Development", "Education", "Game", "Graphics", "Network", "Office",
                   "Science", "Settings", "System", "Utility")
# Each one names something on the device, so two entries must not share it.
OWNED = {"flatpak": "ref", "appimage": "filename", "deckyplugin": "dir"}


def models():
    """{device id: a devicetree model device-env maps to it}."""
    found = {}
    for model, device_id in re.findall(r'^\s*"([^"]+)"\) profile=([a-z0-9-]+) ;;$',
                                       DEVICE_ENV.read_text(), re.M):
        found.setdefault(device_id, model)
    return found


def device_tags(model, ssc_dir):
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "ARMADA_DEVICE_DIR": str(DEVICE_DIR),
           "ARMADA_MODEL": model, "ARMADA_SSC_DIR": str(ssc_dir), "ARMADA_DSP_CONF": str(DSP_CONF),
           "ARMADA_LIGHTING_PROFILES": str(RGB_PROFILES),
           "ARMADA_SLEEP_CONFIG": "/dev/null", "ARMADA_MEM_SLEEP_PATH": "/dev/null"}
    output = subprocess.run(["bash", str(DEVICE_ENV)], env=env, capture_output=True,
                            text=True, check=True).stdout
    values = {}
    for line in output.splitlines():
        key, _, value = line.partition("=")
        words = shlex.split(value)
        values[key] = words[0] if words else ""
    return values


def profiles():
    """({profile: tags}, vocabulary problems), run through device-env itself."""
    found, problems = {}, []
    vendors, socs, ids = set(), set(), set()
    by_id = models()
    with tempfile.TemporaryDirectory() as ssc_dir:
        # The image unpacks each board's archive into a folder of this name.
        for archive in SSC_DATA.glob("*.tar.gz"):
            (Path(ssc_dir) / archive.name[:-len(".tar.gz")]).mkdir()
        for conf in sorted(DEVICE_DIR.glob("*.conf")):
            if conf.stem == "defaults":
                continue
            if conf.stem not in by_id:
                problems.append("profile {}: no devicetree model maps to it".format(conf.name))
                continue
            found[conf.stem] = device_tags(by_id[conf.stem], ssc_dir)
    for stem, values in sorted(found.items()):
        conf = DEVICE_DIR / (stem + ".conf")
        # A variant profile, such as another panel, keeps its base's device id.
        if values.get("ARMADA_DEVICE_ID") not in found:
            problems.append("profile {}: ARMADA_DEVICE_ID is {}".format(conf.name, values.get("ARMADA_DEVICE_ID")))
        if not values.get("ARMADA_VENDOR_ID") or not values.get("ARMADA_SOC_CLASS"):
            problems.append("profile {}: no ARMADA_VENDOR_ID or ARMADA_SOC_CLASS".format(conf.name))
        vendors.add(values.get("ARMADA_VENDOR_ID"))
        ids.add(values.get("ARMADA_DEVICE_ID"))
        socs.add(values.get("ARMADA_SOC_CLASS"))
        found[stem] = frozenset(tag for tag in values.get("ARMADA_DEVICE_TAGS", "").split(",") if tag)
    for device_id, tags in found.items():
        unknown = tags - ids - vendors - socs - FEATURES
        if unknown:
            problems.append("profile {}: unknown features {}".format(device_id, ", ".join(sorted(unknown))))
    kinds = {"vendor": vendors, "device id": ids, "SoC": socs, "feature": FEATURES}
    names = sorted(kinds)
    for i, first in enumerate(names):
        for second in names[i + 1:]:
            both = {name.lower() for name in kinds[first]} & {name.lower() for name in kinds[second]}
            if both:
                problems.append("tags used as both {} and {}: {}".format(first, second, ", ".join(sorted(both))))
    return found, problems, ids | vendors | socs | FEATURES


def devices_problems(app, profiles_tags, vocabulary):
    """Problems with an entry's devices list beyond what the Store checks."""
    errors = []
    folded = {name.lower(): name for name in vocabulary}
    for item in app["devices"]:
        group = item if isinstance(item, list) else [item]
        for name in (tag.lstrip("!") for tag in group):
            if name not in vocabulary:
                hint = folded.get(name.lower())
                errors.append("unknown tag {}{}".format(name, ", did you mean " + hint if hint else ""))
        if any(tag.startswith("!") and tag[1:] in group for tag in group):
            errors.append("devices has a tag and its negation together: " + ", ".join(group))
    if not errors and not any(target.mismatch(app["devices"], tags) is None for tags in profiles_tags.values()):
        errors.append("devices matches no device profile")
    return errors


def ui_languages():
    return {path.stem for path in LOCALES.glob("*.ts")}


def format_problems(doc):
    """What a Store would pass over silently, for any plugin's catalog."""
    languages = ui_languages()
    found = []
    items = [("category", item, CATEGORY_KEYS) for item in doc["categories"]]
    items += [("app", item, APP_KEYS) for item in doc["apps"]]
    for what, item, keys in items:
        if not isinstance(item, dict):
            continue
        errors = ["unknown key " + key for key in sorted(set(item) - keys)]
        for key in TEXT_KEYS:
            text = item.get(key)
            if isinstance(text, dict) and set(text) - languages:
                errors.append("{} has languages the UI lacks: {}".format(key, ", ".join(sorted(set(text) - languages))))
        if (item.get("install") or {}).get("type") == "appimage":
            if item.get("desktopCategory") not in MAIN_CATEGORIES:
                errors.append("desktopCategory must be one of " + ", ".join(MAIN_CATEGORIES))
        elif "desktopCategory" in item:
            errors.append("desktopCategory is only for AppImages")
        found += ["{} {}: {}".format(what, item.get("id"), error) for error in errors]
    return found


def emulator_apps():
    """The apps of each emulator.json, which validate-emulators.py checks in full."""
    return [{"id": emulator["id"], **app}
            for emulator in (json.loads(path.read_text("utf-8")) for path in sorted(EMULATION.glob("emulators/*/emulator.json")))
            for app in emulator.get("apps") or []]


def owned_problems(docs):
    """Entries sharing an id, package, file or folder would remove each other's app."""
    catalogs, owners, found = {}, {}, []
    for index, doc in enumerate(docs):
        for app in (app for app in doc["apps"] if isinstance(app, dict) and isinstance(app.get("id"), str)):
            app_id = app["id"]
            if catalogs.setdefault(app_id, index) != index:
                found.append("app {}: in more than one catalog".format(app_id))
            install = app.get("install") if isinstance(app.get("install"), dict) else {}
            key = OWNED.get(install.get("type"))
            value = install.get(key) if key else None
            if isinstance(value, str) and value:
                owner = owners.setdefault((key, value), app_id)
                if owner != app_id:
                    found.append("app {}: {} {} is also app {}'s".format(app_id, key, value, owner))
    return found


def icon_file_problem(folder, name):
    problem = icons.name_problem(name)
    if problem:
        return problem
    try:
        data = (folder / icons.FOLDER / name).read_bytes()
    except OSError:
        return "icon file missing: " + name
    problem = icons.svg_problem(data)
    if problem:
        return problem
    # Safe to parse: svg_problem refused DTDs and entities.
    try:
        root = ElementTree.fromstring(data)
    except ElementTree.ParseError:
        return "not well-formed XML"
    return None if root.tag.rpartition("}")[2] == "svg" else "not a plain SVG"


def problems(path, devices=None, vocabulary=()):
    path = Path(path)
    doc = catalog.parse_document(path.read_bytes())
    found, shown = format_problems(doc), set()
    for category in doc["categories"]:
        problem = catalog.category_problem(category)
        if not problem and category.get("icon"):
            problem = icon_file_problem(path.parent, category["icon"])
        if problem:
            found.append("category {}: {}".format(category.get("id"), problem))
        else:
            shown.add(category["id"])
    for app in doc["apps"]:
        problem = catalog.entry_problem(app, shown)
        if isinstance(app, dict) and "iconFile" in app:
            icon_problem = icon_file_problem(path.parent, app["iconFile"])
            if icon_problem:
                found.append("app {}: {}".format(app.get("id"), icon_problem))
        # System entries point into the image, which this checkout is not.
        if problem and not ((app.get("install") or {}).get("type") == "system"
                            and problem.startswith("not in this image")):
            found.append("app {}: {}".format(app.get("id"), problem))
        elif isinstance(app, dict) and "devices" in app and devices is not None:
            found += ["app {}: {}".format(app["id"], error)
                      for error in devices_problems(app, devices, vocabulary)]
        found += ["app {}: {}".format(app.get("id"), error)
                  for error in art.problems(app) + art.hosted_problems(app, STORE / "art")]
    return found


def main(paths):
    devices, failed_profiles, vocabulary = profiles()
    failed = bool(failed_profiles)
    for problem in failed_profiles:
        print("::error::{}".format(problem))
    paths = paths or sorted(str(p) for p in STORE.glob("catalog-v*.json"))
    emulation = EMULATION / "catalog.json"
    found = [(path, problem) for path in paths + [emulation] for problem in problems(path, devices, vocabulary)]
    # The newest Store catalog only: older schema versions list the same apps.
    docs = [catalog.parse_document(Path(path).read_bytes()) for path in paths[-1:] + [emulation]]
    docs[-1]["apps"] += emulator_apps()
    found += [("catalogs", problem) for problem in owned_problems(docs)]
    for path, problem in found:
        print("::error::{}: {}".format(path, problem))
    return 1 if failed or found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
