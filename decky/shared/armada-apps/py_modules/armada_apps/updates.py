import subprocess
import threading
import time
import urllib.error

from . import catalog, records
from .proc import clean_env
from .installers import resolve_release, url_stamp

TTL = 3600.0
RETRY = 300.0  # after a check some source did not answer
# Where each release-fed install type keeps its records.
RELEASE_BUCKETS = {"appimage": "appimages", "deckyplugin": "plugins", "compattool": "components", "turnip": "components"}

_lock = threading.Lock()
# at=None, not 0.0: monotonic() is seconds since boot, so a zero epoch would
# make the first check look fresh (and skip) on a recently booted device.
_cache = {"at": None, "flatpak": {}, "tags": {}, "stamps": {}}
_check = {"state": "", "tried": None}


def _release_key(install):
    # Keyed by where the release comes from, so a catalog change to an app's
    # feed or asset never compares against the old feed's tag.
    return "\n".join(install.get(key) or "" for key in ("releases", "asset", "checksum", "url"))


def differs(have_tag, have_stamp, tag, stamp):
    """Whether an installed release is another one than the feed's. A mutable
    tag like "nightly" never changes, so the release date decides when both
    are known."""
    if have_stamp and stamp:
        return have_stamp != stamp
    return bool(tag and have_tag) and tag != have_tag


def latest_release(install):
    """(tag, stamp), ("", "") when the feed has no matching release, or None
    when it could not be asked."""
    try:
        if install.get("url"):
            return "", url_stamp(install["url"])
        # The same pick an install makes, checksum file included, so a
        # release still missing it is not offered.
        tag, _, stamp, _ = resolve_release(install["releases"], install["asset"], install.get("checksum"))
    except urllib.error.HTTPError as error:
        # A feed with no release yet is an answer; retrying it on every check
        # would keep the cache cold and spend the API rate limit.
        return ("", "") if error.code == 404 else None
    except RuntimeError:
        return ("", "")
    except Exception:
        return None
    return tag, stamp


def checked_release(install):
    """latest_release, kept for the next scan so the Updates list agrees with
    what the caller just saw; the last answer when the feed cannot be asked."""
    key = _release_key(install)
    found = latest_release(install)
    if found is None:
        tag = _cache["tags"].get(key)
        return None if tag is None else (tag, _cache["stamps"].get(key, ""))
    _cache["tags"] = {**_cache["tags"], key: found[0]}
    if found[1]:
        _cache["stamps"] = {**_cache["stamps"], key: found[1]}
    return found


def _installed_release_apps(apps, state, refs):
    found = []
    for app in apps:
        install = app.get("install") or {}
        if install.get("type") in RELEASE_BUCKETS and (install.get("releases") or install.get("url")):
            if catalog.installed_info(app, state, refs).get("installed"):
                found.append(app)
    return found


def _refresh(apps, state, refs, force):
    release_apps = _installed_release_apps(apps, state, refs)
    fresh = not force and _cache["at"] is not None and time.monotonic() - _cache["at"] <= TTL
    if fresh:
        # Within the TTL, look up only feeds a catalog change has just added.
        missing = [app for app in release_apps if _release_key(app["install"]) not in _cache["tags"]]
        if missing:
            tags, stamps = dict(_cache["tags"]), dict(_cache["stamps"])
            for app in missing:
                found = latest_release(app["install"])
                if found is None:
                    continue
                tag, stamp = found
                key = _release_key(app["install"])
                tags[key] = tag
                if stamp:
                    stamps[key] = stamp
            _cache.update({"tags": tags, "stamps": stamps})
        return
    tried = _check["tried"]
    if not force and tried is not None and _cache["at"] is None and time.monotonic() - tried <= RETRY:
        return
    _check["state"] = "checking"
    complete = False
    try:
        complete = _fetch(release_apps)
    finally:
        _check.update({"state": "done" if complete else "incomplete", "tried": time.monotonic()})


def _fetch(release_apps):
    # A failed lookup must never cache as "nothing to update", so the TTL
    # starts only when every source answered.
    complete = True
    try:
        result = subprocess.run(
            ["flatpak", "remote-ls", "--updates", "--system", "--app", "--columns=application,version,commit", "flathub"],
            capture_output=True,
            text=True,
            timeout=60,
            env=clean_env(),
        )
        if result.returncode != 0:
            raise OSError(result.stderr.strip() or "flatpak remote-ls failed")
        flatpak_updates = catalog.parse_flatpak_columns(result.stdout)
    except (OSError, subprocess.TimeoutExpired):
        complete = False
        flatpak_updates = dict(_cache["flatpak"])
    tags = dict(_cache["tags"])
    stamps = dict(_cache["stamps"])
    for app in release_apps:
        install = app["install"]
        found = latest_release(install)
        if found is None:
            complete = False
            continue
        tag, stamp = found
        tags[_release_key(install)] = tag
        if stamp:
            stamps[_release_key(install)] = stamp
    _cache.update({"at": time.monotonic() if complete else None, "flatpak": flatpak_updates,
                   "tags": tags, "stamps": stamps})
    return complete


def state():
    return _check["state"]


def available(force=False):
    # Waiting for a running check would tie up a thread per panel mount.
    if _lock.acquire(blocking=False):
        try:
            # The catalog can change during the first pass; the second looks up what it added.
            for forced in (force, False):
                apps = [app for app in catalog.all_apps() if not app.get("retired")]
                _refresh(apps, records.load_state(), catalog.flatpak_refs(), forced)
        finally:
            _lock.release()
    return known()


def known(current=None):
    """Updates from the last check; never waits on the network."""
    return scan(current)[0]


def scan(current=None):
    """(updates, pinned) from the last check. A pinned app is left out of the
    updates; pinned has the newer release it is held back from, if any."""
    state = records.load_state()
    refs = catalog.flatpak_refs()
    # Retired entries are only kept for removal, never updated.
    apps = [app for app in catalog.all_apps(current, state) if not app.get("retired")]
    flatpak_updates, tags, stamps = _cache["flatpak"], _cache["tags"], _cache["stamps"]
    updates, pinned = {}, {}
    for app in apps:
        app_id = app.get("id")
        install = app.get("install") or {}
        kind = install.get("type")
        if kind == "flatpak":
            ref = install.get("ref")
            if ref in refs and ref in flatpak_updates:
                latest, commit = flatpak_updates[ref]
                if not commit or commit != catalog.flatpak_commit(ref):
                    updates[app_id] = {"latest": latest}
        elif kind in RELEASE_BUCKETS:
            key = _release_key(install)
            tag = tags.get(key)
            # A fixed URL has no tag, only its Last-Modified stamp.
            if not tag and not (install.get("url") and stamps.get(key)):
                continue
            info = catalog.installed_info(app, state, refs)
            if not info.get("installed"):
                continue
            if kind == "deckyplugin" and install.get("dir"):
                # Seeded by the image, so there is no record: the installed
                # package.json against the release tag, newer only.
                have = catalog.parse_version(info.get("version"))
                latest = catalog.parse_version(tag.lstrip("v"))
                if have and latest and latest > have:
                    updates[app_id] = {"latest": catalog.version_label(app, tag)}
                continue
            record = (state.get(RELEASE_BUCKETS[kind]) or {}).get(app_id) or {}
            have, latest = record.get("stamp") or "", stamps.get(key) or ""
            if differs(info.get("version") or "", have, tag, latest):
                update = {"latest": catalog.version_label(app, tag), "date": latest}
                if not record.get("pinned"):
                    updates[app_id] = update
                # Pinned to a release newer than the feed's pick, nothing is held back.
                elif not (have and latest and latest < have):
                    pinned[app_id] = update
    return updates, pinned
