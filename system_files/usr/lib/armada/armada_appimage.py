import os
import select
import shutil
import signal
import stat
import subprocess
import sys
import time


SYSTEM_EXEC_PATHS = ("/usr/bin", "/usr/local/bin", "/bin")
# Steam's "Exit game" signals every process of the game, an AppImage's FUSE
# server too, which can unmount while the app is still exiting (SIGBUS). So an
# AppImage is mounted by a helper that ignores those signals, and runs from there.
# ARMADA_APPIMAGE_DIRECT=1 runs it directly, Steam's library path left as set
APPIMAGE_DIRECT_ENV = "ARMADA_APPIMAGE_DIRECT"
# runs a command's AppImage this way: for programs that start one themselves
# (ES-DE, Armcade), and between Steam's wrappers and AppRun
IMAGE_LAUNCH = "/usr/libexec/armada/armada-image-launch"
# for that run before AppRun: the user's Steam folder, which a portable HOME hides
APPRUN_ENV = "ARMADA_APPRUN"
# Steam's wrappers in front of the game's command, each running what follows its "--";
# not the Steam Linux Runtime's container, which the AppImage should start inside
STEAM_WRAPPERS = frozenset(("steam-launch-wrapper", "reaper", "pw-audio-namespace"))
APPIMAGE_EXIT_SIGNALS = (signal.SIGINT, signal.SIGTERM)
APPIMAGE_MOUNT_TIMEOUT = 10
APPIMAGE_UNMOUNT_TIMEOUT = 5
APPIMAGE_IN_USE_POLL = 1
# folders beside an AppImage that its runtime uses in place of the user's
APPIMAGE_PORTABLE_DIRS = ((".home", "HOME"), (".config", "XDG_CONFIG_HOME"),
                          (".share", "XDG_DATA_HOME"), (".cache", "XDG_CACHE_HOME"))


def name():
    # the command that runs this, for messages
    return os.path.basename(sys.argv[0]) or "armada-image-launch"


def read_line(file, timeout):
    # the first line written before the timeout, stripped, or ""; a writer that
    # stalls mid-line can't hold this up past it
    data = b""
    deadline = time.monotonic() + timeout
    while b"\n" not in data:
        left = deadline - time.monotonic()
        if left <= 0 or not select.select([file], [], [], left)[0]:
            return ""
        chunk = os.read(file.fileno(), 4096)
        if not chunk:
            break
        data += chunk
    return data.split(b"\n", 1)[0].decode(errors="replace").strip()


def appimage_type(command):
    # 1 or 2 for an AppImage, by the magic in its ELF header; None for anything else
    try:
        fd = os.open(command, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError:
        return None
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return None
        header = os.read(fd, 11)
    except OSError:
        return None
    finally:
        os.close(fd)

    if (
        len(header) == 11
        and header[:4] == b"\x7fELF"
        and header[8:10] == b"AI"
        and header[10] in (1, 2)
    ):
        return header[10]
    return None


def is_appimage(command):
    return appimage_type(command) is not None


def prepare_appimage_path(args):
    if not any(is_appimage(arg) for arg in args):
        return

    paths = [*SYSTEM_EXEC_PATHS]

    if existing := os.environ.get("PATH"):
        paths.append(existing)

    os.environ["PATH"] = os.pathsep.join(paths)


def drop_steam_library_path_for(args, chosen=False):
    # drops Steam's folders from the library path when the command runs an AppImage,
    # unless it runs directly or the game's settings chose the library path; whether
    # it did, so AppRun gets the same after Steam's wrappers
    index = command_arg(args)
    if index is None or not is_appimage(args[index]) or direct() or chosen:
        return False
    drop_steam_library_path()
    return True


def direct():
    return os.environ.get(APPIMAGE_DIRECT_ENV) == "1"


def steam_dir():
    # where launch-steam starts Steam from
    root = os.environ.get("STEAM_ROOT") or os.path.expanduser("~/.local/share/Steam")
    return os.path.realpath(root)


def drop_steam_library_path(steam=None):
    # Steam's runtime libraries aren't for native apps and can shadow the system's;
    # every other entry stays, empty ones (the working directory) too
    value = os.environ.get("LD_LIBRARY_PATH")
    if value is None:
        return
    prefix = (steam or steam_dir()) + "/"
    entries = value.split(os.pathsep)
    kept = [path for path in entries if not (path and os.path.realpath(path).startswith(prefix))]
    if kept == entries:
        return
    if kept:
        # a lone empty entry would read as no path at all
        os.environ["LD_LIBRARY_PATH"] = os.pathsep.join(kept) or os.curdir
    else:
        os.environ.pop("LD_LIBRARY_PATH", None)


def command_arg(args):
    # index of the program the command runs: the first argument, or the first after
    # Steam's wrappers; arguments it is given are left alone
    index = 0
    while index < len(args) and os.path.basename(args[index]) in STEAM_WRAPPERS:
        try:
            index = args.index("--", index) + 1
        except ValueError:
            return None
    return index if index < len(args) else None


def appimage_arg(args):
    # index of the command's program when it's a type 2 AppImage; type 1 runtimes
    # have no --appimage-mount
    index = command_arg(args)
    return index if index is not None and appimage_type(args[index]) == 2 else None


def make_appimage_executable(args):
    # browsers save downloads without the execute permission
    index = command_arg(args)
    if index is not None and is_appimage(args[index]) and not os.access(args[index], os.X_OK):
        os.chmod(args[index], os.stat(args[index]).st_mode | 0o111)


def run_appimage_mounted(args, before_apprun=True):
    # the command with its AppImage swapped for AppRun in a mount the helper keeps
    # until nothing uses it; unchanged when there's none or the mount fails
    make_appimage_executable(args)
    index = appimage_arg(args)
    if index is None or direct():
        return args
    appimage = os.path.realpath(args[index])
    cwd = os.getcwd()
    point = mount_appimage(appimage)
    if point is None:
        print(f"{name()}: AppImage mount failed, running it directly", file=sys.stderr)
        return args
    steam = steam_dir()  # before a portable HOME replaces the user's
    # what the AppImage runtime sets for AppRun
    os.environ.update(APPIMAGE=appimage, APPDIR=point, ARGV0=args[index], OWD=cwd)
    for suffix, var in APPIMAGE_PORTABLE_DIRS:
        portable = appimage + suffix
        if os.path.isdir(portable) and os.access(portable, os.W_OK):
            os.environ[var] = portable
    run = []
    if before_apprun and os.access(IMAGE_LAUNCH, os.X_OK):
        # Steam's wrappers set their library path again after armada-game-launch,
        # so armada-image-launch drops it once more right before AppRun
        os.environ[APPRUN_ENV] = steam
        run = [IMAGE_LAUNCH]
    return [*args[:index], *run, os.path.join(point, "AppRun"), *args[index + 1:]]


def mount_appimage(appimage):
    # the mount point, from a helper that ignores Steam's exit signals, or None. The
    # helper is a grandchild, so the game never sees it as a child; it watches this
    # pid, which is the game's after exec. Steam's wrappers close inherited fds, so
    # the cancel pipe only says whether to give up.
    game = os.getpid()
    report_r, report_w = os.pipe()
    cancel_r, cancel_w = os.pipe()  # EOF at exec: the launch went ahead
    child = os.fork()
    if child == 0:
        try:
            os.close(report_r)
            os.close(cancel_w)
            if os.fork() == 0:
                appimage_mount_helper(appimage, game, report_w, cancel_r)
        finally:
            os._exit(0)
    os.close(report_w)
    os.close(cancel_r)
    try:
        os.waitpid(child, 0)
        with os.fdopen(report_r, "rb") as report:
            point = read_line(report, APPIMAGE_MOUNT_TIMEOUT)
        if point and os.path.isfile(os.path.join(point, "AppRun")):
            return point
        os.write(cancel_w, b"x")
    except OSError:
        pass
    os.close(cancel_w)
    return None


def appimage_mount_helper(appimage, game, report, cancel):
    mount = None
    point = ""
    try:
        # ignored signals carry over into the runtime and its FUSE server, and
        # libfuse only installs its own handlers over the defaults
        for sig in APPIMAGE_EXIT_SIGNALS:
            signal.signal(sig, signal.SIG_IGN)
        game_fd = os.pidfd_open(game)  # stays valid across the game's exec
        mount = subprocess.Popen([appimage, "--appimage-mount"], stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, start_new_session=True)
        deadline = time.monotonic() + APPIMAGE_MOUNT_TIMEOUT - 1
        point = read_line(mount.stdout, APPIMAGE_MOUNT_TIMEOUT - 1)
        if not point:
            return
        # some runtimes print the mount point before the mount is up
        while not os.path.isfile(os.path.join(point, "AppRun")):
            if time.monotonic() > deadline:
                return
            time.sleep(0.05)
        os.write(report, (point + "\n").encode())  # EPIPE: the launcher gave up
        os.close(report)
        watching = [game_fd, cancel]
        while game_fd not in select.select(watching, [], [])[0]:
            if os.read(cancel, 1):
                return
            watching = [game_fd]
        # a process the game left may still use the mount; it stays in Steam's view
        # of the game too, so waiting for it holds up nothing more
        while appimage_mount_in_use(point, appimage, mount.pid):
            time.sleep(APPIMAGE_IN_USE_POLL)
    except Exception as exc:
        print(f"{name()}: AppImage mount helper: {exc}", file=sys.stderr)
    finally:
        if mount is not None:
            unmount_appimage(mount, point)
        os._exit(0)


def appimage_mount_in_use(point, appimage, group):
    # whether a process still runs from the mount, works in it, has a file from it
    # open or mapped (the game's own helpers may outlive it). The runtime serving
    # the mount holds it open: its process group, and the AppImage run elsewhere.
    point = point.rstrip("/")
    prefix = point + "/"
    me = os.getpid()
    for entry in os.scandir("/proc"):
        if not entry.name.isdigit() or int(entry.name) == me:
            continue
        proc = f"/proc/{entry.name}"
        try:
            if (os.getpgid(int(entry.name)) == group
                    or os.readlink(f"{proc}/exe") == appimage):
                continue
        except OSError:
            pass
        links = [f"{proc}/exe", f"{proc}/cwd"]
        try:
            links += [f"{proc}/fd/{fd}" for fd in os.listdir(f"{proc}/fd")]
        except OSError:
            pass
        for link in links:
            try:
                target = os.readlink(link)
            except OSError:
                continue
            if target == point or target.startswith(prefix):
                return True
        try:
            with open(f"{proc}/maps", "rb") as maps:
                if prefix.encode() in maps.read():
                    return True
        except OSError:
            continue
    return False


def wait_unreaped(pid, timeout):
    # waits for a child to exit without reaping it, so its pid and process group
    # can't go to another process yet; whether it exited
    deadline = time.monotonic() + timeout
    while True:
        try:
            if os.waitid(os.P_PID, pid, os.WEXITED | os.WNOHANG | os.WNOWAIT):
                return True
        except ChildProcessError:
            return True
        if time.monotonic() > deadline:
            return False
        time.sleep(0.05)


def run_fusermount(point):
    # lazily unmounts with the first unmount program that runs; one that's missing or
    # stalls moves on to the next, and can't hold up the rest of the cleanup
    for program in (os.environ.get("FUSERMOUNT_PROG"), "fusermount3", "fusermount"):
        path = program and shutil.which(program)
        if not path:
            continue
        try:
            subprocess.run([path, "-uz", point], stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           check=False, timeout=APPIMAGE_UNMOUNT_TIMEOUT)
            return
        except (OSError, subprocess.TimeoutExpired):
            continue


def unmount_appimage(mount, point):
    # SIGHUP: the runtime and libfuse unmount on it; SIGKILL whatever is left, while
    # the unreaped runtime still holds its group's number
    try:
        os.killpg(mount.pid, signal.SIGHUP)
    except OSError:
        pass
    wait_unreaped(mount.pid, APPIMAGE_UNMOUNT_TIMEOUT)
    if point and os.path.ismount(point):
        run_fusermount(point)
    try:
        os.killpg(mount.pid, signal.SIGKILL)
    except OSError:
        pass
    try:
        mount.wait(timeout=APPIMAGE_UNMOUNT_TIMEOUT)
    except subprocess.TimeoutExpired:
        pass


def run(args):
    # runs the command with its AppImage mounted; only this part of the launch, the
    # rest applied when Steam started the game
    steam = os.environ.pop(APPRUN_ENV, None)
    if steam is not None:  # right before AppRun, already mounted
        drop_steam_library_path(steam or None)
    else:
        prepare_appimage_path(args)
        filtered = drop_steam_library_path_for(args)
        try:
            # Steam's wrappers before the AppImage set their library path again
            args = run_appimage_mounted(args, before_apprun=filtered and bool(command_arg(args)))
        except Exception as exc:
            print(f"{name()}: AppImage mount skipped: {exc}", file=sys.stderr)
    try:
        os.execv(args[0], args)
    except OSError as exc:
        raise SystemExit(f"{name()}: failed to exec {args[0]}: {exc}")
