#!/usr/bin/python3
import os
import pathlib
import subprocess
import sys

STEAM_INFO_ENV = "SteamVirtualGamepadInfo"
CONTROLLER_TYPE = "/usr/libexec/armada/controller-type"
TARGET_NAMES = {
    "deck-uhid": "SteamOS Handheld Controller",
    "xbox-series": "Xbox Series X Controller",
    "xb360": "Xbox 360 Controller",
    "ds5": "DualSense Wireless Controller",
}
AUTO_DEVICES = {name + " 1" for name in TARGET_NAMES.values()}


def virtual_gamepad_name():
    path = os.environ.get(STEAM_INFO_ENV, "")
    if not path:
        return None
    try:
        text = pathlib.Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    slots = {}
    slot = None
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("[slot ") and line.endswith("]"):
            try:
                slot = int(line[6:-1])
            except ValueError:
                slot = None
        elif slot is not None and line.startswith("name="):
            name = line[5:].strip()
            if name:
                slots[slot] = name
    return slots[min(slots)] if slots else None


def fallback_name():
    try:
        value = subprocess.check_output([CONTROLLER_TYPE, "get"], text=True, timeout=3).strip()
    except (OSError, subprocess.SubprocessError):
        value = "deck-uhid"
    return TARGET_NAMES.get(value, TARGET_NAMES["deck-uhid"])


def config_path():
    base = os.environ.get("XDG_CONFIG_HOME")
    root = pathlib.Path(base) if base and os.path.isabs(base) else pathlib.Path.home() / ".config"
    return root / "rpcs3" / "input_configs" / "global" / "Default.yml"


def template_text():
    root = pathlib.Path(__file__).resolve().parents[2]
    return (root / "templates" / "rpcs3" / "Default.yml").read_text(encoding="utf-8")


def render_template(device):
    lines = template_text().splitlines(keepends=True)
    for index, line in enumerate(lines):
        if line.startswith("  Device:"):
            lines[index] = f"  Device: {device}\n"
            break
    return "".join(lines)


def update_config(device):
    path = config_path()
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        text = ""
    except OSError as exc:
        print(f"armada-emulation: RPCS3 input config unreadable: {exc}", file=sys.stderr)
        return
    if not text.strip():
        updated = render_template(device)
    else:
        lines = text.splitlines(keepends=True)
        in_player = False
        handler = None
        device_index = None
        for index, line in enumerate(lines):
            stripped = line.rstrip("\r\n")
            if stripped and not stripped[0].isspace():
                in_player = stripped == "Player 1 Input:"
            elif in_player:
                if line.startswith("  Handler:"):
                    handler = line.split(":", 1)[1].strip()
                elif line.startswith("  Device:"):
                    device_index = index
        if handler != "SDL" or device_index is None:
            return
        current = lines[device_index].split(":", 1)[1].strip()
        if current == device:
            return
        if current and current not in AUTO_DEVICES:
            return
        lines[device_index] = f"  Device: {device}\n"
        updated = "".join(lines)
    if updated == text:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_text(updated, encoding="utf-8")
        try:
            os.chmod(tmp, 0o644)
        except OSError:
            pass
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    args = sys.argv[1:]
    if not args:
        raise SystemExit("usage: rpcs3_launch.py COMMAND [ARGS...]")
    if any(os.path.basename(arg) == "rpcs3.AppImage" for arg in args):
        try:
            update_config((virtual_gamepad_name() or fallback_name()) + " 1")
        except Exception as exc:
            print(f"armada-emulation: RPCS3 input setup skipped: {exc}", file=sys.stderr)
    os.execv(args[0], args)


if __name__ == "__main__":
    main()
