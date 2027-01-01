"""The game Easy Anti-Cheat's launcher would start, for the eac-launcher game fix:
EAC has no ARM64 Linux runtime, so the launcher always fails."""

import json
import os
import re

MAX_SETTINGS_SIZE = 1 << 20
# The launcher's option for another settings file; the game does not take it.
SETTINGS_OPTION = "-anticheat_settings="
# EAC settings files are not always strict JSON (Armored Core VI ends an object with a comma).
TRAILING_COMMA = re.compile(r",\s*([}\]])")


def _entry(folder, name):
    """`name` in `folder`, ignoring case as Windows does, or None."""
    exact = os.path.join(folder, name)
    if os.path.lexists(exact):
        return exact
    try:
        matches = sorted(e for e in os.listdir(folder) if e.lower() == name.lower())
    except OSError:
        return None
    return os.path.join(folder, matches[0]) if matches else None


def _inside(folder, relative):
    """`relative` under `folder` as Windows would find it, or None if it leaves `folder`."""
    parts = [p for p in relative.replace("\\", "/").split("/") if p not in ("", ".")]
    if not parts or ".." in parts or ":" in parts[0] or relative.startswith(("/", "\\")):
        return None
    path = folder
    for part in parts:
        path = _entry(path, part)
        if not path:
            return None
    root = os.path.realpath(folder)
    return path if os.path.commonpath((root, os.path.realpath(path))) == root else None


def _read(path):
    with open(path, encoding="utf-8-sig") as f:
        text = f.read(MAX_SETTINGS_SIZE)
    try:
        data = json.loads(text)
    except ValueError:
        data = json.loads(TRAILING_COMMA.sub(r"\1", text))
    if not isinstance(data, dict):
        raise ValueError("%s is not a JSON object" % path)
    return data


def game(launcher, args):
    """(program, args) to start instead of `launcher`; ValueError or OSError says why not."""
    folder = os.path.dirname(os.path.abspath(launcher))
    settings_dir = _entry(folder, "EasyAntiCheat")
    if not settings_dir or not os.path.isdir(settings_dir):
        raise ValueError("no EasyAntiCheat folder beside the launcher")
    name, rest = "settings.json", []
    for arg in args:
        if arg.lower().startswith(SETTINGS_OPTION):
            name = arg[len(SETTINGS_OPTION):]
        else:
            rest.append(arg)
    settings = _inside(settings_dir, name)
    if not settings or not os.path.isfile(settings):
        raise ValueError("Easy Anti-Cheat settings %s not found" % name)
    executable = _read(settings).get("executable")
    if not isinstance(executable, str) or not executable.strip():
        raise ValueError("%s names no executable" % name)
    program = _inside(folder, executable.strip())
    if not program or not os.path.isfile(program):
        raise ValueError("%s names %s, which is not in the game folder" % (name, executable))
    if os.path.exists(launcher) and os.path.samefile(program, launcher):
        raise ValueError("%s names the launcher itself" % name)
    return program, rest
