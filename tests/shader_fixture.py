"""armada-shaderd tests' fakes of Steam, SCSKiller and /proc, shared by tests/armada-shader*-test.py."""
import json
import os
import pathlib
import signal
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
LIB = ROOT / "system_files/usr/lib/armada"
LIBEXEC = ROOT / "system_files/usr/libexec/armada"
DAEMON = LIBEXEC / "armada-shaderd"
APPID = "814380"

RUNNER = """
import runpy, sys, pathlib
sys.path.insert(0, {lib!r})
import armada_game_tweaks
armada_game_tweaks.DEFAULTS_CONFIG = pathlib.Path({defaults!r})
armada_game_tweaks.OVERRIDES_CONFIG = pathlib.Path({overrides!r})
sys.argv = [{script!r}, *sys.argv[1:]]
runpy.run_path({script!r}, run_name="__main__")
"""

LAUNCH = """
import os, sys
import armada_game_tweaks, armada_shader_launch
armada_shader_launch.precompile(
    armada_game_tweaks.merged_settings(armada_game_tweaks.load(), sys.argv[1]),
    sys.argv[1], os.environ, os.environ["HOME"])
print("launched", os.environ.get("MESA_SHADER_CACHE_DIR", ""))
"""


def script(path, body):
    path.write_text("#!/usr/bin/env python3\n" + body)
    path.chmod(0o755)
    return path


def wait_for(condition, timeout=20):
    deadline = time.monotonic() + timeout
    while not condition():
        if time.monotonic() > deadline:
            return False
        time.sleep(0.05)
    return True


class Fixture(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.work = pathlib.Path(self.temp.name)
        self.home = self.work / "home"
        self.steam = self.home / ".local/share/Steam"
        (self.steam / "steamapps").mkdir(parents=True)
        (self.steam / "config").mkdir()
        (self.steam / "steamapps" / f"appmanifest_{APPID}.acf").write_text('\t"buildid"\t\t"7"\n')
        self.defaults = self.work / "defaults.json"
        self.overrides = self.work / "overrides.json"
        self.defaults.write_text(json.dumps({"global": {"precompileShaders": False}}))
        self.enable(True)
        self.original = script(self.work / "replay", "import sys\nprint('original', *sys.argv[1:])\n")
        self.proc = self.work / "proc"
        self.process("1", "steam", "steam")
        self.process("2", "gamescope-wl", "gamescope -- steam")
        self.socket = self.work / "shaderd.sock"
        self.scskiller = self.work / "scskiller/scskiller"
        self.scskiller.parent.mkdir()
        (self.scskiller.parent / "SCSKiller.Core.dll").write_bytes(b"core")
        self.daemon = None

    def enable(self, value):
        self.overrides.write_text(json.dumps({"games": {APPID: {"precompileShaders": value}}}))

    def process(self, pid, comm, cmdline):
        directory = self.proc / pid
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "comm").write_text(comm + "\n")
        (directory / "cmdline").write_bytes(cmdline.replace(" ", chr(0)).encode() + b"\0")

    def runner(self, target):
        return script(self.work / ("run-" + target.name), RUNNER.format(
            lib=str(LIB), script=str(target),
            defaults=str(self.defaults), overrides=str(self.overrides)))

    def command(self, target, args):
        return [str(self.runner(target)), *args]

    def environment(self, **extra):
        return {**os.environ, "HOME": str(self.home), "ARMADA_LIB": str(LIB),
                "ARMADA_SHADER_MIN_FREE": "0", "ARMADA_POWER_SUPPLY": str(self.work / "power"),
                "ARMADA_SHADERD_SOCKET": str(self.socket), "ARMADA_PROC": str(self.proc),
                "ARMADA_SCSKILLER": str(self.scskiller), **extra}

    def stamp(self):
        return self.home / ".local/share/armada/shaders" / APPID

    def attempt(self):
        return self.stamp().with_name(APPID + ".attempt")

    def cache(self, appid=APPID):
        return self.steam / "steamapps/shadercache" / appid

    def fake(self, body):
        """SCSKiller as a script. The daemon runs whatever is there when it compiles."""
        return script(self.scskiller, "import os, signal, sys, time\n" + body)

    def start_daemon(self, **extra):
        """Starts armada-shaderd; a running one is stopped first."""
        self.stop_daemon()
        try:
            self.socket.unlink()
        except FileNotFoundError:
            pass
        self.daemon = subprocess.Popen(
            [str(self.runner(DAEMON))], env=self.environment(**extra),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.addCleanup(self.stop_daemon)
        self.assertTrue(wait_for(self.socket.exists, 10), "the daemon did not start")
        time.sleep(0.1)

    def stop_daemon(self):
        if self.daemon is not None and self.daemon.poll() is None:
            self.daemon.send_signal(signal.SIGTERM)
            try:
                self.daemon.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                self.daemon.kill()
                self.daemon.communicate()
        self.daemon = None

    def ensure_daemon(self):
        if self.daemon is None or self.daemon.poll() is not None:
            self.start_daemon()

    def protocol(self):
        sys.path.insert(0, str(LIB))
        self.addCleanup(sys.path.remove, str(LIB))
        import armada_shaderd_protocol
        return armada_shaderd_protocol

    def ask(self, **message):
        sys.path.insert(0, str(LIB))
        try:
            import armada_shaderd_protocol as protocol
            return protocol.request(message, str(self.socket))
        finally:
            sys.path.remove(str(LIB))

    def launch_command(self, **extra):
        runner = script(self.work / "launch", LAUNCH)
        environment = self.environment(STEAM_COMPAT_SHADER_PATH=str(self.cache()), **extra)
        for key in ("MESA_SHADER_CACHE_DIR", "STEAM_ROOT"):
            environment.pop(key, None)
        return [str(self.runner(runner)), APPID], environment

    def modules(self):
        sys.path.insert(0, str(LIB))
        self.addCleanup(sys.path.remove, str(LIB))
        import armada_shader_state, armada_steam_library, armada_shader_policy
        return armada_shader_state, armada_steam_library, armada_shader_policy

    def module(self, name):
        sys.path.insert(0, str(LIB))
        self.addCleanup(sys.path.remove, str(LIB))
        return __import__(name)

