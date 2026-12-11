"""Which devices a catalog entry is for: every item of its "devices" list
must hold, an inner list needs one of its tags, and "!tag" needs it absent."""

import os
import re
import shlex
import subprocess
import threading

from . import records
from .proc import clean_env
from .profile import profile

TAG = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]*")
DEVICE_ENV = "/usr/libexec/armada/device-env"
FALLBACK_FILE = "device.json"

_device = {}
_device_lock = threading.Lock()
_logged = set()


def _literal(value):
    return isinstance(value, str) and bool(TAG.fullmatch(value[1:] if value.startswith("!") else value))


def shape_problem(rules):
    """Why a devices list is malformed, or None."""
    if not (isinstance(rules, list) and rules):
        return "bad devices"
    for item in rules:
        group = item if isinstance(item, list) else [item]
        if not (group and all(_literal(tag) for tag in group)):
            return "bad devices"
    return None


def _log_once(message):
    if message not in _logged:
        _logged.add(message)
        print("{}: {}".format(profile.name, message))


def _read_device_env():
    path = os.environ.get(profile.env + "_DEVICE_ENV", DEVICE_ENV)
    output = subprocess.run([path], capture_output=True, text=True, timeout=10,
                            check=True, env=clean_env()).stdout
    for line in output.splitlines():
        key, sep, value = line.partition("=")
        if sep and key == "ARMADA_DEVICE_TAGS":
            words = shlex.split(value)
            return sorted({tag for tag in (words[0] if words else "").split(",") if tag})
    raise ValueError("no ARMADA_DEVICE_TAGS")


def device_tags():
    """This device's tags, or None when unknown. A failed read uses the last
    good answer, since an unknown device would retire installed apps."""
    with _device_lock:
        if "value" not in _device:
            _device["value"] = _load_device_tags()
        return _device["value"]


def _load_device_tags():
    try:
        found = _read_device_env()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        saved = records._read(FALLBACK_FILE, None)
        if not (isinstance(saved, list) and all(isinstance(tag, str) for tag in saved)):
            _log_once("device-env failed ({}), no saved device; entries with devices hidden".format(error))
            return None
        _log_once("device-env failed ({}), using the saved device".format(error))
        return frozenset(saved)
    if records._read(FALLBACK_FILE, None) != found:
        try:
            records._write(FALLBACK_FILE, found)
        except OSError as error:
            _log_once("could not save the device: {}".format(error))
    return frozenset(found)


def _holds(literal, tags):
    return literal[1:] not in tags if literal.startswith("!") else literal in tags


def mismatch(rules, tags=None):
    """Why a well-formed devices list excludes this device, or None."""
    tags = device_tags() if tags is None else tags
    if tags is None:
        return "device unknown"
    for item in rules:
        group = item if isinstance(item, list) else [item]
        if not any(_holds(tag, tags) for tag in group):
            return "needs " + " or ".join(group)
    return None
