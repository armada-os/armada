import json
import pathlib


def _read_object(path):
    try:
        with path.open(encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _member(data, key):
    value = data.get(key)
    return value if isinstance(value, dict) else {}


def declared(home):
    decky = pathlib.Path(home) / "homebrew"
    disabled = _read_object(decky / "settings/loader.json").get("disabled_plugins")
    plugins = []
    for manifest in sorted(decky.glob("plugins/*/plugin.json")):
        data = _read_object(manifest)
        wrapper = _member(_member(data, "armada"), "launch").get("wrapper")
        if not isinstance(wrapper, str) or not wrapper:
            continue
        name = data.get("name")
        if not isinstance(name, str) or not name:
            name = manifest.parent.name
        base = pathlib.Path(home) if wrapper.startswith("~/") else manifest.parent
        plugins.append({
            "name": name,
            "wrapper": wrapper,
            "path": str(base / wrapper.removeprefix("~/")),
            "disabled": isinstance(disabled, list) and name in disabled,
        })
    return plugins


def launch_option_tokens(plugin):
    path = plugin["path"]
    tokens = {path}
    if plugin["wrapper"].startswith("~/"):
        tokens.add(plugin["wrapper"])
    # /home is a symlink to /var/home, and plugins write either one.
    if path.startswith("/var/home/"):
        tokens.add(path.removeprefix("/var"))
    elif path.startswith("/home/"):
        tokens.add("/var" + path)
    if plugin["wrapper"] == "~/.lsfg":
        tokens |= {str(pathlib.Path(token).with_name("lsfg")) for token in tokens}
    return sorted(tokens)
