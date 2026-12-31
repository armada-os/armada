#!/usr/bin/env python3
"""Checks the shipped emulator folders and, with no arguments, the ES-DE data;
folders given, each an emulator folder or a folder of them, are checked as a
user's, after the shipped ones. Needs Linux and Python 3.11."""

import os
import sys
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent.parent
os.environ.setdefault("DECKY_PLUGIN_DIR", str(PLUGIN))
sys.dont_write_bytecode = True
sys.path[:0] = [str(PLUGIN.parent / "shared/armada-apps/py_modules"), str(PLUGIN / "py_modules")]

from armada_apps import art  # noqa: E402
from armada_emulation import defs, validate  # noqa: E402


def main(argv: list[str]) -> int:
    folders = []
    for folder in map(Path, argv):
        folders += [folder] if (folder / defs.EMULATOR_FILE).is_file() else sorted(
            child for child in folder.iterdir() if child.is_dir())
    problems = defs.check(folders)
    for folder, problem in problems:
        print(f"{folder}: {problem}")
    if not argv:
        try:
            validate.esde_data_problem(validate.read_json(defs.data_dir() / "es-de/custom_systems.json"),
                                       validate.read_json(defs.data_dir() / "es-de/es_settings.json"))
        except validate.Problem as problem:
            problems.append((defs.data_dir() / "es-de", str(problem)))
            print(f"data/es-de: {problem}")
    # Devices drop a bad art slot silently.
    shipped = [(PLUGIN / "catalog.json", app) for app in validate.read_json(PLUGIN / "catalog.json")["apps"]]
    shipped += [(defs.folder(emulator["id"]), app) for emulator in defs.emulators()
                if defs.shipped(emulator["id"]) for app in defs.apps(emulator)]
    for where, app in shipped:
        for problem in art.problems(app) + art.hosted_problems(app, PLUGIN.parent / "armada-store/art"):
            problems.append((where, problem))
            print(f"{where}: app {app.get('id')}: {problem}")
    print("Emulator folders: " + ("all valid" if not problems else f"{len(problems)} with problems"))
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
