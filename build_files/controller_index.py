import json
import re
import shlex
import sys
from pathlib import Path

import yaml
from evdev import ecodes

from armada_controller_remap import STICK_SWAP, control, remappable


EVENT_FIELDS = {"KEY": "SupportedKeys", "ABS": "SupportedAbsoluteAxes"}


def system_label(target, code, name):
    if not target or not target.startswith(("Gamepad:Button:Guide", "Gamepad:Button:QuickAccess")):
        return None
    if code in ("BTN_BACK", "KEY_BACK"):
        return "back"
    if code == "KEY_MENU" or re.search(r"\bMenu\b", name):
        return "menu"
    # Keep printed identifiers, not driver descriptions.
    match = re.fullmatch(r"([A-Z][A-Z0-9]*(?: [A-Z0-9]+)*)(?: Key| Button)?", name.partition(" to ")[0])
    return match[1] if match else None


def translations(rows, raw_codes):
    for row in rows:
        target = control(row["target_event"])
        if not remappable(target):
            target = None
        axes = []
        for source in row["source_events"]:
            evdev = source.get("evdev")
            if not evdev or evdev["event_type"] not in EVENT_FIELDS:
                continue
            # InputPlumber spells Linux BTN_3 as BTN3.
            code = re.sub(r"^BTN(\d+)$", r"BTN_\1", evdev["event_code"])
            number = ecodes.ecodes[code]
            raw = raw_codes.get(f"{evdev['event_type']}:{number}", [])
            field = EVENT_FIELDS[evdev["event_type"]]
            if target in STICK_SWAP:
                # Each axis replaces its raw input, but a stick needs both axes.
                axes.append(number)
                if raw:
                    yield field, [number], raw, None, None
            elif raw or target:
                yield field, [number], raw, target, system_label(target, code, row.get("name", ""))
        if len(axes) == 2:
            yield EVENT_FIELDS["ABS"], axes, [], target, None


def device_names(directory, targets):
    names = set()
    for path in directory.glob("*.conf"):
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.startswith("ARMADA_DEVICE_NAME="):
                names.update(shlex.split(line.split("=", 1)[1]))
            if line.startswith("ARMADA_IP_TARGETS="):
                modes, = shlex.split(line.split("=", 1)[1])
                missing = set(map(str.strip, modes.split(","))) - targets.keys()
                if missing:
                    raise ValueError(f"{path}: missing native controller definitions: {sorted(missing)}")
    return names


def integrated_controllers(vendor, catalog, models=()):
    fields = {"name": "Name", "phys_path": "PhysPath", "handler": "Handler",
              "vendor_id": "IdVendor", "product_id": "IdProduct"}
    devices = {}
    for path in sorted(vendor.glob("*.yaml")):
        # Keep hex IDs such as 0002 intact.
        device = yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
        if device["name"] not in models and not any(
            match.get("udev", {}).get("sys_path") == "/sys/firmware/devicetree/base"
            for match in device.get("matches", [])
        ):
            continue
        sources = devices.setdefault(device["name"], [])
        for source in device["source_devices"]:
            if "evdev" in source and "capability_map_id" in source:
                unknown = source["evdev"].keys() - fields.keys()
                if unknown:
                    raise ValueError(f"{path}: unsupported evdev match fields {sorted(unknown)}")
                match = {fields[k]: v for k, v in source["evdev"].items()}
                sources.append((match, source["capability_map_id"]))

    used = {key for sources in devices.values() for _, key in sources}
    maps = {}
    for path in sorted((vendor.parent / "capability_maps").glob("*.yaml")):
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        if data["id"] in used:
            key = data["id"]
            maps[key] = list(translations(data["mapping"], catalog["raw"]))
    return {"devices": devices, "maps": maps, "targets": catalog["targets"]}


if __name__ == "__main__":
    root = Path("/usr/share/inputplumber")
    catalog = json.loads((root / "targets.json").read_text(encoding="utf-8"))
    models = device_names(Path(sys.argv[1]), catalog["targets"])
    index = integrated_controllers(root / "devices", catalog, models)
    missing = {key for sources in index["devices"].values() for _, key in sources} - index["maps"].keys()
    if missing:
        sys.exit(f"Missing integrated controller maps: {sorted(missing)}")
    print(json.dumps(index))
