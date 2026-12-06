#!/usr/bin/env python3
"""armada-shaderd and its clients (the Steam step, the launch gate, Armada Control) against
fakes of Steam and SCSKiller."""
import json
import os
import pathlib
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
LIB = ROOT / "system_files/usr/lib/armada"
LIBEXEC = ROOT / "system_files/usr/libexec/armada"
WRAPPER = LIBEXEC / "armada-fossilize-wrapper"
COMPILER = LIBEXEC / "armada-fossilize-compile"
DAEMON = LIBEXEC / "armada-shaderd"
REQUEUE = LIBEXEC / "armada-shader-requeue"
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
        self.socket = self.work / "shaderd.sock"
        self.scskiller = self.work / "scskiller"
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
        return self.home / ".local/share/armada/shader-step" / APPID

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

    def ask(self, **message):
        sys.path.insert(0, str(LIB))
        try:
            import armada_shaderd_protocol as protocol
            return protocol.request(message, str(self.socket))
        finally:
            sys.path.remove(str(LIB))

    def launch_command(self):
        runner = script(self.work / "launch", LAUNCH)
        environment = self.environment(STEAM_COMPAT_SHADER_PATH="/games/shadercache/" + APPID)
        for key in ("MESA_SHADER_CACHE_DIR", "STEAM_ROOT"):
            environment.pop(key, None)
        return [str(self.runner(runner)), APPID], environment

    def modules(self):
        sys.path.insert(0, str(LIB))
        self.addCleanup(sys.path.remove, str(LIB))
        import armada_shader_state, armada_steam_library, armada_shader_policy
        return armada_shader_state, armada_steam_library, armada_shader_policy


@unittest.skipUnless(hasattr(os, "memfd_create"), "needs Linux")
class WrapperTest(Fixture):
    def start(self, daemon=True, **extra):
        if daemon:
            self.ensure_daemon()
        shmem = os.memfd_create("block", 0)
        self.addCleanup(os.close, shmem)
        os.ftruncate(shmem, 4096)
        os.pwrite(shmem, struct.pack("<I", 0x19BCDE1D), 0)
        ours, theirs = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        self.addCleanup(ours.close)
        args = [f"{self.cache()}/fozpipelinesv6/a.foz",
                "--shmem-fd", str(shmem), "--control-fd", str(theirs.fileno())]
        environment = self.environment(
            FOSSILIZE_REPLAY_WRAPPER=str(WRAPPER),
            FOSSILIZE_REPLAY_WRAPPER_ORIGINAL_APP=str(self.original),
            **{"ARMADA_FOSSILIZE_COMPILER": str(self.runner(COMPILER)), **extra})
        process = subprocess.Popen(
            ["/bin/sh", str(WRAPPER), *args], env=environment, pass_fds=(shmem, theirs.fileno()),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        theirs.close()
        return process, shmem, ours, args

    def run_wrapper(self, **extra):
        process, shmem, _, args = self.start(**extra)
        output, errors = process.communicate(timeout=30)
        return process.returncode, output, errors, shmem, args

    def word(self, shmem, offset):
        return struct.unpack("<I", os.pread(shmem, 4, offset))[0]

    def assert_original(self, output, shmem, args):
        self.assertEqual(output.split(), ["original", *args])
        self.assertEqual(self.word(shmem, 108), 0)

    def test_toggle_off_runs_steams_replayer(self):
        self.enable(False)
        self.fake("sys.exit(9)")
        code, output, errors, shmem, args = self.run_wrapper()
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)
        self.assertFalse(self.stamp().exists())

    def test_cannot_compile_runs_steams_replayer(self):
        self.fake("print('steam-step cannot: no data'); sys.exit(3)")
        code, output, errors, shmem, args = self.run_wrapper()
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)
        self.assertTrue(self.stamp().exists())

    def test_failure_before_compiling_runs_steams_replayer(self):
        self.fake("sys.exit(134)")
        code, output, errors, shmem, args = self.run_wrapper()
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)
        self.assertFalse(self.stamp().exists())

    def test_low_space_runs_steams_replayer(self):
        self.fake("sys.exit(9)")
        self.start_daemon(ARMADA_SHADER_MIN_FREE=str(1 << 62))
        code, output, errors, shmem, args = self.run_wrapper()
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)

    def test_compile_drives_the_progress_block(self):
        self.fake(
            "assert sys.argv[1:] == ['steam-step', 'steam:%s']\n"
            "assert not any(k.startswith(('LD_', 'FOSSILIZE_')) for k in os.environ)\n"
            "print('steam-step compile', flush=True)\n"
            "print('steam-step progress 40 80', flush=True)\n" % APPID)
        code, output, errors, shmem, _ = self.run_wrapper()
        self.assertEqual(code, 0, errors)
        self.assertEqual(output, "")
        self.assertEqual([self.word(shmem, offset) for offset in (12, 84, 108, 112, 116)],
                         [100, 100, 1, 1, 100])
        self.assertTrue(self.stamp().exists())

    def test_planning_steps_move_the_progress_and_the_threads_are_limited(self):
        self.fake(
            "print('steam-step compile', flush=True)\n"
            "print('steam-step stage Indexing', flush=True)\n"
            "print('steam-step stage Materializing', flush=True)\n"
            "print(os.environ['SCSKILLER_THREADS'], file=sys.stderr, flush=True)\n"
            "print('steam-step stage Warming', flush=True)\n"
            "print('steam-step progress 0 80', flush=True)\n"
            "time.sleep(60)\n")
        process, shmem, ours, _ = self.start()
        self.assertTrue(wait_for(lambda: self.word(shmem, 12) == 5, 15))
        ours.send(b"RUNNING_TARGET 4")
        ours.close()
        process.communicate(timeout=30)
        log = (self.home / ".local/share/armada/shader-step/run" / f"{APPID}.log").read_text()
        self.assertIn(str(max(1, (os.cpu_count() or 4) // 2)), log)

    def test_current_completes_without_replaying(self):
        self.fake("print('steam-step current'); sys.exit(2)")
        code, output, errors, shmem, _ = self.run_wrapper()
        self.assertEqual(code, 0, errors)
        self.assertEqual(output, "")
        self.assertEqual(self.word(shmem, 112), 1)

    def test_failure_while_compiling_never_blocks_the_launch(self):
        self.fake("print('steam-step compile', flush=True); time.sleep(0.5); sys.exit(1)")
        code, output, errors, shmem, _ = self.run_wrapper()
        self.assertEqual(code, 0, errors)
        self.assertEqual(output, "")
        self.assertEqual(self.word(shmem, 112), 1)
        self.assertFalse(self.stamp().exists())

    def test_closing_the_control_socket_stops_the_compile(self):
        marker = self.work / "stopped"
        self.fake(
            "def stop(*_):\n"
            f"    open({str(marker)!r}, 'w').close(); sys.exit(1)\n"
            "signal.signal(signal.SIGTERM, stop)\n"
            "print('steam-step compile', flush=True)\n"
            "print('steam-step progress 1 10', flush=True)\n"
            "time.sleep(60)\n")
        process, shmem, ours, _ = self.start()
        self.assertTrue(wait_for(lambda: self.word(shmem, 116) == 100, 15))
        ours.send(b"RUNNING_TARGET 4")
        ours.close()
        process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0)
        self.assertTrue(wait_for(marker.exists, 10))
        self.assertEqual(self.word(shmem, 112), 0)
        self.assertFalse(self.stamp().exists())

    def test_a_crashing_compiler_runs_steams_replayer(self):
        crash = script(self.work / "crash", "import sys\nsys.exit(1)\n")
        code, output, errors, shmem, args = self.run_wrapper(ARMADA_FOSSILIZE_COMPILER=str(crash))
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)

    def test_a_missing_compiler_runs_steams_replayer(self):
        code, output, errors, shmem, args = self.run_wrapper(
            ARMADA_FOSSILIZE_COMPILER=str(self.work / "absent"))
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)

    def test_no_daemon_runs_steams_replayer(self):
        process, shmem, _, args = self.start(daemon=False)
        output, errors = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0, errors)
        self.assert_original(output, shmem, args)

    def test_running_out_of_space_mid_compile_does_not_replay(self):
        self.fake("print('steam-step compile', flush=True); time.sleep(60)")
        self.start_daemon(ARMADA_SHADER_ABORT_FREE=str(1 << 62))
        code, output, errors, shmem, _ = self.run_wrapper()
        self.assertEqual(code, 0, errors)
        self.assertEqual(output, "")
        self.assertEqual(self.word(shmem, 112), 0)
        self.assertFalse(self.stamp().exists())


@unittest.skipUnless(sys.platform == "linux", "needs Linux")
class LaunchTest(Fixture):
    def launch(self, body):
        self.fake(body)
        self.ensure_daemon()
        command, environment = self.launch_command()
        result = subprocess.run(command, env=environment, capture_output=True, text=True,
                                timeout=60, check=True)
        return result.stdout.split()

    def test_compiles_without_pre_caching_into_the_games_cache(self):
        marker = self.work / "ran"
        output = self.launch(
            "assert os.environ['MESA_SHADER_CACHE_DIR'] == %r\n"
            "assert os.environ['MESA_DISK_CACHE_SINGLE_FILE'] == '1'\n"
            "assert not any(k.startswith('STEAM_COMPAT_') for k in os.environ)\n"
            "open(%r, 'a').write('x')\n"
            "print('steam-step compile', flush=True); time.sleep(0.5)\n"
            % (str(self.cache()), str(marker)))
        self.assertEqual(output, ["launched", str(self.cache())])
        self.assertTrue(self.stamp().exists())
        self.assertFalse(self.attempt().exists())
        self.launch("open(%r, 'a').write('x')\n" % str(marker))
        self.assertEqual(marker.read_text(), "x")

    def test_toggle_off_leaves_the_launch_alone(self):
        self.enable(False)
        self.assertEqual(self.launch("sys.exit(9)"), ["launched"])
        self.assertFalse(self.stamp().exists())

    def test_no_daemon_launches_without_a_compile(self):
        command, environment = self.launch_command()
        result = subprocess.run(command, env=environment, capture_output=True, text=True,
                                timeout=30, check=True)
        self.assertEqual(result.stdout.split(), ["launched", str(self.cache())])

    def test_a_failing_compile_is_retried_a_few_times_then_left_alone(self):
        marker = self.work / "ran"
        failing = ("open(%r, 'a').write('x')\n"
                   "print('steam-step compile', flush=True); time.sleep(0.5); sys.exit(1)\n"
                   % str(marker))
        for runs in ("x", "xx", "xxx", "xxx"):
            self.launch(failing)
            self.assertEqual(marker.read_text(), runs)
        self.assertEqual(self.stamp().read_text().split()[1], "failed")

    def test_a_compile_the_machine_did_not_survive_is_skipped_once(self):
        marker = self.work / "ran"
        body = ("open(%r, 'a').write('x')\n"
                "print('steam-step compile', flush=True); time.sleep(0.3)\n" % str(marker))
        self.launch(body + "os.kill(os.getppid(), 9)\ntime.sleep(5)\n")
        self.assertEqual(marker.read_text(), "x")
        self.assertTrue(self.attempt().exists())
        self.start_daemon()
        self.launch(body)
        self.assertEqual(marker.read_text(), "x")
        self.launch(body)
        self.assertEqual(marker.read_text(), "xx")

    def test_a_cache_that_is_gone_is_compiled_again(self):
        marker = self.work / "ran"
        compiling = ("open(%r, 'a').write('x')\n"
                     "cache = os.path.join(os.environ['MESA_SHADER_CACHE_DIR'], 'mesa_shader_cache_sf')\n"
                     "os.makedirs(cache, exist_ok=True)\n"
                     "open(os.path.join(cache, 'entry'), 'w').write('x')\n"
                     "print('steam-step compile', flush=True); time.sleep(0.3)\n" % str(marker))
        self.launch(compiling)
        self.launch(compiling)
        self.assertEqual(marker.read_text(), "x")
        self.assertEqual(self.stamp().read_text().split()[1], "compiled")
        shutil.rmtree(self.cache() / "mesa_shader_cache_sf")
        self.launch(compiling)
        self.assertEqual(marker.read_text(), "xx")

    def test_a_hung_compile_is_stopped_and_counted_as_a_failure(self):
        self.start_daemon(ARMADA_SHADER_STALL="1")
        self.assertIn("launched", self.launch(
            "print('steam-step compile', flush=True)\ntime.sleep(60)\n"))
        self.assertFalse(self.stamp().exists())
        self.assertTrue(self.stamp().with_name(APPID + ".failures").exists())

    def test_running_out_of_space_stops_the_compile_and_launches(self):
        stopped = self.work / "stopped"
        self.start_daemon(ARMADA_SHADER_ABORT_FREE=str(1 << 62))
        output = self.launch(
            "def stop(*_):\n"
            f"    open({str(stopped)!r}, 'w').close(); sys.exit(1)\n"
            "signal.signal(signal.SIGTERM, stop)\n"
            "print('steam-step compile', flush=True)\n"
            "time.sleep(60)\n")
        self.assertIn("launched", output)
        self.assertTrue(wait_for(stopped.exists, 10))
        self.assertFalse(self.stamp().exists())
        self.assertFalse(self.attempt().exists())

    def start_slow_launch(self):
        stopped = self.work / "stopped"
        self.fake(
            "def stop(*_):\n"
            f"    open({str(stopped)!r}, 'w').close(); sys.exit(1)\n"
            "signal.signal(signal.SIGTERM, stop)\n"
            "print('steam-step compile', flush=True)\n"
            "print('steam-step progress 3 10', flush=True)\n"
            "time.sleep(60)\n")
        self.ensure_daemon()
        command, environment = self.launch_command()
        process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, text=True)
        self.addCleanup(process.kill)

        def progressing():
            compiling = (self.ask(op="status") or {}).get("compiling")
            return bool(compiling) and compiling["total"] == 100
        self.assertTrue(wait_for(progressing, 20))
        return process, stopped

    def test_progress_is_published_and_skipping_launches_without_the_compile(self):
        process, stopped = self.start_slow_launch()
        found = self.ask(op="status")["compiling"]
        self.assertEqual((found["appid"], found["done"], found["total"]), (APPID, 33, 100))
        self.assertEqual(self.ask(op="skip", appid=APPID), {"ok": True})
        output, _ = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0)
        self.assertIn("launched", output)
        self.assertTrue(wait_for(stopped.exists, 10))
        self.assertTrue(wait_for(lambda: self.ask(op="status")["compiling"] is None, 10))
        self.assertFalse(self.stamp().exists())
        self.assertTrue(wait_for(lambda: not self.attempt().exists(), 10))

    def test_force_quit_ends_the_launch(self):
        process, stopped = self.start_slow_launch()
        self.assertEqual(self.ask(op="stop", appid=APPID), {"ok": True})
        output, _ = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0)
        self.assertNotIn("launched", output)
        self.assertTrue(wait_for(stopped.exists, 10))
        self.assertFalse(self.stamp().exists())
        self.assertTrue(wait_for(lambda: not self.attempt().exists(), 10))

    def test_stopping_the_launch_stops_the_compile(self):
        process, stopped = self.start_slow_launch()
        process.terminate()
        output, _ = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0)
        self.assertNotIn("launched", output)
        self.assertTrue(wait_for(stopped.exists, 10))
        self.assertFalse(self.stamp().exists())
        self.assertTrue(wait_for(lambda: not self.attempt().exists(), 10))

    def test_only_a_compiling_launch_can_be_skipped_or_stopped(self):
        self.ensure_daemon()
        self.assertEqual(self.ask(op="skip", appid=APPID), {"ok": False})
        self.assertEqual(self.ask(op="stop", appid=APPID), {"ok": False})
        self.assertEqual(self.ask(op="nonsense"), {"error": "unknown op"})

    def test_tools_are_not_games(self):
        _, library, _ = self.modules()
        apps = self.steam / "steamapps"
        for appid, folder in (("4628740", "Proton 11.0 (ARM64)"), ("1628350", "SteamLinuxRuntime_sniper"),
                              ("228980", "Steamworks Shared")):
            (apps / f"appmanifest_{appid}.acf").write_text(f'\t"installdir"\t\t"{folder}"\n')
        (apps / "appmanifest_5.acf").write_text('\t"installdir"\t\t"Game"\n')
        self.assertEqual(library.installed([self.steam]), ["5", APPID])


@unittest.skipUnless(sys.platform == "linux", "needs Linux")
class IdleTest(Fixture):
    def setUp(self):
        super().setUp()
        self.defaults.write_text(json.dumps(
            {"global": {"precompileShaders": False, "backgroundShaders": True}}))

    def idle(self, body):
        self.fake(body)
        self.start_daemon(ARMADA_SHADER_IDLE="0")

    def quiet(self, seconds=2.5):
        time.sleep(seconds)

    def test_compiles_a_stale_game_when_no_game_runs(self):
        marker = self.work / "ran"
        self.idle(
            "assert os.environ['MESA_SHADER_CACHE_DIR'].endswith('/shadercache/%s')\n"
            "open(%r, 'a').write('x')\n"
            "print('steam-step compile', flush=True)\n" % (APPID, str(marker)))
        self.assertTrue(wait_for(self.stamp().exists, 20))
        self.assertEqual(marker.read_text(), "x")
        self.quiet(1)
        self.assertEqual(marker.read_text(), "x")

    def test_does_nothing_while_a_game_runs(self):
        self.process("7", "reaper", "/steam/reaper SteamLaunch AppId=1 --")
        self.idle("sys.exit(9)")
        self.quiet()
        self.assertFalse(self.stamp().exists())

    def test_does_nothing_while_the_game_launch_compiles(self):
        self.process("8", "python3", "/usr/bin/python3 /usr/libexec/armada/armada-game-launch %command%")
        self.idle("sys.exit(9)")
        self.quiet()
        self.assertFalse(self.stamp().exists())

    def test_does_nothing_when_turned_off(self):
        self.defaults.write_text(json.dumps(
            {"global": {"precompileShaders": False, "backgroundShaders": False}}))
        self.idle("sys.exit(9)")
        self.quiet()
        self.assertFalse(self.stamp().exists())

    def test_leaves_games_without_the_precompile_toggle_alone(self):
        self.enable(False)
        self.idle("sys.exit(9)")
        self.quiet()
        self.assertFalse(self.stamp().exists())

    def test_a_failed_compile_is_not_stamped_or_retried(self):
        marker = self.work / "ran"
        self.idle("open(%r, 'a').write('x')\nprint('steam-step compile', flush=True); sys.exit(1)"
                  % str(marker))
        self.assertTrue(wait_for(marker.exists, 20))
        self.quiet()
        self.assertFalse(self.stamp().exists())
        self.assertEqual(marker.read_text(), "x")

    def battery(self, status, capacity):
        supply = self.work / "power/BAT0"
        supply.mkdir(parents=True, exist_ok=True)
        (supply / "type").write_text("Battery\n")
        (supply / "status").write_text(status + "\n")
        (supply / "capacity").write_text(f"{capacity}\n")

    def test_waits_for_charge_on_a_low_battery(self):
        self.battery("Discharging", 20)
        self.idle("print('steam-step current'); sys.exit(2)")
        self.quiet()
        self.assertFalse(self.stamp().exists())

    def test_compiles_on_a_low_battery_that_is_charging(self):
        self.battery("Charging", 20)
        self.idle("print('steam-step current'); sys.exit(2)")
        self.assertTrue(wait_for(self.stamp().exists, 20))

    def test_gives_way_to_a_launch_of_the_same_game(self):
        marker, started = self.work / "ran", self.work / "started"
        self.idle(
            "open(%r, 'a').write('x')\n"
            "print('steam-step compile', flush=True)\n"
            "if len(open(%r).read()) == 1:\n"
            f"    open({str(started)!r}, 'w').close(); time.sleep(60)\n" % (str(marker), str(marker)))
        self.assertTrue(wait_for(started.exists, 20))
        self.assertEqual(self.ask(op="status")["idle"], APPID)
        command, environment = self.launch_command()
        result = subprocess.run(command, env=environment, capture_output=True, text=True, timeout=60)
        self.assertIn("launched", result.stdout)
        self.assertEqual(marker.read_text(), "xx")
        self.assertTrue(self.stamp().exists())


@unittest.skipUnless(sys.platform == "linux", "needs Linux")
class EraseTest(Fixture):
    def setUp(self):
        super().setUp()
        for appid in (APPID, "99"):
            base = self.cache(appid)
            (base / "mesa_shader_cache_sf").mkdir(parents=True)
            (base / "mesa_shader_cache_sf/entry").write_bytes(b"x" * 1000)
            (base / "DXVK_state_cache").mkdir()
            (base / "DXVK_state_cache/a.dxvk-cache").write_bytes(b"x" * 10)
            (base / "fozpipelinesv6").mkdir()
            (base / "fozpipelinesv6/steam_pipeline_cache.foz").write_bytes(b"keep")
            record = self.home / ".local/share/SCSKiller/games" / f"steam_{appid}"
            record.mkdir(parents=True)
            (record / "state.json").write_text("{}")
        self.stamp().parent.mkdir(parents=True, exist_ok=True)
        self.stamp().write_text("old")
        self.stamp().with_name("99").write_text("old")
        self.start_daemon()

    def test_erases_one_game_and_keeps_steams_data(self):
        self.assertEqual(self.ask(op="erase", appid=APPID), {"ok": True, "reason": None, "freed": 1012})
        self.assertFalse((self.cache() / "mesa_shader_cache_sf").exists())
        self.assertFalse((self.cache() / "DXVK_state_cache").exists())
        self.assertTrue((self.cache() / "fozpipelinesv6/steam_pipeline_cache.foz").exists())
        self.assertFalse(self.stamp().exists())
        self.assertFalse((self.home / ".local/share/SCSKiller/games" / f"steam_{APPID}").exists())
        self.assertTrue((self.cache("99") / "mesa_shader_cache_sf").exists())
        self.assertTrue(self.stamp().with_name("99").exists())

    def test_reports_what_erasing_would_free(self):
        self.assertEqual(self.ask(op="size", appid=APPID), {"bytes": 1012})
        self.assertEqual(self.ask(op="size"), {"bytes": 2024})
        self.assertTrue((self.cache() / "mesa_shader_cache_sf").exists())

    def test_erases_every_game(self):
        self.assertEqual(self.ask(op="erase")["freed"], 2024)
        for appid in (APPID, "99"):
            self.assertFalse((self.cache(appid) / "mesa_shader_cache_sf").exists())
            self.assertTrue((self.cache(appid) / "fozpipelinesv6").exists())
        self.assertFalse(self.stamp().with_name("99").exists())

    def test_refuses_while_a_game_runs(self):
        self.process("7", "reaper", "/s/reaper SteamLaunch AppId=1")
        self.assertEqual(self.ask(op="erase", appid=APPID),
                         {"ok": False, "reason": "running", "freed": 0})
        self.assertTrue((self.cache() / "mesa_shader_cache_sf").exists())

    def test_refuses_while_the_game_compiles(self):
        marker = self.work / "started"
        self.fake("print('steam-step compile', flush=True)\n"
                  f"open({str(marker)!r}, 'w').close()\ntime.sleep(60)\n")
        command, environment = self.launch_command()
        process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE, text=True)
        self.addCleanup(process.kill)
        self.assertTrue(wait_for(marker.exists, 20))
        self.assertEqual(self.ask(op="erase", appid=APPID)["reason"], "compiling")
        self.assertTrue((self.cache() / "mesa_shader_cache_sf").exists())


class RecordTest(Fixture):
    def setUp(self):
        super().setUp()
        self.filters = self.home / ".local/share/Steam/fossilize_engine_filters.json"
        self.filters.parent.mkdir(parents=True, exist_ok=True)
        self.filters.write_text("{}")

    def record(self, env, settings=None):
        sys.path.insert(0, str(LIB))
        self.addCleanup(sys.path.remove, str(LIB))
        import armada_shader_launch
        settings = {"precompileShaders": True} if settings is None else settings
        armada_shader_launch.record(settings, APPID, env, str(self.home))
        return env

    def test_records_into_the_games_shader_folder_when_steam_does_not(self):
        shader = self.work / "library2/steamapps/shadercache" / APPID
        env = self.record({"STEAM_COMPAT_SHADER_PATH": str(shader)})
        self.assertEqual(env["ENABLE_VK_LAYER_VALVE_steam_fossilize_1"], "1")
        self.assertEqual(env["STEAM_FOSSILIZE_DUMP_PATH"],
                         str(shader / "fozpipelinesv6/steamapprun_pipeline_cache"))
        self.assertTrue((shader / "fozpipelinesv6").is_dir())

    def test_falls_back_to_the_steam_folder(self):
        env = self.record({})
        self.assertEqual(env["STEAM_FOSSILIZE_DUMP_PATH"],
                         str(self.cache() / "fozpipelinesv6/steamapprun_pipeline_cache"))

    def test_hands_the_layer_steams_engine_filter(self):
        self.assertEqual(self.record({})["FOSSILIZE_APPLICATION_INFO_FILTER_PATH"], str(self.filters))

    def test_does_not_record_without_the_filter(self):
        self.filters.unlink()
        self.assertEqual(self.record({}), {})

    def test_leaves_steams_own_recording_alone(self):
        env = self.record({"STEAM_FOSSILIZE_DUMP_PATH": "/steam/own"})
        self.assertEqual(env, {"STEAM_FOSSILIZE_DUMP_PATH": "/steam/own"})

    def test_does_nothing_when_turned_off(self):
        self.assertEqual(self.record({}, {"precompileShaders": False}), {})
        self.assertFalse((self.cache() / "fozpipelinesv6").exists())

    def test_the_first_recording_makes_the_game_stale_but_more_do_not(self):
        state, _, policy = self.modules()
        settings, libraries = {"precompileShaders": True}, [self.steam]
        before = policy.signature(settings, APPID, libraries, str(self.home))
        bucket = self.cache() / "fozpipelinesv6/steamapprun_pipeline_cache.eb3c3503f5dca012"
        bucket.mkdir(parents=True)
        (bucket / "TOUCH").write_text("")
        self.assertEqual(policy.signature(settings, APPID, libraries, str(self.home)), before)
        recording = bucket / "steamapprun_pipeline_cache.d6210e478515723b.1.foz"
        recording.write_bytes(b"a")
        first = policy.signature(settings, APPID, libraries, str(self.home))
        self.assertNotEqual(first, before)
        recording.write_bytes(b"ab")
        (bucket / "steamapprun_pipeline_cache.d6210e478515723b.2.foz").write_bytes(b"c")
        self.assertEqual(policy.signature(settings, APPID, libraries, str(self.home)), first)


class ThreadsTest(Fixture):
    def test_background_compiles_use_fewer_cores_than_a_launch(self):
        sys.path.insert(0, str(LIB))
        self.addCleanup(sys.path.remove, str(LIB))
        import armada_shader_config as config
        cores = os.cpu_count() or 4
        self.assertEqual(config.compile_threads(False), max(1, cores // 2))
        self.assertEqual(config.compile_threads(True), max(1, cores // 4))


class RequeueTest(Fixture):
    def setUp(self):
        super().setUp()
        shutil.rmtree(self.proc / "1")

    def requeue(self):
        config = self.steam / "config/config.vdf"
        subprocess.run(self.command(REQUEUE, [str(self.steam)]), env=self.environment(), check=True)
        return config.read_text()

    def configure(self, queue="1;", disabled="0"):
        (self.steam / "config/config.vdf").write_text(
            f'"ShaderCacheManager"\n{{\n\t"DisableShaderCache"\t\t"{disabled}"\n'
            f'\t"ProcessingQueue"\t\t"{queue}"\n}}\n')

    def test_queues_an_enabled_game_without_a_stamp(self):
        self.configure()
        self.assertIn(f'"{APPID};1;"', self.requeue())

    def test_leaves_the_queue_alone_when_disabled(self):
        self.configure(disabled="1")
        self.assertIn('"ProcessingQueue"\t\t"1;"', self.requeue())
        self.configure()
        self.enable(False)
        self.assertIn('"ProcessingQueue"\t\t"1;"', self.requeue())

    def test_a_current_stamp_is_not_queued_until_its_inputs_change(self):
        state, _, policy = self.modules()
        settings = {"precompileShaders": True}
        apps = self.steam / "steamapps"
        download = apps / "shadercache" / APPID / "fozpipelinesv6/steam_pipeline_cache.foz"
        prefix = apps / "compatdata" / APPID / "config_info"
        manifest = apps / f"appmanifest_{APPID}.acf"
        other = download.with_name("other.foz")
        other.parent.mkdir(parents=True)
        other.write_text("keeps the requeue from adding an archive")
        for path, content in ((download, "pipelines"), (prefix, "proton-11"),
                              (manifest, '\t"buildid"\t\t"8"\n')):
            state.write_stamp(
                self.home, APPID, policy.signature(settings, APPID, [self.steam], str(self.home)),
                state.CANNOT)
            self.configure()
            self.assertIn('"ProcessingQueue"\t\t"1;"', self.requeue(), path)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
            self.assertIn(f'"{APPID};1;"', self.requeue(), path)

    def archive(self):
        return self.cache() / "fozpipelinesv6/steam_pipeline_cache.foz"

    def test_gives_a_game_without_pipeline_data_an_empty_archive(self):
        self.configure()
        self.requeue()
        self.assertEqual(self.archive().read_bytes(), b"\x81FOSSILIZEDB\x00\x00\x00\x06")

    def test_keeps_steams_own_archive(self):
        self.archive().parent.mkdir(parents=True)
        self.archive().write_bytes(b"valve")
        self.configure()
        self.requeue()
        self.assertEqual(self.archive().read_bytes(), b"valve")
        self.configure(disabled="1")
        self.archive().unlink()
        self.requeue()
        self.assertFalse(self.archive().exists())

    def test_never_edits_while_steam_runs(self):
        self.configure()
        (self.proc / "4").mkdir(parents=True)
        (self.proc / "4/comm").write_text("steam\n")
        self.assertIn('"ProcessingQueue"\t\t"1;"', self.requeue())


if __name__ == "__main__":
    unittest.main()
