"""Prerequisites game fixes install into the prefix, such as the WebView2 runtime.
Fixes only name PREREQS entries, so fix data never names code to run; nothing here
may stop the game, so every step has a deadline and a failure only logs."""

import fcntl
import glob
import hashlib
import os
import struct
import subprocess
import time

PREREQS = {
    "webview2": {
        "kind": "installer",
        "title": "Microsoft Edge WebView2 Runtime 158.0.4370.61",
        # The ARM64 runtime: x64 games use it too, and its browser runs without emulation.
        "url": "https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/"
               "e4520f90-90ec-4ba5-b0a9-aa2505e1053a/MicrosoftEdgeWebView2RuntimeInstallerARM64.exe",
        "size": 283170568,
        "sha256": "631ed85e0ef396812afb4e3f02bf9513ae50b483c1584a2c7ace0cd4230799ff",
        "args": ["/silent", "/install"],
        # Under drive_c: any runtime counts, whoever installed it.
        "present": "Program Files (x86)/Microsoft/EdgeWebView/Application/*/msedgewebview2.exe",
        # What it installs takes about 4 times the download.
        "space": 1200 << 20,
    },
    "gameinput": {
        "kind": "file",
        "title": "Microsoft GameInput redistributable 4.1.324",
        "url": "https://api.nuget.org/v3-flatcontainer/microsoft.gameinput/4.1.324/microsoft.gameinput.4.1.324.nupkg",
        "size": 6248682,
        "sha256": "0fc7c39e80b89610cb302b4891dad2864e0eacca8c20fe4ad4062d12735b8316",
        # Paths under drive_c. The ARM64X build: x64 games load it without emulating it.
        "files": {
            "windows/system32/GameInputRedist.dll": {
                "member": "native/bin/arm64/GameInputRedist.dll",
                "size": 2704552,
                "sha256": "73b31313b4ef962ca9f35cda5640ab7b7034475bfd0e190b0bae0f0489b7f1c7",
            },
        },
        "space": 8 << 20,
    },
}
READ_TIMEOUT = 30
DOWNLOAD_DEADLINE = 15 * 60
# Generous: a slow one killed at the same point on every launch would never finish.
INSTALL_DEADLINE = 10 * 60
SETTLE_DEADLINE = 60
LOCK_DEADLINE = 60
CHUNK = 1 << 16


class Failed(Exception):
    pass


def cache_dir(env):
    base = env.get("XDG_CACHE_HOME") or os.path.join(env.get("HOME") or os.path.expanduser("~"), ".cache")
    return os.path.join(base, "armada-proton", "prereqs")


def _free(path):
    st = os.statvfs(path)
    return st.f_bavail * st.f_frsize


def _hash(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _lock(f, what, clock=time.monotonic, sleep=time.sleep):
    deadline = clock() + LOCK_DEADLINE
    while True:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            if clock() > deadline:
                raise Failed("another launch is still using " + what) from None
            sleep(1)


def fetch(name, env, opener=None, clock=time.monotonic):
    entry = PREREQS[name]
    folder = cache_dir(env)
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, entry["sha256"] + (".exe" if entry["kind"] == "installer" else ".zip"))
    part = path + ".part"
    with open(os.path.join(folder, ".lock"), "w") as lock:
        _lock(lock, "the download cache", clock=clock)
        if os.path.isfile(path):
            if os.path.getsize(path) == entry["size"] and _hash(path) == entry["sha256"]:
                return path
            os.unlink(path)
        have = os.path.getsize(part) if os.path.isfile(part) else 0
        if have > entry["size"]:
            os.unlink(part)
            have = 0
        if have < entry["size"]:
            _download(entry, part, have, opener, clock)
        size = os.path.getsize(part)
        if size < entry["size"]:
            raise Failed("the download was cut off; it continues next launch")
        if size != entry["size"] or _hash(part) != entry["sha256"]:
            os.unlink(part)
            raise Failed("the download does not match its checksum")
        os.replace(part, path)
        return path


def _download(entry, part, have, opener, clock):
    import http.client
    import urllib.request
    if _free(os.path.dirname(part)) < entry["size"] - have:
        raise Failed("not enough free space for the download")
    headers = {"User-Agent": "Armada-Proton"}
    if have:
        headers["Range"] = "bytes=%d-" % have
    deadline = clock() + DOWNLOAD_DEADLINE
    try:
        with (opener or urllib.request.urlopen)(urllib.request.Request(entry["url"], headers=headers),
                                                 timeout=READ_TIMEOUT) as response:
            if have and getattr(response, "status", 200) != 206:
                have = 0
            length = response.headers.get("Content-Length")
            if length is not None and have + int(length) != entry["size"]:
                raise Failed("the download has an unexpected size")
            # read1 returns after one receive, so the deadline holds within READ_TIMEOUT.
            read = getattr(response, "read1", response.read)
            with open(part, "ab" if have else "wb") as out:
                size = have
                for block in iter(lambda: read(CHUNK), b""):
                    size += len(block)
                    if size > entry["size"]:
                        raise Failed("the download is larger than expected")
                    out.write(block)
                    if clock() > deadline:
                        raise Failed("the download took too long; it continues next launch")
    except (OSError, ValueError, http.client.HTTPException) as error:
        raise Failed("download failed: %s" % (str(error) or type(error).__name__)) from error


def _target(compatdata, dest):
    parts = dest.split("/")
    if any(p in ("", ".", "..") for p in parts):
        raise ValueError("bad destination: " + dest)
    return os.path.join(compatdata, "pfx", "drive_c", *parts)


def _holds(path, size, sha256):
    return (os.path.isfile(path) and not os.path.islink(path) and os.path.getsize(path) == size
            and _hash(path) == sha256)


def present(entry, compatdata):
    if entry["kind"] == "installer":
        return bool(glob.glob(os.path.join(glob.escape(os.path.join(compatdata, "pfx", "drive_c")), entry["present"])))
    return all(_holds(_target(compatdata, dest), spec["size"], spec["sha256"])
               for dest, spec in entry["files"].items())


def _place(archive, entry, compatdata):
    """A different file at the same path is replaced."""
    import zipfile
    with zipfile.ZipFile(archive) as z:
        for dest, spec in entry["files"].items():
            target = _target(compatdata, dest)
            if _holds(target, spec["size"], spec["sha256"]):
                continue
            os.makedirs(os.path.dirname(target), exist_ok=True)
            tmp = target + ".armada-tmp"
            try:
                digest, size = hashlib.sha256(), 0
                with z.open(spec["member"]) as src, open(tmp, "wb") as out:
                    for block in iter(lambda: src.read(CHUNK), b""):
                        size += len(block)
                        if size > spec["size"]:
                            break
                        digest.update(block)
                        out.write(block)
                if size != spec["size"] or digest.hexdigest() != spec["sha256"]:
                    raise Failed(dest + " does not match its checksum")
                os.replace(tmp, target)
            finally:
                if os.path.lexists(tmp):
                    os.unlink(tmp)


def _settle(run, wineserver, env, log_file):
    """So the game does not wait on what the installer left running."""
    try:
        run([wineserver, "-w"], env=env, stdout=log_file, stderr=log_file, timeout=SETTLE_DEADLINE)
    except subprocess.TimeoutExpired:
        try:
            run([wineserver, "-k"], env=env, stdout=log_file, stderr=log_file, timeout=SETTLE_DEADLINE)
        except (subprocess.TimeoutExpired, OSError):
            pass
    except OSError:
        pass


def _install(entry, path, compatdata, env, wine, wineserver, log_file, run):
    if entry["kind"] == "file":
        _place(path, entry, compatdata)
        return "installed"
    try:
        rc = run([wine, path] + entry["args"], env=env, stdout=log_file, stderr=log_file,
                 timeout=INSTALL_DEADLINE).returncode
    except subprocess.TimeoutExpired:
        rc = None
    _settle(run, wineserver, env, log_file)
    if rc is None:
        raise Failed("the installer took too long")
    if rc != 0:
        raise Failed("the installer failed with %d" % rc)
    if not present(entry, compatdata):
        raise Failed("the installer finished, but the prerequisite is not there")
    return "installed"


def install(names, compatdata, env, wine, wineserver, log_file=None, fetch=fetch, run=subprocess.run):
    names = list(dict.fromkeys(names))
    results = []
    try:
        lock = open(os.path.join(compatdata, "armada-prereqs.lock"), "w")
    except OSError as error:
        return [(name, "not installed: %s" % error) for name in names]
    with lock:
        try:
            _lock(lock, "the prefix")
        except Failed as error:
            return [(name, "not installed: %s" % error) for name in names]
        for name in names:
            entry = PREREQS[name]
            try:
                if present(entry, compatdata):
                    results.append((name, "already installed"))
                    continue
                if _free(compatdata) < entry["space"]:
                    raise Failed("not enough free space for the prefix")
                path = fetch(name, env)
                results.append((name, _install(entry, path, compatdata, env, wine, wineserver, log_file, run)))
            except Exception as error:  # noqa: BLE001 - logged, and the game starts anyway
                results.append((name, "not installed: " + (str(error) or type(error).__name__)))
    return results


def hides_gameinput(path):
    """Why Microsoft's GameInput loader would pick this GameInput.dll (Wine's) over the
    redistributable, or None. The loader takes the redistributable only when
    GameInput.dll has neither GameInputInitialize nor a version."""
    with open(path, "rb") as f:
        data = f.read()
    if b"GameInputInitialize\0" in data:
        return "it has GameInputInitialize"
    if struct.pack("<I", 0xFEEF04BD) in data:
        return "it has a version resource"
    return None


if __name__ == "__main__":
    import sys
    if len(sys.argv) != 3 or sys.argv[1] != "--check-wine-gameinput":
        sys.exit("usage: prereqs.py --check-wine-gameinput GAMEINPUT_DLL")
    why = hides_gameinput(sys.argv[2])
    if why:
        sys.exit("Wine's GameInput.dll would hide the gameinput prerequisite: " + why)
