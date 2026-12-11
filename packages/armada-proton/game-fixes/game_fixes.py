"""Game fixes: which fixes apply to a launch, and what they change.

Shipped next to Proton's `proton` script, which calls `plan()` and applies the result.
Standard library only. The data is `game_fixes.json`, built from `fixes/*.json`
by `compile.py`; both ship with this file, so they always match.

A fix applies whole or not at all, and wins over the user's own settings:
PROTON_GAME_FIXES=0 turns fixes off.
"""

import copy
import fnmatch
import json
import os
import re

import eac
import launcher2k
import prereqs

# What a fix may change. Exact names; nothing that loads code or names a path.
ENV = frozenset((
    "DOTNET_EnableWriteXorExecute",
    "DOTNET_GCHeapHardLimit",
    "DOTNET_SYSTEM_GLOBALIZATION_USENLS",
    "MESA_EXTENSION_MAX_YEAR",
    "MESA_GL_VERSION_OVERRIDE",
    "MESA_LOADER_DRIVER_OVERRIDE",
    "OPENSSL_ia32cap",
    "PROTON_AUTO_FEATURE_LEVEL",
    "PROTON_DXVK_SAREK",
    "PROTON_FORCE_LARGE_ADDRESS_AWARE",
    "PROTON_HEAP_DELAY_FREE",
    "PROTON_NO_D3D10",
    "PROTON_NO_D3D11",
    "PROTON_OLD_GL_STRING",
    "PROTON_USE_WINED3D",
    "PULSE_LATENCY_MSEC",
    "SteamDeck",
    "TU_DEBUG",
    "VKD3D_CONFIG",
    "VKD3D_FEATURE_LEVEL",
    "VKD3D_SHADER_MODEL",
    "WINE_AUDIO_DRIVER",
    "mesa_glthread",
))
# FEX settings, as named in FEX's config. The launcher's FEX config may already set them.
FEX = frozenset((
    "TSOEnabled",
    "VectorTSOEnabled",
    "MemcpySetTSOEnabled",
    "HalfBarrierTSOEnabled",
    "X87ReducedPrecision",
    "Multiblock",
    "MaxInst",
    "JITFeatures",
    "StrictInProcessSplitLocks",
))
DLL_MODES = frozenset(("n", "b", "n,b", "b,n", "d", ""))
LAUNCHERS = {"eac": eac.game, "2k": launcher2k.game}
DLL_NAME = re.compile(r"[a-z0-9_.+-]{1,64}")

# Conditions: how each fact is matched.
EXACT, PATTERN = "exact", "pattern"
FACTS = {
    "game.steam_appid": EXACT,
    "game.files": PATTERN,
    "program.name": PATTERN,
    "device.gpu": EXACT,
}
# A fix must name one of these, so that none applies to everything.
NAMES_A_GAME = ("game.steam_appid", "game.files", "program.name")
# Qualcomm SoCs, from the device tree, to their GPU.
GPUS = {
    "sm8250": "adreno-650",
    "sm8350": "adreno-660",
    "sm8450": "adreno-730",
    "sm8475": "adreno-730",
    "sm8550": "adreno-740",
    "qcs8550": "adreno-740",
    "sm8650": "adreno-750",
    "sm8750": "adreno-830",
}
PATTERN_RESERVED = re.compile(r"[\[\]{}\\!]")
MAX_FILES = 50000
OFF_ALL = "PROTON_GAME_FIXES"


class Invalid(ValueError):
    pass


def _text(value):
    if not isinstance(value, str) or not value or len(value) > 4096 or any(ord(c) < 32 for c in value):
        return False
    try:
        # It ends up in the environment and on the command line, which take UTF-8 only.
        value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _strings(value, what):
    if not isinstance(value, list) or not value or not all(_text(v) for v in value):
        raise Invalid(what + " must be a list of strings")
    return value


def _pattern(value, fact):
    if len(value) > 200 or value.count("*") > 4 or PATTERN_RESERVED.search(value) or value.strip("/") == "**":
        raise Invalid("%s: pattern %r uses reserved syntax" % (fact, value))
    if not value.strip("*?/"):
        raise Invalid("%s: pattern %r matches everything" % (fact, value))
    if fact == "program.name" and "/" in value:
        raise Invalid("program.name: %r has a path" % value)
    parts = value.split("/")
    if any(p == "" for p in parts[1:]) or any("**" in p and p != "**" for p in parts):
        raise Invalid("%s: pattern %r is malformed" % (fact, value))


def _condition(cond):
    if not isinstance(cond, dict) or not cond:
        raise Invalid("a condition must be a non-empty object")
    for fact, values in cond.items():
        if fact not in FACTS:
            raise Invalid("unknown fact " + repr(fact))
        _strings(values, fact)
        if FACTS[fact] == PATTERN:
            for v in values:
                _pattern(v, fact)
        elif fact == "game.steam_appid" and not all(v.isdigit() and v != "0" for v in values):
            raise Invalid("game.steam_appid values must be Steam app IDs")
        elif fact == "device.gpu" and not set(values) <= set(GPUS.values()):
            raise Invalid("device.gpu must be one of " + ", ".join(sorted(set(GPUS.values()))))


def validate(fix):
    """The fix as a plain dict, or raise Invalid. Unknown keys skip the fix."""
    if not isinstance(fix, dict):
        raise Invalid("a fix must be an object")
    unknown = set(fix) - {"id", "title", "why", "when", "except", "change"}
    if unknown:
        raise Invalid("unknown keys " + ", ".join(sorted(unknown)))
    for key in ("id", "title", "why"):
        if not _text(fix.get(key)) or not fix[key].strip():
            raise Invalid(key + " is missing")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,63}", fix["id"]):
        raise Invalid("id must be lower case letters, digits and dashes")
    when = fix.get("when")
    when = [when] if isinstance(when, dict) else when
    if not isinstance(when, list) or not when:
        raise Invalid("when is missing")
    for cond in when:
        _condition(cond)
    if not any(f in c for c in when for f in NAMES_A_GAME):
        raise Invalid("when must name a game, its files or a program")
    excepts = fix.get("except", [])
    excepts = [excepts] if isinstance(excepts, dict) else excepts
    if not isinstance(excepts, list):
        raise Invalid("except must be a list")
    for cond in excepts:
        _condition(cond)
    change = fix.get("change")
    if not isinstance(change, dict) or not change:
        raise Invalid("change is missing")
    unknown = set(change) - {"env", "dll", "args", "fex", "skip_launcher", "install"}
    if unknown:
        raise Invalid("unknown change " + ", ".join(sorted(unknown)))
    for key in ("env", "dll", "fex"):
        if key in change and (not isinstance(change[key], dict) or not change[key]):
            raise Invalid(key + " must be a non-empty object")
    for name, value in change.get("env", {}).items():
        if name not in ENV:
            raise Invalid("env %s is not allowed" % name)
        if value is not None and not (_text(value) or value == ""):
            raise Invalid("env %s must be a string or null" % name)
    for name, mode in change.get("dll", {}).items():
        if not isinstance(mode, str) or not DLL_NAME.fullmatch(name) or mode not in DLL_MODES:
            raise Invalid("dll %s=%r is not allowed" % (name, mode))
    args = change.get("args", [])
    if not isinstance(args, list):
        raise Invalid("args must be a list")
    for arg in args:
        if not isinstance(arg, dict) or set(arg) - {"add", "unless"}:
            raise Invalid("args entries have add and unless")
        _strings(arg.get("add"), "args.add")
        if "unless" in arg:
            _strings(arg["unless"], "args.unless")
    for name, value in change.get("fex", {}).items():
        if name not in FEX or not _text(value):
            raise Invalid("fex %s is not allowed" % name)
    if "fex" in change and len(change) > 1:
        # FEX settings are applied later than the rest and can still fail then; on
        # their own, a fix never applies only in part.
        raise Invalid("fex settings go in a fix of their own")
    if "install" in change:
        names = change["install"]
        if not isinstance(names, list) or not names or not all(isinstance(n, str) and n in prereqs.PREREQS for n in names):
            raise Invalid("install must list prerequisites from " + ", ".join(sorted(prereqs.PREREQS)))
        if len(change) > 1:
            # Installed later than the rest and can still fail then, like FEX settings.
            raise Invalid("install goes in a fix of its own")
    if "skip_launcher" in change:
        if not isinstance(change["skip_launcher"], str) or change["skip_launcher"] not in LAUNCHERS:
            raise Invalid("skip_launcher must be one of " + ", ".join(sorted(LAUNCHERS)))
        if len(change) > 1:
            # It is matched against the launcher; any other change belongs to the game.
            raise Invalid("skip_launcher goes in a fix of its own")
    return dict(fix, when=when, except_=excepts)


def load(path):
    """(fixes, problems): the valid fixes in the file, and why others were skipped."""
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict) or data.get("format") != 1 or not isinstance(data.get("fixes"), list):
        raise Invalid("not a format 1 fixes file")
    fixes, problems, seen = [], [], set()
    for entry in data["fixes"]:
        ident = entry.get("id") if isinstance(entry, dict) else None
        try:
            fix = validate(entry)
            if fix["id"] in seen:
                raise Invalid("duplicate id")
            seen.add(fix["id"])
            fixes.append(fix)
        except (Invalid, TypeError, AttributeError) as error:
            # One bad entry never takes the others with it.
            problems.append((ident, str(error) or type(error).__name__))
    return fixes, problems


def _translate(pattern):
    """A gitignore-style pattern as a regular expression over a lower-case relative path."""
    pattern = pattern.lower()
    anchored = "/" in pattern
    pattern = pattern.lstrip("/")
    parts = pattern.split("/")
    if parts[0] == "**":
        parts, anchored = parts[1:], False
    body = ""
    for i, part in enumerate(parts):
        last = i == len(parts) - 1
        if part == "**":
            body += ".*" if last else "(?:[^/]+/)*"
            continue
        for ch in part:
            body += "[^/]*" if ch == "*" else "[^/]" if ch == "?" else re.escape(ch)
        body += "" if last else "/"
    return re.compile(("" if anchored else "(?:.*/)?") + body + r"\Z", re.S)


def _program(argv):
    if len(argv) > 2 and argv[1] in ("waitforexitandrun", "run"):
        return {"program.name": os.path.basename(argv[2].replace("\\", "/")).lower()}
    return {}


class Launch:
    """Facts about one launch. `files` is read only when a fix asks for it."""

    def __init__(self, env, argv, device_tree="/proc/device-tree/compatible"):
        self.env = env
        self.argv = argv
        self._files = None
        self._scanned = False
        self.facts = {}
        self.files_note = ""
        appid = env.get("SteamGameId") or env.get("SteamAppId") or env.get("STEAM_COMPAT_APP_ID")
        if appid and appid.isdigit() and appid != "0":
            self.facts["game.steam_appid"] = appid
        self.facts.update(_program(argv))
        try:
            with open(device_tree, "rb") as f:
                compatible = [c.decode("ascii", "replace") for c in f.read().split(b"\0") if c]
        except OSError:
            compatible = []
        # A device lists several compatible names, e.g. qcom,qcs8550 and qcom,sm8550; any known one decides.
        gpus = {GPUS[entry.split(",", 1)[-1]] for entry in compatible if entry.split(",", 1)[-1] in GPUS}
        if len(gpus) == 1:
            self.facts["device.gpu"] = gpus.pop()

    def with_argv(self, argv):
        other = copy.copy(self)
        other.argv = argv
        other.facts = dict(self.facts)
        other.facts.pop("program.name", None)
        other.facts.update(_program(argv))
        return other

    def files(self):
        """Lower-case paths below the game's folder, or None when unknown."""
        if not self._scanned:
            self._files, self._scanned = self._scan(), True
        return self._files

    def _scan(self):
        # Not cached: a mod can add or remove files at any time, and a warm scan of a
        # large game takes about 10 ms (0.13 s cold, 20,000 files).
        root = self.env.get("STEAM_COMPAT_INSTALL_PATH")
        if not root or not os.path.isdir(root):
            self.files_note = "game folder unknown, fixes by files skipped"
            return None
        names, seen, todo = [], 0, [("", root)]
        while todo:
            rel, path = todo.pop()
            try:
                with os.scandir(path) as entries:
                    for entry in entries:
                        # Counted as read, so a huge flat folder stops early.
                        seen += 1
                        if seen > MAX_FILES:
                            self.files_note = "game folder has over %d entries, fixes by files skipped" % MAX_FILES
                            return None
                        name = rel + entry.name.lower()
                        if entry.is_dir(follow_symlinks=False):
                            todo.append((name + "/", entry.path))
                        elif not (entry.is_symlink() and entry.is_dir()):
                            # A link to a folder is neither a file nor followed.
                            names.append(name)
            except OSError as error:
                # Part of the folder unread: what is in it is unknown, not absent.
                self.files_note = "game folder not fully readable (%s), fixes by files skipped" % error.strerror
                return None
        return names


def _holds(cond, launch):
    """True, False, or None when a fact it needs is unknown.

    All facts must hold, so any fact known not to hold decides False, whatever
    else is unknown and in whatever order the condition lists its facts."""
    unknown = False
    for fact, values in cond.items():
        if fact == "game.files":
            continue
        value = launch.facts.get(fact)
        if value is None:
            unknown = True
        elif FACTS[fact] == PATTERN:
            if not any(fnmatch.fnmatchcase(value, v.lower()) for v in values):
                return False
        elif value not in values:
            return False
    if "game.files" in cond:
        files = launch.files()
        if files is None:
            return None
        names = {path.rsplit("/", 1)[-1] for path in files}
        plain = {v.lower() for v in cond["game.files"] if "/" not in v and "*" not in v and "?" not in v}
        if not plain & names:
            rest = [_translate(v) for v in cond["game.files"] if v.lower() not in plain]
            if not any(rx.match(path) for rx in rest for path in files):
                return False
    return None if unknown else True


def _matches(fix, launch):
    if not all(_holds(cond, launch) is True for cond in fix["when"]):
        return False
    # An except that cannot be decided counts as holding: not knowing never turns a fix on.
    return not any(_holds(cond, launch) is not False for cond in fix["except_"])


def _option_given(name, args):
    name = name.lower()
    return any(a.lower() == name or a.lower().startswith((name + "=", name + ":")) for a in args)


def _dll_key(name):
    # "C:\\x\\dxgi.dll" and "*dxgi" name the same DLL as "dxgi" for this purpose.
    name = re.split(r"[\\/]", name.strip().lower())[-1].lstrip("*")
    return name[:-4] if name.endswith(".dll") else name


def _dll_names(overrides):
    names = set()
    for entry in (overrides or "").split(";"):
        if "=" in entry:
            for name in re.split(r"[, \t]", entry.split("=", 1)[0]):
                name = _dll_key(name)
                if name:
                    names.add(name)
    return names


def plan(fixes, launch, args):
    """[(fix, status, reason)] for every fix that matches, in id order.

    A fix wins over what the user set, and the reason names what it replaces.
    Game arguments are the exception: an option the launch already gives keeps
    its value, as two values make a broken command line. `args` are the game's
    own arguments and any added so far. Status: applied, skipped, conflict.
    """
    env = launch.env
    if env.get(OFF_ALL, "").strip() == "0":
        return []
    user_dlls = _dll_names(env.get("WINEDLLOVERRIDES"))
    result = []
    for fix in sorted(fixes, key=lambda f: f["id"]):
        if "skip_launcher" in fix["change"] or not _matches(fix, launch):
            continue
        change = fix["change"]
        given = [a["add"][0] for a in change.get("args", []) if any(_option_given(u, args) for u in a.get("unless", []))]
        if given:
            result.append([fix, "skipped", "the launch arguments already give " + ", ".join(given)])
            continue
        replaced = ["%s=%s" % (n, env[n]) for n, v in change.get("env", {}).items() if n in env and env[n] != v]
        replaced += ["WINEDLLOVERRIDES " + n for n in change.get("dll", {}) if _dll_key(n) in user_dlls]
        replaced += ["FEX_" + k.upper() for k in change.get("fex", {}) if "FEX_" + k.upper() in env]
        result.append([fix, "applied", "replacing " + ", ".join(replaced) if replaced else ""])
    # Two fixes that set the same thing differently: neither applies.
    applied = [r for r in result if r[1] == "applied"]
    values = {}
    for entry in applied:
        for key, value in _settings(entry[0]["change"]):
            values.setdefault(key, set()).add(value)
    clashing = {key for key, seen in values.items() if len(seen) > 1}
    for entry in applied:
        hit = sorted({"%s %s" % key for key, _ in _settings(entry[0]["change"]) if key in clashing})
        if hit:
            entry[1], entry[2] = "conflict", ", ".join(hit) + " set differently by another fix"
    return [tuple(r) for r in result]


def skip_launcher(fixes, launch):
    """(entries, argv): [(fix, status, reason)] for the launcher fixes that match, and
    the argv to start instead, or None. Status: applied, skipped, conflict."""
    argv = launch.argv
    if launch.env.get(OFF_ALL, "").strip() == "0" or len(argv) < 3:
        return [], None
    result, chosen = [], set()
    for fix in sorted(fixes, key=lambda f: f["id"]):
        kind = fix["change"].get("skip_launcher")
        if not kind or not _matches(fix, launch):
            continue
        try:
            program, args = LAUNCHERS[kind](argv[2], argv[3:])
        except (OSError, ValueError) as error:
            result.append([fix, "skipped", str(error) or type(error).__name__])
            continue
        chosen.add(tuple(argv[:2] + [program] + list(args)))
        result.append([fix, "applied", "starting " + os.path.basename(program)])
    if len(chosen) > 1:
        for entry in result:
            if entry[1] == "applied":
                entry[1], entry[2] = "conflict", "another launcher fix starts a different program"
        return [tuple(r) for r in result], None
    return [tuple(r) for r in result], (list(chosen.pop()) if chosen else None)


def _settings(change):
    """((kind, name), value) for each thing a change sets, names as they compare."""
    for name, value in change.get("env", {}).items():
        yield ("env", name), json.dumps(value)
    for name, value in change.get("dll", {}).items():
        yield ("dll", _dll_key(name)), value
    for name, value in change.get("fex", {}).items():
        yield ("fex", name), value
    for arg in change.get("args", []):
        # An option is the first word added; "--opt=x" names --opt.
        first = arg["add"][0]
        option = first.split("=", 1)[0].split(":", 1)[0].lower() if first.startswith(("-", "/")) else first.lower()
        yield ("arg", option), json.dumps(arg["add"])


def apply(plan, env, args):
    """(env, args): copies with the applied fixes' variables and arguments. Proton
    applies DLL modes and FEX settings itself, later in its setup; here the user's
    own DLL modes for the same DLLs are taken out, so the fix's take effect."""
    env, args = dict(env), list(args)
    for fix, status, _ in plan:
        if status != "applied":
            continue
        change = fix["change"]
        for name, value in change.get("env", {}).items():
            if value is None:
                env.pop(name, None)
            else:
                env[name] = value
        if change.get("dll") and env.get("WINEDLLOVERRIDES"):
            env["WINEDLLOVERRIDES"] = _without_dlls(env["WINEDLLOVERRIDES"], {_dll_key(n) for n in change["dll"]})
            if not env["WINEDLLOVERRIDES"]:
                del env["WINEDLLOVERRIDES"]
        for arg in change.get("args", []):
            add = arg["add"]
            if not any(args[i:i + len(add)] == add for i in range(len(args))):
                args.extend(add)
    return env, args


def _without_dlls(overrides, names):
    """WINEDLLOVERRIDES with the given DLLs taken out."""
    entries = []
    for entry in overrides.split(";"):
        if "=" not in entry:
            entries.append(entry)
            continue
        dlls, mode = entry.split("=", 1)
        keep = [d for d in re.split(r"[, \t]", dlls) if d.strip() and _dll_key(d) not in names]
        if keep:
            entries.append(",".join(keep) + "=" + mode)
    return ";".join(e for e in entries if e)


def line(fix, status, reason):
    """The log line for one fix."""
    detail = summary(fix) if status == "applied" else reason
    if status == "applied" and reason:
        detail += "; " + reason
    return "Game fix %s: %s (%s)" % (fix["id"], status, detail)


def summary(fix):
    change = fix["change"]
    parts = ["%s=%s" % (k, "(unset)" if v is None else v) for k, v in change.get("env", {}).items()]
    parts += ["dll %s=%s" % kv for kv in change.get("dll", {}).items()]
    parts += [" ".join(a["add"]) for a in change.get("args", [])]
    parts += ["FEX %s=%s" % kv for kv in change.get("fex", {}).items()]
    if "skip_launcher" in change:
        parts.append("skip the %s launcher" % change["skip_launcher"])
    parts += ["install " + name for name in change.get("install", [])]
    return ", ".join(parts)


def merge_fex(config, entries):
    """The FEX app config with the applied fixes' settings added under "Config" and
    taken out of "AppOverrides", which FEX applies after "Config". FEX uses the first
    matching override, so overrides keep their order, empty or not. A malformed
    config raises."""
    names = {name for fix, status, _ in entries if status == "applied" for name in fix["change"]["fex"]}
    config = dict(config, Config=dict(config.get("Config", {})))
    for fix, status, _ in entries:
        if status == "applied":
            config["Config"].update(fix["change"]["fex"])
    if "AppOverrides" in config:
        config["AppOverrides"] = {program: {k: v for k, v in settings.items() if k not in names}
                                  for program, settings in config["AppOverrides"].items()}
    return config


def installs(entries):
    names = [n for fix, status, _ in entries if status == "applied" for n in fix["change"].get("install", [])]
    return list(dict.fromkeys(names))


def fex_env(entries):
    """FEX_* variables to take out once the fixes' FEX settings are written: FEX reads
    them after its config."""
    return ["FEX_" + name.upper() for fix, status, _ in entries if status == "applied" for name in fix["change"].get("fex", {})]
