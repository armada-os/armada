#!/usr/bin/python3
import json
import os
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
PY_MODULES = HERE.parent
SYSTEM_ARMADA = pathlib.Path("/usr/lib/armada")
for _path in (SYSTEM_ARMADA, PY_MODULES, HERE):
    if _path.is_dir() and str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

import armada_appimage

STEAM_INFO_ENV = "SteamVirtualGamepadInfo"
CONTROLLER_TYPE = "/usr/libexec/armada/controller-type"
TARGET_NAMES = {
    "deck-uhid": "SteamOS Handheld Controller",
    "xbox-series": "Xbox Series X Controller",
    "xb360": "Xbox 360 Controller",
    "ds5": "DualSense Wireless Controller",
}
AUTO_DEVICES = {name + " 1" for name in TARGET_NAMES.values()}
MANAGED_SUFFIX = ".armada-managed"
_UNSET = object()


def parse_scalar(raw):
    value = raw.strip()
    if value.startswith('"'):
        try:
            parsed, _ = json.JSONDecoder().raw_decode(value)
        except ValueError:
            return value.strip('"')
        return parsed if isinstance(parsed, str) else value
    if value.startswith("'"):
        chars = []
        index = 1
        while index < len(value):
            if value[index] == "'":
                if index + 1 < len(value) and value[index + 1] == "'":
                    chars.append("'")
                    index += 2
                    continue
                return "".join(chars)
            chars.append(value[index])
            index += 1
        return "".join(chars)
    for index, char in enumerate(value):
        if char == "#" and (index == 0 or value[index - 1].isspace()):
            value = value[:index].rstrip()
            break
    return value


def format_scalar(value):
    return json.dumps(value, ensure_ascii=False)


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


def _appid(env):
    for key in ("STEAM_COMPAT_APP_ID", "SteamAppId", "SteamGameId"):
        value = str(env.get(key, "")).strip()
        if value.isdigit() and value != "0":
            return value
    return None


def game_env(env):
    try:
        import armada_game_tweaks
        settings = armada_game_tweaks.merged_settings(
            armada_game_tweaks.load(), _appid(env))
    except Exception:
        return {}
    extra = settings.get("env")
    if not isinstance(extra, dict):
        return {}
    return {key: str(value) for key, value in extra.items()
            if isinstance(key, str) and key in ("HOME", "XDG_CONFIG_HOME")
            and value is not None}


def apply_portable(env, command):
    result = dict(env)
    appimage = os.path.realpath(command)
    for suffix, var in armada_appimage.APPIMAGE_PORTABLE_DIRS:
        portable = appimage + suffix
        if os.path.isdir(portable) and os.access(portable, os.W_OK):
            result[var] = portable
    return result


def config_path(env=None, command=None, game=_UNSET):
    result = dict(os.environ if env is None else env)
    result.update(game_env(result) if game is _UNSET else (game or {}))
    if command:
        result = apply_portable(result, command)
    base = result.get("XDG_CONFIG_HOME")
    if base and os.path.isabs(base):
        root = pathlib.Path(base)
    else:
        root = pathlib.Path(result.get("HOME") or os.path.expanduser("~")) / ".config"
    return root / "rpcs3" / "input_configs" / "global" / "Default.yml"


def managed_path(path):
    return path.with_name(path.name + MANAGED_SUFFIX)


def read_managed(path):
    try:
        value = managed_path(path).read_text(encoding="utf-8").strip()
    except OSError:
        return None
    return value or None


def _write_atomic(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_text(text, encoding="utf-8")
        try:
            os.chmod(tmp, 0o644)
        except OSError:
            pass
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def write_managed(path, device):
    _write_atomic(managed_path(path), device + "\n")


def is_managed(current, previous):
    if not current:
        return True
    if previous is not None:
        return current == previous
    return current in AUTO_DEVICES


def template_text():
    root = pathlib.Path(__file__).resolve().parents[2]
    return (root / "templates" / "rpcs3" / "Default.yml").read_text(encoding="utf-8")


def render_template(device):
    lines = template_text().splitlines(keepends=True)
    for index, line in enumerate(lines):
        if line.startswith("  Device:"):
            lines[index] = f"  Device: {format_scalar(device)}\n"
            break
    return "".join(lines)


def update_config(device, command=None):
    path = config_path(command=command)
    previous = read_managed(path)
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
                    handler = parse_scalar(line.split(":", 1)[1])
                elif line.startswith("  Device:"):
                    device_index = index
        if handler != "SDL" or device_index is None:
            return
        current = parse_scalar(lines[device_index].split(":", 1)[1])
        if current == device:
            if previous is None:
                write_managed(path, device)
            return
        if not is_managed(current, previous):
            return
        lines[device_index] = f"  Device: {format_scalar(device)}\n"
        updated = "".join(lines)
    if updated == text:
        if previous is None:
            write_managed(path, device)
        return
    _write_atomic(path, updated)
    write_managed(path, device)


def game_command(args):
    for index, arg in enumerate(args):
        if os.path.basename(arg) == "armada-game-launch":
            args = args[index + 1:]
            break
    index = armada_appimage.command_arg(args)
    return args[index] if index is not None else None


def emulation_supported():
    try:
        import takeover
        return takeover.supported()
    except Exception:
        return False


def main():
    args = sys.argv[1:]
    if not args:
        raise SystemExit("usage: rpcs3_launch.py COMMAND [ARGS...]")
    command = game_command(args)
    if command and os.path.basename(command) == "rpcs3.AppImage":
        try:
            if emulation_supported():
                update_config((virtual_gamepad_name() or fallback_name()) + " 1", command)
        except Exception as exc:
            print(f"armada-emulation: RPCS3 input setup skipped: {exc}", file=sys.stderr)
    os.execv(args[0], args)


if __name__ == "__main__":
    main()
