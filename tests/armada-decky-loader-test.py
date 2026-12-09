#!/usr/bin/env python3
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOL = os.path.join(ROOT, "system_files/usr/lib/decky-loader/armada-decky-loader")
AARCH64, X86_64 = 0xB7, 0x3E

STEAMUI = {
    "webpack": ('<script defer="defer" src="/libraries/libraries~00299a408.js"></script>'
                '<script defer="defer" src="/library.js"></script>',
                "(()=>{self.webpackChunksteamui=self.webpackChunksteamui||[]})()"),
    "vite": ('<script type="module" src="/library.js?contenthash=BB-VKQKg"></script>',
             "const __vite__mapDeps=(i,m=__vite__mapDeps)=>i;import './chunk~5ad53110ba.js';"),
    "mixed": ('<script type="module" src="/library.js"></script>', "self.webpackChunksteamui=[]"),
    "none": None,
}

failures = []


def loader_binary(label, machine=AARCH64):
    """Only the ELF e_machine byte at offset 18 is read; the label tells copies apart."""
    return bytes(18) + bytes([machine]) + label.encode()


class Env:
    def __init__(self):
        self.dir = tempfile.mkdtemp()
        self.homebrew = os.path.join(self.dir, "homebrew")
        self.services = os.path.join(self.homebrew, "services")
        self.steamui = os.path.join(self.dir, "steamui")
        self.bundled = os.path.join(self.dir, "bundled")
        self.bin = os.path.join(self.dir, "bin")
        os.makedirs(self.services)
        os.makedirs(self.bin)
        for name in ("chcon", "systemctl"):
            path = os.path.join(self.bin, name)
            with open(path, "w") as f:
                f.write(f'#!/bin/sh\necho "{name} $*" >> "{self.dir}/calls"\n')
            os.chmod(path, 0o755)
        self.bundle("webpack", "v3.3.1")
        self.bundle("vite", "v4.0.0-pre2")

    def write(self, directory, binary, version):
        os.makedirs(directory, exist_ok=True)
        with open(os.path.join(directory, "PluginLoader"), "wb") as f:
            f.write(binary)
        path = os.path.join(directory, ".loader.version")
        if version is None:
            if os.path.exists(path):
                os.remove(path)
        else:
            with open(path, "w") as f:
                f.write(version + "\n")

    def bundle(self, ui, tag):
        self.write(os.path.join(self.bundled, ui), loader_binary("bundled " + ui), tag)

    def install(self, version, machine=AARCH64):
        self.write(self.services, loader_binary("installed", machine), version)

    def steam(self, kind):
        shutil.rmtree(self.steamui, ignore_errors=True)
        if STEAMUI[kind] is None:
            return
        os.makedirs(self.steamui)
        index, library = STEAMUI[kind]
        with open(os.path.join(self.steamui, "index.html"), "w") as f:
            f.write(f"<html><head>{index}</head></html>")
        with open(os.path.join(self.steamui, "library.js"), "w") as f:
            f.write(library)

    def run(self, *command):
        env = dict(os.environ,
                   ARMADA_DECKY_HOMEBREW=self.homebrew,
                   ARMADA_DECKY_STEAMUI=self.steamui,
                   ARMADA_DECKY_BUNDLED=self.bundled,
                   ARMADA_DECKY_SETTLE_INTERVAL="0.01",
                   PATH=f"{self.bin}:{os.environ['PATH']}")
        return subprocess.run([sys.executable, "-I", TOOL, *command], env=env,
                              capture_output=True, text=True)

    def installed(self):
        path = os.path.join(self.services, "PluginLoader")
        if not os.path.exists(path):
            return None
        data = open(path, "rb").read()
        for ui in ("webpack", "vite"):
            if data == loader_binary("bundled " + ui):
                return ui
        return "own"

    def version(self):
        try:
            return open(os.path.join(self.services, ".loader.version")).read().strip()
        except OSError:
            return None

    def settings(self):
        try:
            return json.load(open(os.path.join(self.homebrew, "settings", "loader.json")))
        except OSError:
            return {}

    def calls(self):
        path = os.path.join(self.dir, "calls")
        return open(path).read() if os.path.exists(path) else ""

    def close(self):
        shutil.rmtree(self.dir)


def case(name, steam, installed, expected, branch="unchanged", machine=AARCH64, settings=None, bundled=None):
    env = Env()
    try:
        env.steam(steam)
        if bundled:
            env.bundle(*bundled)
        if installed is not False:
            env.install(installed, machine)
        if settings is not None:
            os.makedirs(os.path.join(env.homebrew, "settings"))
            with open(os.path.join(env.homebrew, "settings", "loader.json"), "w") as f:
                json.dump(settings, f)
        before = env.settings().get("branch")
        result = env.run("apply")
        problems = []
        if result.returncode != 0:
            problems.append(f"exit {result.returncode}")
        if env.installed() != expected:
            problems.append(f"loader {env.installed()}, expected {expected}")
        want_branch = before if branch == "unchanged" else branch
        if env.settings().get("branch") != want_branch:
            problems.append(f"branch {env.settings().get('branch')}, expected {want_branch}")
        if settings and any(env.settings().get(k) != v for k, v in settings.items() if k != "branch"):
            problems.append(f"settings lost: {env.settings()}")
        if expected in ("webpack", "vite"):
            want = open(os.path.join(env.bundled, expected, ".loader.version")).read().strip()
            if env.version() != want:
                problems.append(f".loader.version {env.version()}, expected {want}")
        if problems:
            failures.append(f"{name}: {'; '.join(problems)}\n{result.stderr}")
    finally:
        env.close()


case("fresh install, no Steam UI yet", "none", False, "webpack", branch=0)
case("fresh install, Vite UI", "vite", False, "vite", branch=1)
case("fresh install, webpack UI", "webpack", False, "webpack", branch=0)
case("3.x on webpack UI kept", "webpack", "v3.3.1", "own")
case("4.x on Vite UI kept", "vite", "v4.0.0-pre2", "own")
case("4.x on webpack UI swapped", "webpack", "v4.0.0-pre2", "webpack", branch=0)
case("3.x on Vite UI swapped", "vite", "v3.3.1", "vite", branch=1)
case("missing version swapped", "webpack", None, "webpack", branch=0)
case("unparseable version swapped", "webpack", "dev", "webpack", branch=0)
case("x86 loader replaced", "webpack", "v3.3.1", "webpack", branch=0, machine=X86_64)
case("x86 loader replaced with no Steam UI", "none", "v4.0.0-pre2", "vite", branch=1, machine=X86_64)
case("mixed Steam UI signals keep 4.x", "mixed", "v4.0.0-pre2", "own")
case("no Steam UI keeps installed", "none", "v4.0.0-pre2", "own")
case("newer bundled build for same UI installed", "webpack", "v3.3.0", "webpack", branch=0)
case("newer installed build for same UI kept", "webpack", "v3.4.0", "own")
case("newer installed 4.x kept", "vite", "v4.1.0", "own")
case("older prerelease replaced", "vite", "v4.0.0-pre1", "vite", branch=1)
case("final release kept over bundled prerelease", "vite", "v4.0.0", "own")
case("final release replaces older prerelease", "vite", "v4.0.0-pre2", "vite", branch=0, bundled=("vite", "v4.0.0"))
case("settings keep other keys", "webpack", "v4.0.0-pre2", "webpack", branch=0,
     settings={"branch": 1, "pluginOrder": ["Armada Control"], "store": 0})
case("user channel kept when nothing changes", "webpack", "v3.3.1", "own", settings={"branch": 1})


def commands():
    for bad in ((), ("status",), ("apply", "extra")):
        env = Env()
        try:
            if env.run(*bad).returncode != 2:
                failures.append(f"accepted {bad}")
        finally:
            env.close()

    env = Env()
    try:
        env.steam("vite")
        env.install("v3.3.1")
        env.run("check")
        if "systemctl --no-block try-restart plugin_loader.service" not in env.calls() or env.installed() != "own":
            failures.append(f"check on mismatch: calls {env.calls()!r}, loader {env.installed()}")
        os.remove(os.path.join(env.dir, "calls"))
        env.steam("webpack")
        env.run("check")
        if "systemctl" in env.calls():
            failures.append("check restarted plugin_loader with a matching loader")
    finally:
        env.close()

    env = Env()
    try:
        env.steam("vite")
        env.install("v3.3.1")
        shutil.rmtree(os.path.join(env.bundled, "vite"))
        result = env.run("apply")
        if result.returncode or env.installed() != "own":
            failures.append(f"apply without a bundled build: exit {result.returncode}, loader {env.installed()}")
    finally:
        env.close()


commands()

if failures:
    print("\n".join(f"FAIL: {f}" for f in failures), file=sys.stderr)
    sys.exit(1)
print("armada-decky-loader tests passed")
