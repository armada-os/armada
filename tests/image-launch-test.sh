#!/usr/bin/env bash
# Covers armada-image-launch and armada_appimage: finding a command's AppImage,
# the PATH and library path it runs with, and mounting it in a helper that
# ignores Steam's exit signals and unmounts once nothing uses the mount.

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

python3 - "$ROOT" "$WORK" <<'PYEOF'
import json
import os
import pathlib
import shutil
import signal
import subprocess
import sys
import time

ROOT, WORK = sys.argv[1], sys.argv[2]
LIB = os.path.join(ROOT, "system_files/usr/lib/armada")
LIBEXEC = os.path.join(ROOT, "system_files/usr/libexec/armada")
sys.path.insert(0, LIB)

import armada_appimage as ai

failures = []


def check(name, condition):
    if not condition:
        failures.append(name)
        print(f"FAIL: {name}", file=sys.stderr)


appimage = pathlib.Path(WORK) / "test.AppImage"
appimage.write_bytes(b"\x7fELF" + b"\0" * 4 + b"AI\x02")
not_appimage = pathlib.Path(WORK) / "not-an-appimage"
not_appimage.write_bytes(b"#!/bin/sh\n")
fifo = pathlib.Path(WORK) / "argv-fifo"
os.mkfifo(fifo)
check("non-regular argv rejected", not ai.is_appimage(str(fifo)))
saved_path = os.environ.get("PATH")
saved_library_path = os.environ.get("LD_LIBRARY_PATH")
try:
    os.environ["PATH"] = "/steam/runtime/bin"
    ai.prepare_appimage_path(["/steam-launch-wrapper", "--", str(appimage)])
    check("AppImage command chain gets system PATH first",
          os.environ["PATH"] == "/usr/bin:/usr/local/bin:/bin:/steam/runtime/bin")
    os.environ["PATH"] = "/steam/runtime/bin"
    ai.prepare_appimage_path(["/steam-launch-wrapper", "--", str(not_appimage)])
    check("non-AppImage PATH unchanged", os.environ["PATH"] == "/steam/runtime/bin")
    os.environ["PATH"] = "/steam/runtime/bin:/bin"
    ai.prepare_appimage_path([str(appimage)])
    check("existing PATH preserved as suffix",
          os.environ["PATH"] == "/usr/bin:/usr/local/bin:/bin:/steam/runtime/bin:/bin")
    steam_root = pathlib.Path(os.path.expanduser("~/.local/share/Steam"))
    steam_libs = f"{steam_root}/steamrtarm64:{steam_root}/lib/aarch64-linux-gnu"
    os.environ["LD_LIBRARY_PATH"] = steam_libs
    ai.prepare_appimage_path([str(appimage)])
    check("PATH setup leaves the library path", os.environ.get("LD_LIBRARY_PATH") == steam_libs)
    check("Steam's library path dropped for an AppImage",
          ai.drop_steam_library_path_for([str(appimage)]) and "LD_LIBRARY_PATH" not in os.environ)
    os.environ["LD_LIBRARY_PATH"] = f"/opt/mylibs:{steam_libs}"
    ai.drop_steam_library_path_for([str(appimage)])
    check("other library paths kept for an AppImage", os.environ.get("LD_LIBRARY_PATH") == "/opt/mylibs")
    os.environ["LD_LIBRARY_PATH"] = steam_libs
    check("library path unchanged without an AppImage",
          not ai.drop_steam_library_path_for([str(not_appimage)])
          and os.environ.get("LD_LIBRARY_PATH") == steam_libs)
    check("library path the game's settings chose is kept",
          not ai.drop_steam_library_path_for([str(appimage)], chosen=True)
          and os.environ.get("LD_LIBRARY_PATH") == steam_libs)
    os.environ["LD_LIBRARY_PATH"] = f":/opt/mylibs:{steam_libs}"
    ai.drop_steam_library_path()
    check("empty library path entries kept", os.environ.get("LD_LIBRARY_PATH") == ":/opt/mylibs")
    os.environ["LD_LIBRARY_PATH"] = ""
    ai.drop_steam_library_path()
    check("an empty library path stays set", os.environ.get("LD_LIBRARY_PATH") == "")
    os.environ.pop("LD_LIBRARY_PATH")
    ai.drop_steam_library_path()
    check("an unset library path stays unset", "LD_LIBRARY_PATH" not in os.environ)
    os.environ["LD_LIBRARY_PATH"] = f":{steam_libs}"
    ai.drop_steam_library_path()
    check("a lone empty entry still means the working directory",
          os.environ.get("LD_LIBRARY_PATH") == ".")
    os.environ["LD_LIBRARY_PATH"] = steam_libs
    os.environ[ai.APPIMAGE_DIRECT_ENV] = "1"
    check("opt-out leaves Steam's library path",
          not ai.drop_steam_library_path_for([str(appimage)])
          and os.environ.get("LD_LIBRARY_PATH") == steam_libs)
    os.environ.pop(ai.APPIMAGE_DIRECT_ENV)
    ai.drop_steam_library_path_for(["/usr/bin/flatpak", "run", "org.example.App", str(appimage)])
    check("library path unchanged for an AppImage given as an argument",
          os.environ.get("LD_LIBRARY_PATH") == steam_libs)
    other_root = pathlib.Path(WORK) / "other-steam"
    os.environ["STEAM_ROOT"] = str(other_root)
    os.environ["LD_LIBRARY_PATH"] = f"/opt/mylibs:{other_root}/linuxarm64"
    ai.drop_steam_library_path_for([str(appimage)])
    check("Steam's library path dropped from STEAM_ROOT",
          os.environ.get("LD_LIBRARY_PATH") == "/opt/mylibs")
    os.environ.pop("STEAM_ROOT")
finally:
    if saved_path is None:
        os.environ.pop("PATH", None)
    else:
        os.environ["PATH"] = saved_path
    if saved_library_path is None:
        os.environ.pop("LD_LIBRARY_PATH", None)
    else:
        os.environ["LD_LIBRARY_PATH"] = saved_library_path

# --- armada-image-launch before AppRun: Steam's library path dropped ---------
with open(os.path.join(LIBEXEC, "armada-image-launch"), "rb") as f:
    check("armada-image-launch interpreter is PATH-independent", f.readline() == b"#!/usr/bin/python3\n")
steam_root = pathlib.Path(os.path.expanduser("~/.local/share/Steam"))
shown = subprocess.run(
    [os.path.join(LIBEXEC, "armada-image-launch"), "/bin/sh", "-c",
     'printf "%s %s" "${LD_LIBRARY_PATH-unset}" "${ARMADA_APPRUN-unset}"'],
    # a portable HOME hides the user's Steam folder: the first run passes it on
    env={**os.environ, "PYTHONPATH": LIB, "HOME": WORK,
         ai.APPRUN_ENV: os.path.realpath(steam_root),
         "LD_LIBRARY_PATH": f"/opt/mylibs:{steam_root}/linuxarm64"},
    capture_output=True, text=True, timeout=30).stdout
check("before AppRun, Steam's library path and the marker are dropped", shown == "/opt/mylibs unset")

# --- AppImages run from a helper's mount --------------------------------------
check("missing path is not an AppImage", not ai.is_appimage(str(pathlib.Path(WORK) / "missing")))
check("option is not an AppImage", not ai.is_appimage("-f"))
check("AppImage found after a Steam wrapper",
      ai.appimage_arg(["/steam-launch-wrapper", "--", str(appimage), "-f"]) == 2)
check("no AppImage in a plain command", ai.appimage_arg([str(not_appimage)]) is None)
check("AppImage found after Steam's wrapper chain",
      ai.appimage_arg(["steam-launch-wrapper", "--oom-score-adjust", "900", "--", "reaper",
                       "SteamLaunch", "AppId=1", "--", str(appimage)]) == 8)
check("AppImage given to another program is not mounted",
      ai.appimage_arg(["/usr/bin/flatpak", "run", "org.example.App", str(appimage)]) is None
      and ai.appimage_arg(["/usr/bin/env", str(appimage)]) is None)
check("AppImage after a wrapper without its \"--\" is not mounted",
      ai.appimage_arg(["reaper", str(appimage)]) is None)
check("AppImage in the Steam Linux Runtime's container is not mounted",
      ai.appimage_arg(["reaper", "SteamLaunch", "AppId=1", "--", "/steamrt/_v2-entry-point",
                       "--verb=waitforexitandrun", "--", str(appimage)]) is None)
type1_appimage = pathlib.Path(WORK) / "type1.AppImage"
type1_appimage.write_bytes(b"\x7fELF" + b"\0" * 4 + b"AI\x01")
check("type 1 AppImage is still an AppImage", ai.is_appimage(str(type1_appimage)))
check("type 1 AppImage is not mounted", ai.appimage_arg([str(type1_appimage)]) is None)

saved_mount = ai.mount_appimage
saved_env = {key: os.environ.get(key) for key in
             ("APPIMAGE", "APPDIR", "ARGV0", "OWD", ai.APPIMAGE_DIRECT_ENV,
              *(var for _, var in ai.APPIMAGE_PORTABLE_DIRS))}
mount_calls = []
ai.IMAGE_LAUNCH = apprun = os.path.join(LIBEXEC, "armada-image-launch")
try:
    ai.mount_appimage = lambda path: mount_calls.append(path) or "/tmp/.mount_test"
    os.environ.pop(ai.APPIMAGE_DIRECT_ENV, None)
    command = ["/steam-launch-wrapper", "--", str(appimage), "-f"]
    check("AppImage replaced by AppRun in its mount",
          ai.run_appimage_mounted(command)
          == ["/steam-launch-wrapper", "--", apprun, "/tmp/.mount_test/AppRun", "-f"])
    check("armada-image-launch runs right before AppRun, with the user's Steam folder",
          os.environ.pop(ai.APPRUN_ENV, None) == ai.steam_dir())
    ai.IMAGE_LAUNCH = str(pathlib.Path(WORK) / "missing-image-launch")
    check("without armada-image-launch, AppRun runs straight from Steam's command",
          ai.run_appimage_mounted([str(appimage)]) == ["/tmp/.mount_test/AppRun"]
          and ai.APPRUN_ENV not in os.environ)
    ai.IMAGE_LAUNCH = apprun
    check("AppRun gets the runtime's environment",
          os.environ.get("APPIMAGE") == str(appimage)
          and os.environ.get("APPDIR") == "/tmp/.mount_test"
          and os.environ.get("ARGV0") == str(appimage))
    for suffix in (".home", ".config"):
        pathlib.Path(str(appimage) + suffix).mkdir()
    os.environ.pop("XDG_DATA_HOME", None)
    ai.run_appimage_mounted([str(appimage)])
    check("portable folders beside the AppImage are used",
          os.environ.get("HOME") == str(appimage) + ".home"
          and os.environ.get("XDG_CONFIG_HOME") == str(appimage) + ".config"
          and "XDG_DATA_HOME" not in os.environ)
    if os.geteuid() != 0:  # root can write anywhere
        pathlib.Path(str(appimage) + ".config").chmod(0o555)
        os.environ.pop("XDG_CONFIG_HOME", None)
        ai.run_appimage_mounted([str(appimage)])
        check("read-only portable folder not used", "XDG_CONFIG_HOME" not in os.environ)
        pathlib.Path(str(appimage) + ".config").chmod(0o755)
    for suffix in (".home", ".config"):
        pathlib.Path(str(appimage) + suffix).rmdir()
    linked = pathlib.Path(WORK) / "linked.AppImage"
    linked.symlink_to(appimage)
    ai.run_appimage_mounted([str(linked)])
    check("linked AppImage: APPIMAGE is the real file, ARGV0 the link",
          os.environ.get("APPIMAGE") == os.path.realpath(appimage)
          and os.environ.get("ARGV0") == str(linked))
    linked.unlink()
    check("non-AppImage command left alone",
          ai.run_appimage_mounted([str(not_appimage)]) == [str(not_appimage)])
    appimage.chmod(0o640)
    ai.run_appimage_mounted([str(appimage)])
    check("only an AppImage is made executable",
          appimage.stat().st_mode & 0o777 == 0o751 and not os.access(not_appimage, os.X_OK))
    mount_calls.clear()
    os.environ[ai.APPIMAGE_DIRECT_ENV] = "1"
    check("opt-out runs the AppImage directly",
          ai.run_appimage_mounted([str(appimage)]) == [str(appimage)] and not mount_calls)
    os.environ.pop(ai.APPIMAGE_DIRECT_ENV, None)
    ai.mount_appimage = lambda path: None
    check("failed mount runs the AppImage directly",
          ai.run_appimage_mounted([str(appimage)]) == [str(appimage)])
    # ES-DE or Armcade starting an AppImage through armada-image-launch
    ai.mount_appimage = lambda path: "/tmp/.mount_test"
    os.environ.pop(ai.APPRUN_ENV, None)  # left by the mounts above
    ran, saved_execv = [], os.execv
    saved_paths = {key: os.environ.get(key) for key in ("PATH", "LD_LIBRARY_PATH")}

    def recording_execv(path, argv):
        ran.append(argv)
        raise SystemExit(0)

    os.execv = recording_execv
    try:
        ai.run([str(appimage), "-f"])
    except SystemExit:
        pass
    finally:
        os.execv = saved_execv
        for key, value in saved_paths.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
    check("armada-image-launch runs an AppImage from its mount, straight to AppRun",
          ran == [["/tmp/.mount_test/AppRun", "-f"]] and ai.APPRUN_ENV not in os.environ)
    # right before AppRun: nothing is mounted again, an AppImage argument included
    ran.clear()
    mount_calls.clear()
    ai.mount_appimage = lambda path: mount_calls.append(path) or "/tmp/.mount_test"
    os.environ[ai.APPRUN_ENV] = ai.steam_dir()
    os.execv = recording_execv
    try:
        ai.run([str(appimage), str(appimage)])
    except SystemExit:
        pass
    finally:
        os.execv = saved_execv
        for key, value in saved_paths.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
    check("before AppRun, the command runs as given",
          ran == [[str(appimage), str(appimage)]] and not mount_calls)
    # given Steam's wrappers, which set their library path again: the second pass
    # runs right before AppRun
    ran.clear()
    os.environ["LD_LIBRARY_PATH"] = f"{ai.steam_dir()}/steamrtarm64"
    os.execv = recording_execv
    try:
        ai.run(["/steam-launch-wrapper", "--", str(appimage), "-f"])
    except SystemExit:
        pass
    finally:
        os.execv = saved_execv
        for key, value in saved_paths.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
    check("armada-image-launch given Steam's wrappers runs again before AppRun",
          ran == [["/steam-launch-wrapper", "--", apprun, "/tmp/.mount_test/AppRun", "-f"]]
          and os.environ.pop(ai.APPRUN_ENV, None) == ai.steam_dir())
finally:
    ai.mount_appimage = saved_mount
    os.environ.pop(ai.APPRUN_ENV, None)
    for key, value in saved_env.items():
        if value is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = value


def fake_mounter(name, mount_dir, contents=True):
    # stands in for "<AppImage> --appimage-mount": prints its mount, fills it a
    # moment later as some runtimes do, holds it open and keeps it until SIGHUP;
    # contents adds AppRun and a copy of sleep to run from it
    pid_file = pathlib.Path(WORK) / f"{name}.pid"
    fill = f"&& touch '{mount_dir}/AppRun' && cp \"$(command -v sleep)\" '{mount_dir}/sleep'"
    script = pathlib.Path(WORK) / name
    script.write_text(f"""#!/bin/bash
echo $$ > '{pid_file}'
trap "rm -rf '{mount_dir}'; exit 0" HUP
echo '{mount_dir}'
sleep 0.2
mkdir -p '{mount_dir}' {fill if contents else ""}
exec 9< '{mount_dir}'  # runtimes hold their mount point open
while :; do sleep 0.1; done
""")
    script.chmod(0o755)
    return str(script), pid_file


def wait_for(condition, seconds=10):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.1)
    return False


def ignored_signals(pid_file):
    try:
        with open(f"/proc/{pid_file.read_text().strip()}/status") as status:
            return next((int(line.split()[1], 16) for line in status
                         if line.startswith("SigIgn:")), 0)
    except (OSError, ValueError):
        return 0


def launch_as_game(mounter, while_running=None):
    # mount from a child that stands in for the game and exits soon after:
    # (mount point, what while_running(point) gave while the game ran)
    result = pathlib.Path(WORK) / "game-result.json"
    result.unlink(missing_ok=True)  # only this launch's result counts
    pid = os.fork()
    if pid == 0:
        status = 1
        try:
            point = ai.mount_appimage(mounter) or ""
            result.write_text(json.dumps([point, while_running(point) if while_running else None]))
            time.sleep(0.5)
            status = 0
        finally:
            os._exit(status)
    _, status = os.waitpid(pid, 0)
    if not os.WIFEXITED(status) or os.WEXITSTATUS(status) != 0:
        raise SystemExit(f"FAIL: the game stand-in failed (status {status})")
    return json.loads(result.read_text())


# The last SIGKILL goes to the runtime's group before the runtime is reaped, so its
# number can't belong to another group by then.
unreaped_at_kill, saved_killpg = [], os.killpg
true = shutil.which("true")
quick = subprocess.Popen([true], start_new_session=True)


def recording_killpg(group, sig):
    if sig == signal.SIGKILL:
        try:  # only looks: an exited child still waiting to be reaped
            unreaped_at_kill.append(bool(os.waitid(
                os.P_PID, quick.pid, os.WEXITED | os.WNOHANG | os.WNOWAIT)))
        except ChildProcessError:
            unreaped_at_kill.append(False)
    return saved_killpg(group, sig)


os.killpg = recording_killpg
try:
    ai.unmount_appimage(quick, "")
finally:
    os.killpg = saved_killpg
check("final SIGKILL reaches the runtime's group before it is reaped",
      unreaped_at_kill == [True] and quick.returncode is not None)

# A missing or stalled unmount program moves on to the next and can't stop the cleanup.
tools = pathlib.Path(WORK) / "unmount-tools"
tools.mkdir()
unmounted = tools / "unmounted"
(tools / "stalls").write_text(f"#!/bin/sh\nexec {shutil.which('sleep')} 60\n")
(tools / "fusermount3").write_text(f"#!/bin/sh\necho \"$@\" >> '{unmounted}'\n")
for tool in ("stalls", "fusermount3"):
    (tools / tool).chmod(0o755)
saved_env = {key: os.environ.get(key) for key in ("PATH", "FUSERMOUNT_PROG")}
saved_timeout, saved_ismount = ai.APPIMAGE_UNMOUNT_TIMEOUT, os.path.ismount
os.environ["PATH"] = str(tools)
try:
    os.environ["FUSERMOUNT_PROG"] = "/missing/fusermount"
    ai.run_fusermount("/tmp/.mount_test")
    check("missing unmount program falls back to fusermount3",
          unmounted.read_text() == "-uz /tmp/.mount_test\n")
    unmounted.unlink()
    os.environ["FUSERMOUNT_PROG"] = str(tools / "stalls")
    ai.APPIMAGE_UNMOUNT_TIMEOUT = 1
    started = time.monotonic()
    ai.run_fusermount("/tmp/.mount_test")
    check("stalled unmount program gives up in time and falls back",
          time.monotonic() - started < 5 and unmounted.read_text() == "-uz /tmp/.mount_test\n")
    # the whole cleanup still reaches its SIGKILL and reaps the runtime
    os.environ["FUSERMOUNT_PROG"] = "/missing/fusermount"
    os.environ["PATH"] = str(pathlib.Path(WORK) / "no-tools")
    os.path.ismount = lambda path: path == "/tmp/.mount_test"
    unreaped_at_kill.clear()
    quick = subprocess.Popen([true], start_new_session=True)
    os.killpg = recording_killpg
    ai.unmount_appimage(quick, "/tmp/.mount_test")
    check("no unmount program still ends in SIGKILL and a reap",
          unreaped_at_kill == [True] and quick.returncode is not None)
finally:
    os.killpg = saved_killpg
    os.path.ismount = saved_ismount
    ai.APPIMAGE_UNMOUNT_TIMEOUT = saved_timeout
    for key, value in saved_env.items():
        if value is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = value

mount_dir = pathlib.Path(WORK) / "fake-mount"
mounter, mounter_pid = fake_mounter("fake-mounter", mount_dir)


def steam_exit_signals(point):
    ignored = ignored_signals(mounter_pid)
    os.killpg(int(mounter_pid.read_text()), signal.SIGTERM)
    time.sleep(0.3)
    return [ignored, os.path.isdir(point)]


point, (sig_ignored, survived) = launch_as_game(mounter, steam_exit_signals)
check("helper reports the mount point", point == str(mount_dir))
check("mount ignores Steam's exit signals",
      all(sig_ignored >> (sig - 1) & 1 for sig in ai.APPIMAGE_EXIT_SIGNALS))
check("mount survives SIGTERM while the game runs", survived)
check("helper unmounts once the game exits", wait_for(lambda: not mount_dir.exists()))

# Steam's wrappers close the fds they inherit: the mount stays while the game runs.
point, kept = launch_as_game(mounter, lambda point: (os.closerange(3, 1024), time.sleep(1),
                                                     os.path.isdir(point))[-1])
check("mount kept while the game runs after closing inherited fds", kept)
check("mount removed after that game exits", wait_for(lambda: not mount_dir.exists()))

def kept_by_leftover(start, kept, removed):
    # start(point) runs a process that outlives the game until it is killed. The
    # helper is a fork of this process, so the wrapper records each look.
    looked = pathlib.Path(WORK) / "in-use-looked"
    looked.write_text("")
    real = ai.appimage_mount_in_use

    def recording(*args):
        in_use = real(*args)
        with looked.open("a") as record:
            record.write(f"{in_use}\n")
        return in_use

    ai.appimage_mount_in_use = recording
    try:
        _, leftover = launch_as_game(mounter, start)
    finally:
        ai.appimage_mount_in_use = real
    # two looks: the helper kept the mount through one of its polls
    check(kept, wait_for(lambda: len(looked.read_text().split()) >= 2)
          and all(seen == "True" for seen in looked.read_text().split())
          and mount_dir.exists())
    os.kill(leftover, signal.SIGKILL)
    check(removed, wait_for(lambda: not mount_dir.exists()))


kept_by_leftover(lambda point: subprocess.Popen([os.path.join(point, "sleep"), "60"]).pid,
                 "mount kept while a process the game left runs from it",
                 "mount removed once that process exits")
kept_by_leftover(lambda point: subprocess.Popen(["sleep", "60"], cwd=point).pid,
                 "mount kept while a process the game left works in it",
                 "mount removed once that one exits")

bare_dir = pathlib.Path(WORK) / "bare-mount"
bare, _ = fake_mounter("bare-mounter", bare_dir, contents=False)
point, removed = launch_as_game(bare, lambda point: wait_for(lambda: not bare_dir.exists(), 5))
check("mount without AppRun falls back and unmounts while the game runs",
      point == "" and removed)

silent = pathlib.Path(WORK) / "silent-mounter"
silent.write_text("#!/bin/bash\nexit 0\n")
silent.chmod(0o755)
check("mount that prints nothing falls back", launch_as_game(str(silent))[0] == "")

stalled = pathlib.Path(WORK) / "stalled-mounter"
stalled.write_text("#!/bin/bash\nprintf /tmp/partial\nexec sleep 30\n")
stalled.chmod(0o755)
started = time.monotonic()
check("mount that stalls mid-line falls back in time",
      launch_as_game(str(stalled))[0] == ""
      and time.monotonic() - started < ai.APPIMAGE_MOUNT_TIMEOUT + 5)

if failures:
    print(f"{len(failures)} check(s) failed", file=sys.stderr)
    sys.exit(1)
print("all image-launch checks passed")
PYEOF

echo "PASS: image-launch-test"
