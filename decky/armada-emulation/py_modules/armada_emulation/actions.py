"""Setup actions the Setup and Files tabs run, and the jobs that track them
while the panel polls."""

from __future__ import annotations

import re
import threading
import uuid
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from armada_apps import records

from . import configs, datalock, defs, home, layers, migrate, migrations, prefs, retroarch, saves, setup, useros
from .report import ProgressCallback

# Each takes the panel's options and a progress callback; all run as the user.
ACTIONS: dict[str, Callable[[dict[str, Any], ProgressCallback | None], dict[str, Any]]] = {
    "backup": lambda o, p: configs.backup_emulator_configs(backup_dir=o["backupDir"], dry_run=o["dryRun"], progress=p),
    "restoreEmulatorConfigs": lambda o, p: configs.restore_emulator_configs(
        archive_path=_required(o, "archivePath"), backup_dir=o["backupDir"], dry_run=o["dryRun"], progress=p),
    "createFolder": lambda o, p: home.create_emulation_folder(
        emulation_root=o.get("emulationRoot"), dry_run=o["dryRun"], installed=o["installed"], progress=p),
    "migrateData": lambda o, p: migrate.run(o["emulators"], o["keep"], dry_run=o["dryRun"], progress=p),
    "backupSaves": lambda o, p: saves.backup(emulators=o["emulators"], own=o["own"], states=o["states"],
                                             backup_dir=o["backupDir"], progress=p),
    "restoreSaves": lambda o, p: saves.restore(backup_path=_required(o, "archivePath"), emulators=o["emulators"], own=o["own"],
                                               replace=o["replace"], backup_dir=o["backupDir"], progress=p),
    "deleteBackup": lambda o, p: _delete_backup(_required(o, "archivePath"), o["backupDir"]),
    "moveHome": lambda o, p: home.move_home(emulation_root=o["emulationRoot"], mode=o["mode"], dry_run=o["dryRun"], progress=p),
    "updateRetroArchAssets": lambda o, p: retroarch.update_retroarch_assets(dry_run=o["dryRun"], progress=p),
    "updateRetroArchCores": lambda o, p: retroarch.update_retroarch_cores(dry_run=o["dryRun"], progress=p),
}

# These start in the plugin, which keeps the layers' record and sees what is open.
PLUGIN_ACTIONS: dict[str, Callable[[dict[str, Any], ProgressCallback | None], dict[str, Any]]] = {
    "installRetroArchConfigs": lambda o, p: setup.reset_retroarch(o, p),
    "installEmulatorConfigs": lambda o, p: setup.reset_all(dry_run=o["dryRun"], progress=p),
    "setAllControls": lambda o, p: setup.set_all_controls(dry_run=o["dryRun"], progress=p),
    "homeSetUp": lambda o, p: setup.home_set_up(o, p),
    "homeMove": lambda o, p: setup.home_move(o, p),
    "homeStop": lambda o, p: setup.home_stop(o, p),
    "emulatorLocation": lambda o, p: setup.emulator_location(o, p),
}

# Finished jobs kept for the panel to read back.
KEEP_FINISHED = 20


def _delete_backup(path: str, backup_dir: str | None) -> dict[str, Any]:
    if Path(path).match(configs.BACKUP_GLOB):
        return configs.delete_emulator_config_backup(archive_path=path, backup_dir=backup_dir)
    return saves.delete(backup_path=path, backup_dir=backup_dir)


def _required(options: dict[str, Any], key: str) -> str:
    value = options.get(key)
    if not isinstance(value, str) or not value:
        raise ValueError(f"{options.get('action')} requires {key}")
    return value


def _normalize(options: Any) -> dict[str, Any]:
    if not isinstance(options, dict):
        raise TypeError("Setup actions take an options object")
    action = options.get("action")
    if not isinstance(action, str) or action.strip() not in ACTIONS | PLUGIN_ACTIONS:
        raise ValueError(f"Unknown setup action: {action}")
    root = options.get("emulationRoot")
    archive = options.get("archivePath")
    backup_dir = options.get("backupDir")

    def names(key: str) -> list[str]:
        found = options.get(key)
        return [item for item in found if isinstance(item, str)] if isinstance(found, list) else []

    return {
        "action": action.strip(),
        "dryRun": bool(options.get("dryRun", False)),
        "emulators": names("emulators"),
        "keep": names("keep"),
        "emulationRoot": root if isinstance(root, str) and root else None,
        "archivePath": archive if isinstance(archive, str) and archive else None,
        "backupDir": backup_dir if isinstance(backup_dir, str) and backup_dir else None,
        "installed": names("installed"),
        "own": names("own"),
        "states": options.get("states") is True,
        "replace": options.get("replace") is True,
        "mode": options.get("mode") if isinstance(options.get("mode"), str) else "",
        "moveBack": options.get("moveBack") is True,
    }


def run_action(options: dict[str, Any], progress: ProgressCallback | None = None) -> dict[str, Any]:
    """In the user's process: do the work."""
    options = _normalize(options)
    return ACTIONS[options["action"]](options, progress)


def run(options: Any, progress: ProgressCallback | None = None) -> dict[str, Any]:
    """From the plugin: hand the work to the user's process and wait."""
    options = _normalize(options)
    with datalock.hold():
        return _run(options, progress)


def _run(options: dict[str, Any], progress: ProgressCallback | None) -> dict[str, Any]:
    if options["action"] in PLUGIN_ACTIONS:
        return PLUGIN_ACTIONS[options["action"]](options, progress)
    if options["action"] == "restoreEmulatorConfigs" and not options["dryRun"]:
        layers.require_closed([emulator["id"] for emulator in defs.emulators()])
    if options["action"] in ("backupSaves", "restoreSaves"):
        # Where each emulator's saves are follows from its config.
        options["own"] = setup.on_own_folders()
        if options["action"] == "restoreSaves" and not options["dryRun"]:
            layers.require_closed(options["emulators"])
    if options["action"] == "createFolder":
        # Its ROM folders are those of the emulators installed.
        options["installed"] = setup.installed()
    if options["action"] != "migrateData" or options["dryRun"]:
        return useros.call("action", options, progress, timeout=None)
    layers.require_closed(options["emulators"])
    try:
        return useros.call("action", options, progress, timeout=None)
    finally:
        # Also after a failure partway: what moved must not stay hidden, and
        # what did not keeps its paths (layout.waiting).
        if progress:
            progress(None, "Setting up the emulators")
        setup.data_moved(options["emulators"])


def _app_task(*names: str) -> Callable[[dict[str, Any], threading.Event, Callable[[int | None], None]], None]:
    def task(app: dict[str, Any], cancel: threading.Event, on_progress: Callable[[int | None], None]) -> None:
        failed = succeeded = 0
        errors: list[str] = []
        if len(names) > 1:
            records.record_unfinished(app["id"], names)
        for index, name in enumerate(names):
            def progress(percent: int | None, _message: str) -> None:
                on_progress(None if percent is None else (index * 100 + percent) // len(names))

            result = useros.call("action", _normalize({"action": name}), progress, timeout=None, cancel=cancel) or {}
            failed += result.get("failed") or 0
            succeeded += result.get("succeeded") or 0
            if not result.get("retryable"):
                records.finish_task(app["id"], name)
            errors += [line for line in result.get("messages") or [] if line.startswith("ERROR")]
        setup.use_downloads()
        for error in errors:
            print("armada-emulation: " + error, flush=True)
        if failed:
            label = re.match(r"ERROR \[(.*?)\]", errors[0]) if errors else None
            named = (": " if failed == 1 else ", including ") + label[1].replace(":", " ") if label else ""
            raise RuntimeError(f"{failed} of {failed + succeeded} downloads failed{named}")
    return task


# Queued with the installs, on the app they update.
APP_TASKS = {name: _app_task(name) for name in ("updateRetroArchCores", "updateRetroArchAssets")}
APP_TASKS["downloadRetroArch"] = _app_task("updateRetroArchCores", "updateRetroArchAssets")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Job:
    def __init__(self, options: dict[str, Any]):
        self.job_id = str(uuid.uuid4())
        self.options = options
        self.status = "running"
        self.percent = 0
        self.messages = [f"Starting action: {options['action']}"]
        self.result: dict[str, Any] | None = None
        self.error: str | None = None
        self.started_at = _now()
        self.ended_at: str | None = None

    def snapshot(self) -> dict[str, Any]:
        return {
            "jobId": self.job_id,
            "action": self.options["action"],
            "status": self.status,
            "percent": self.percent,
            "messages": list(self.messages),
            "result": self.result,
            "error": self.error,
            "startedAt": self.started_at,
            "endedAt": self.ended_at,
        }


_lock = threading.Lock()
_jobs: "OrderedDict[str, Job]" = OrderedDict()


def _execute(job: Job) -> None:
    def progress(percent: int | None, message: str) -> None:
        with _lock:
            if percent is not None:
                job.percent = max(0, min(100, int(percent)))
            job.messages.append(message)

    try:
        try:
            result = run(job.options, progress)
        finally:
            setup.apply_pending()
        if job.options["action"] == "restoreEmulatorConfigs" and not job.options["dryRun"]:
            # A backup can hold configs from any def version.
            migrations.run(rerun_all=True)
        if job.options["action"] == "createFolder" and not job.options["dryRun"]:
            setup.refresh_sync_patterns()
        with _lock:
            job.status, job.result = "ok", result
    except Exception as error:  # noqa: BLE001 - shown in the panel
        print(f"armada-emulation: {job.options['action']} failed: {error}", flush=True)
        with _lock:
            job.status, job.error = "error", str(error)
            job.messages.append(f"Error: {error}")
    finally:
        with _lock:
            job.percent = 100
            job.ended_at = _now()


def start(options: Any) -> dict[str, Any]:
    # The backup folder comes from the settings, never from the panel.
    job = Job({**_normalize(options), "backupDir": str(prefs.backup_dir())})
    with _lock:
        # Restores, resets and Emulation home changes rewrite the same files.
        busy = next((entry for entry in _jobs.values() if not entry.ended_at), None)
        if busy is not None:
            raise RuntimeError(f"Another action is still running: {busy.options['action']}")
        _jobs[job.job_id] = job
        finished = [key for key, entry in _jobs.items() if entry.ended_at]
        for key in finished[:-KEEP_FINISHED]:
            del _jobs[key]
        snapshot = job.snapshot()
    threading.Thread(target=_execute, args=(job,), name="armada-emulation-setup", daemon=True).start()
    return snapshot


def status(job_id: Any) -> dict[str, Any]:
    if not isinstance(job_id, str) or not job_id:
        raise ValueError("get_setup_action_status requires a job_id")
    with _lock:
        job = _jobs.get(job_id)
        if job is None:
            raise ValueError(f"Unknown setup action job: {job_id}")
        return job.snapshot()
