import itertools
import threading
import time
from collections import OrderedDict, deque

from . import catalog, installers, paths, records, updates
from .profile import profile
from .text import english

ACTIVE_PHASES = {"queued", "resolving", "downloading", "installing", "extracting", "removing"}
DONE_TTL = 10.0
ERROR_TTL = 300.0

_lock = threading.Lock()
_jobs = OrderedDict()
_queue = []
_worker = None
_job_ids = itertools.count(1)
_completion_ids = itertools.count(1)
# Ended jobs in order, so a panel that polls late or reloads still reports each one once.
_ended = deque(maxlen=50)


class Job:
    def __init__(self, app_id, action, app=None, tag=None):
        self.app_id = app_id
        self.tag = tag
        self.action = action
        self.phase = "queued"
        self.percent = None
        self.error = ""
        self.finished_at = None
        self.cancel = threading.Event()
        self.app = app
        self.batch = False
        self.id = next(_job_ids)

    def snapshot(self):
        app = self.app or {}
        return {
            "id": self.id,
            "appId": self.app_id,
            # From the definition the job runs, so a removal is reported after the catalog drops the app.
            "name": app.get("name") or self.app_id,
            "installType": (app.get("install") or {}).get("type") or "",
            "action": self.action,
            "phase": self.phase,
            "percent": self.percent,
            "error": self.error,
        }


def start(app_id, action, tag=None, first=False):
    if action not in ("install", "uninstall", "replace") and action not in profile.tasks:
        raise ValueError("Unknown action: " + str(action))
    app = catalog.find_app(app_id)
    if app is None:
        raise ValueError("Unknown app: " + str(app_id))
    if action in ("install", "replace") and not app.get("canInstall", True):
        raise ValueError("This app cannot be downloaded")
    if action in ("install", "replace") and app.get("retired"):
        raise ValueError("This app is no longer offered")
    if action == "uninstall" and not catalog.removable(app):
        raise ValueError("This app is part of Armada and cannot be uninstalled")
    with _lock:
        if _active(app_id):
            raise ValueError("Already in progress")
        return _enqueue(app_id, action, app, tag=tag, first=first).snapshot()


def switch_version(app_id, tag):
    """Installs one of the releases list_releases offers over the installed
    copy, and pins the app to it unless it is the release an update would
    install. The installed release can be chosen too, so a stale version
    record never hides the way back to it."""
    if not tag or not isinstance(tag, str):
        raise ValueError("No release chosen")
    app = catalog.find_app(app_id)
    if (app is None or not catalog.switchable(app) or not app.get("canInstall", True)
            or app.get("retired")):
        raise ValueError("This app has no other releases")
    # Checked under the lock against this same definition, the one queued, so
    # an uninstall or catalog change in between is not undone or swapped in.
    # No switchable type is a Flatpak, so no Flatpak refs are needed.
    with _lock:
        if _active(app_id):
            raise ValueError("Already in progress")
        if not catalog.installed_info(app, records.load_state(), set()).get("installed"):
            raise ValueError("Not installed")
        return _enqueue(app_id, "install", app, tag).snapshot()


def list_releases(app_id):
    app = catalog.find_app(app_id)
    if app is None or not catalog.switchable(app):
        return []
    install = app["install"]
    return [{**release, "version": catalog.version_label(app, release["tag"])}
            for release in installers.list_releases(install["releases"], install["asset"], install.get("checksum"))]


def _active(app_id):
    job = _jobs.get(app_id)
    return job is not None and job.phase in ACTIVE_PHASES


def _enqueue(app_id, action, app, tag=None, first=False):
    global _worker
    job = Job(app_id, action, app, tag)
    _jobs[app_id] = job
    _jobs.move_to_end(app_id)
    if first:
        _queue.insert(0, app_id)
    else:
        _queue.append(app_id)
    if _worker is None or not _worker.is_alive():
        _worker = threading.Thread(target=_run, name=profile.name + "-jobs", daemon=True)
        _worker.start()
    return job


def start_updates(app_ids):
    """Queue the given apps that still have an update; returns the ids queued."""
    pending = updates.known()
    wanted = []
    for app_id in dict.fromkeys(app_ids):
        app = catalog.find_app(app_id) if app_id in pending else None
        if app and app.get("canInstall", True) and not catalog.present_conflicts(app, catalog.flatpak_refs()):
            wanted.append(app)

    with _lock:
        wanted = [app for app in wanted if not _active(app["id"])]
        for app in wanted:
            _enqueue(app["id"], "install", app).batch = True
    return [app["id"] for app in wanted]


def start_installs(app_ids):
    """Queue installs of the given apps that are not installed yet; returns the
    ids queued. One with a rival packaging on the system is left for Replace."""
    state, refs = records.load_state(), catalog.flatpak_refs()
    wanted = []
    for app_id in dict.fromkeys(app_ids):
        app = catalog.find_app(app_id)
        if (app and app.get("canInstall", True) and not app.get("retired")
                and not catalog.installed_info(app, state, refs).get("installed")
                and not catalog.present_conflicts(app, refs)):
            wanted.append(app)

    with _lock:
        wanted = [app for app in wanted if not _active(app["id"])]
        for app in wanted:
            _enqueue(app["id"], "install", app)
    return [app["id"] for app in wanted]


def cancel(app_id):
    with _lock:
        return _cancel(app_id)


def cancel_updates(app_ids):
    # One lock hold, so no queued update starts mid-cancel. A release chosen
    # after the request was sent is not an update, so it is left alone.
    with _lock:
        return [app_id for app_id in app_ids
                if _active(app_id) and _jobs[app_id].action == "install" and _jobs[app_id].tag is None
                and _cancel(app_id)]


def _cancel(app_id):
    if not _active(app_id):
        return False
    job = _jobs[app_id]
    if job.phase == "queued" and app_id in _queue:
        _queue.remove(app_id)
        job.phase = "cancelled"
        _finish(job)
    else:
        job.cancel.set()
    return True


def dismiss(app_id):
    with _lock:
        job = _jobs.get(app_id)
        if job is not None and job.phase not in ACTIVE_PHASES:
            del _jobs[app_id]


def _finish(job, follow_up=False):
    job.finished_at = time.monotonic()
    _ended.append(dict(job.snapshot(), completionId=next(_completion_ids), followUp=follow_up))


def ended():
    with _lock:
        return list(_ended)


def status():
    now = time.monotonic()
    with _lock:
        stale = []
        for app_id, job in _jobs.items():
            if job.finished_at is None:
                continue
            ttl = ERROR_TTL if job.phase == "error" else DONE_TTL
            if now - job.finished_at > ttl:
                stale.append(app_id)
        for app_id in stale:
            del _jobs[app_id]
        return [job.snapshot() for job in _jobs.values()]


def _run():
    global _worker
    while True:
        with _lock:
            if not _queue:
                # Hand off under the lock so _enqueue never sees a dying worker as alive.
                _worker = None
                return
            app_id = _queue.pop(0)
            job = _jobs.get(app_id)
        if job is not None:
            _execute(job)
            follow_up = _queue_next(job)
            with _lock:
                _finish(job, follow_up)


def _queue_next(job):
    """Queues the task an install still needs; returns whether one was."""
    if job.phase != "done" or not profile.next_task:
        return False
    try:
        action = profile.next_task(job.app or {}, job.action)
        if action:
            # Ahead of other queued installs: the app is not usable until it finishes.
            start(job.app_id, action, first=True)
            return True
    except Exception as error:
        print("{}: {} not queued: {}".format(profile.name, job.app_id, error))
    return False


# Plugin installs download then extract; each phase reports 0-100 of itself,
# so they are weighted into one bar rather than restarting halfway through.
DOWNLOAD_SPAN = (0, 80)
EXTRACT_SPAN = (80, 100)
FULL_SPAN = (0, 100)


def _scaled(span, done, total):
    if not total:
        return None
    start, end = span
    return min(end, start + (end - start) * min(done, total) // total)


def _download_progress(job, span=FULL_SPAN):
    def update(done, total):
        job.phase = "downloading"
        job.percent = _scaled(span, done, total)
    return update


def _extract_progress(job, span=FULL_SPAN):
    def update(done, total):
        job.phase = "extracting"
        job.percent = _scaled(span, done, total)
    return update


def _execute(job):
    app = job.app or catalog.find_app(job.app_id)
    install = (app or {}).get("install") or {}
    kind = install.get("type")
    try:
        if app is None:
            raise RuntimeError("This app is no longer offered")
        if job.action in profile.tasks:
            job.phase = "downloading"

            def on_progress(percent):
                job.percent = None if percent is None else max(0, min(100, int(percent)))

            profile.tasks[job.action](app, job.cancel, on_progress)
        elif job.action in ("install", "replace"):
            # Taken first: the install records the new packaging, which hides
            # a change from the recorded one.
            conflicts = catalog.present_conflicts(app, catalog.flatpak_refs()) if job.action == "replace" else []
            _execute_install(job, app, install, kind)
            # After the install, never before: a download that fails partway
            # would otherwise leave the user with neither packaging.
            if job.action == "replace":
                # Before the removal: dying in between must not strand the
                # shortcut on a packaging that is gone.
                if catalog.launch_spec(app):
                    records.add_pending_shortcut(job.app_id, force=True)
                _remove_conflicts(job, conflicts)
            if profile.after_install:
                try:
                    profile.after_install(app)
                except Exception as error:
                    raise RuntimeError("Installed, but setup failed: {}".format(error))
        else:
            _execute_uninstall(job, install, kind, app)
            # A surviving Steam shortcut still needs the entry to be listed;
            # the catalog payload drops it once nothing is left.
            state = records.load_state()
            if (kind not in profile.kinds and job.app_id not in (state.get("shortcuts") or {})
                    and job.app_id not in (state.get("pendingShortcuts") or [])):
                records.clear_entry(job.app_id)
            if profile.after_uninstall:
                try:
                    profile.after_uninstall(app)
                except Exception as error:
                    print("{}: after uninstalling {}: {}".format(profile.name, job.app_id, error), flush=True)
        job.phase = "done"
        job.percent = None
    except installers.Cancelled:
        job.phase = "cancelled"
        job.percent = None
    except Exception as error:
        job.phase = "error"
        job.percent = None
        job.error = str(error) or error.__class__.__name__


def _remove_conflicts(job, conflicts):
    job.phase = "removing"
    job.percent = None
    for entry in conflicts:
        if entry.get("type") == "flatpak":
            installers.uninstall_flatpak(entry["ref"], job.cancel)
            catalog.invalidate_flatpak_cache()
        elif entry.get("type") == "appimage":
            installers.remove_appimage(entry, None)
            # The entry and the record are keyed by app id, so the replacement
            # packaging does not inherit them.
            installers.remove_desktop_entry(job.app_id)
            records.clear_appimage(job.app_id)
        else:
            raise RuntimeError("Unknown conflict type: " + str(entry.get("type")))


def _execute_install(job, app, install, kind):
    # A batch update adds no shortcuts: one the user removed would come back.
    if kind in profile.kinds:
        job.phase = "resolving"
        profile.kinds[kind].install(app, job.cancel, _download_progress(job))
    elif kind == "flatpak":
        # Indeterminate until the first parsed percent, not a misleading 0%.
        job.phase = "installing"
        job.percent = None

        def on_percent(value):
            job.percent = value

        installers.install_flatpak(install["ref"], job.cancel, on_percent)
        # Right after each install commits, before anything else can fail: a
        # later catalog change must not strand what is now on the device.
        records.record_entry(job.app_id, app)
        overrides = [*profile.base_overrides, *(install.get("overrides") or ())]
        if overrides:
            installers.override_flatpak(install["ref"], overrides)
        catalog.invalidate_flatpak_cache()
        if catalog.launch_spec(app) and not job.batch:
            records.add_pending_shortcut(job.app_id)
    elif kind == "appimage":
        job.phase = "resolving"
        previous = ((records.load_state().get("appimages") or {}).get(job.app_id) or {}).get("filename")
        filename, tag, stamp = installers.install_appimage(
            install, job.cancel, _download_progress(job), job.tag)
        records.record_appimage(job.app_id, filename, tag, stamp, _pins(job, install, tag, stamp))
        records.record_entry(job.app_id, app)
        # A catalog filename change (ES-DE matches emulators by name) would
        # otherwise strand the old download in ~/Applications.
        if previous and previous != filename:
            try:
                installers.remove_appimage({}, {"filename": previous})
            except Exception:
                pass
        # Best-effort: the app is installed and usable from Steam without it.
        try:
            installers.write_desktop_entry(app, str(paths.apps_dir() / filename))
        except Exception as error:
            print("{}: desktop entry skipped: {}".format(profile.name, error))
        # An app with no launch spec can never become a shortcut, so a pending
        # record for it would never clear. Updates and version switches keep
        # the user's choice of shortcut.
        if catalog.launch_spec(app) and not job.batch and not job.tag:
            records.add_pending_shortcut(job.app_id)
    elif kind == "deckyplugin":
        job.phase = "resolving"
        previous = ((records.load_state().get("plugins") or {}).get(job.app_id) or {}).get("dir")
        if install.get("dir") and (paths.plugins_dir() / install["dir"]).exists():
            previous = install["dir"]  # seeded by the image, so no record
        dirname, tag, stamp = installers.install_decky_plugin(
            install,
            job.cancel,
            _download_progress(job, DOWNLOAD_SPAN),
            _extract_progress(job, EXTRACT_SPAN),
            job.tag,
        )
        records.record_plugin(job.app_id, dirname, tag, stamp, _pins(job, install, tag, stamp))
        records.record_entry(job.app_id, app)
        if previous and previous != dirname:
            try:
                installers.remove_decky_plugin({"dir": previous})
            except Exception:
                pass
        # Decky loads a new plugin itself but leaves a running one on its old
        # code; the panel asks Decky to reload it.
        name = installers.plugin_name(dirname) if previous else None
        if name:
            records.add_pending_reload(name)
    elif kind in catalog.COMPONENT_TYPES:
        job.phase = "resolving"
        tag, stamp = installers.install_component(
            job.app_id,
            install,
            job.cancel,
            _download_progress(job, DOWNLOAD_SPAN),
            _extract_progress(job, EXTRACT_SPAN),
            english(app.get("name")),
            tag=job.tag,
        )
        records.record_component(job.app_id, tag, stamp, _pins(job, install, tag, stamp))
        records.record_entry(job.app_id, app)
    else:
        raise RuntimeError("Unknown install type: " + str(kind))


def _pins(job, install, tag, stamp):
    """Whether the install pins the app: the user chose its release, and the
    feed does not confirm that an update would install the same one. A feed
    with no answer pins, so the choice is never undone by Update All."""
    if not job.tag:
        return False
    latest = updates.checked_release(install)
    return not (latest and latest[0]) or updates.differs(tag, stamp, *latest)


def _execute_uninstall(job, install, kind, app=None):
    job.phase = "removing"
    records.clear_pending_shortcut(job.app_id)
    state = records.load_state()
    if kind in profile.kinds:
        profile.kinds[kind].uninstall(app)
    elif kind == "flatpak":
        installers.uninstall_flatpak(install["ref"], job.cancel)
        catalog.invalidate_flatpak_cache()
    elif kind == "appimage":
        installers.remove_appimage(install, (state.get("appimages") or {}).get(job.app_id))
        installers.remove_desktop_entry(job.app_id)
        records.clear_appimage(job.app_id)
    elif kind == "deckyplugin":
        # A fixed folder may have been seeded rather than installed, so it has
        # no record; the catalog names it.
        record = {"dir": install["dir"]} if install.get("dir") else (state.get("plugins") or {}).get(job.app_id)
        installers.remove_decky_plugin(record)
        records.clear_plugin(job.app_id)
    elif kind in catalog.COMPONENT_TYPES:
        installers.remove_component(kind, job.app_id)
        records.clear_component(job.app_id)
    else:
        raise RuntimeError("Unknown install type: " + str(kind))


def status_payload():
    """What the panel polls every second. Shortcut records of hidden apps are
    another plugin's; listing them here would make the panel chase apps it
    can never find."""
    current = catalog.active()
    hidden = profile.hidden_ids
    active = status()
    busy = any(job["phase"] in ACTIVE_PHASES for job in active)
    found, pinned = updates.scan(current)
    return {
        "catalogRevision": current["revision"],
        "jobs": active,
        "ended": ended(),
        "installed": catalog.installed_map(current),
        "shortcuts": {key: value for key, value in records.shortcuts().items() if key not in hidden},
        "pending": [app_id for app_id in records.pending_shortcuts() if app_id not in hidden],
        "updates": found,
        "pinned": pinned,
        "updateCheck": updates.state(),
        # A failed reload restarts Decky, losing this plugin's queue.
        "reload": [] if busy else records.pending_reloads(),
    }
