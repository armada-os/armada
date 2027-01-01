"""Shared performance helpers and armada-control/armada-powerd state contract."""
import ctypes
import json
import os
import pathlib
import shlex
import struct
import subprocess
import tempfile

STATE_FILE = pathlib.Path("/run/armada/perf-state.json")
SESSION_SOCKET = "/run/armada/session.sock"
# Exists while Xwayland may still be limited to some cores, also after a restart of armada-powerd.
XWAYLAND_LIMITED = pathlib.Path("/run/armada/xwayland-limited")
DEVICE_ENV_HELPER = "/usr/libexec/armada/device-env"

CORE_PRESETS = ("all", "big", "prime", "little")
SCHEDULERS = ("eevdf", "cosmos", "lavd")
GAMESCOPE_COMMS = ("gamescope", "gamescope-wl")
NICE_MIN, NICE_MAX = -20, 19
GAMESCOPE_NICE_MIN, GAMESCOPE_NICE_MAX = -20, 19
GAMESCOPE_SLICE_NS = 100_000
KERNEL_SETTINGS = {
    "hardwareFlipQueue": pathlib.Path("/sys/module/msm/parameters/cmd_posted_start"),
    "sameCoreDisplayCommit": pathlib.Path("/sys/module/msm/parameters/commit_on_cpu"),
    "kernelWorkerCores": pathlib.Path("/sys/devices/virtual/workqueue/cpumask"),
}

def parse_cpulist(text):
    # Order preserved: feeds WINE_CPU_TOPOLOGY (reported CPU i = host list[i]).
    cpus = []
    for part in str(text).split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            low, high = part.split("-", 1)
            if not (low.strip().isdigit() and high.strip().isdigit()):
                raise ValueError(f"invalid cpulist range: {part}")
            low, high = int(low), int(high)
            if high < low:
                raise ValueError(f"invalid cpulist range: {part}")
            cpus.extend(range(low, high + 1))
        elif part.isdigit():
            cpus.append(int(part))
        else:
            raise ValueError(f"invalid cpulist entry: {part}")
    if len(set(cpus)) != len(cpus):
        raise ValueError("duplicate cpus in cpulist")
    return cpus


def format_cpulist(cpus):
    # Inverse of parse_cpulist, compact form: [3,4,5,7] -> "3-5,7".
    parts, start, prev = [], None, None
    for cpu in sorted(cpus):
        if start is None:
            start = prev = cpu
            continue
        if cpu == prev + 1:
            prev = cpu
            continue
        parts.append(f"{start}-{prev}" if prev > start else f"{start}")
        start = prev = cpu
    if start is not None:
        parts.append(f"{start}-{prev}" if prev > start else f"{start}")
    return ",".join(parts)


def online_cpus():
    return sorted(os.sched_getaffinity(0) | {c for c in range(os.cpu_count() or 1)})


def device_env():
    env = {}
    try:
        out = subprocess.check_output([DEVICE_ENV_HELPER], text=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return env
    for line in out.splitlines():
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        try:
            env[key] = shlex.split(value)[0] if value else ""
        except ValueError:
            env[key] = value
    return env


def resolve_cores(value, env=None):
    # None/"" = unset (inherit). "all" and empty presets return the explicit
    # full set: a per-game "all" must clear a restrictive global.
    if value in (None, ""):
        return None
    available = online_cpus()
    if value == "all":
        return list(available)
    if value in CORE_PRESETS:
        env = env if env is not None else device_env()
        cpulist = env.get(f"ARMADA_{value.upper()}_CORES", "")
        if not cpulist:
            return list(available)
        cpus = parse_cpulist(cpulist)
    else:
        cpus = parse_cpulist(value)
    unknown = [c for c in cpus if c not in available]
    if unknown:
        raise ValueError(f"unknown cpus: {unknown}")
    return cpus


def clamp(value, low, high):
    return max(low, min(high, int(value)))


def sanitize_perf(settings, env=None):
    # Validated subset of the perf keys, bad values dropped key-by-key.
    clean = {}
    if "cores" in settings:
        try:
            cores = resolve_cores(settings.get("cores"), env)
            if cores is not None:
                clean["cores"] = cores
        except ValueError:
            pass
    if isinstance(settings.get("wineTopology"), bool):
        clean["wineTopology"] = settings["wineTopology"]
    if isinstance(settings.get("nice"), int):
        clean["nice"] = clamp(settings["nice"], NICE_MIN, NICE_MAX)
    if isinstance(settings.get("gamescopeNice"), int):
        clean["gamescopeNice"] = clamp(
            settings["gamescopeNice"], GAMESCOPE_NICE_MIN, GAMESCOPE_NICE_MAX)
    if "gamescopeCores" in settings:
        try:
            gs_cores = resolve_cores(settings.get("gamescopeCores"), env)
            if gs_cores is not None:
                clean["gamescopeCores"] = gs_cores
        except ValueError:
            pass
    if settings.get("scheduler") in SCHEDULERS:
        clean["scheduler"] = settings["scheduler"]
    return clean


def read_state():
    try:
        with STATE_FILE.open(encoding="utf-8") as f:
            state = json.load(f)
    except (OSError, ValueError):
        return {}
    return state if isinstance(state, dict) else {}


def write_state(state):
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{STATE_FILE.name}.", dir=STATE_FILE.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, indent=1, sort_keys=True)
            f.write("\n")
        os.chmod(tmp, 0o644)
        os.replace(tmp, STATE_FILE)
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass


def effective_state(state):
    values = {
        "gamescopeNice": 0,
        "gamescopeCores": None,
        "scheduler": "eevdf",
        "schedulerDomain": None,
        **dict.fromkeys(KERNEL_SETTINGS, False),
    }
    for layer in (state.get("global"), state.get("override")):
        if not isinstance(layer, dict):
            continue
        for key in values:
            if key in layer and layer[key] is not None:
                values[key] = layer[key]
    return values


def pids_named(names):
    pids = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            # The kernel can cut a name inside a character.
            with open(f"/proc/{entry}/comm", encoding="utf-8", errors="replace") as f:
                comm = f.read().strip()
        except OSError:
            continue
        if comm in names:
            pids.append(int(entry))
    return pids


def gamescope_pids():
    return pids_named(GAMESCOPE_COMMS)


def xwayland_pids(gamescope_pid):
    # Xwayland is not always gamescope's child but shares its cgroup.
    def cgroup(pid):
        try:
            with open(f"/proc/{pid}/cgroup", encoding="utf-8") as f:
                return f.read()
        except OSError:
            return None

    session = cgroup(gamescope_pid)
    return [pid for pid in pids_named(("Xwayland",)) if cgroup(pid) == session]


def set_affinity(pid, cpus):
    for tid in process_tids(pid):
        try:
            os.sched_setaffinity(tid, cpus)
        except OSError:
            continue


def affinity(tid):
    try:
        return os.sched_getaffinity(tid)
    except OSError:
        return None


def process_tids(pid):
    try:
        return [int(t) for t in os.listdir(f"/proc/{pid}/task") if t.isdigit()]
    except OSError:
        return []


def child_pids(pid):
    children = []
    for tid in process_tids(pid):
        try:
            with open(f"/proc/{pid}/task/{tid}/children", encoding="utf-8") as f:
                children.extend(int(c) for c in f.read().split())
        except OSError:
            continue
    return children


def descendant_pids(pid):
    seen, stack = [], [pid]
    while stack:
        current = stack.pop()
        for child in child_pids(current):
            if child not in seen:
                seen.append(child)
                stack.append(child)
    return seen


def _policy(tid):
    try:
        return os.sched_getscheduler(tid) & ~os.SCHED_RESET_ON_FORK
    except OSError:
        return -1


def set_nice_and_slice(tid, nice):
    # A short slice lets a woken thread take over a busy core sooner. Nice only counts inside a cgroup.
    attr = struct.pack("IIQiIQQQ", 48, os.SCHED_OTHER, 1, nice, 0, GAMESCOPE_SLICE_NS, 0, 0)  # 1: reset on fork
    if ctypes.CDLL(None, use_errno=True).sched_setattr(tid, attr, 0):
        raise OSError(ctypes.get_errno(), "sched_setattr")


def limit_xwayland(gamescope, mask, limited):
    if limited:
        XWAYLAND_LIMITED.touch()
    elif not XWAYLAND_LIMITED.exists():
        return
    pids = [pid for parent in gamescope for pid in xwayland_pids(parent)]
    for pid in pids:
        set_affinity(pid, mask)
    # A thread that started meanwhile can still have the old cores. The next pass gets it.
    if not limited and all(affinity(tid) in (mask, None) for pid in pids for tid in process_tids(pid)):
        XWAYLAND_LIMITED.unlink(missing_ok=True)


def apply_gamescope(values):
    # RESET_ON_FORK covers negative nice in children but not affinity.
    nice = clamp(values.get("gamescopeNice", 0), GAMESCOPE_NICE_MIN, GAMESCOPE_NICE_MAX)
    cores = values.get("gamescopeCores") or None
    all_cpus = set(online_cpus())
    mask = set(cores) & all_cpus if cores else all_cpus
    if not mask:
        mask = all_cpus
    gamescope = gamescope_pids()
    for pid in gamescope:
        for tid in process_tids(pid):
            policy = _policy(tid)
            try:
                if policy == os.SCHED_OTHER:
                    set_nice_and_slice(tid, nice)
                elif policy == os.SCHED_BATCH:
                    os.setpriority(os.PRIO_PROCESS, tid, nice)
                os.sched_setaffinity(tid, mask)
            except (OSError, PermissionError):
                continue
        if mask != all_cpus:
            for child in child_pids(pid):
                try:
                    with open(f"/proc/{child}/comm", encoding="utf-8", errors="replace") as f:
                        if f.read().strip() in (*GAMESCOPE_COMMS, "Xwayland"):
                            continue
                except OSError:
                    continue
                set_affinity(child, all_cpus)
    # X11 games wait on Xwayland for every frame.
    limit_xwayland(gamescope, mask, mask != all_cpus)
