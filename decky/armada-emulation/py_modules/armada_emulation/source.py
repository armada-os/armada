"""Emulation's catalog: catalog.json (its sections, and the apps that are not
emulators) followed by the apps of each emulator."""

from __future__ import annotations

import hashlib
import json
from typing import Any

from armada_apps.catalog import BundledSource

from . import defs

_catalog = BundledSource()


def _emulator_apps() -> list[dict[str, Any]]:
    return [app for emulator in defs.emulators() for app in defs.apps(emulator)]


def bundled() -> tuple[dict[str, Any], bytes]:
    doc, data = _catalog.bundled()
    apps = _emulator_apps()
    return {**doc, "apps": [*doc["apps"], *apps]}, data + json.dumps(apps, sort_keys=True).encode("utf-8")


def active() -> dict[str, Any]:
    try:
        doc, data = bundled()
    except (OSError, ValueError) as error:
        print(f"armada-emulation: bundled catalog unusable: {error}", flush=True)
        doc, data = {"apps": _emulator_apps(), "categories": []}, b""
    return {**doc, "revision": "bundled-" + hashlib.sha256(data).hexdigest()[:16]}

