"""Category icons: monochrome SVGs the panel draws as masks in the text color.
An app can name one the same way in iconFile and gets it as an image.

A catalog names each icon by its file name in the icons folder next to the
catalog. A copy fetched with the current catalog is used first, then the
plugin's own. The panel gets data: URIs, which masks accept without CORS and
which work offline."""
import base64
import os
import re
import shutil
import time

from .paths import plugin_dir, state_root

MAX_ICON_BYTES = 16384
# Icons are optional, so fetching them may not hold up a catalog for long;
# what is left is retried with the next refresh.
FETCH_BUDGET = 30
FOLDER = "icons"
ICON_NAME = re.compile(r"[a-z0-9][a-z0-9-]*\.svg")


def name_problem(name):
    """Why a catalog icon name is unusable, or None."""
    if not (isinstance(name, str) and ICON_NAME.fullmatch(name)):
        return "bad icon"
    return None


def svg_problem(data):
    """Why these bytes can't be used as an icon, or None."""
    if len(data) > MAX_ICON_BYTES:
        return "larger than {} bytes".format(MAX_ICON_BYTES)
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return "not UTF-8"
    # Never parsed as XML (entity expansion); used only as an image mask,
    # where scripts and external references do not run.
    if "<!DOCTYPE" in text or "<!ENTITY" in text or "<svg" not in text:
        return "not a plain SVG"
    return None


def _cache_path(name):
    return state_root() / FOLDER / name


def _read(file):
    try:
        with open(file, "rb") as fh:
            return fh.read(MAX_ICON_BYTES + 1)
    except OSError:
        return None


def load(name):
    """The icon's bytes, or None."""
    if name_problem(name):
        return None
    for file in (_cache_path(name), plugin_dir() / FOLDER / name):
        data = _read(file)
        if data is not None and not svg_problem(data):
            return data
    return None


def data_uri(name):
    data = load(name)
    if data is None:
        return ""
    return "data:image/svg+xml;base64," + base64.b64encode(data).decode("ascii")


def app_icon(app):
    """An app's icon for the panel: its iconFile as a data: URI, else its
    icon URL. iconFile is a key of its own because older Stores pass icon
    straight to the panel."""
    name = app.get("iconFile")
    uri = data_uri(name) if name_problem(name) is None else ""
    return uri or app.get("icon") or ""


# Names that failed, oldest try first; they go after the rest, so slow failures
# cannot spend every budget. A dict keeps that order.
_failed = {}


def fetch(names, fetch_one, done=(), budget=FETCH_BUDGET, replace=False):
    """Fetch the icons not in done with fetch_one(name) -> bytes and keep the
    ones that check out; a failure keeps what is there. Returns done plus what
    was stored, so a catalog's icons are each fetched once, failures retried.
    replace drops the cached icons first, for a catalog from another source
    whose icons can share a name with the old ones."""
    stored = set() if replace else set(done)
    if replace:
        shutil.rmtree(state_root() / FOLDER, ignore_errors=True)
    deadline = time.monotonic() + budget
    waiting = list(_failed)
    # A malformed entry can be unhashable, so it is dropped before anything else.
    wanted = dict.fromkeys(name for name in names if name_problem(name) is None and name not in stored)
    for name in sorted(wanted, key=lambda name: waiting.index(name) + 1 if name in _failed else 0):
        if time.monotonic() >= deadline:
            print("icons: fetch budget spent, the rest wait for the next refresh")
            break
        _failed.pop(name, None)
        try:
            data = fetch_one(name)
            problem = svg_problem(data)
            if not problem:
                _store(name, data)
        except Exception as error:
            problem = error
        if problem:
            print("icon {} not stored: {}".format(name, problem))
            _failed[name] = None
        else:
            stored.add(name)
    return stored


def _store(name, data):
    file = _cache_path(name)
    file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = file.with_name("." + file.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
    os.replace(tmp, file)
