#!/usr/bin/python3
import contextlib
import fcntl
import json
import os
import pathlib
import stat
import subprocess
import sys
import tempfile
import time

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
LOCK_SUFFIX = ".armada-lock"
LOCK_TIMEOUT_SECONDS = 2.0
# Launch environment can set ARMADA_BUNDLED_PLUGINS; only trust the image path.
BUNDLED_PLUGINS = pathlib.Path("/usr/share/decky-plugins")
MAX_READ_BYTES = 1024 * 1024
_UNSET = object()


class ReadError(Exception):
    pass


def read_regular_text(path, limit=MAX_READ_BYTES, include_mode=False):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_CLOEXEC | os.O_NONBLOCK)
    except FileNotFoundError:
        return (None, None) if include_mode else None
    except (OSError, ValueError) as exc:
        raise ReadError(str(exc)) from exc
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ReadError("not a regular file")
        if info.st_size > limit:
            raise ReadError("file too large")
        with os.fdopen(fd, "r", encoding="utf-8", errors="replace") as stream:
            fd = None
            text = stream.read(limit)
            if include_mode:
                return text, stat.S_IMODE(info.st_mode)
            return text
    except OSError as exc:
        raise ReadError(str(exc)) from exc
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass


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
        text = read_regular_text(path, limit=64 * 1024)
    except ReadError:
        return None
    if text is None:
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


def apply_portable(env, command, writable=None):
    result = dict(env)
    appimage = os.path.realpath(command)
    if writable is None:
        writable = lambda path: os.path.isdir(path) and os.access(path, os.W_OK)
    for suffix, var in armada_appimage.APPIMAGE_PORTABLE_DIRS:
        portable = appimage + suffix
        if writable(portable):
            result[var] = portable
    return result


def config_path(env=None, command=None, game=_UNSET, writable=None):
    result = dict(os.environ if env is None else env)
    result.update(game_env(result) if game is _UNSET else (game or {}))
    if command:
        result = apply_portable(result, command, writable)
    base = result.get("XDG_CONFIG_HOME")
    if base and os.path.isabs(base):
        root = pathlib.Path(base)
    else:
        root = pathlib.Path(result.get("HOME") or os.path.expanduser("~")) / ".config"
    return root / "rpcs3" / "input_configs" / "global" / "Default.yml"


def managed_path(path):
    return path.with_name(path.name + MANAGED_SUFFIX)


def parse_managed(text):
    if text is None:
        return None
    text = text.strip()
    if not text:
        return None
    try:
        data = json.loads(text)
    except ValueError:
        return {"device": text}
    if not isinstance(data, dict):
        return {"device": text}
    marker = {}
    for key in ("device", "pending"):
        value = data.get(key)
        if isinstance(value, str) and value:
            marker[key] = value
    return marker or None


def read_managed(path):
    return parse_managed(read_regular_text(managed_path(path), limit=64 * 1024))


def config_device(text):
    lines = text.splitlines()
    in_player = False
    device = None
    for line in lines:
        stripped = line.rstrip("\r\n")
        if stripped.lstrip().startswith("#"):
            continue
        if stripped and not stripped[0].isspace():
            in_player = stripped == "Player 1 Input:"
        elif in_player and line.startswith("  Device:"):
            device = parse_scalar(line.split(":", 1)[1])
    return device


def lock_path(path):
    return path.with_name(path.name + LOCK_SUFFIX)


@contextlib.contextmanager
def config_lock(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    lock = lock_path(path)
    fd = os.open(lock, os.O_CREAT | os.O_RDWR | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ReadError("lock is not a regular file")
        deadline = time.monotonic() + LOCK_TIMEOUT_SECONDS
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise TimeoutError("timed out waiting for RPCS3 config lock") from None
                time.sleep(0.05)
        try:
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
    finally:
        os.close(fd)


def _write_atomic(path, text, mode=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    if mode is None:
        mode = 0o644
        try:
            info = os.stat(path)
            if stat.S_ISREG(info.st_mode):
                mode = stat.S_IMODE(info.st_mode)
        except OSError:
            pass
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        stream = os.fdopen(fd, "w", encoding="utf-8")
        fd = None
        with stream:
            stream.write(text)
        try:
            os.chmod(tmp, mode)
        except OSError:
            pass
        os.replace(tmp, path)
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass


def _write_managed_data(path, data):
    _write_atomic(managed_path(path), json.dumps(data, ensure_ascii=False) + "\n")


def write_managed(path, device):
    _write_managed_data(path, {"device": device})


def write_pending(path, current, device):
    marker = {"pending": device}
    if current:
        marker["device"] = current
    _write_managed_data(path, marker)


def restore_managed(path, previous):
    if previous is None:
        try:
            managed_path(path).unlink()
        except FileNotFoundError:
            pass
        return
    _write_managed_data(path, previous)


def is_managed(current, previous):
    if not current:
        return True
    if previous is None:
        return current in AUTO_DEVICES
    if previous.get("pending") == current:
        return True
    return previous.get("device") == current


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


def _update_config_locked(device, path):
    previous = read_managed(path)
    try:
        text, mode = read_regular_text(path, include_mode=True)
    except ReadError as exc:
        print(f"armada-emulation: RPCS3 input config unreadable: {exc}", file=sys.stderr)
        return
    if text is None:
        text = ""
    current = ""
    if not text.strip():
        updated = render_template(device)
    else:
        lines = text.splitlines(keepends=True)
        in_player = False
        handler = None
        device_index = None
        for index, line in enumerate(lines):
            stripped = line.rstrip("\r\n")
            if stripped.lstrip().startswith("#"):
                continue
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
            if is_managed(current, previous):
                write_managed(path, device)
            return
        if not is_managed(current, previous):
            return
        lines[device_index] = f"  Device: {format_scalar(device)}\n"
        updated = "".join(lines)
    if updated == text:
        if is_managed(current, previous):
            write_managed(path, device)
        return
    if len(updated.encode("utf-8")) > MAX_READ_BYTES:
        raise ValueError("RPCS3 input config too large")
    write_pending(path, current, device)
    try:
        _write_atomic(path, updated, mode)
    except Exception:
        installed = False
        try:
            installed = read_regular_text(path) == updated
        except ReadError:
            pass
        if installed:
            write_managed(path, device)
        else:
            restore_managed(path, previous)
        raise
    write_managed(path, device)


def update_config(device, command=None):
    path = config_path(command=command)
    with config_lock(path):
        _update_config_locked(device, path)


def game_command(args):
    for index, arg in enumerate(args):
        if os.path.basename(arg) == "armada-game-launch":
            args = args[index + 1:]
            break
    index = armada_appimage.command_arg(args)
    return args[index] if index is not None else None


def emulation_supported():
    return (BUNDLED_PLUGINS / "armada-emulation").is_dir()


def split_wrappers(args):
    for index, arg in enumerate(args):
        if os.path.basename(arg) == "armada-game-launch":
            return args[:index], args[index:]
    return [], args


def main():
    args = sys.argv[1:]
    if not args:
        raise SystemExit("usage: rpcs3_launch.py COMMAND [ARGS...]")
    wrappers, rest = split_wrappers(args)
    if wrappers:
        script = os.path.abspath(__file__)
        os.execv(wrappers[0], [wrappers[0], *wrappers[1:], script, *rest])
        return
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
