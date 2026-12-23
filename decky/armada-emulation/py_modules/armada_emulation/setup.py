import os
import shutil

from armada_apps import catalog, installers, userfs
from armada_apps.paths import user_home

from . import defs, downloads, esde, home, layers, layout, migrate, optimize, prefs, running, saves, settings, useros
from .report import ProgressCallback, SetupReport, display_path

# Setup each emulator gets after every install or update. Updates reinstall,
# so every step must be idempotent and never clobber a user edit.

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


def _emulator(app_id):
    """The emulator an app id sets up: its own id unless it is one of an
    emulator's other apps."""
    return defs.emulator_of(app_id) or app_id


def after_install(app):
    app_id = _emulator(app.get("id"))
    if app_id != esde.APP_ID:
        esde.refresh()
    if home.is_set_up() and any(layout.roms(emulator) for emulator in defs.emulators() if emulator["id"] == app_id):
        try:
            useros.call("rom_folders", {"emulators": [app_id]})
        except (OSError, RuntimeError) as error:
            print(f"armada-emulation: ROM folders for {app_id}: {error}", flush=True)
    if prefs.get()["autoApplyConfigs"] and layers.covers(app_id):
        failed = layers.failures(layers.run([app_id]))
        if failed:
            raise RuntimeError("; ".join(failed))
        return
    if app_id == esde.APP_ID:
        esde.report(esde.run())
    step = STEPS.get(app_id)
    if step:
        step()


def after_uninstall(app):
    esde.refresh()


def save_prefs(changes):
    """A switch turned on writes its values; "Set up emulators automatically"
    turned on does not: the switches' values come with the next install."""
    present = _present()
    old = prefs.get()
    saved = prefs.update(changes)
    if saved["syncIgnore"] != old["syncIgnore"] and home.is_set_up():
        write_sync_patterns()
    if not saved["autoApplyConfigs"]:
        layers.drop_pending()
    else:
        _switched_on({app_id: sorted(set(optimize.chosen(app_id, saved)) - set(optimize.chosen(app_id, old))) for app_id in present})
    return saved


def _switched_on(turned: dict[str, list[str]]) -> None:
    """A switch turned on writes its values, replacing the user's for its keys
    (the old file kept as .bak). An open emulator gets them once it closes."""
    turned = {app_id: switches for app_id, switches in turned.items() if switches and layers.has(app_id, layers.OPTIMIZE)}
    if not turned:
        return
    opened = running.among([emulator for emulator in defs.emulators() if emulator["id"] in turned])
    failed = []
    ready = [app_id for app_id in turned if app_id not in opened]
    if ready:
        failed += layers.failures(layers.run(ready, layers=(layers.OPTIMIZE,), overwrite=True, switches=turned))
    if opened:
        layers.run(sorted(opened), layers=(layers.OPTIMIZE,))
    for failure in failed:
        print("armada-emulation: " + failure, flush=True)


def optimize_now(app_id, switch):
    """An emulator's page: one switch's values, or "all" of them, written now,
    whatever the switches say, replacing the user's for their keys (the old
    file kept as .bak)."""
    found = [name for name in optimize.SWITCHES if name in optimize.table(app_id)]
    chosen = found if switch == "all" else [switch]
    if not chosen or not set(chosen) <= set(found):
        raise ValueError(f"{app_id} has no {switch} values")
    _create_configs([app_id])
    failed = layers.failures(layers.run([app_id], layers=(layers.OPTIMIZE,), overwrite=True, switches={app_id: chosen}))
    if failed:
        raise RuntimeError("; ".join(failed))


def optimize_all():
    """The General page: every switch's values in every installed emulator, as
    each page's All does."""
    switches = {app_id: found for app_id in _present()
                if (found := [name for name in optimize.SWITCHES if name in optimize.table(app_id)])}
    layers.require_closed(list(switches))
    _create_configs(list(switches))
    results = layers.run(list(switches), layers=(layers.OPTIMIZE,), overwrite=True, switches=switches)
    changed = [app_id for app_id, files in results.items() if any(result.get("changed") for result in files.values())]
    return {"emulators": _names(switches), "changed": _names(changed), "failed": layers.failures(results)}


def _names(app_ids):
    return [emulator.get("name") or emulator["id"] for emulator in defs.emulators() if emulator["id"] in app_ids]


def home_paths_in_use():
    return _names(layers.home_in_use())


def restore_stock_paths():
    outcome = layers.restore_paths()
    return {"changed": _names(outcome["changed"]), "failed": outcome["failed"]}


def use_home_paths():
    """After migrating: emulators already configured get their Emulation home
    paths where theirs are still the emulator's own."""
    if not home.is_set_up():
        raise RuntimeError("Set up the Emulation home first")
    known = {emulator["id"]: emulator.get("name") or emulator["id"] for emulator in defs.emulators()
             if defs.config_exists(emulator) and layers.has(emulator["id"], "home")}
    results = layers.run(list(known), layers=("home",))
    return {
        "changed": [known[app_id] for app_id, files in results.items() if any(file.get("changed") for file in files.values())],
        "waiting": [known[app_id] for app_id in known if app_id not in results],
        "failed": layers.failures(results),
    }


def home_state(saves=None):
    """The Emulation home, with the emulators the user chose to keep on their
    own folders apart from those still to decide on."""
    state = home.get_emulation_home_state(saves)
    kept = layers.kept()
    names = {emulator.get("name") or emulator["id"] for emulator in defs.emulators() if emulator["id"] in kept}
    state["keptSaves"] = [name for name in state["saves"] if name in names]
    state["saves"] = [name for name in state["saves"] if name not in names]
    return state


def on_own_folders():
    """Emulators whose config does not point at the Emulation home."""
    in_home = set(layers.home_in_use()) if home.is_set_up() else set()
    return [emulator["id"] for emulator in defs.emulators() if emulator["id"] not in in_home]


def data_overview():
    """The Emulation home and, for each emulator installed, using the Emulation
    home or with data to move in, where its folders are and whether it uses the
    Emulation home."""
    # home_in_use goes through the user worker and offered scans the data folders: each runs once.
    found = home.is_set_up()
    in_home = set(layers.home_in_use()) if found else set()
    offered = migrate.offered(in_home) if found else None
    state = home_state(None if offered is None else migrate.pending(offered))
    set_up = bool(state["setUp"])
    if not set_up:
        in_home = set()
    waiting = {plan.id for plan in offered or []} if set_up else set()
    installed = _installed()
    space = None
    if set_up and state.get("physicalPath"):
        try:
            usage = shutil.disk_usage(state["physicalPath"])
            space = {"free": usage.free, "total": usage.total}
        except OSError:
            pass
    emulators = []
    for emulator in defs.emulators():
        app_id = emulator["id"]
        folders = layout.entries(emulator)
        if not folders or app_id not in installed | waiting | in_home:
            continue
        mode = "none" if not set_up else "waiting" if app_id in waiting else "home" if app_id in in_home else "own"
        emulators.append({
            "id": app_id,
            "name": emulator.get("name") or app_id,
            "installed": app_id in installed,
            "mode": mode,
            "toMove": app_id in waiting,
            "saves": [display_path(path) for path in saves.folders(emulator, app_id not in in_home)],
        })
    emulators.sort(key=lambda entry: entry["name"].lower())
    own = [emulator["id"] for emulator in defs.emulators() if emulator["id"] not in in_home]
    return {"home": state, "space": space, "emulators": emulators, "own": own}


def data_sizes(emulators, own=None):
    """own: data_overview's, so the configs are not read again."""
    return useros.call("save_sizes", {"emulators": emulators, "own": on_own_folders() if own is None else own}, timeout=None)


def _waiting():
    names = set(migrate.pending())
    return [emulator["id"] for emulator in defs.emulators() if (emulator.get("name") or emulator["id"]) in names]


def keep_saves():
    """The user chose not to move anything: what has data keeps its own folders."""
    layers.keep_saves(_waiting())


def refresh_sync_patterns():
    """At start and after the Emulation home is created. Data in the earlier
    layout is not moved here: the Data tab offers it, like the emulators' own folders."""
    if not home.is_set_up():
        return
    try:
        write_sync_patterns()
    except (OSError, RuntimeError) as error:
        print(f"armada-emulation: sync patterns: {error}", flush=True)


def write_sync_patterns():
    return useros.call("sync_patterns", {"mode": prefs.get()["syncIgnore"]})


def data_moved(chosen):
    """The chosen emulators use their data where it is now, whatever the
    preference: moved and left hidden would look lost. The others keep their
    own folders."""
    layers.keep_saves([app_id for app_id in _waiting() if app_id not in chosen])
    ids = [emulator["id"] for emulator in defs.emulators() if emulator["id"] in chosen and layers.has(emulator["id"], "home")]
    failed = layers.failures(layers.run(ids, layers=("home",))) if ids else []
    for failure in failed:
        print("armada-emulation: " + failure, flush=True)



def apply_pending():
    """Configs that were waiting for their emulator to close or the Emulation home."""
    if not layers.has_pending():
        return
    try:
        failed = layers.failures(layers.run_pending(_installed()))
    except (OSError, RuntimeError, ValueError) as error:
        failed = [str(error)]
    for failure in failed:
        print("armada-emulation: " + failure, flush=True)


def installed():
    return sorted(_installed())


def installed_apps():
    """Installed apps by their own ids only: Azahar RF does not make Azahar installed."""
    return sorted(app_id for app_id, info in catalog.installed_map().items() if info.get("installed"))


def _installed():
    """Installed apps, by app id and by the emulator each sets up."""
    found = {app_id for app_id, info in catalog.installed_map().items() if info.get("installed")}
    return found | {_emulator(app_id) for app_id in found}


def _reset(app_ids):
    # Without the preference, the Emulation home's paths are not set later.
    return layers.run(app_ids, reset=True, defer=prefs.get()["autoApplyConfigs"])


def reset_config(app_id):
    app_id = _emulator(app_id)
    if layers.covers(app_id):
        failed = layers.failures(_reset([app_id]))
        if failed:
            raise RuntimeError("; ".join(failed))
    elif app_id == esde.APP_ID:
        esde.report(esde.run(reset=True))
    else:
        raise RuntimeError("This app has nothing to reset.")


def _run_all(action, app_ids, dry_run, progress, work):
    report = SetupReport(action, progress=progress)
    report.add(("Mode: dry-run, " if dry_run else "") + "Emulators: " + (", ".join(_names(app_ids)) or "none"), percent=10)
    results = work(app_ids) if app_ids and not dry_run else {}
    names = {emulator["id"]: emulator.get("name") or emulator["id"] for emulator in defs.emulators()}
    for app_id, files in results.items():
        changed = [name for name, result in files.items() if result.get("changed")]
        report.add(names[app_id] + ": " + (", ".join(changed) or "nothing to change"))
    failed = layers.failures(results)
    if failed:
        raise RuntimeError("\n".join(failed))
    return report


def _present():
    """Emulators with layers that an app installs: a config left behind by an
    uninstall does not count."""
    installed = _installed()
    return [emulator["id"] for emulator in defs.emulators() if layers.covers(emulator["id"]) and emulator["id"] in installed]


def reset_all(*, dry_run: bool = False, progress: ProgressCallback | None = None):
    report = _run_all("install_emulator_configs", _present(), dry_run, progress, _reset)
    report.add("Done", percent=100)
    return report.as_dict()


def set_all_controls(*, dry_run: bool = False, progress: ProgressCallback | None = None):
    app_ids = [app_id for app_id in _present() if layers.has(app_id, "controls")]
    report = _run_all("set_all_controls", app_ids, dry_run, progress,
                      lambda chosen: layers.run(chosen, layers=("controls",), overwrite=True))
    report.add("Done", percent=100)
    return report.as_dict()


def use_downloads():
    """After a download; an open RetroArch gets it once it closes."""
    failed = layers.failures(layers.run([downloads.RETROARCH], layers=(layers.FOLLOW_UP,)))
    if failed:
        raise RuntimeError("; ".join(failed))


def next_task(app, action):
    """RetroArch is no use without cores: its first install downloads them and
    the assets. An update leaves that to the user."""
    if _emulator(app.get("id")) != downloads.RETROARCH or action not in ("install", "replace"):
        return None
    cores = user_home().joinpath(*RETROARCH_CONFIG_PARTS) / "cores"
    return None if any(cores.glob("*_libretro.so")) else "downloadRetroArch"


def _create_configs(app_ids):
    """The ones not started yet, where the plugin manages configs; elsewhere the
    first setting written starts from stock."""
    if prefs.get()["autoApplyConfigs"]:
        missing = [emulator["id"] for emulator in defs.emulators() if emulator["id"] in app_ids
                   and layers.covers(emulator["id"]) and not defs.config_exists(emulator)]
        failed = layers.failures(layers.run(missing)) if missing else []
        if failed:
            raise RuntimeError("; ".join(failed))


def write_setting(name, key, value):
    emulator = defs.find_emulator(name)
    if emulator:
        layers.require_closed([emulator["id"]])
        _create_configs([emulator["id"]])
    return useros.call("write_setting", {"emulator": name, "key": key, "value": value})


def read_all_settings():
    return useros.call("read_all_settings", {"installed": sorted(_installed())})


def common_settings_plan(choices):
    return settings.common_settings_plan(choices, _installed())


def apply_common_settings(choices):
    """Open emulators are reported and left alone."""
    installed = _installed()
    names = {entry["emulator"] for entry in settings.common_settings_plan(choices, installed)}
    chosen = [emulator for emulator in defs.emulators() if emulator.get("name") in names]
    opened = running.among(chosen)
    _create_configs([emulator["id"] for emulator in chosen if emulator["id"] not in opened])
    return useros.call("apply_common_settings", {"choices": choices, "installed": sorted(installed), "open": sorted(opened)})


def reset_retroarch(options, progress: ProgressCallback | None = None):
    """RetroArch's per-core settings: the cores layer's overrides, shaders and core options."""
    layers.require_closed(["retroarch"])
    report = _run_all("reset_retroarch", ["retroarch"], options["dryRun"], progress,
                      lambda app_ids: layers.run(app_ids, layers=(layers.CORES,), overwrite=True))
    report.add("Done", percent=100)
    return report.as_dict()


def payload_extra(app):
    app_id = _emulator(app.get("id"))
    return {"hasConfig": (app_id == esde.APP_ID or layers.covers(app_id)) and not app.get("retired")}
