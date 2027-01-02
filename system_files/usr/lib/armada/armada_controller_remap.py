import json
import time
from collections import defaultdict
from fnmatch import fnmatchcase
from functools import cache
from pathlib import Path

import armada_controller as controller
from armada_files import atomic_write


INTEGRATED = Path("/usr/share/armada/integrated-controllers.json")
SOURCE = "org.shadowblip.Input.Source.EventDevice"
DEFAULT = "/usr/share/inputplumber/profiles/default.yaml"
LEFT_STICK = "Gamepad:Axis:LeftStick"
RIGHT_STICK = "Gamepad:Axis:RightStick"
STICK_SWAP = {LEFT_STICK: RIGHT_STICK, RIGHT_STICK: LEFT_STICK}
STICK_DIRECTIONS = {f"{stick}:{direction}": stick for stick in STICK_SWAP
                    for direction in ("up", "down", "left", "right")}

# Leave the remaining navigation, shortcut and touch inputs alone.
RESERVED_BUTTONS = {"Start", "Select", "Keyboard", "Mute", "Screenshot"}


@cache
def integrated():
    try:
        return json.loads(INTEGRATED.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ValueError("remapping.unavailableControls") from error


def connected(devices, base):
    index = integrated()
    groups = defaultdict(dict)
    for path, props in controller.composites(devices, index["devices"]).items():
        if set(controller.target_types(devices, props)).intersection(index["targets"]) == {base}:
            groups[props["Name"]][path] = props
    return groups


def remappable(capability, *, output=False):
    if capability in STICK_SWAP or (output and capability in STICK_DIRECTIONS):
        return True
    if not capability:
        return False
    prefix, _, name = capability.rpartition(":")
    if prefix == "Gamepad:Button" and name:
        return output or (name not in RESERVED_BUTTONS and not name.endswith("Touch"))
    return prefix == "Gamepad:Trigger" and name.endswith("Trigger")


def controls(capabilities):
    return set(filter(remappable, capabilities))


def mapped_inputs(props, sources, integrated, labels=None):
    inputs = set(props["Capabilities"])
    mapped = set()
    for path in props["SourceDevicePaths"]:
        source = sources.get(path)
        if not source:
            continue
        for match, key in integrated["devices"][props["Name"]]:
            if not all(fnmatchcase(source.get(field, ""), pattern) for field, pattern in match.items()):
                continue
            for field, codes, raw, target, label in integrated["maps"].get(key, ()):
                supported = source.get(field, ())
                if all(code in supported for code in codes):
                    inputs.difference_update(raw)
                    if target:
                        mapped.add(target)
                        if labels is not None and label:
                            labels[target] = label
            break
    return inputs | mapped


def event(control):
    _, kind, name, *direction = control.split(":")
    value = name if kind == "Button" else {"name": name}
    if direction:
        value["direction"] = direction[0]
    return {"gamepad": {kind.lower(): value}}


def control(event):
    match event:
        case {"gamepad": {"button": str(name)}}:
            return f"Gamepad:Button:{name}"
        case {"gamepad": {"trigger": {"name": str(name)}}}:
            return f"Gamepad:Trigger:{name}"
        case {"gamepad": {"axis": {"name": str(name), "direction": str(direction)}}}:
            return f"Gamepad:Axis:{name}:{direction}"
        case {"gamepad": {"axis": {"name": str(name)}}}:
            return f"Gamepad:Axis:{name}"


def profile_name(name):
    return f"Armada - {name}"


@cache
def stock_profile(path):
    import yaml

    return yaml.safe_load(Path(path).read_text(encoding="utf-8"))


@cache
def default_outputs(path):
    outputs = {}
    for row in stock_profile(path)["mapping"]:
        source = control(row["source_event"])
        if remappable(source):
            outputs.setdefault(source, []).extend(control(t) or "" for t in row["target_events"])
    return outputs


def profile(name, bindings):
    default = stock_profile(DEFAULT)
    claimed = set(bindings.values()) - {"None"}
    rows = [{"name": source, "source_event": event(source),
             "target_events": [] if target == "None" else [event(target)]}
            for source, target in sorted(bindings.items())]

    # Preserve the other outputs of stock shortcuts.
    defaults = set()
    for row in default["mapping"]:
        source = control(row["source_event"])
        if source not in bindings:
            defaults.add(source)
            rows.append({**row, "target_events": [t for t in row["target_events"] if control(t) not in claimed]})
    # A direction shares its axis with the physical stick.
    for target in sorted(claimed - defaults - bindings.keys() - STICK_DIRECTIONS.keys()):
        rows.append({"name": "Disable " + target, "source_event": event(target), "target_events": []})
    return {**default, "name": profile_name(name), "mapping": rows}


def mappings_path(base):
    return controller.CONFIG.with_name(f"controller-{base}.json")


def read_mappings(base):
    try:
        saved = json.loads(mappings_path(base).read_text(encoding="utf-8"))
        if not isinstance(saved, dict):
            return None
        for bindings in saved.values():
            validate(bindings)
        return saved
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        return None


def target_outputs(base):
    caps = integrated()["targets"].get(base)
    if not caps:
        raise ValueError("remapping.unavailableControls")
    # A stock shortcut can send a dedicated action such as Screenshot.
    shortcuts = {dst for outputs in default_outputs(DEFAULT).values() for dst in outputs}
    return controls(caps) | shortcuts.intersection(caps)


def layout(name, inputs, outputs, labels, base):
    targets = outputs.union(key for key, stick in STICK_DIRECTIONS.items() if stick in outputs)
    if not STICK_SWAP.keys() <= inputs & outputs:
        inputs = inputs.difference(STICK_SWAP)
        targets.difference_update(STICK_SWAP)
    return {"name": name, "inputs": sorted(inputs), "outputs": sorted(targets), "labels": labels,
            "requiredOutput": "Gamepad:Button:QuickAccess" if base == "deck-uhid" else None}


def describe(devices, groups, base):
    sources = {}
    for interfaces in devices.values():
        source = interfaces.get(SOURCE)
        if source and source.get("DevicePath"):
            path = source["DevicePath"]
            sources[path] = {**source, "Handler": Path(path).name}

    layouts = {}
    index = integrated()
    supported = target_outputs(base)
    for name, group in sorted(groups.items()):
        labels = {}
        inputs = set.intersection(*(controls(mapped_inputs(p, sources, index, labels)) for p in group.values()))
        outputs = supported.intersection(*(p["TargetCapabilities"] for p in group.values()))
        if inputs and outputs:
            layouts[name] = dict(inputs=inputs, outputs=outputs, labels=labels)
    return layouts


def validate(bindings, device=None, previous=None):
    if not isinstance(bindings, dict):
        raise ValueError("remapping.invalid")
    previous = previous or {}
    claimed = set()
    for source, target in bindings.items():
        if not remappable(source) or not isinstance(target, str):
            raise ValueError("remapping.invalid")
        if device and source not in device["inputs"] and source not in previous:
            raise ValueError("remapping.invalid")
        if target in STICK_DIRECTIONS and not source.startswith("Gamepad:Button:DPad"):
            raise ValueError("remapping.invalid")
        if source in STICK_SWAP or target in STICK_SWAP:
            if STICK_SWAP.get(source) != target or bindings.get(target) != source:
                raise ValueError("remapping.invalid")
        if target == "None":
            continue
        if target in claimed or source == target or not remappable(target, output=True):
            raise ValueError("remapping.invalid")
        claimed.add(target)
        if device and target != previous.get(source) and (
            source not in device["inputs"] or target not in device["outputs"]
        ):
            raise ValueError("remapping.changed")


def resolve(device, bindings, *, saving):
    inputs, outputs = set(device["inputs"]), set(device["outputs"])
    active = {src: dst for src, dst in bindings.items() if src in inputs and (dst == "None" or dst in outputs)}
    # Drop both sides of an incomplete swap without changing the saved bindings.
    for src in bindings.keys() - active.keys():
        dst = bindings[src]
        if active.get(dst) == src:
            del active[dst]

    required = device["requiredOutput"]
    if required and required not in active.values():
        defaults = default_outputs(DEFAULT)
        sources = {src for src in inputs if required in defaults.get(src, [src])}
        if required not in outputs or not sources or (saving and sources <= active.keys()):
            raise ValueError("remapping.qamRequired")
        if sources <= active.keys():
            for src in sources:
                del active[src]
    return active


def managed(props):
    return props["ProfilePath"] == DEFAULT or (
        not props["ProfilePath"] and props["ProfileName"] == profile_name(props["Name"])
    )


def activate(device, group, active, rollback):
    import yaml

    name = device["name"]
    data = yaml.safe_dump(profile(name, active), sort_keys=False) if active else None
    load_profile(group, data, rollback)


def load_profile(group, data, rollback):
    for path, props in group.items():
        if not managed(props):
            continue
        if props["ProfilePath"] == DEFAULT:
            if not data:
                continue
            rollback.callback(controller.call, path, controller.COMPOSITE, "LoadProfilePath", DEFAULT)
        else:
            previous, = controller.call(path, controller.COMPOSITE, "GetProfileYaml")
            rollback.callback(controller.call, path, controller.COMPOSITE, "LoadProfileFromYaml", previous)
        if data:
            controller.call(path, controller.COMPOSITE, "LoadProfileFromYaml", data)
        else:
            controller.call(path, controller.COMPOSITE, "LoadProfilePath", DEFAULT)


def ready_layouts(target, devices, groups, pending, deadline=None):
    # Extra buttons can register on a separate event device during startup.
    if deadline is None:
        deadline = time.monotonic() + controller.ATTACH_TIMEOUT
    ready = groups
    while True:
        layouts = describe(devices, ready, target)
        attached = all(name in layouts and group.keys() <= ready[name].keys() for name, group in groups.items())
        expired = time.monotonic() >= deadline
        if attached and (expired or all(pending.get(name, {}).keys() <= set(layouts[name]["inputs"]) for name in groups)):
            return layouts, ready
        if expired:
            raise RuntimeError("remapping.unavailableControls")
        time.sleep(controller.POLL_INTERVAL)
        devices = controller.objects()
        ready = connected(devices, target)


def write_mappings(base, saved):
    atomic_write(mappings_path(base), json.dumps(saved, indent=2, sort_keys=True) + "\n")


def apply_custom(modes, mode, base, *, startup=False, change=None):
    target = change["base"] if change is not None else (base or mode)
    index = integrated()
    if target not in index["targets"]:
        raise ValueError("remapping.unavailableControls")
    with controller.switch_targets(modes[target], startup, index["devices"]) as (devices, rollback, deadline):
        saved = read_mappings(target)
        updated = dict(saved or {})
        groups = connected(devices, target)
        live, ready = ready_layouts(target, devices, groups, updated if startup else {}, deadline)
        layouts = {name: layout(name, base=target, **pad) for name, pad in live.items()}
        if change is not None:
            name, bindings = change.get("name"), change.get("bindings")
            if not isinstance(name, str) or name not in layouts:
                raise ValueError("remapping.disconnected")
            validate(bindings, layouts[name], updated.get(name, {}))
            if not all(map(managed, ready[name].values())):
                raise ValueError("remapping.otherProfile")
            if bindings:
                updated[name] = bindings
            else:
                updated.pop(name, None)
        for name, device in layouts.items():
            active = resolve(device, updated.get(name, {}), saving=change is not None)
            activate(device, ready[name], active, rollback)
        if change is not None and updated != saved:
            if saved is None:
                path = mappings_path(target)
                backup = path.with_suffix(f".{time.time_ns()}.bak")
                backup.hardlink_to(path)
            write_mappings(target, updated)
            if saved is None:
                rollback.callback(backup.replace, path)
            else:
                rollback.callback(write_mappings, target, saved)
        if mode != "custom" or target != base:
            controller.save_mode("custom", target)


def controller_remapping(request):
    modes = controller.emulation_modes()
    mode, current = controller.settings(modes)
    if mode != "custom":
        raise ValueError("remapping.changed")
    change = request.get("change")
    if change is not None:
        base = change.get("base") if isinstance(change, dict) else None
        if not isinstance(base, str) or base not in modes:
            raise ValueError("remapping.invalid")
        if change.get("previous", base) != current:
            raise ValueError("remapping.changed")
        apply_custom(modes, mode, current, change=change)
        return {}

    snapshot = controller.objects()
    groups = connected(snapshot, current)
    if not groups:
        pads = controller.composites(snapshot, integrated()["devices"])
        raise ValueError("remapping.attachFailed" if pads else "remapping.noControllers")
    live, _ = ready_layouts(current, snapshot, groups, {})
    profiles = {}
    for base in modes:
        saved = read_mappings(base)
        profiles[base] = []
        for name, pad in live.items():
            outputs = pad["outputs"] if base == current else target_outputs(base)
            device = layout(name, pad["inputs"], outputs, pad["labels"], base)
            profiles[base].append({**device, "bindings": (saved or {}).get(name, {}), "damaged": saved is None})
    return {"base": current, "defaultBase": next(iter(modes)),
            "defaults": default_outputs(DEFAULT), "profiles": profiles}
