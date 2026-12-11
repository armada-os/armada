#!/usr/bin/env python3
"""Check fixes/*.json and write the file Proton reads.

    compile.py FIXES_DIR OUT_JSON

Each file is one fix, named after its id. Any problem fails the build: on a
device a bad fix is skipped, here it is an error.
"""

import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import game_fixes  # noqa: E402

def main(source, out):
    fixes, errors = [], []
    for path in sorted(pathlib.Path(source).glob("*.json")):
        try:
            entry = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(entry, dict):
                raise game_fixes.Invalid("not an object")
            if entry.get("id") != path.stem:
                raise game_fixes.Invalid("id must equal the file name")
            shipped = dict(entry)
            game_fixes.validate(shipped)
            if isinstance(shipped.get("when"), dict):
                shipped["when"] = [shipped["when"]]
            fixes.append(shipped)
        except (ValueError, TypeError, AttributeError, game_fixes.Invalid) as error:
            errors.append("%s: %s" % (path.name, error))
    if errors:
        sys.exit("\n".join(errors))
    data = {"format": 1, "fixes": fixes}
    pathlib.Path(out).write_text(json.dumps(data, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print("%d fixes" % len(fixes))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
