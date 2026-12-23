import fcntl
import grp
import json
import os
import pwd
import stat
import threading

from armada_apps import installers, userfs
from armada_apps.paths import apps_dir, plugin_dir, user_home, user_ids, user_name

# Setup each emulator gets after every install or update. Updates reinstall,
# so every step must be idempotent and never clobber a user edit.

# Config templates shipped in templates/<folder>/, written under the user's
# home only where nothing is there yet; Reset Configuration rewrites them.
TEMPLATES = {
    "melonds": ("melonds", (".config", "melonDS"), ("melonDS.toml",)),
    "azahar": ("azahar", (".config", "azahar-emu"), ("qt-config.ini",)),
    "azahar-rf": ("azahar-rf", (".config", "azahar-emu"), ("qt-config.ini",)),
    "es-de": ("es-de", ("ES-DE", "custom_systems"), ("es_find_rules.xml", "es_systems.xml")),
    "rpcs3": ("rpcs3", (".config", "rpcs3", "input_configs", "global"), ("Default.yml",)),
}

# Emulator manifests rarely grant removable media, and DuckStation's grants no
# filesystem access at all. Armada mounts cards under /run/media.
BASE_OVERRIDES = ("--filesystem=/var/home/armada", "--filesystem=/home/armada",
                  "--filesystem=/run/media", "--filesystem=/media")

RETROARCH_REF = "org.libretro.RetroArch"
RETROARCH_CONFIG_PARTS = (".var", "app", RETROARCH_REF, "config", "retroarch")
RETROARCH_CONFIG = "retroarch.cfg"
# The RetroArch commit Flathub pins has no aarch64 case in config.def.h, so
# DEFAULT_BUILDBOT_SERVER_URL compiles to "" and the Online Updater has no source.
CORES_URL_KEY = "core_updater_buildbot_cores_url"
CORES_URL = "https://buildbot.libretro.com/nightly/linux/aarch64/latest/"


def _read_at(dir_fd, name):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=dir_fd)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "r", encoding="utf-8", errors="replace") as fh:
        return fh.read()


def _skeleton():
    # What RetroArch itself copies when it creates a config, so seeding ahead of
    # first run keeps the asset, database and core-info paths it would have got.
    location = installers.flatpak_location(RETROARCH_REF)
    if not location:
        return None
    try:
        with open(os.path.join(location, "files/etc", RETROARCH_CONFIG), encoding="utf-8") as fh:
            return fh.read()
    except OSError:
        return None


def _set_key(text, key, value):
    kept = []
    for entry in text.splitlines():
        if entry.split("=")[0].strip() != key:
            kept.append(entry)
        elif entry.split("=", 1)[-1].strip().strip('"'):
            return None  # the user picked a value; leave it alone
    kept.append('{} = "{}"'.format(key, value))
    updated = "\n".join(kept) + "\n"
    return None if updated == text else updated


def retroarch():
    dir_fd = userfs.open_user_path(list(RETROARCH_CONFIG_PARTS), create=True)
    try:
        text = _read_at(dir_fd, RETROARCH_CONFIG)
        if text is None:
            text = _skeleton()
            if text is None:
                # A seeded config without the skeleton would lack every path
                # RetroArch needs; leave first run to RetroArch instead.
                return
            text += '\nconfig_save_on_exit = "true"\n'
        updated = _set_key(text, CORES_URL_KEY, CORES_URL)
        if updated is None:
            return
        staged = "." + RETROARCH_CONFIG + ".armada-tmp"
        with userfs.create_file(dir_fd, staged) as fh:
            fh.write(updated.encode("utf-8"))
        userfs.rename(dir_fd, staged, dir_fd, RETROARCH_CONFIG)
    finally:
        os.close(dir_fd)


STEPS = {"retroarch": retroarch}

_seed_lock = threading.Lock()


def _user_groups(uid, gid):
    groups = {gid}
    try:
        name = pwd.getpwuid(uid).pw_name
    except KeyError:
        name = user_name()
    try:
        for entry in grp.getgrall():
            if name in entry.gr_mem:
                groups.add(entry.gr_gid)
    except OSError:
        pass
    return groups


def _user_writable_dir(path):
    try:
        info = os.stat(path)
    except OSError:
        return False
    if not stat.S_ISDIR(info.st_mode):
        return False
    if os.geteuid() != 0:
        return os.access(path, os.W_OK)
    ids = user_ids()
    if not ids:
        return False
    uid, gid = ids
    if info.st_uid == uid:
        return bool(info.st_mode & stat.S_IWUSR)
    if info.st_gid in _user_groups(uid, gid):
        return bool(info.st_mode & stat.S_IWGRP)
    return bool(info.st_mode & stat.S_IWOTH)


def _rpcs3_config_path():
    from . import rpcs3_launch
    env = dict(os.environ)
    env["HOME"] = str(user_home())
    command = os.path.join(str(apps_dir()), "rpcs3.AppImage")
    return rpcs3_launch.config_path(
        env=env, command=command, game={}, writable=_user_writable_dir)


def _open_user_dir(path, create=True):
    home = os.path.realpath(str(user_home()))
    target = os.path.realpath(path)
    rel = os.path.relpath(target, home)
    if rel == ".":
        return userfs.open_user_path([], create=create)
    if rel == os.pardir or rel.startswith(os.pardir + os.sep) or os.path.isabs(rel):
        return userfs.open_path(path, create=create)
    return userfs.open_user_path(rel.split(os.sep), create=create)


def _template_dir(app_id, dest_parts, create=True):
    if app_id == "rpcs3":
        return _open_user_dir(str(_rpcs3_config_path().parent), create=create)
    return userfs.open_user_path(list(dest_parts), create=create)


def _read_fd_text(dir_fd, name, limit=1024 * 1024):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dir_fd)
    except OSError:
        return None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            return None
        with os.fdopen(fd, "r", encoding="utf-8", errors="replace") as fh:
            fd = None
            return fh.read(limit)
    except OSError:
        return None
    finally:
        if fd is not None:
            os.close(fd)


def _write_fd_atomic(dir_fd, name, data):
    staged = "." + name + ".armada-tmp"
    try:
        with userfs.create_file(dir_fd, staged) as fh:
            fh.write(data)
        userfs.rename(dir_fd, staged, dir_fd, name)
    finally:
        try:
            os.unlink(staged, dir_fd=dir_fd)
        except FileNotFoundError:
            pass


def _copy_fd_to_file(dir_fd, src_name, dst_name):
    src_fd = os.open(src_name,
                     os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK,
                     dir_fd=dir_fd)
    try:
        info = os.fstat(src_fd)
        if not stat.S_ISREG(info.st_mode):
            raise RuntimeError("Not a regular file: " + src_name)
        with userfs.create_file(dir_fd, dst_name, stat.S_IMODE(info.st_mode)) as dst:
            while True:
                chunk = os.read(src_fd, 65536)
                if not chunk:
                    break
                dst.write(chunk)
    finally:
        os.close(src_fd)


def _seed_files(dir_fd, files, overwrite=False):
    for name in sorted(files):
        try:
            info = os.stat(name, dir_fd=dir_fd, follow_symlinks=False)
        except FileNotFoundError:
            info = None
        # Never open what the user put there: a FIFO would block here.
        if info is not None and not stat.S_ISREG(info.st_mode):
            raise RuntimeError("Not a regular file: " + name)
        present = info is not None
        if present and not overwrite:
            continue
        staged = "." + name + ".armada-tmp"
        backup_staged = "." + name + ".armada-bak-tmp"
        try:
            with userfs.create_file(dir_fd, staged) as fh:
                fh.write(files[name])
            if present:
                _copy_fd_to_file(dir_fd, name, backup_staged)
                userfs.rename(dir_fd, backup_staged, dir_fd, name + ".bak")
            userfs.rename(dir_fd, staged, dir_fd, name)
        finally:
            for leftover in (staged, backup_staged):
                try:
                    os.unlink(leftover, dir_fd=dir_fd)
                except FileNotFoundError:
                    pass


def _seed_templates(files, dest_parts, overwrite=False, app_id=None):
    """Write {name: bytes} under the user's home, leaving present files alone.
    With overwrite, existing files are kept as .bak and replaced."""
    # The staged names are fixed, so two seeds of one folder must not overlap.
    with _seed_lock:
        dir_fd = _template_dir(app_id, dest_parts)
        lock_fd = None
        try:
            if app_id == "rpcs3" and files:
                from . import rpcs3_launch
                lock_fd = _acquire_lock(dir_fd, sorted(files)[0], rpcs3_launch.LOCK_SUFFIX)
            _seed_files(dir_fd, files, overwrite)
        finally:
            if lock_fd is not None:
                fcntl.flock(lock_fd, fcntl.LOCK_UN)
                os.close(lock_fd)
            os.close(dir_fd)


def seed_config(app_id, overwrite=False):
    """Apply the app's templates under the user's home; False when it has none.
    Every file is read before any is written, so a missing one never leaves a
    half-seeded folder."""
    if app_id not in TEMPLATES:
        return False
    folder, dest, names = TEMPLATES[app_id]
    files = {name: (plugin_dir() / "templates" / folder / name).read_bytes() for name in names}
    _seed_templates(files, dest, overwrite, app_id)
    return True


def after_install(app):
    seed_config(app.get("id"))
    step = STEPS.get(app.get("id"))
    if step:
        step()


def _acquire_lock(dir_fd, name, suffix):
    lock_name = name + suffix
    fd = os.open(lock_name,
                 os.O_CREAT | os.O_RDWR | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK,
                 0o600, dir_fd=dir_fd)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise userfs.UnsafePathError("Refusing non-regular lock at " + lock_name)
        ids = user_ids()
        if ids:
            try:
                os.fchown(fd, ids[0], ids[1])
            except OSError:
                pass
        fcntl.flock(fd, fcntl.LOCK_EX)
        return fd
    except Exception:
        os.close(fd)
        raise


def _reset_rpcs3():
    from . import rpcs3_launch
    folder, dest, names = TEMPLATES["rpcs3"]
    name = names[0]
    marker_name = name + rpcs3_launch.MANAGED_SUFFIX
    files = {item: (plugin_dir() / "templates" / folder / item).read_bytes()
             for item in names}
    template_device = rpcs3_launch.config_device(files[name].decode("utf-8")) or ""
    with _seed_lock:
        dir_fd = _template_dir("rpcs3", dest)
        try:
            lock_fd = _acquire_lock(dir_fd, name, rpcs3_launch.LOCK_SUFFIX)
            try:
                marker_raw = _read_fd_text(dir_fd, marker_name, 64 * 1024)
                old_marker = rpcs3_launch.parse_managed(marker_raw)
                config_text = _read_fd_text(dir_fd, name)
                current = rpcs3_launch.config_device(config_text) if config_text else ""
                marker = {"pending": template_device}
                if current and rpcs3_launch.is_managed(current, old_marker):
                    marker["device"] = current
                _write_fd_atomic(
                    dir_fd, marker_name,
                    (json.dumps(marker, ensure_ascii=False) + "\n").encode("utf-8"))
                try:
                    _seed_files(dir_fd, files, overwrite=True)
                except Exception:
                    installed_text = _read_fd_text(dir_fd, name)
                    installed = (installed_text is not None and
                                 installed_text.encode("utf-8") == files[name])
                    try:
                        if installed:
                            _write_fd_atomic(
                                dir_fd, marker_name,
                                (json.dumps({"device": template_device}, ensure_ascii=False) + "\n").encode("utf-8"))
                        elif marker_raw is None:
                            userfs.unlink(dir_fd, marker_name)
                        else:
                            _write_fd_atomic(dir_fd, marker_name, marker_raw.encode("utf-8"))
                    except OSError:
                        pass
                    raise
                try:
                    userfs.unlink(dir_fd, marker_name)
                except OSError:
                    try:
                        _write_fd_atomic(
                            dir_fd, marker_name,
                            (json.dumps({"device": template_device}, ensure_ascii=False) + "\n").encode("utf-8"))
                    except OSError:
                        pass
            finally:
                fcntl.flock(lock_fd, fcntl.LOCK_UN)
                os.close(lock_fd)
        finally:
            os.close(dir_fd)


def reset_config(app_id):
    if app_id == "rpcs3":
        _reset_rpcs3()
        return
    if not seed_config(app_id, overwrite=True):
        raise RuntimeError("No configuration template for " + str(app_id))


def payload_extra(app):
    return {"hasConfig": app.get("id") in TEMPLATES and not app.get("retired")}
