import json
import threading

from .paths import state_root
from .text import english

STATE_FILE = "state.json"

_lock = threading.RLock()


def _read(name, default):
    try:
        with open(state_root() / name, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default() if callable(default) else default


def _write(name, data):
    root = state_root()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = root / name
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


# Stores before the "compattool" type saved Windows tools as type "proton".
def _upgrade(state):
    entries = state.get("entries") if isinstance(state, dict) else None
    for entry in (entries or {}).values():
        install = entry.get("install") if isinstance(entry, dict) else None
        if isinstance(install, dict) and install.get("type") == "proton":
            install.update({"type": "compattool", "from": "windows"})
    return state


def _read_state():
    return _upgrade(_read(STATE_FILE, dict))


def load_state():
    with _lock:
        return _read_state()


def _mutate_state(mutate):
    with _lock:
        state = _read_state()
        before = json.dumps(state, sort_keys=True)
        mutate(state)
        if json.dumps(state, sort_keys=True) != before:
            _write(STATE_FILE, state)
        return state


# pinned: the user switched to this release, so Update All leaves it alone.
# Every install writes the record anew, so an update drops the pin.
def _release(tag, stamp, pinned, **where):
    return {**where, "tag": tag, "stamp": stamp, **({"pinned": True} if pinned else {})}


def record_appimage(app_id, filename, tag, stamp="", pinned=False):
    _mutate_state(lambda s: s.setdefault("appimages", {}).__setitem__(
        app_id, _release(tag, stamp, pinned, filename=filename)))


def clear_appimage(app_id):
    _mutate_state(lambda s: s.setdefault("appimages", {}).pop(app_id, None))


def record_plugin(app_id, dirname, tag, stamp="", pinned=False):
    _mutate_state(lambda s: s.setdefault("plugins", {}).__setitem__(
        app_id, _release(tag, stamp, pinned, dir=dirname)))


def clear_plugin(app_id):
    _mutate_state(lambda s: s.setdefault("plugins", {}).pop(app_id, None))


def record_component(app_id, tag, stamp="", pinned=False):
    _mutate_state(lambda s: s.setdefault("components", {}).__setitem__(
        app_id, _release(tag, stamp, pinned)))


def clear_component(app_id):
    _mutate_state(lambda s: s.setdefault("components", {}).pop(app_id, None))


def add_pending_reload(name):
    _mutate_state(lambda s: s.setdefault("pendingReloads", []).append(name)
                  if name not in s.get("pendingReloads", []) else None)


def clear_pending_reload(name):
    _mutate_state(lambda s: s.__setitem__(
        "pendingReloads", [n for n in s.get("pendingReloads") or [] if n != name]))


def pending_reloads():
    return list(load_state().get("pendingReloads") or [])


def record_android(app_id, app):
    _mutate_state(lambda s: s.setdefault("android", {}).__setitem__(app_id, app))


def clear_android(app_id):
    _mutate_state(lambda s: s.setdefault("android", {}).pop(app_id, None))


def record_shortcut(app_id, steam_appid):
    def mutate(state):
        state.setdefault("shortcuts", {})[app_id] = int(steam_appid)
        _drop_pending(state, app_id)

    _mutate_state(mutate)


# keep_pending: the removal half of a replacement, which still owes an add.
# expected: that call can arrive after the swap was cancelled and a new shortcut
# recorded, so it clears only the record it set out to remove.
def clear_shortcut(app_id, keep_pending=False, expected=None):
    def mutate(state):
        shortcuts = state.setdefault("shortcuts", {})
        if expected is not None:
            if shortcuts.get(app_id) != int(expected):
                return
            if app_id not in (state.get("pendingShortcuts") or []):
                return
        shortcuts.pop(app_id, None)
        if not keep_pending:
            _drop_pending(state, app_id)

    _mutate_state(mutate)


def shortcuts():
    return load_state().get("shortcuts") or {}


def _drop_pending(state, app_id):
    pending = state.get("pendingShortcuts") or []
    if app_id in pending:
        state["pendingShortcuts"] = [entry for entry in pending if entry != app_id]


# Survives a closed panel and a backend restart, unlike the job list, which is
# pruned once a completed job passes its TTL.
def add_pending_shortcut(app_id, force=False):
    def mutate(state):
        pending = state.setdefault("pendingShortcuts", [])
        if app_id in pending:
            return
        # A replacement keeps its old record until the new shortcut exists.
        if force or app_id not in (state.get("shortcuts") or {}):
            pending.append(app_id)

    _mutate_state(mutate)


def clear_pending_shortcut(app_id):
    _mutate_state(lambda state: _drop_pending(state, app_id))


def pending_shortcuts():
    return list(load_state().get("pendingShortcuts") or [])


# In the shape older Stores accept, so one an OS rollback brings back can still remove the app.
def _entry(app):
    entry = {key: value for key, value in app.items() if key != "retired"}
    entry.update({key: english(entry[key]) for key in ("name", "summary") if key in entry})
    return entry


# The catalog entry an app was installed from, so it stays manageable after
# the catalog drops or stops supporting it.
def record_entry(app_id, app):
    entry = _entry(app)
    _mutate_state(lambda s: s.setdefault("entries", {}).__setitem__(app_id, entry))


# For installs from before entries were recorded; never replaces one an
# install has written meanwhile.
def adopt_entry(app_id, app):
    entry = _entry(app)
    _mutate_state(lambda s: s.setdefault("entries", {}).setdefault(app_id, entry))


# Tasks an app still needs before its first setup is complete.
def record_unfinished(app_id, tasks):
    _mutate_state(lambda s: s.setdefault("unfinished", {}).__setitem__(app_id, list(tasks)))


def finish_task(app_id, task):
    def mutate(state):
        left = [name for name in (state.get("unfinished") or {}).get(app_id) or [] if name != task]
        if left:
            state["unfinished"][app_id] = left
        else:
            (state.get("unfinished") or {}).pop(app_id, None)
    _mutate_state(mutate)


def unfinished(app_id):
    return list((load_state().get("unfinished") or {}).get(app_id) or [])


def clear_entry(app_id):
    _mutate_state(lambda s: s.setdefault("entries", {}).pop(app_id, None))
