#!/usr/bin/env python3
"""Check Armada Store catalogs the way a Store built from this checkout reads
them: every category and entry must pass, and every category icon must be a
usable SVG. Merging publishes, so a rejected entry would vanish from every
Store. Usage: tools/check-store-catalog.py [catalog ...]"""
import os
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "decky/armada-store"
DEVICE_ENV = ROOT / "system_files/usr/libexec/armada/device-env"
DEVICE_DIR = ROOT / "system_files/usr/lib/armada/devices"
SSC_DATA = ROOT / "packages/armada-ssc/data"
DSP_CONF = ROOT / "system_files/usr/share/hexagon-dsp/conf.d/armada.yaml"
RGB_PROFILES = ROOT / "packages/armada-rgb/profiles.json"
os.environ["DECKY_PLUGIN_DIR"] = str(STORE)
sys.path[:0] = [str(ROOT / "decky/shared/armada-apps/py_modules"), str(STORE / "py_modules")]

import armada_store  # noqa: E402,F401  configures the engine as the Store
from armada_apps import catalog, icons, target  # noqa: E402

# A feature no profile exports yet still needs its name here.
FEATURES = frozenset(("dual-screen", "hdr", "gyro", "npu", "rgb"))
# Older Stores hide a category whose name map has any other language, so
# other languages go in nameTranslations.
NAME_LANGUAGES = ("en", "zh-CN")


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


def problems(path, devices=None, vocabulary=()):
    doc = catalog.parse_document(Path(path).read_bytes())
    found, shown = [], set()
    for category in doc["categories"]:
        problem = catalog.category_problem(category)
        name = category.get("name") if isinstance(category, dict) else None
        if not problem and isinstance(name, dict) and set(name) - set(NAME_LANGUAGES):
            problem = "name has languages older Stores lack, use nameTranslations: " + ", ".join(
                sorted(set(name) - set(NAME_LANGUAGES)))
        if not problem and category.get("icon"):
            try:
                data = (STORE / icons.FOLDER / category["icon"]).read_bytes()
            except OSError:
                problem = "icon file missing: " + category["icon"]
            else:
                problem = icons.svg_problem(data)
        if problem:
            found.append("category {}: {}".format(category.get("id"), problem))
        else:
            shown.add(category["id"])
    for app in doc["apps"]:
        problem = catalog.entry_problem(app, shown)
        # System entries point into the image, which this checkout is not.
        if problem and not ((app.get("install") or {}).get("type") == "system"
                            and problem.startswith("not in this image")):
            found.append("app {}: {}".format(app.get("id"), problem))
        elif isinstance(app, dict) and "devices" in app and devices is not None:
            found += ["app {}: {}".format(app["id"], error)
                      for error in devices_problems(app, devices, vocabulary)]
    return found


def main(paths):
    devices, failed_profiles, vocabulary = profiles()
    failed = bool(failed_profiles)
    for problem in failed_profiles:
        print("::error::{}".format(problem))
    for path in paths or sorted(str(p) for p in STORE.glob("catalog-v*.json")):
        for problem in problems(path, devices, vocabulary):
            print("::error::{}: {}".format(path, problem))
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
