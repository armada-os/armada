"""The user-side half of useros: python3 -m armada_emulation.worker."""

from __future__ import annotations

import json
import sys
from typing import Any

from .report import ProgressCallback


def run(op: str, kwargs: dict[str, Any], progress: ProgressCallback | None = None) -> Any:
    from . import actions, appimages, configs, layers, migrations, settings
    if op == "action":
        return actions.run_action(dict(kwargs), progress)
    if op == "read_settings":
        return settings.read_emulator_settings(kwargs["emulator"])
    if op == "read_all_settings":
        return settings.read_all_settings(kwargs["installed"])
    if op == "write_setting":
        return settings.write_emulator_setting(kwargs["emulator"], kwargs["key"], kwargs["value"])
    if op == "appimage_versions":
        return appimages.versions(kwargs["paths"])
    if op == "migrate_configs":
        return migrations.migrate(kwargs["versions"])
    if op == "apply_layers":
        return layers.apply(kwargs["emulators"], kwargs["layers"], kwargs["owned"], kwargs["overwrite"], kwargs["reset"], kwargs["kept"],
                            kwargs.get("optimize"), bool(kwargs.get("dual")), kwargs.get("syncIgnore"))
    if op == "restore_paths":
        return layers.restore(kwargs["emulators"], kwargs["owned"], kwargs["dryRun"])
    if op == "leave_home":
        return layers.leave(kwargs["emulators"], kwargs["owned"], bool(kwargs["moveBack"]), progress)
    if op == "sync_patterns":
        from . import sync
        return sync.write(kwargs.get("mode") or sync.DEFAULT)
    if op == "config_backups":
        return configs.get_emulator_config_backups(kwargs["backupDir"])
    if op == "save_backups":
        from . import saves
        return saves.backups(kwargs["backupDir"])
    if op == "save_sizes":
        from . import saves
        return saves.sizes(kwargs["emulators"], kwargs["own"])
    if op == "folder_sizes":
        from . import home
        return home.folder_sizes()
    if op == "migration_plan":
        from . import migrate
        return migrate.preview(kwargs.get("root"))
    if op == "rom_folders":
        from . import defs, layout
        return layout.rom_folders(emulator for emulator in defs.emulators() if emulator["id"] in kwargs["emulators"])
    if op == "es_de":
        from . import esde_files
        return esde_files.apply(kwargs["appimage"], kwargs["record"], bool(kwargs.get("touched")), bool(kwargs.get("reset")),
                                bool(kwargs.get("force", True)), bool(kwargs.get("settings")), kwargs.get("installed"),
                                bool(kwargs.get("home")))
    if op == "create_backup_folder":
        return configs.create_backup_folder(kwargs["parent"], kwargs["name"])
    raise ValueError(f"Unknown worker op: {op}")


def main() -> int:
    # The protocol owns stdout; anything else printed goes to stderr.
    out = sys.stdout
    sys.stdout = sys.stderr

    def emit(message: dict[str, Any]) -> None:
        out.write(json.dumps(message) + "\n")
        out.flush()

    try:
        request = json.load(sys.stdin)
        result = run(request["op"], request.get("kwargs") or {}, lambda percent, text: emit({"progress": [percent, text]}))
    except Exception as error:  # noqa: BLE001 - reported to the plugin instead
        emit({"error": str(error) or type(error).__name__})
        return 1
    emit({"result": result})
    return 0


if __name__ == "__main__":
    sys.exit(main())
