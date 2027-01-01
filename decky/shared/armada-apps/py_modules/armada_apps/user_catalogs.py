"""Catalog files a user adds, in the format of the plugin's own: every *.json in
~/.local/share/armada/<profile.user_folder>/. Their apps and sections follow
the plugin's. An app with the id of one the plugin offers replaces it, unless
the plugin's own code depends on it (profile.protected_ids, or an install into
a fixed plugin folder) or this device would not offer it; among the user's,
the first of an id wins."""

import hashlib
import json
import os
import stat

from .paths import user_home
from .profile import profile

PARTS = (".local", "share", "armada")
MAX_FILES = 64
MAX_BYTES = 1 << 20

_cache = {"key": None, "documents": []}
_logged = set()


def folder():
    return user_home().joinpath(*PARTS, profile.user_folder) if profile.user_folder else None


def log_once(text):
    if text not in _logged:
        if len(_logged) >= 4096:
            _logged.clear()
        _logged.add(text)
        line = "{}: {}".format(profile.name, text)
        # A file name need not be text.
        print(line.encode("utf-8", "backslashreplace").decode("utf-8"), flush=True)


def log_skip(name, problem):
    log_once("{} skipped: {}".format(name, problem))


def read_file(path, limit=MAX_BYTES):
    """A file's bytes, read as root from the user's home: never following a
    link, blocking or reading past limit."""
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise ValueError("not a regular file")
    with os.fdopen(fd, "rb") as fh:
        data = fh.read(limit + 1)
    if len(data) > limit:
        raise ValueError("larger than {} bytes".format(limit))
    return data


def _files():
    root = folder()
    try:
        if root.is_symlink():
            raise OSError("a link")
        names = sorted(name for name in os.listdir(root) if name.endswith(".json"))
    except (OSError, AttributeError) as error:
        if root is not None and root.exists():
            log_skip(str(root), str(error))
        return []
    for name in names[MAX_FILES:]:
        log_skip(name, "more than {} files".format(MAX_FILES))
    return [root / name for name in names[:MAX_FILES]]


def documents():
    """[(file name, document bytes digest, {"apps", "categories"})], readable ones only."""
    from .catalog import parse_document
    paths = _files()
    key = []
    for path in paths:
        try:
            info = os.stat(path, follow_symlinks=False)
            key.append((path.name, info.st_mtime_ns, info.st_size))
        except OSError:
            key.append((path.name,))
    if _cache["key"] == key:
        return _cache["documents"]
    found = []
    for path in paths:
        try:
            data = read_file(path)
            found.append((path.name, hashlib.sha256(data).hexdigest()[:16], parse_document(data)))
        except Exception as error:  # noqa: BLE001 - one user's file must not take the catalog down
            log_skip(path.name, str(error) or type(error).__name__)
    _cache.update(key=key, documents=found)
    return found


def allowed(app):
    """Why an app a user added may not be offered, or None. An install into a
    fixed plugin folder is the image's to make."""
    install = app.get("install") if isinstance(app, dict) else None
    if isinstance(install, dict) and install.get("dir") is not None:
        return "a fixed plugin folder"
    return None


def protected(app):
    """Whether an app the plugin offers is one a user's may not replace."""
    install = app.get("install") if isinstance(app, dict) else None
    return app.get("id") in profile.protected_ids or (isinstance(install, dict) and install.get("dir") is not None)


def merge(current):
    """current with the sections and apps of the user's files. A replacement
    takes its place in the list; one this device would not offer is skipped,
    leaving the plugin's."""
    from .catalog import category_problem, offer_problem
    files = documents()
    if not files:
        return current
    apps, categories = list(current["apps"]), list(current["categories"])
    category_ids = {category.get("id") for category in categories if isinstance(category, dict)}
    for _, _, doc in files:
        for category in doc["categories"]:
            if isinstance(category, dict) and isinstance(category.get("id"), str) and category["id"] not in category_ids:
                category_ids.add(category["id"])
                categories.append(category)
    shown = {category["id"] for category in categories if category_problem(category) is None}
    offered = {app.get("id"): index for index, app in enumerate(apps) if isinstance(app, dict)}
    users = set()
    for name, _, doc in files:
        for app in doc["apps"]:
            item = app.get("id") if isinstance(app, dict) else None
            if not isinstance(item, str):
                problem = "bad id"
            elif item in users:
                problem = "its id is already in use"
            elif item in profile.protected_ids or item in offered and protected(apps[offered[item]]):
                problem = "Armada's own {} cannot be replaced".format(item)
            else:
                problem = allowed(app) or offer_problem(app, shown)
            if problem:
                log_skip("{} entry {}".format(name, item), problem)
                continue
            users.add(item)
            if item in offered:
                log_once("{} entry {} replaces the one offered".format(name, item))
                apps[offered[item]] = app
            else:
                apps.append(app)
    digest = hashlib.sha256(json.dumps([sha for _, sha, _ in files]).encode()).hexdigest()[:8]
    return {**current, "apps": apps, "categories": categories, "revision": "{}+{}".format(current["revision"], digest)}
