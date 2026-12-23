"""Steam library art for shortcuts, from the https URLs in an entry's "art".
Art is cosmetic: a bad slot is dropped on its own and never hides the entry."""
import base64
import os
import re

from . import catalog, https, records, userfs
from .paths import user_home

SLOTS = ("capsule", "hero", "logo", "wide", "icon")
MAX_BYTES = 4 << 20
# Not per plugin: a shortcut can move from the Store to Emulation.
ICON_PARTS = (".local", "state", "armada", "icons")
# Armada's own art, published from decky/armada-store/art in its repo.
HOSTED = "https://downloads.armadaos.dev/store/art/"
HOSTED_NAME = re.compile(r"[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9_-]*\.(png|jpg)")


def _url(value):
    return isinstance(value, str) and value.startswith("https://")


def _source(app, slot):
    art = app.get("art")
    url = art.get(slot) if isinstance(art, dict) else None
    if slot == "icon" and not _url(url):
        url = app.get("icon")
    return url if _url(url) else None


def slots(app):
    return [slot for slot in SLOTS if _source(app, slot)]


def problems(app):
    """What a device would silently skip in an entry's art."""
    art = app.get("art", {})
    if not isinstance(art, dict):
        return ["art is not an object"]
    return ["art {}: {}".format(slot, "not an https URL" if slot in SLOTS else "unknown slot")
            for slot, url in art.items() if slot not in SLOTS or not _url(url)]


def hosted_problems(app, folder):
    """For the catalog checks: which hosted art has no usable file in folder."""
    found = []
    for slot in slots(app):
        url = _source(app, slot)
        if not url.startswith(HOSTED):
            continue
        name, data = url[len(HOSTED):], b""
        if HOSTED_NAME.fullmatch(name):
            try:
                with open(os.path.join(folder, name), "rb") as fh:
                    data = fh.read(MAX_BYTES + 1)
            except OSError:
                pass
        # Published with a content type from its extension.
        if len(data) > MAX_BYTES or image_type(data) != name.rpartition(".")[2]:
            found.append("art {}: {} is not a committed PNG or JPEG of at most 4 MiB, "
                         "named for its type".format(slot, url))
    return found


def image_type(data):
    """Steam's name for the format, or None."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    return "jpg" if data.startswith(b"\xff\xd8\xff") else None


def _icon_name(app_id, ext):
    # Android ids carry a colon.
    return "{}.{}".format(re.sub(r"[^A-Za-z0-9._-]", "_", app_id), ext)


def _save_icon(app_id, data, ext):
    folder = userfs.open_user_path(list(ICON_PARTS), create=True)
    try:
        for other in ("png", "jpg"):
            userfs.unlink(folder, _icon_name(app_id, other))
        with userfs.create_file(folder, _icon_name(app_id, ext), 0o644) as fh:
            fh.write(data)
    finally:
        os.close(folder)
    return str(user_home().joinpath(*ICON_PARTS, _icon_name(app_id, ext)))


def drop_icon(app_id):
    if app_id in records.shortcuts():
        return
    # A leftover icon must not fail the shortcut's removal.
    try:
        folder = userfs.open_user_path(list(ICON_PARTS))
        try:
            for ext in ("png", "jpg"):
                userfs.unlink(folder, _icon_name(app_id, ext))
        finally:
            os.close(folder)
    except (OSError, userfs.UnsafePathError):
        pass


def image(app_id, slot):
    """{"data": base64, "ext"}, {"path"} for the icon, or None."""
    app = catalog.offered_app(app_id)
    url = _source(app, slot) if app is not None else None
    if url is None:
        return None
    try:
        data, _ = https.get(url, MAX_BYTES, accept="image/png, image/jpeg;q=0.9")
    except https.Unavailable as error:
        catalog.log_skip(None, "art", url, str(error) or type(error).__name__)
        return None
    ext = image_type(data)
    if ext is None:
        catalog.log_skip(None, "art", url, "not a PNG or JPEG")
        return None
    if slot == "icon":
        # Steam takes a shortcut's icon only as a path, and keeps reading it.
        try:
            path = _save_icon(app_id, data, ext)
        except (OSError, userfs.UnsafePathError) as error:
            catalog.log_skip(None, "art", url, str(error) or type(error).__name__)
            return None
        return {"path": path}
    return {"data": base64.b64encode(data).decode("ascii"), "ext": ext}
