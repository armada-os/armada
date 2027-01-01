"""2K's launcher never starts the game under Wine, so find the game it would start."""

import os
import re

MAX_LAUNCHER_SIZE = 4 << 20
# The launcher names the game it starts as a UTF-16 string.
UTF16_TEXT = re.compile(rb"(?:[\x20-\x7e]\x00){5,}")


def game(launcher, args):
    """(program, args) to start instead of `launcher`; ValueError or OSError says why not."""
    folder = os.path.dirname(os.path.abspath(launcher))
    # Windows ignores case, so compare names as it would.
    present = {}
    for entry in sorted(os.listdir(folder), reverse=True):
        present[entry.lower()] = entry
    if "launcher.content.dll" not in present:
        raise ValueError("no Launcher.Content.dll beside the launcher")
    # A partial read could hide a second program it names.
    if os.path.getsize(launcher) > MAX_LAUNCHER_SIZE:
        raise ValueError("the launcher is larger than expected")
    with open(launcher, "rb") as f:
        data = f.read(MAX_LAUNCHER_SIZE)
    named = {m.group().decode("utf-16le").lower() for m in UTF16_TEXT.finditer(data)}
    own = os.path.basename(launcher).lower()
    found = sorted(present[n] for n in named
                   if n.endswith(".exe") and n != own and n in present
                   and os.path.isfile(os.path.join(folder, present[n])))
    if not found:
        raise ValueError("the launcher names no program in its folder")
    if len(found) > 1:
        raise ValueError("the launcher names several programs in its folder: " + ", ".join(found))
    return os.path.join(folder, found[0]), list(args)
