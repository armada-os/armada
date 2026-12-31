"""Run file work in the user's home as the user, in a child Python: it touches
only what the user could, and seteuid is out because glibc applies it to every
thread, root install jobs included.

worker.py reads {"op", "kwargs"} on stdin and writes JSON lines: {"progress":
[percent, message]} as it goes, then {"result": ...} or {"error": "..."}."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import threading
from contextlib import suppress
from typing import Any

from armada_apps import proc
from armada_apps.paths import plugin_dir, user_home, user_ids, user_name

from .report import ProgressCallback


def _python() -> str:
    # Decky is a PyInstaller bundle: sys.executable is the loader, not Python.
    for candidate in ("/usr/bin/python3", shutil.which("python3")):
        if candidate and os.access(candidate, os.X_OK):
            return candidate
    raise RuntimeError("python3 not found")


_children: set[subprocess.Popen] = set()
_children_lock = threading.Lock()


def stop_all() -> None:
    """Kills every worker still running, for when the plugin unloads."""
    with _children_lock:
        for child in _children:
            child.kill()


def call(op: str, kwargs: dict[str, Any] | None = None, progress: ProgressCallback | None = None,
         timeout: float | None = 120, cancel: threading.Event | None = None) -> Any:
    """timeout is for settings work; long setup actions pass None. Setting
    cancel kills the worker and raises Cancelled."""
    kwargs = kwargs or {}
    if os.geteuid() != 0:
        # Already unprivileged: no child needed.
        from . import worker
        return worker.run(op, kwargs, progress)

    ids = user_ids()
    if not ids:
        raise RuntimeError("Unknown user: " + user_name())
    home = str(user_home())
    env = proc.clean_env({
        "PYTHONPATH": str(plugin_dir() / "py_modules"),
        "DECKY_PLUGIN_DIR": str(plugin_dir()),
        "DECKY_USER": user_name(),
        "DECKY_USER_HOME": home,
        "HOME": home,
        "USER": user_name(),
        "LOGNAME": user_name(),
        "PYTHONDONTWRITEBYTECODE": "1",
    })
    # A file, not a pipe: stdout is read to the end first, and a full stderr
    # pipe would stall the child and this thread with it.
    errors = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
    child = subprocess.Popen(
        [_python(), "-s", "-m", "armada_emulation.worker"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
        cwd=home, env=env, user=ids[0], group=ids[1], extra_groups=[], umask=0o022,
        text=True, encoding="utf-8",
    )
    assert child.stdin and child.stdout
    with _children_lock:
        _children.add(child)
    expired = threading.Event()

    def expire() -> None:
        expired.set()
        child.kill()

    timer = threading.Timer(timeout, expire) if timeout else None

    def watch() -> None:
        while child.poll() is None:
            if cancel.wait(0.5):
                child.kill()
                return

    try:
        if timer:
            timer.start()
        if cancel is not None:
            threading.Thread(target=watch, name="armada-emulation-cancel", daemon=True).start()
        # One that dies before reading it all says why on stderr.
        with suppress(BrokenPipeError):
            child.stdin.write(json.dumps({"op": op, "kwargs": kwargs}))
        with suppress(BrokenPipeError):
            child.stdin.close()

        outcome: dict[str, Any] | None = None
        for line in child.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if "progress" in message:
                if progress is not None:
                    percent, text = message["progress"]
                    progress(percent, text)
            else:
                outcome = message
        code = child.wait()
    finally:
        if timer:
            timer.cancel()
        if child.poll() is None:
            child.kill()
        with _children_lock:
            _children.discard(child)
    errors.seek(0)
    stderr = errors.read()
    errors.close()

    if cancel is not None and cancel.is_set() and code < 0:
        from armada_apps.installers import Cancelled
        raise Cancelled()
    if outcome is None:
        if expired.is_set():
            raise RuntimeError("This took too long and was stopped. Some changes may be missing. Try again.")
        detail = stderr.strip().splitlines()[-1] if stderr.strip() else f"exit code {code}"
        raise RuntimeError(f"Something went wrong: {detail}")
    if "error" in outcome:
        raise RuntimeError(outcome["error"])
    return outcome.get("result")
