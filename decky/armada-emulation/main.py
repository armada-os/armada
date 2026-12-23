import asyncio

import armada_emulation  # configures the shared engine before anything uses it
from armada_apps import art, catalog, installers, jobs, proc, session, records, shortcuts, updates, userfs
from armada_emulation import actions, configs, defs, esde, migrations, prefs, saves, settings, setup, takeover, useros

# Shown instead of the list on an image that doesn't ship Emulation: its Store
# manages emulators there.
UNSUPPORTED = "This Armada image manages emulators in Armada Store. Update Armada to use Armada Emulation."


def _supported():
    if not takeover.supported():
        raise RuntimeError(UNSUPPORTED)


def _catalog():
    if not takeover.supported():
        return {"apps": [], "categories": [], "notice": UNSUPPORTED, "home": "", "revision": "unsupported"}
    takeover.run(app["id"] for app in catalog.catalog_apps())
    setup.apply_pending()
    return catalog.catalog_payload()


def _status():
    if not takeover.supported():
        return {"catalogRevision": "unsupported", "jobs": [], "installed": {}, "shortcuts": {}, "pending": []}
    esde.follow_emulators()
    return jobs.status_payload()


def _guarded(work):
    def run(*args):
        _supported()
        return work(*args)
    return run


def _remove_home_link():
    return actions.run({"action": "removeEmulationHomeLink"})


# Blocking work runs in a thread so a slow call cannot stall Decky's asyncio loop.
class Plugin:
    async def _main(self):
        proc.exit_on_sigterm(useros.stop_all)
        await asyncio.to_thread(userfs.sweep_staging)
        await asyncio.to_thread(migrations.run)
        await asyncio.to_thread(setup.refresh_sync_patterns)
        await asyncio.to_thread(esde.at_start)
        await asyncio.to_thread(setup.apply_pending)

    async def _unload(self):
        useros.stop_all()

    # Apps tab: installing and managing emulators, frontends and tools.

    async def get_catalog(self):
        return await asyncio.to_thread(_catalog)

    async def get_status(self):
        return await asyncio.to_thread(_status)

    async def check_updates(self, force=False):
        if not takeover.supported():
            return {}
        return await asyncio.to_thread(updates.available, bool(force))

    async def install_app(self, app_id):
        return await asyncio.to_thread(_guarded(jobs.start), app_id, "install")

    async def list_releases(self, app_id):
        return await asyncio.to_thread(_guarded(jobs.list_releases), app_id)

    async def switch_version(self, app_id, tag):
        return await asyncio.to_thread(_guarded(jobs.switch_version), app_id, tag)

    async def uninstall_app(self, app_id):
        return await asyncio.to_thread(_guarded(jobs.start), app_id, "uninstall")

    async def replace_app(self, app_id):
        return await asyncio.to_thread(_guarded(jobs.start), app_id, "replace")

    async def install_apps(self, app_ids):
        return await asyncio.to_thread(_guarded(jobs.start_installs), list(app_ids))

    async def update_apps(self, app_ids):
        return await asyncio.to_thread(_guarded(jobs.start_updates), list(app_ids))

    async def cancel_updates(self, app_ids):
        return await asyncio.to_thread(jobs.cancel_updates, list(app_ids))

    async def start_app_task(self, app_id, action):
        if action not in actions.APP_TASKS:
            raise ValueError("Unknown task: " + str(action))
        return await asyncio.to_thread(_guarded(jobs.start), app_id, action)

    async def cancel_job(self, app_id):
        return await asyncio.to_thread(jobs.cancel, app_id)

    async def dismiss_job(self, app_id):
        return await asyncio.to_thread(jobs.dismiss, app_id)

    async def clear_reload(self, name):
        return await asyncio.to_thread(records.clear_pending_reload, name)

    async def restart_decky(self):
        return await asyncio.to_thread(installers.restart_decky)

    async def record_shortcut(self, app_id, steam_appid):
        return await asyncio.to_thread(records.record_shortcut, app_id, steam_appid)

    async def clear_shortcut(self, app_id, keep_pending=False, expected=None):
        def clear():
            records.clear_shortcut(app_id, bool(keep_pending), expected)
            art.drop_icon(app_id)

        return await asyncio.to_thread(clear)

    async def shortcut_art(self, app_id, slot):
        return await asyncio.to_thread(art.image, app_id, slot)

    async def reset_config(self, app_id):
        return await asyncio.to_thread(_guarded(setup.reset_config), app_id)

    async def optimize_emulator(self, app_id, switch):
        return await asyncio.to_thread(_guarded(setup.optimize_now), app_id, switch)

    async def optimize_all(self):
        return await asyncio.to_thread(_guarded(setup.optimize_all))

    async def switch_to_desktop(self):
        return await asyncio.to_thread(session.switch_to_desktop)

    # Settings tab.

    async def get_prefs(self):
        return await asyncio.to_thread(prefs.snapshot)

    async def set_prefs(self, changes):
        return await asyncio.to_thread(setup.save_prefs, changes)

    async def create_backup_folder(self, parent, name):
        def create():
            folder = useros.call("create_backup_folder", {"parent": parent, "name": name})
            return prefs.update({"backupDir": folder})
        return await asyncio.to_thread(create)

    # Emulator settings page: settings the defs describe.

    async def get_emulation_defs(self):
        return await asyncio.to_thread(defs.payload)

    async def get_emulator_catalog(self):
        return await asyncio.to_thread(settings.emulator_catalog)

    async def read_emulator_settings(self, emulator_name):
        return await asyncio.to_thread(useros.call, "read_settings", {"emulator": emulator_name})

    async def read_all_emulator_settings(self):
        return await asyncio.to_thread(setup.read_all_settings)

    async def write_emulator_setting(self, emulator_name, setting_key, value):
        return await asyncio.to_thread(setup.write_setting, emulator_name, setting_key, value)

    async def prepare_shortcut(self, path):
        return await asyncio.to_thread(shortcuts.prepare_shortcut, path)

    async def get_emulator_shortcuts(self):
        return await asyncio.to_thread(settings.emulator_shortcuts)

    async def preview_common_settings(self, choices):
        return await asyncio.to_thread(setup.common_settings_plan, choices)

    async def apply_common_settings(self, choices):
        return await asyncio.to_thread(setup.apply_common_settings, choices)

    # Files and Setup tabs: the Emulation home, config resets, backups and downloads.

    async def get_emulation_home_state(self):
        return await asyncio.to_thread(setup.home_state)

    async def use_home_paths(self):
        return await asyncio.to_thread(_guarded(setup.use_home_paths))

    async def keep_saves(self):
        return await asyncio.to_thread(_guarded(setup.keep_saves))

    async def home_paths_in_use(self):
        return await asyncio.to_thread(_guarded(setup.home_paths_in_use))

    async def restore_stock_paths(self):
        return await asyncio.to_thread(_guarded(setup.restore_stock_paths))

    async def get_migration_plan(self):
        return await asyncio.to_thread(useros.call, "migration_plan", {})

    async def remove_emulation_home_link(self):
        return await asyncio.to_thread(_remove_home_link)

    async def get_data_overview(self):
        return await asyncio.to_thread(setup.data_overview)

    async def get_data_sizes(self, emulators, own=None):
        return await asyncio.to_thread(setup.data_sizes, list(emulators), None if own is None else list(own))

    async def get_save_backups(self):
        return await asyncio.to_thread(lambda: saves.backups(str(prefs.backup_dir())))

    async def get_emulator_config_backups(self):
        return await asyncio.to_thread(lambda: configs.get_emulator_config_backups(str(prefs.backup_dir())))

    async def start_setup_action(self, options):
        return await asyncio.to_thread(actions.start, options)

    async def get_setup_action_status(self, job_id):
        return await asyncio.to_thread(actions.status, job_id)
