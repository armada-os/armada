import copy
import json
import os
import sys
from pathlib import Path
from threading import RLock

from .privileged import call

sys.path.insert(0, os.environ.get("ARMADA_GAME_TWEAKS_LIB", "/usr/lib/armada"))
import armada_game_tweaks
import armada_launch_plugins
import armada_turnip
from armada_auto_hdr import auto_hdr_supported, hdr_supported

COMPAT_APPLIED_STATE = Path("/var/lib/armada/compat-applied.json")
FEX_PROFILES_CONFIG = Path("/usr/share/armada/fex-profiles.json")
PLUGIN_FEX_PROFILES_CONFIG = Path(__file__).resolve().parent.parent / "fex-profiles.json"
ENV_PRESETS_CONFIG = Path("/usr/share/armada/env-presets.json")
ENV_PRESETS_OVERRIDE = Path("/etc/armada/env-presets.json")
USER_HOME = Path("/var/home/armada")
TWEAKS_CONFIG_LOCK = RLock()
MAX_TWEAKS_BYTES = 256 * 1024


def load_fex_contract():
    path = FEX_PROFILES_CONFIG if FEX_PROFILES_CONFIG.exists() else PLUGIN_FEX_PROFILES_CONFIG
    with path.open(encoding="utf-8") as f:
        contract = json.load(f)
    profiles = contract.get("profiles")
    if not isinstance(profiles, dict) or "default" not in profiles:
        raise ValueError("invalid FEX profile contract")
    for profile in profiles.values():
        if not isinstance(profile, dict) or not isinstance(profile.get("config"), dict):
            raise ValueError("invalid FEX profile contract")
    return contract


def fex_profile_labels(contract):
    return {
        name: {"label": profile.get("label", name.title()), "config": profile.get("config", {})}
        for name, profile in contract["profiles"].items()
        if isinstance(profile, dict)
    }


def turnip_drivers():
    return armada_turnip.list_drivers(USER_HOME)


def launch_plugins():
    return [
        {"wrappers": armada_launch_plugins.launch_option_tokens(plugin)}
        for plugin in armada_launch_plugins.declared(USER_HOME)
    ]


def load_env_presets():
    # Data, not code: an admin adds a variable in /etc without waiting for an OTA.
    # A broken file costs the common-variable picker, never the Compatibility tab.
    for path in (ENV_PRESETS_OVERRIDE, ENV_PRESETS_CONFIG):
        try:
            with path.open(encoding="utf-8") as f:
                loaded = json.load(f)
        except (OSError, ValueError):
            continue
        presets = loaded.get("presets") if isinstance(loaded, dict) else None
        if isinstance(presets, list):
            return presets
    return []


def load_tweaks():
    return armada_game_tweaks.load()


def load_tweak_defaults():
    return armada_game_tweaks.load_defaults()


def sanitize_tweaks(data):
    if not isinstance(data, dict):
        raise ValueError("tweaks must be an object")
    if len(json.dumps(data)) > MAX_TWEAKS_BYTES:
        raise ValueError("tweaks payload too large")
    clean = {"global": {}, "games": {}}
    if isinstance(data.get("global"), dict):
        clean["global"] = data["global"]
    raw_games = data.get("games")
    if isinstance(raw_games, dict):
        for gid, game in raw_games.items():
            if str(gid).isdigit() and isinstance(game, dict):
                clean["games"][str(gid)] = game
    return clean


def tweak_overrides(data):
    clean = sanitize_tweaks(data)
    return armada_game_tweaks.remove_factory_values(
        clean, load_tweak_defaults())


def save_tweaks(data):
    with TWEAKS_CONFIG_LOCK:
        call("write_config", name="tweaks", text=json.dumps(tweak_overrides(data), indent=2, sort_keys=True) + "\n")


def patch_tweaks(changes):
    if not isinstance(changes, list) or len(json.dumps(changes)) > MAX_TWEAKS_BYTES:
        raise ValueError("invalid tweaks changes")
    # Validate the whole patch before changing or writing any settings.
    for change in changes:
        if not isinstance(change, dict):
            raise ValueError("invalid tweaks change")
        path = change.get("path")
        if (not isinstance(path, list) or not path
                or any(not isinstance(part, str) for part in path)
                or path[0] not in ("global", "games")
                or (path[0] == "games" and len(path) > 1 and not path[1].isdigit())):
            raise ValueError("invalid tweaks path")
        if set(change) == {"path", "remove"} and change["remove"] is True:
            continue
        if set(change) != {"path", "value"}:
            raise ValueError("invalid tweaks change")
        if (len(path) == 1 or (path[0] == "games" and len(path) == 2)) and not isinstance(change["value"], dict):
            raise ValueError("invalid tweaks settings")
    with TWEAKS_CONFIG_LOCK:
        data = load_tweaks()
        if not changes:
            return data
        for change in changes:
            current = data
            for part in change["path"][:-1]:
                if not isinstance(current.get(part), dict):
                    current[part] = {}
                current = current[part]
            key = change["path"][-1]
            if change.get("remove"):
                current.pop(key, None)
            else:
                current[key] = copy.deepcopy(change["value"])
        save_tweaks(data)
        return load_tweaks()


def _clean_stand_ins(value):
    if not isinstance(value, dict):
        return {}
    return {appid: {"tool": entry["tool"], "fallback": entry["fallback"]} for appid, entry in value.items()
            if str(appid).isdigit() and isinstance(entry, dict)
            and isinstance(entry.get("tool"), str) and isinstance(entry.get("fallback"), str)}


def load_compat_applied():
    # Only a missing file is a fresh install; reading a damaged one as empty would repin every game.
    try:
        with COMPAT_APPLIED_STATE.open(encoding="utf-8") as f:
            loaded = json.load(f)
    except FileNotFoundError:
        loaded = {}
    if not isinstance(loaded, dict):
        raise ValueError(f"{COMPAT_APPLIED_STATE} is not a JSON object")
    appids = loaded.get("appids")
    if not isinstance(appids, list):
        appids = []
    proton_default = loaded.get("protonDefault")
    stand_ins = loaded.get("standIns")
    return {
        "appids": sorted({str(appid) for appid in appids if str(appid).isdigit()}, key=int),
        "protonDefault": proton_default if isinstance(proton_default, str) else "",
        "standIns": _clean_stand_ins(stand_ins),
    }


# None keeps the saved value. stand_ins records games moved off a missing tool, and where they went.
def save_compat_applied(appids, proton_default=None, stand_ins=None):
    clean = sorted({str(appid) for appid in appids if str(appid).isdigit()}, key=int)
    saved = load_compat_applied() if None in (proton_default, stand_ins) else {}
    if proton_default is None:
        proton_default = saved["protonDefault"]
    if stand_ins is None:
        stand_ins = saved["standIns"]
    state = {
        "appids": clean,
        "protonDefault": proton_default if isinstance(proton_default, str) else "",
        "standIns": _clean_stand_ins(stand_ins),
    }
    text = json.dumps(state, indent=2, sort_keys=True) + "\n"
    call("write_config", name="compat-applied", text=text)
    return state
