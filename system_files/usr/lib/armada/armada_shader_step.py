import ctypes
import fcntl
import hashlib
import json
import os
import pathlib
import signal
import subprocess
import threading

import armada_game_tweaks
import armada_turnip


SETTING = "precompileShaders"
OS_RELEASE = pathlib.Path("/usr/lib/os-release")
SYSTEM_TURNIP = pathlib.Path("/usr/lib64/libvulkan_freedreno.so")
DRIVER_ENV = ("VK_DRIVER_FILES", "VK_ICD_FILENAMES")
SCSKILLER = os.environ.get("ARMADA_SCSKILLER", "/usr/lib/armada/scskiller/scskiller")
MIN_FREE_BYTES = int(os.environ.get("ARMADA_SHADER_MIN_FREE", str(2 << 30)))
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
    """Changes when a game is due for another look by the compiler."""
    driver = settings.get("turnipDriver")
    env = settings.get("env") if isinstance(settings.get("env"), dict) else {}
    parts = [_text(OS_RELEASE), driver, _digest(_driver_library(driver, home)), [env.get(key) for key in DRIVER_ENV],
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


def full_path(paths):
    """The first of the paths whose filesystem is too full to compile into."""
    for original in paths:
        path = pathlib.Path(original)
        while not path.exists() and path != path.parent:
            path = path.parent
        status = os.statvfs(path)
        if status.f_bavail * status.f_frsize < MIN_FREE_BYTES:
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
