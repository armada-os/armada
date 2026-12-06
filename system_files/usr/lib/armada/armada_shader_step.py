import ctypes
import fcntl
import hashlib
import json
import os
import pathlib
import shutil
import signal
import stat
import subprocess
import threading

import armada_game_tweaks
import armada_turnip


SETTING = "precompileShaders"
SYSTEM_TURNIP = pathlib.Path("/usr/lib64/libvulkan_freedreno.so")
DRIVER_ENV = ("VK_DRIVER_FILES", "VK_ICD_FILENAMES")
SCSKILLER = os.environ.get("ARMADA_SCSKILLER", "/usr/lib/armada/scskiller/scskiller")
MIN_FREE_BYTES = int(os.environ.get("ARMADA_SHADER_MIN_FREE", str(2 << 30)))
# A running compile only stops when the space left is this low.
ABORT_FREE_BYTES = int(os.environ.get("ARMADA_SHADER_ABORT_FREE", str(MIN_FREE_BYTES // 4)))
SPACE_CHECK_SECONDS = 2
PROC = pathlib.Path(os.environ.get("ARMADA_PROC", "/proc"))
# Steam's downloaded and recorded pipelines are inputs, not caches the driver built.
KEEP_IN_SHADERCACHE = ("fozpipelinesv6", "fozmediav1")
STOP_TIMEOUT = 20
PR_SET_PDEATHSIG = 1

# steam-step exit codes
COMPILED, CURRENT, CANNOT = 0, 2, 3


def enabled_settings(tweaks, appid):
    settings = armada_game_tweaks.merged_settings(tweaks, appid)
    return settings if settings.get(SETTING) is True else None


def stamp_path(home, appid):
    return pathlib.Path(home) / ".local/share/armada/shader-step" / str(appid)


def _digest(path):
    # Deployed files all carry the same mtime, so only the content tells drivers apart.
    digest = hashlib.sha256()
    try:
        with path.open("rb") as f:
            while block := f.read(1 << 20):
                digest.update(block)
    except OSError:
        return None
    return digest.hexdigest()


def _driver_library(driver, home):
    if isinstance(driver, str):
        if driver.startswith(armada_turnip.USER_PREFIX):
            name = driver[len(armada_turnip.USER_PREFIX):]
            return armada_turnip.user_dir(home) / name / armada_turnip.LIBRARY
        if driver not in ("", armada_turnip.DEFAULT_DRIVER) and armada_turnip.system_manifests(driver):
            return armada_turnip.SYSTEM_DIR / driver / "aarch64" / armada_turnip.LIBRARY
    return SYSTEM_TURNIP


def _identity(path):
    try:
        status = path.stat()
    except OSError:
        return None
    return [status.st_size, int(status.st_mtime)]


def _text(path):
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _steam_inputs(libraries, appid):
    """Valve's pipeline downloads, and the Proton that last ran the prefix."""
    found = []
    for library in libraries:
        apps = library / "steamapps"
        archives = apps / "shadercache" / str(appid) / "fozpipelinesv6"
        for path in sorted(archives.rglob("steam_pipeline_cache.foz")):
            found.append([str(path), _identity(path)])
        found.append(_text(apps / "compatdata" / str(appid) / "config_info"))
    return found


def signature(settings, appid, libraries, home):
    """Changes when a game is due for another look by the compiler. The OS version is
    left out on purpose: the driver's content is what Mesa keys its cache on, so an
    update that leaves the driver alone needs no recompile."""
    driver = settings.get("turnipDriver")
    env = settings.get("env") if isinstance(settings.get("env"), dict) else {}
    parts = [driver, _digest(_driver_library(driver, home)), [env.get(key) for key in DRIVER_ENV],
             buildid(libraries, appid), _steam_inputs(libraries, appid)]
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def buildid(libraries, appid):
    for library in libraries:
        try:
            text = (library / "steamapps" / f"appmanifest_{appid}.acf").read_text(
                encoding="utf-8", errors="replace")
        except OSError:
            continue
        for line in text.splitlines():
            fields = line.split('"')
            if len(fields) >= 4 and fields[1] == "buildid":
                return fields[3]
        return ""
    return None


def steam_root(home):
    return pathlib.Path(os.environ.get("STEAM_ROOT") or os.path.join(home, ".local/share/Steam"))


def libraries(steam_root):
    found = [pathlib.Path(steam_root)]
    try:
        text = (found[0] / "steamapps/libraryfolders.vdf").read_text(
            encoding="utf-8", errors="replace")
    except OSError:
        return found
    for line in text.splitlines():
        fields = line.split('"')
        if len(fields) >= 4 and fields[1] == "path":
            library = pathlib.Path(fields[3])
            if library not in found:
                found.append(library)
    return found


def installed(libraries):
    return sorted({
        manifest.stem.split("_", 1)[1]
        for library in libraries
        for manifest in (library / "steamapps").glob("appmanifest_*.acf")
    })


def read_stamp(home, appid):
    try:
        return stamp_path(home, appid).read_text(encoding="ascii").strip()
    except (OSError, ValueError):
        return None


def write_stamp(home, appid, value):
    path = stamp_path(home, appid)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value + "\n", encoding="ascii")
    _attempt_path(home, appid).unlink(missing_ok=True)


def _attempt_path(home, appid):
    return stamp_path(home, appid).with_name(f"{appid}.attempt")


def begin_attempt(home, appid, value):
    path = _attempt_path(home, appid)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value + "\n", encoding="ascii")


def take_attempt(home, appid, value):
    """True once after a compile of these inputs was skipped or failed."""
    path = _attempt_path(home, appid)
    try:
        found = path.read_text(encoding="ascii").strip()
        path.unlink()
    except (OSError, ValueError):
        return False
    return found == value


def state_dir(home):
    return pathlib.Path(home) / ".cache/armada-shader-step"


def _status_path(home, appid):
    return state_dir(home) / f"{appid}.status"


def write_status(home, appid, state, done=0, total=0):
    """The gate's progress, for the screen that shows it."""
    path = _status_path(home, appid)
    temporary = path.with_suffix(".new")
    temporary.write_text(json.dumps(
        {"pid": os.getpid(), "state": state, "done": done, "total": total}), encoding="ascii")
    os.replace(temporary, path)


def clear_status(home, appid):
    _status_path(home, appid).unlink(missing_ok=True)


def _live_gate(home, pid):
    # The file is user-writable and may be read by root: only a launcher of this user counts.
    try:
        owner = state_dir(home).stat().st_uid
        info = pathlib.Path("/proc", str(pid)).stat()
        argv = pathlib.Path("/proc", str(pid), "cmdline").read_bytes().split(b"\0")
    except (OSError, ValueError):
        return False
    return info.st_uid == owner and any(arg.endswith(b"/armada-game-launch") for arg in argv[:3])


def compiling(home):
    """(appid, done, total) of a game being compiled before its launch, or None."""
    try:
        paths = sorted(state_dir(home).glob("*.status"))
    except OSError:
        return None
    for path in paths:
        appid = path.stem
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
            try:
                if not stat.S_ISREG(os.fstat(fd).st_mode):
                    continue
                found = json.loads(os.read(fd, 4096))
            finally:
                os.close(fd)
            pid, done, total = found["pid"], found["done"], found["total"]
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if (appid.isdigit() and found.get("state") == "compiling" and isinstance(pid, int)
                and isinstance(done, int) and isinstance(total, int) and _live_gate(home, pid)):
            return appid, done, total
    return None


def request_skip(home, appid):
    """Asks the launch of this game to start without finishing its compile."""
    found = compiling(home)
    if not found or found[0] != str(appid):
        return False
    pid = json.loads(_status_path(home, appid).read_text(encoding="ascii"))["pid"]
    os.kill(pid, signal.SIGUSR1)
    return True


def request_stop(home, appid):
    """Asks the launch of this game to end, as a Force quit does. Steam kills the
    compiler's Wine processes but not the launcher, which would go on to start the game."""
    try:
        found = json.loads(_status_path(home, appid).read_text(encoding="ascii"))
        pid = found["pid"]
    except (OSError, ValueError, KeyError, TypeError):
        return False
    if not isinstance(pid, int) or not _live_gate(home, pid):
        return False
    os.kill(pid, signal.SIGTERM)
    return True


def processes():
    """(steam is running, a game is running or starting)."""
    steam = game = False
    for entry in PROC.glob("[0-9]*"):
        try:
            name = (entry / "comm").read_bytes().strip()
            argv = (entry / "cmdline").read_bytes().split(b"\0")
        except OSError:
            continue
        steam = steam or name == b"steam"
        game = game or (name == b"reaper" and argv[1:2] == [b"SteamLaunch"]) or any(
            arg.endswith(b"/armada-game-launch") for arg in argv[:3])
    return steam, game


def _size(path):
    if path.is_symlink() or not path.is_dir():
        try:
            return path.lstat().st_size
        except OSError:
            return 0
    return sum(_size(child) for child in path.iterdir())


def _remove(path):
    freed = _size(path)
    if path.is_symlink() or not path.is_dir():
        path.unlink(missing_ok=True)
    else:
        shutil.rmtree(path, ignore_errors=True)
    return freed


def erase_caches(home, appid=None):
    """Deletes the shader caches of one game, or of all games, so the next launch
    builds them again. Returns the bytes freed, or None while a game runs."""
    if processes()[1]:
        return None
    home = pathlib.Path(home)
    roots = [library / "steamapps/shadercache" for library in libraries(steam_root(home))]
    scskiller = home / ".local/share/SCSKiller/games"
    if appid is None:
        names = {child.name for root in roots if root.is_dir() for child in root.iterdir()}
        names |= {child.name.removeprefix("steam_") for child in scskiller.glob("steam_*")}
        appids = sorted(name for name in names if name.isdigit())
    else:
        appids = [str(appid)] if str(appid).isdigit() else []
    freed = 0
    for appid in appids:
        for root in roots:
            directory = root / appid
            if directory.is_dir() and not directory.is_symlink():
                for child in directory.iterdir():
                    if child.name not in KEEP_IN_SHADERCACHE:
                        freed += _remove(child)
        freed += _remove(scskiller / f"steam_{appid}") if (scskiller / f"steam_{appid}").exists() else 0
        for path in (stamp_path(home, appid), _attempt_path(home, appid)):
            path.unlink(missing_ok=True)
    return freed


def background_path(home, appid):
    return state_dir(home) / f"{appid}.background"


def stop_background(home, appid):
    """Asks the idle-time compile of this game to give way to a launch."""
    try:
        pid = int(background_path(home, appid).read_text(encoding="ascii"))
        owner = state_dir(home).stat().st_uid
        info = pathlib.Path("/proc", str(pid)).stat()
        argv = pathlib.Path("/proc", str(pid), "cmdline").read_bytes().split(b"\0")
    except (OSError, ValueError):
        return False
    if info.st_uid != owner or not any(arg.endswith(b"/armada-shader-background") for arg in argv[:3]):
        return False
    os.kill(pid, signal.SIGUSR2)
    return True


def lock(home, appid):
    """The open lock file, or None while another compile of the game holds it."""
    state_dir(home).mkdir(parents=True, exist_ok=True)
    handle = open(state_dir(home) / f"{appid}.lock", "w")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return None
    return handle


def full_path(paths, minimum=None):
    """The first of the paths whose filesystem is too full to compile into."""
    minimum = MIN_FREE_BYTES if minimum is None else minimum
    for original in paths:
        path = pathlib.Path(original)
        while not path.exists() and path != path.parent:
            path = path.parent
        status = os.statvfs(path)
        if status.f_bavail * status.f_frsize < minimum:
            return original
    return None


def _stop_with_parent():
    ctypes.CDLL(None).prctl(PR_SET_PDEATHSIG, signal.SIGTERM)


class Compiler:
    def __init__(self, appid, logfile, environment):
        self.verdict = None
        self.counts = None
        self.process = subprocess.Popen(
            [SCSKILLER, "steam-step", f"steam:{appid}"],
            env=environment, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, errors="replace",
            start_new_session=True, preexec_fn=_stop_with_parent)
        self.reader = threading.Thread(target=self._read, args=(logfile,), daemon=True)
        self.reader.start()

    def _read(self, logfile):
        for line in self.process.stdout:
            words = line.split()
            if words[:2] == ["steam-step", "compile"]:
                self.verdict = "compile"
            elif words[:2] == ["steam-step", "progress"] and len(words) == 4:
                if words[2].isdigit() and words[3].isdigit():
                    self.counts = (int(words[2]), int(words[3]))
                continue
            logfile.write(line)
            logfile.flush()

    def exited(self):
        code = self.process.poll()
        if code is not None:
            self.reader.join(timeout=2)
        return code

    def stop(self):
        """False if the compile outlives the wait. Never killed: SIGTERM lets in-flight
        compiles finish writing the cache."""
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=STOP_TIMEOUT)
            except subprocess.TimeoutExpired:
                return False
        return True
