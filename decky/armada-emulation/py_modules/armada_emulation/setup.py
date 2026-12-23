import fcntl
import grp
import json
import os
import pwd
import stat
import sys
import threading
import time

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
SETUP_LOCK_TIMEOUT_SECONDS = 5.0
RESET_SUFFIX = ".armada-reset"
STAGE_SUFFIX = ".armada-stage"
SWAP_SUFFIX = ".armada-swap"
EXPOSED_SUFFIX = ".armada-exposed"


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


def _rpcs3_config_paths():
    paths = [_rpcs3_config_path()]
    try:
        import armada_game_tweaks
        tweaks = armada_game_tweaks.load()
    except Exception:
        return paths
    from . import rpcs3_launch
    env = dict(os.environ)
    env["HOME"] = str(user_home())
    command = os.path.join(str(apps_dir()), "rpcs3.AppImage")
    settings_list = []
    try:
        settings_list.append(armada_game_tweaks.merged_settings(tweaks, None))
    except Exception:
        pass
    games = tweaks.get("games")
    if isinstance(games, dict):
        for appid in sorted(games):
            try:
                settings_list.append(armada_game_tweaks.merged_settings(tweaks, appid))
            except Exception:
                continue
    for settings in settings_list:
        extra = settings.get("env") if isinstance(settings, dict) else None
        if not isinstance(extra, dict):
            continue
        game = {key: str(value) for key, value in extra.items()
                if key in ("HOME", "XDG_CONFIG_HOME") and value is not None}
        if not game:
            continue
        try:
            path = rpcs3_launch.config_path(
                env=env, command=command, game=game, writable=_user_writable_dir)
        except Exception:
            continue
        if path not in paths:
            paths.append(path)
    return paths


def _open_user_dir(path, create=True):
    home = os.path.realpath(str(user_home()))
    target = os.path.realpath(path)
    rel = os.path.relpath(target, home)
    if rel == ".":
        return userfs.open_user_path([], create=create)
    if rel == os.pardir or rel.startswith(os.pardir + os.sep) or os.path.isabs(rel):
        raise userfs.UnsafePathError("Refusing to write outside the user home")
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


def _lstat(dir_fd, name):
    try:
        return os.stat(name, dir_fd=dir_fd, follow_symlinks=False)
    except FileNotFoundError:
        return None


def _unlink_quiet(dir_fd, name):
    try:
        os.unlink(name, dir_fd=dir_fd)
    except FileNotFoundError:
        pass


def _read_fd_bytes(dir_fd, name, limit=1024 * 1024):
    try:
        fd = os.open(name,
                     os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK,
                     dir_fd=dir_fd)
    except OSError:
        return None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            return None
        chunks = []
        remaining = info.st_size
        while remaining > 0:
            chunk = os.read(fd, min(65536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)
    except OSError:
        return None
    finally:
        os.close(fd)


def _stage_name(name):
    return "." + name + STAGE_SUFFIX


def _swap_name(name):
    return "." + name + SWAP_SUFFIX


def _reset_state_name(name):
    return name + RESET_SUFFIX


def _exposed_name(name):
    return "." + name + EXPOSED_SUFFIX


def _unlink_exposed(dir_fd, name):
    try:
        os.unlink(_exposed_name(name), dir_fd=dir_fd)
    except FileNotFoundError:
        pass
    except OSError as error:
        print(f"WARNING: could not remove RPCS3 exposed marker: {error}", file=sys.stderr)


def _matches_template(dir_fd, name, info, template):
    if not stat.S_ISREG(info.st_mode) or info.st_size != len(template):
        return False
    data = _read_fd_bytes(dir_fd, name, limit=len(template))
    if data is None:
        raise RuntimeError("Not a regular file: " + name)
    return data == template


def _parse_complete_scalar(raw):
    value = raw.strip()
    if value.startswith('"'):
        try:
            parsed, end = json.JSONDecoder().raw_decode(value)
        except ValueError:
            return None
        rest = value[end:].lstrip()
        if rest and not rest.startswith("#"):
            return None
        return parsed if isinstance(parsed, str) else None
    if value.startswith("'"):
        chars = []
        index = 1
        closed = False
        while index < len(value):
            if value[index] == "'":
                if index + 1 < len(value) and value[index + 1] == "'":
                    chars.append("'")
                    index += 2
                    continue
                index += 1
                closed = True
                break
            chars.append(value[index])
            index += 1
        if not closed:
            return None
        rest = value[index:].lstrip()
        if rest and not rest.startswith("#"):
            return None
        return "".join(chars)
    from . import rpcs3_launch
    return rpcs3_launch.parse_scalar(value)


def _matches_rpcs3_installed(dir_fd, name, info, template, marker):
    from . import rpcs3_launch
    if not stat.S_ISREG(info.st_mode):
        return False, ""
    if _matches_template(dir_fd, name, info, template):
        return True, rpcs3_launch.config_device(template.decode("utf-8")) or ""
    limit = max(64 * 1024, len(template) + 1024)
    if info.st_size > limit:
        return False, ""
    data = _read_fd_bytes(dir_fd, name, limit=limit)
    if data is None:
        return False, ""
    template_lines = template.splitlines(keepends=True)
    live_lines = data.splitlines(keepends=True)
    if len(template_lines) != len(live_lines):
        return False, ""
    device_index = next((index for index, line in enumerate(template_lines)
                         if line.startswith(b"  Device:")), None)
    if device_index is None:
        return False, ""
    device = ""
    for index, (expected, actual) in enumerate(zip(template_lines, live_lines)):
        if index != device_index:
            if expected != actual:
                return False, ""
            continue
        if not actual.startswith(b"  Device:"):
            return False, ""
        expected_eol = expected[len(expected.rstrip(b"\r\n")):]
        actual_eol = actual[len(actual.rstrip(b"\r\n")):]
        if expected_eol != actual_eol:
            return False, ""
        value = _parse_complete_scalar(
            actual[len(b"  Device:"):].decode("utf-8", errors="replace"))
        if not value or not rpcs3_launch.is_managed(value, marker):
            return False, ""
        device = value
    return True, device


def _backup_published(dir_fd, name):
    backup = name + ".bak"
    info = _lstat(dir_fd, backup)
    if info is None:
        return False
    if not stat.S_ISREG(info.st_mode):
        raise RuntimeError("Not a regular file: " + backup)
    return True


def _backup_target(dir_fd, name):
    if _lstat(dir_fd, name + ".bak") is None:
        return name + ".bak"
    _backup_published(dir_fd, name)
    index = 1
    while True:
        candidate = f"{name}.bak.{index}"
        info = _lstat(dir_fd, candidate)
        if info is None:
            return candidate
        if not stat.S_ISREG(info.st_mode):
            raise RuntimeError("Not a regular file: " + candidate)
        index += 1


def _publish_backup(dir_fd, name, source):
    userfs.rename(dir_fd, source, dir_fd, _backup_target(dir_fd, name))


def _recover_stage(dir_fd, name, template):
    stage = _stage_name(name)
    info = _lstat(dir_fd, stage)
    if info is None:
        _unlink_exposed(dir_fd, name)
        return
    if not stat.S_ISREG(info.st_mode):
        raise RuntimeError("Not a regular file: " + stage)
    exposed = _lstat(dir_fd, _exposed_name(name)) is not None
    if not exposed and _matches_template(dir_fd, stage, info, template):
        _unlink_quiet(dir_fd, stage)
        return
    _publish_backup(dir_fd, name, stage)
    _unlink_exposed(dir_fd, name)


def _cleanup_stage(dir_fd, name, template):
    stage = _stage_name(name)
    try:
        info = _lstat(dir_fd, stage)
        if info is None:
            _unlink_exposed(dir_fd, name)
            return
        if _lstat(dir_fd, _exposed_name(name)) is not None:
            return
        if stat.S_ISREG(info.st_mode) and _matches_template(
                dir_fd, stage, info, template):
            _unlink_quiet(dir_fd, stage)
    except (OSError, RuntimeError):
        pass


def _exchange_publish(dir_fd, name, stage):
    _backup_target(dir_fd, name)
    with userfs.create_file(dir_fd, _exposed_name(name)):
        pass
    try:
        userfs.exchange(dir_fd, stage, dir_fd, name)
    except NotImplementedError:
        _unlink_exposed(dir_fd, name)
        raise RuntimeError(
            "Filesystem does not support atomic config exchange") from None
    except Exception:
        _unlink_exposed(dir_fd, name)
        raise
    try:
        _publish_backup(dir_fd, name, stage)
    except Exception:
        try:
            userfs.exchange(dir_fd, stage, dir_fd, name)
        except Exception:
            pass
        else:
            try:
                _publish_backup(dir_fd, name, stage)
            except Exception:
                pass
            else:
                _unlink_exposed(dir_fd, name)
        if _lstat(dir_fd, stage) is not None:
            try:
                _write_reset_state(dir_fd, name, True, True)
            except OSError:
                pass
            else:
                swap = _swap_name(name)
                _unlink_quiet(dir_fd, swap)
                try:
                    userfs.rename(dir_fd, stage, dir_fd, swap)
                except OSError:
                    pass
                else:
                    _unlink_exposed(dir_fd, name)
        raise
    _unlink_exposed(dir_fd, name)


def _recover_swap(dir_fd, name, template, reset_state=False):
    swap = _swap_name(name)
    info = _lstat(dir_fd, swap)
    state = _read_reset_state(dir_fd, name) if reset_state else None
    if info is None:
        if state is not None and state["swap"]:
            _write_reset_state(dir_fd, name, state["backup"], False)
        return False
    if not stat.S_ISREG(info.st_mode):
        raise RuntimeError("Not a regular file: " + swap)
    is_template = _matches_template(dir_fd, swap, info, template)
    if state is None:
        if is_template:
            _unlink_quiet(dir_fd, swap)
            return False
        _publish_backup(dir_fd, name, swap)
        return True
    if state["backup"]:
        if state["swap"]:
            _publish_backup(dir_fd, name, swap)
            _write_reset_state(dir_fd, name, True, False)
            return True
        if is_template:
            _unlink_quiet(dir_fd, swap)
            return False
        raise RuntimeError("Refusing to replace a published backup from unexpected swap")
    if is_template:
        _unlink_quiet(dir_fd, swap)
        if state["swap"]:
            _write_reset_state(dir_fd, name, False, False)
        return False
    _write_reset_state(dir_fd, name, True, True)
    _publish_backup(dir_fd, name, swap)
    _write_reset_state(dir_fd, name, True, False)
    return True


def _seed_files(dir_fd, files, overwrite=False):
    for name in sorted(files):
        template = files[name]
        _recover_stage(dir_fd, name, template)
        recovered = _recover_swap(dir_fd, name, template, reset_state=True)
        state = _read_reset_state(dir_fd, name)
        info = _lstat(dir_fd, name)
        # Never open what the user put there: a FIFO would block here.
        if info is not None and not stat.S_ISREG(info.st_mode):
            raise RuntimeError("Not a regular file: " + name)
        present = info is not None
        if present and not overwrite:
            continue
        if (present and overwrite and not state["backup"]
                and _backup_published(dir_fd, name)):
            state = {"backup": True, "swap": False}
        stage = _stage_name(name)
        swap = _swap_name(name)
        exchanged = False
        try:
            with userfs.create_file(dir_fd, stage) as fh:
                fh.write(template)
            if recovered:
                if present:
                    if _matches_template(dir_fd, name, info, template):
                        if overwrite:
                            _unlink_quiet(dir_fd, _reset_state_name(name))
                        continue
                    exchanged = True
                    _exchange_publish(dir_fd, name, stage)
                else:
                    userfs.rename(dir_fd, stage, dir_fd, name)
                if overwrite:
                    _unlink_quiet(dir_fd, _reset_state_name(name))
                continue
            if not present:
                userfs.rename(dir_fd, stage, dir_fd, name)
                if overwrite:
                    _unlink_quiet(dir_fd, _reset_state_name(name))
                continue
            if state["backup"]:
                if _matches_template(dir_fd, name, info, template):
                    if overwrite:
                        _unlink_quiet(dir_fd, _reset_state_name(name))
                    continue
                exchanged = True
                _exchange_publish(dir_fd, name, stage)
                if overwrite:
                    _unlink_quiet(dir_fd, _reset_state_name(name))
                continue
            userfs.rename(dir_fd, stage, dir_fd, swap)
            try:
                userfs.exchange(dir_fd, swap, dir_fd, name)
            except NotImplementedError:
                raise RuntimeError(
                    "Filesystem does not support atomic config exchange") from None
            exchanged = True
            _write_reset_state(dir_fd, name, True, True)
            _publish_backup(dir_fd, name, swap)
            _write_reset_state(dir_fd, name, True, False)
            if overwrite:
                _unlink_quiet(dir_fd, _reset_state_name(name))
        finally:
            _cleanup_stage(dir_fd, name, template)
            if not exchanged:
                _unlink_quiet(dir_fd, swap)


def _seed_templates(files, dest_parts, overwrite=False, app_id=None):
    """Write {name: bytes} under the user's home, leaving present files alone.
    With overwrite, existing files are kept as .bak and replaced."""
    # The staged names are fixed, so two seeds of one folder must not overlap.
    if app_id == "rpcs3" and files:
        from . import rpcs3_launch
        dir_fd = _template_dir(app_id, dest_parts)
        try:
            lock_fd = _acquire_lock(dir_fd, sorted(files)[0], rpcs3_launch.LOCK_SUFFIX)
            try:
                with _seed_lock:
                    _seed_files(dir_fd, files, overwrite)
            finally:
                fcntl.flock(lock_fd, fcntl.LOCK_UN)
                os.close(lock_fd)
        finally:
            os.close(dir_fd)
        return
    with _seed_lock:
        dir_fd = _template_dir(app_id, dest_parts)
        try:
            _seed_files(dir_fd, files, overwrite)
        finally:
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
        deadline = time.monotonic() + SETUP_LOCK_TIMEOUT_SECONDS
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise TimeoutError("timed out waiting for RPCS3 lock") from None
                time.sleep(0.05)
        return fd
    except Exception:
        os.close(fd)
        raise


def _read_reset_state(dir_fd, name):
    state_name = _reset_state_name(name)
    info = _lstat(dir_fd, state_name)
    if info is None:
        return {"backup": False, "swap": False}
    if not stat.S_ISREG(info.st_mode):
        raise RuntimeError("Not a regular file: " + state_name)
    data = _read_fd_bytes(dir_fd, state_name, 4096)
    if data is None:
        raise OSError("Could not read RPCS3 reset state: " + state_name)
    try:
        parsed = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise RuntimeError("Invalid RPCS3 reset state: " + state_name) from None
    if not isinstance(parsed, dict):
        raise RuntimeError("Invalid RPCS3 reset state: " + state_name)
    backup = parsed.get("backup")
    swap = parsed.get("swap")
    if not isinstance(backup, bool) or not isinstance(swap, bool):
        raise RuntimeError("Invalid RPCS3 reset state: " + state_name)
    return {"backup": backup, "swap": swap}


def _write_reset_state(dir_fd, name, backup, swap):
    data = {"backup": bool(backup), "swap": bool(swap)}
    _write_fd_atomic(
        dir_fd, _reset_state_name(name),
        (json.dumps(data) + "\n").encode("utf-8"))


def _reset_rpcs3_at(dir_fd, name, marker_name, template, template_device):
    from . import rpcs3_launch
    lock_fd = _acquire_lock(dir_fd, name, rpcs3_launch.LOCK_SUFFIX)
    try:
        with _seed_lock:
            stage = _stage_name(name)
            swap = _swap_name(name)
            _recover_stage(dir_fd, name, template)
            swap_info = _lstat(dir_fd, swap)
            if swap_info is not None and not stat.S_ISREG(swap_info.st_mode):
                raise RuntimeError("Not a regular file: " + swap)
            _recover_swap(dir_fd, name, template, reset_state=True)
            state = _read_reset_state(dir_fd, name)
            info = _lstat(dir_fd, name)
            if info is not None and not stat.S_ISREG(info.st_mode):
                raise RuntimeError("Not a regular file: " + name)
            marker_raw = _read_fd_text(dir_fd, marker_name, 64 * 1024)
            old_marker = rpcs3_launch.parse_managed(marker_raw)
            if not state["backup"] and info is None:
                _write_reset_state(dir_fd, name, True, False)
                state = {"backup": True, "swap": False}
            elif not state["backup"] and _backup_published(dir_fd, name):
                state = {"backup": True, "swap": False}
            if info is not None:
                installed_managed, installed_device = _matches_rpcs3_installed(
                    dir_fd, name, info, template, old_marker)
            else:
                installed_managed, installed_device = False, ""
            skip_install = state["backup"] and installed_managed
            config_text = _read_fd_text(dir_fd, name)
            current = (installed_device if installed_managed else
                       rpcs3_launch.config_device(config_text) if config_text else "")
            preserved_device = (current if skip_install and current
                                and current != template_device else "")
            result_device = preserved_device or template_device
            marker = {"pending": template_device}
            if current and rpcs3_launch.is_managed(current, old_marker):
                marker["device"] = current
            _write_fd_atomic(
                dir_fd, marker_name,
                (json.dumps(marker, ensure_ascii=False) + "\n").encode("utf-8"))
            try:
                if not state["backup"]:
                    with userfs.create_file(dir_fd, stage) as fh:
                        fh.write(template)
                    userfs.rename(dir_fd, stage, dir_fd, swap)
                    try:
                        userfs.exchange(dir_fd, swap, dir_fd, name)
                    except NotImplementedError:
                        _unlink_quiet(dir_fd, swap)
                        raise RuntimeError(
                            "Filesystem does not support atomic config exchange") from None
                    _write_reset_state(dir_fd, name, True, True)
                    _publish_backup(dir_fd, name, swap)
                    _write_reset_state(dir_fd, name, True, False)
                    state = {"backup": True, "swap": False}
                elif skip_install:
                    pass
                else:
                    with userfs.create_file(dir_fd, stage) as fh:
                        fh.write(template)
                    if info is not None:
                        _exchange_publish(dir_fd, name, stage)
                    else:
                        userfs.rename(dir_fd, stage, dir_fd, name)
                if preserved_device:
                    _write_fd_atomic(
                        dir_fd, marker_name,
                        (json.dumps({"device": preserved_device}, ensure_ascii=False) + "\n").encode("utf-8"))
                else:
                    try:
                        userfs.unlink(dir_fd, marker_name)
                    except OSError:
                        try:
                            _write_fd_atomic(
                                dir_fd, marker_name,
                                (json.dumps({"device": result_device}, ensure_ascii=False) + "\n").encode("utf-8"))
                        except OSError:
                            pass
                _cleanup_stage(dir_fd, name, template)
                _unlink_quiet(dir_fd, swap)
            except Exception:
                installed = None
                installed_device = ""
                try:
                    live_info = _lstat(dir_fd, name)
                    if live_info is None:
                        installed = False
                    elif stat.S_ISREG(live_info.st_mode):
                        installed, installed_device = _matches_rpcs3_installed(
                            dir_fd, name, live_info, template, old_marker)
                except (OSError, RuntimeError):
                    installed = None
                try:
                    if installed is True:
                        _write_fd_atomic(
                            dir_fd, marker_name,
                            (json.dumps({"device": installed_device or template_device},
                                        ensure_ascii=False) + "\n").encode("utf-8"))
                    elif installed is False:
                        if marker_raw is None:
                            userfs.unlink(dir_fd, marker_name)
                        else:
                            _write_fd_atomic(dir_fd, marker_name, marker_raw.encode("utf-8"))
                except OSError:
                    pass
                _cleanup_stage(dir_fd, name, template)
                raise
    finally:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
        os.close(lock_fd)


def _reset_rpcs3():
    from . import rpcs3_launch
    folder, dest, names = TEMPLATES["rpcs3"]
    name = names[0]
    marker_name = name + rpcs3_launch.MANAGED_SUFFIX
    files = {item: (plugin_dir() / "templates" / folder / item).read_bytes()
             for item in names}
    template = files[name]
    template_device = rpcs3_launch.config_device(template.decode("utf-8")) or ""
    opened = []
    skipped = []
    try:
        for path in _rpcs3_config_paths():
            try:
                dir_fd = _open_user_dir(str(path.parent))
            except (userfs.UnsafePathError, OSError) as error:
                skipped.append(f"{path} ({error})")
                continue
            opened.append((path, dir_fd))
        for path, dir_fd in opened:
            _reset_rpcs3_at(dir_fd, name, marker_name, template, template_device)
        if skipped:
            raise userfs.UnsafePathError(
                "Could not reset RPCS3 configuration roots: " + ", ".join(skipped))
        state_name = _reset_state_name(name)
        deleted = []
        try:
            for path, dir_fd in opened:
                data = _read_fd_bytes(dir_fd, state_name, 4096)
                if data is None and _lstat(dir_fd, state_name) is not None:
                    raise OSError("Could not read RPCS3 reset state: " + state_name)
                _unlink_quiet(dir_fd, state_name)
                deleted.append((dir_fd, data))
        except OSError:
            for dir_fd, data in deleted:
                if data is not None:
                    try:
                        _write_fd_atomic(dir_fd, state_name, data)
                    except OSError:
                        pass
            raise
    finally:
        for path, dir_fd in opened:
            os.close(dir_fd)

def reset_config(app_id):
    if app_id == "rpcs3":
        _reset_rpcs3()
        return
    if not seed_config(app_id, overwrite=True):
        raise RuntimeError("No configuration template for " + str(app_id))


def payload_extra(app):
    return {"hasConfig": app.get("id") in TEMPLATES and not app.get("retired")}
