#!/usr/bin/env python3
"""The shader step, the requeue and the launch-time compile against fakes of Steam and SCSKiller."""
import json
import os
import pathlib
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
WRAPPER = ROOT / "system_files/usr/libexec/armada/armada-fossilize-wrapper"
COMPILER = ROOT / "system_files/usr/libexec/armada/armada-fossilize-compile"
REQUEUE = ROOT / "system_files/usr/libexec/armada/armada-shader-requeue"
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


def script(path, body):
    path.write_text("#!/usr/bin/env python3\n" + body)
    path.chmod(0o755)
    return path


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

    def enable(self, value):
        self.overrides.write_text(json.dumps({"games": {APPID: {"precompileShaders": value}}}))

    def command(self, target, args):
        runner = RUNNER.format(lib=str(LIB), script=str(target),
                               defaults=str(self.defaults), overrides=str(self.overrides))
        return [sys.executable, "-c", runner, *args]

    def environment(self, **extra):
        return {**os.environ, "HOME": str(self.home), "ARMADA_LIB": str(LIB),
                "ARMADA_SHADER_MIN_FREE": "0", "ARMADA_POWER_SUPPLY": str(self.work / "power"),
                **extra}

    def stamp(self):
        return self.home / ".local/share/armada/shader-step" / APPID

    def run_dir(self):
        return self.stamp().parent / "run"

    def modules(self):
        sys.path.insert(0, str(LIB))
        self.addCleanup(sys.path.remove, str(LIB))
        import armada_shader_state, armada_steam_library, armada_shader_policy
        return armada_shader_state, armada_steam_library, armada_shader_policy


@unittest.skipUnless(hasattr(os, "memfd_create"), "needs Linux")
class WrapperTest(Fixture):
    def compiler(self, body):
        return script(self.work / "scskiller", "import os, signal, sys, time\n" + body)

    def start(self, scskiller, **extra):
        shmem = os.memfd_create("block", 0)
        self.addCleanup(os.close, shmem)
        os.ftruncate(shmem, 4096)
        os.pwrite(shmem, struct.pack("<I", 0x19BCDE1D), 0)
        ours, theirs = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        self.addCleanup(ours.close)
        args = [f"{self.steam}/steamapps/shadercache/{APPID}/fozpipelinesv6/a.foz",
                "--shmem-fd", str(shmem), "--control-fd", str(theirs.fileno())]
        runner = script(self.work / "compile-runner", RUNNER.format(
            lib=str(LIB), script=str(COMPILER),
            defaults=str(self.defaults), overrides=str(self.overrides)))
        environment = self.environment(
            ARMADA_SCSKILLER=str(scskiller),
            FOSSILIZE_REPLAY_WRAPPER=str(WRAPPER),
            FOSSILIZE_REPLAY_WRAPPER_ORIGINAL_APP=str(self.original),
            **{"ARMADA_FOSSILIZE_COMPILER": str(runner), **extra})
        process = subprocess.Popen(
            ["/bin/sh", str(WRAPPER), *args], env=environment, pass_fds=(shmem, theirs.fileno()),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        theirs.close()
        return process, shmem, ours, args

    def run_wrapper(self, scskiller, **extra):
        process, shmem, _, args = self.start(scskiller, **extra)
        output, errors = process.communicate(timeout=30)
        return process.returncode, output, errors, shmem, args

    def word(self, shmem, offset):
        return struct.unpack("<I", os.pread(shmem, 4, offset))[0]

    def assert_original(self, output, shmem, args):
        self.assertEqual(output.split(), ["original", *args])
        self.assertEqual(self.word(shmem, 108), 0)

    def test_toggle_off_runs_steams_replayer(self):
        self.enable(False)
        code, output, errors, shmem, args = self.run_wrapper(self.compiler("sys.exit(9)"))
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)
        self.assertFalse(self.stamp().exists())

    def test_cannot_compile_runs_steams_replayer(self):
        code, output, errors, shmem, args = self.run_wrapper(
            self.compiler("print('steam-step cannot: no data'); sys.exit(3)"))
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)
        self.assertTrue(self.stamp().exists())

    def test_failure_before_compiling_runs_steams_replayer(self):
        code, output, errors, shmem, args = self.run_wrapper(self.compiler("sys.exit(134)"))
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)
        self.assertFalse(self.stamp().exists())

    def test_low_space_runs_steams_replayer(self):
        code, output, errors, shmem, args = self.run_wrapper(
            self.compiler("sys.exit(9)"), ARMADA_SHADER_MIN_FREE=str(1 << 62))
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)

    def test_compile_drives_the_progress_block(self):
        code, output, errors, shmem, _ = self.run_wrapper(self.compiler(
            "assert sys.argv[1:] == ['steam-step', 'steam:%s']\n"
            "assert not any(k.startswith(('LD_', 'FOSSILIZE_')) for k in os.environ)\n"
            "print('steam-step compile', flush=True)\n"
            "print('steam-step progress 40 80', flush=True)\n" % APPID))
        self.assertEqual(code, 0, errors)
        self.assertEqual(output, "")
        self.assertEqual([self.word(shmem, offset) for offset in (12, 84, 108, 112, 116)],
                         [80, 80, 1, 1, 80])
        self.assertTrue(self.stamp().exists())

    def test_current_completes_without_replaying(self):
        code, output, errors, shmem, _ = self.run_wrapper(
            self.compiler("print('steam-step current'); sys.exit(2)"))
        self.assertEqual(code, 0, errors)
        self.assertEqual(output, "")
        self.assertEqual(self.word(shmem, 112), 1)

    def test_failure_while_compiling_never_blocks_the_launch(self):
        code, output, errors, shmem, _ = self.run_wrapper(self.compiler(
            "print('steam-step compile', flush=True); time.sleep(0.5); sys.exit(1)"))
        self.assertEqual(code, 0, errors)
        self.assertEqual(output, "")
        self.assertEqual(self.word(shmem, 112), 1)
        self.assertFalse(self.stamp().exists())

    def test_closing_the_control_socket_stops_the_compile(self):
        marker = self.work / "stopped"
        process, shmem, ours, _ = self.start(self.compiler(
            "def stop(*_):\n"
            f"    open({str(marker)!r}, 'w').close(); sys.exit(1)\n"
            "signal.signal(signal.SIGTERM, stop)\n"
            "print('steam-step compile', flush=True)\n"
            "print('steam-step progress 1 10', flush=True)\n"
            "time.sleep(60)\n"))
        deadline = time.monotonic() + 15
        while self.word(shmem, 116) != 10 and time.monotonic() < deadline:
            time.sleep(0.05)
        ours.send(b"RUNNING_TARGET 4")
        ours.close()
        process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0)
        self.assertTrue(marker.exists())
        self.assertEqual(self.word(shmem, 112), 0)
        self.assertFalse(self.stamp().exists())

    def test_a_crashing_compiler_runs_steams_replayer(self):
        crash = script(self.work / "crash", "import sys\nsys.exit(1)\n")
        code, output, errors, shmem, args = self.run_wrapper(
            self.compiler("sys.exit(9)"), ARMADA_FOSSILIZE_COMPILER=str(crash))
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)

    def test_a_missing_compiler_runs_steams_replayer(self):
        code, output, errors, shmem, args = self.run_wrapper(
            self.compiler("sys.exit(9)"), ARMADA_FOSSILIZE_COMPILER=str(self.work / "absent"))
        self.assertEqual(code, 0, errors)
        self.assert_original(output, shmem, args)

    def test_running_out_of_space_mid_compile_does_not_replay(self):
        code, output, errors, shmem, _ = self.run_wrapper(
            self.compiler("print('steam-step compile', flush=True); time.sleep(60)"),
            ARMADA_SHADER_ABORT_FREE=str(1 << 62))
        self.assertEqual(code, 0, errors)
        self.assertEqual(output, "")
        self.assertEqual(self.word(shmem, 112), 0)
        self.assertFalse(self.stamp().exists())


LAUNCH = """
import os, sys
import armada_game_tweaks, armada_shader_launch
armada_shader_launch.precompile(
    armada_game_tweaks.merged_settings(armada_game_tweaks.load(), sys.argv[1]),
    sys.argv[1], os.environ, os.environ["HOME"])
print("launched", os.environ.get("MESA_SHADER_CACHE_DIR", ""))
"""


LAUNCH_MASK = """
import os, sys
import armada_game_tweaks, armada_shader_launch
os.sched_setaffinity(0, {0})
armada_shader_launch.precompile(
    armada_game_tweaks.merged_settings(armada_game_tweaks.load(), sys.argv[1]),
    sys.argv[1], os.environ, os.environ["HOME"])
print("mask", *sorted(os.sched_getaffinity(0)))
"""


@unittest.skipUnless(sys.platform == "linux", "needs Linux")
class LaunchTest(Fixture):
    def command_line(self, scskiller, source=LAUNCH):
        runner = RUNNER.format(lib=str(LIB), script=str(script(self.work / "launch", source)),
                               defaults=str(self.defaults), overrides=str(self.overrides))
        environment = self.environment(
            ARMADA_SCSKILLER=str(scskiller),
            STEAM_COMPAT_SHADER_PATH="/games/shadercache/" + APPID)
        for key in ("MESA_SHADER_CACHE_DIR", "STEAM_ROOT"):
            environment.pop(key, None)
        return [sys.executable, "-c", runner, APPID], environment

    def launch(self, body):
        scskiller = script(self.work / "scskiller", "import os, signal, sys, time\n" + body)
        command, environment = self.command_line(scskiller)
        result = subprocess.run(command, env=environment, capture_output=True, text=True,
                                timeout=30, check=True)
        return result.stdout.split()

    def attempt(self):
        return self.stamp().with_name(APPID + ".attempt")

    def cache(self):
        return str(self.steam / "steamapps/shadercache" / APPID)

    def test_compiles_without_pre_caching_into_the_games_cache(self):
        marker = self.work / "ran"
        output = self.launch(
            "assert os.environ['MESA_SHADER_CACHE_DIR'] == %r\n"
            "assert os.environ['MESA_DISK_CACHE_SINGLE_FILE'] == '1'\n"
            "assert not any(k.startswith('STEAM_COMPAT_') for k in os.environ)\n"
            "open(%r, 'a').write('x')\n"
            "print('steam-step compile', flush=True); time.sleep(0.5)\n"
            % (self.cache(), str(marker)))
        self.assertEqual(output, ["launched", self.cache()])
        self.assertTrue(self.stamp().exists())
        self.assertFalse(self.attempt().exists())
        self.launch("open(%r, 'a').write('x')\n" % str(marker))
        self.assertEqual(marker.read_text(), "x")

    def test_toggle_off_leaves_the_launch_alone(self):
        self.enable(False)
        self.assertEqual(self.launch("sys.exit(9)"), ["launched"])
        self.assertFalse(self.stamp().exists())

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
        dying = ("open(%r, 'a').write('x')\n"
                 "print('steam-step compile', flush=True); time.sleep(0.3)\n"
                 "os.kill(os.getppid(), 9)\n" % str(marker))
        scskiller = script(self.work / "scskiller", "import os, sys, time\n" + dying)
        command, environment = self.command_line(scskiller)
        subprocess.run(command, env=environment, capture_output=True, text=True, timeout=30)
        self.assertEqual(marker.read_text(), "x")
        self.launch(dying.replace("os.kill(os.getppid(), 9)", ""))
        self.assertEqual(marker.read_text(), "x")
        self.launch(dying.replace("os.kill(os.getppid(), 9)", ""))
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
        import shutil
        shutil.rmtree(self.steam / "steamapps/shadercache" / APPID / "mesa_shader_cache_sf")
        self.launch(compiling)
        self.assertEqual(marker.read_text(), "xx")

    def test_a_hung_compile_is_stopped_and_counted_as_a_failure(self):
        scskiller = script(self.work / "scskiller", (
            "import time\nprint('steam-step compile', flush=True)\ntime.sleep(60)\n"))
        command, environment = self.command_line(scskiller)
        environment["ARMADA_SHADER_STALL"] = "1"
        result = subprocess.run(command, env=environment, capture_output=True, text=True, timeout=30)
        self.assertIn("launched", result.stdout)
        self.assertFalse(self.stamp().exists())
        self.assertTrue(self.stamp().with_name(APPID + ".failures").exists())

    @unittest.skipUnless(hasattr(os, "sched_getaffinity") and len(os.sched_getaffinity(0)) > 1,
                         "needs two CPUs")
    def test_the_games_cpu_mask_is_restored_after_the_compile(self):
        scskiller = script(self.work / "scskiller", (
            "import time\nprint('steam-step compile', flush=True)\ntime.sleep(0.5)\n"))
        command, environment = self.command_line(scskiller, LAUNCH_MASK)
        result = subprocess.run(command, env=environment, capture_output=True, text=True,
                                timeout=30, check=True)
        self.assertEqual(result.stdout.split(), ["mask", "0"])

    def test_stopping_the_launch_stops_the_compile(self):
        started, stopped = self.work / "started", self.work / "stopped"
        scskiller = script(self.work / "scskiller", (
            "import signal, sys, time\n"
            "def stop(*_):\n"
            f"    open({str(stopped)!r}, 'w').close(); sys.exit(1)\n"
            "signal.signal(signal.SIGTERM, stop)\n"
            "print('steam-step compile', flush=True)\n"
            f"open({str(started)!r}, 'w').close()\n"
            "time.sleep(60)\n"))
        command, environment = self.command_line(scskiller)
        process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, text=True)
        deadline = time.monotonic() + 15
        while not (started.exists() and self.attempt().exists()) and time.monotonic() < deadline:
            time.sleep(0.05)
        process.terminate()
        output, _ = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0)
        self.assertNotIn("launched", output)
        self.assertTrue(stopped.exists())
        self.assertFalse(self.stamp().exists())
        self.assertFalse(self.attempt().exists())


    def test_progress_is_published_and_skipping_launches_without_the_compile(self):
        started = self.work / "started"
        scskiller = script(self.work / "scskiller", (
            "import sys, time\n"
            "print('steam-step compile', flush=True)\n"
            "print('steam-step progress 3 10', flush=True)\n"
            f"open({str(started)!r}, 'w').close()\n"
            "time.sleep(60)\n"))
        command, environment = self.command_line(scskiller)
        process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, text=True)
        status = self.run_dir() / (APPID + ".status")
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if started.exists() and status.exists() and json.loads(status.read_text())["total"] == 10:
                break
            time.sleep(0.05)
        found = json.loads(status.read_text())
        self.assertEqual((found["state"], found["done"], found["total"]), ("compiling", 3, 10))
        os.kill(found["pid"], signal.SIGUSR1)
        output, _ = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0)
        self.assertIn("launched", output)
        self.assertFalse(status.exists())
        self.assertFalse(self.stamp().exists())
        self.assertFalse(self.attempt().exists())


    def test_running_out_of_space_stops_the_compile_and_launches(self):
        started, stopped = self.work / "started", self.work / "stopped"
        scskiller = script(self.work / "scskiller", (
            "import signal, sys, time\n"
            "def stop(*_):\n"
            f"    open({str(stopped)!r}, 'w').close(); sys.exit(1)\n"
            "signal.signal(signal.SIGTERM, stop)\n"
            "print('steam-step compile', flush=True)\n"
            f"open({str(started)!r}, 'w').close()\n"
            "time.sleep(60)\n"))
        command, environment = self.command_line(scskiller)
        environment["ARMADA_SHADER_ABORT_FREE"] = str(1 << 62)
        result = subprocess.run(command, env=environment, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("launched", result.stdout)
        self.assertTrue(stopped.exists())
        self.assertFalse(self.stamp().exists())
        self.assertFalse(self.attempt().exists())

    def test_force_quit_ends_the_launch(self):
        state, _, _ = self.modules()
        state.write_status(str(self.home), APPID, "checking")
        live, received = state._live, []
        state._live = lambda *_: True
        self.addCleanup(setattr, state, "_live", live)
        previous = signal.signal(signal.SIGTERM, lambda *_: received.append(True))
        self.addCleanup(signal.signal, signal.SIGTERM, previous)
        self.assertTrue(state.request_stop(str(self.home), APPID))
        self.assertEqual(received, [True])
        self.assertFalse(state.request_stop(str(self.home), "1"))
        state._live = lambda *_: False
        self.assertFalse(state.request_stop(str(self.home), APPID))

    def test_tools_are_not_games(self):
        _, library, _ = self.modules()
        apps = self.steam / "steamapps"
        for appid, folder in (("4628740", "Proton 11.0 (ARM64)"), ("1628350", "SteamLinuxRuntime_sniper"),
                              ("228980", "Steamworks Shared")):
            (apps / f"appmanifest_{appid}.acf").write_text(f'\t"installdir"\t\t"{folder}"\n')
        (apps / "appmanifest_5.acf").write_text('\t"installdir"\t\t"Game"\n')
        self.assertEqual(library.installed([self.steam]), ["5", APPID])


BACKGROUND = ROOT / "system_files/usr/libexec/armada/armada-shader-background"


@unittest.skipUnless(sys.platform == "linux", "needs Linux")
class BackgroundTest(Fixture):
    def setUp(self):
        super().setUp()
        self.defaults.write_text(json.dumps({"global": {"precompileShaders": False, "backgroundShaders": True}}))
        self.proc = self.work / "proc"
        self.process("1", "steam", "steam")

    def process(self, pid, comm, cmdline):
        directory = self.proc / pid
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "comm").write_text(comm + "\n")
        (directory / "cmdline").write_bytes(cmdline.replace(" ", "\0").encode() + b"\0")

    def run_background(self, body, wait=True):
        scskiller = script(self.work / "scskiller", "import os, signal, sys, time\n" + body)
        runner = RUNNER.format(lib=str(LIB), script=str(BACKGROUND),
                               defaults=str(self.defaults), overrides=str(self.overrides))
        environment = self.environment(ARMADA_SCSKILLER=str(scskiller), ARMADA_PROC=str(self.proc))
        process = subprocess.Popen([sys.executable, "-c", runner, "--once"], env=environment,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if not wait:
            return process
        _, errors = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0, errors)
        return errors

    def test_compiles_a_stale_game_when_no_game_runs(self):
        marker = self.work / "ran"
        self.run_background(
            "assert os.environ['MESA_SHADER_CACHE_DIR'].endswith('/shadercache/%s')\n"
            "open(%r, 'a').write('x')\n"
            "print('steam-step compile', flush=True)\n" % (APPID, str(marker)))
        self.assertEqual(marker.read_text(), "x")
        self.assertTrue(self.stamp().exists())
        self.assertFalse((self.run_dir() / (APPID + ".background")).exists())
        self.run_background("open(%r, 'a').write('x')\n" % str(marker))
        self.assertEqual(marker.read_text(), "x")

    def test_does_nothing_while_a_game_runs(self):
        self.process("7", "reaper", "/steam/reaper SteamLaunch AppId=1 --")
        self.run_background("sys.exit(9)")
        self.assertFalse(self.stamp().exists())
        self.assertFalse((self.run_dir() / (APPID + ".log")).exists())

    def test_does_nothing_while_the_game_launch_compiles(self):
        self.process("8", "python3", "/usr/bin/python3 /usr/libexec/armada/armada-game-launch %command%")
        self.run_background("sys.exit(9)")
        self.assertFalse(self.stamp().exists())

    def test_does_nothing_when_turned_off(self):
        self.defaults.write_text(json.dumps({"global": {"precompileShaders": False, "backgroundShaders": False}}))
        self.run_background("sys.exit(9)")
        self.assertFalse(self.stamp().exists())

    def test_leaves_games_without_the_precompile_toggle_alone(self):
        self.enable(False)
        self.run_background("sys.exit(9)")
        self.assertFalse(self.stamp().exists())

    def test_a_failed_compile_is_not_stamped(self):
        self.run_background("print('steam-step compile', flush=True); sys.exit(1)")
        self.assertFalse(self.stamp().exists())

    def battery(self, status, capacity):
        supply = self.work / "power/BAT0"
        supply.mkdir(parents=True, exist_ok=True)
        (supply / "type").write_text("Battery\n")
        (supply / "status").write_text(status + "\n")
        (supply / "capacity").write_text(f"{capacity}\n")

    def test_waits_for_charge_on_a_low_battery(self):
        self.battery("Discharging", 20)
        self.run_background("sys.exit(9)")
        self.assertFalse(self.stamp().exists())
        self.battery("Charging", 20)
        self.run_background("print('steam-step current'); sys.exit(2)")
        self.assertTrue(self.stamp().exists())

    def test_gives_way_when_a_launch_asks(self):
        started, stopped = self.work / "started", self.work / "stopped"
        process = self.run_background(
            "def stop(*_):\n"
            f"    open({str(stopped)!r}, 'w').close(); sys.exit(1)\n"
            "signal.signal(signal.SIGTERM, stop)\n"
            "print('steam-step compile', flush=True)\n"
            f"open({str(started)!r}, 'w').close()\n"
            "time.sleep(60)\n", wait=False)
        marker = self.run_dir() / (APPID + ".background")
        deadline = time.monotonic() + 15
        while not (started.exists() and marker.exists()) and time.monotonic() < deadline:
            time.sleep(0.05)
        process.send_signal(signal.SIGUSR2)
        _, errors = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0, errors)
        self.assertTrue(stopped.exists())
        self.assertFalse(self.stamp().exists())
        self.assertFalse(marker.exists())


@unittest.skipUnless(sys.platform == "linux", "needs Linux")
class EraseTest(Fixture):
    def setUp(self):
        super().setUp()
        self.proc = self.work / "proc"
        self.proc.mkdir()
        for appid in (APPID, "99"):
            base = self.steam / "steamapps/shadercache" / appid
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

    def erase(self, *args):
        code = ("import sys, armada_shader_cache as c; print(c.erase(sys.argv[1], *sys.argv[2:]))")
        result = subprocess.run([sys.executable, "-c", code, str(self.home), *args],
                                env=self.environment(PYTHONPATH=str(LIB), ARMADA_PROC=str(self.proc)),
                                capture_output=True, text=True, check=True)
        return result.stdout.strip()

    def cache(self, appid):
        return self.steam / "steamapps/shadercache" / appid

    def test_erases_one_game_and_keeps_steams_data(self):
        self.assertEqual(self.erase(APPID), "1012")
        self.assertFalse((self.cache(APPID) / "mesa_shader_cache_sf").exists())
        self.assertFalse((self.cache(APPID) / "DXVK_state_cache").exists())
        self.assertTrue((self.cache(APPID) / "fozpipelinesv6/steam_pipeline_cache.foz").exists())
        self.assertFalse(self.stamp().exists())
        self.assertFalse((self.home / ".local/share/SCSKiller/games" / f"steam_{APPID}").exists())
        self.assertTrue((self.cache("99") / "mesa_shader_cache_sf").exists())
        self.assertTrue(self.stamp().with_name("99").exists())

    def test_erases_every_game(self):
        self.assertEqual(self.erase(), "2024")
        for appid in (APPID, "99"):
            self.assertFalse((self.cache(appid) / "mesa_shader_cache_sf").exists())
            self.assertTrue((self.cache(appid) / "fozpipelinesv6").exists())
        self.assertFalse(self.stamp().with_name("99").exists())

    def test_refuses_while_a_game_runs(self):
        directory = self.proc / "7"
        directory.mkdir()
        (directory / "comm").write_text("reaper" + chr(10))
        (directory / "cmdline").write_bytes("/s/reaper SteamLaunch AppId=1 ".replace(" ", chr(0)).encode())
        self.assertEqual(self.erase(APPID), "None")
        self.assertTrue((self.cache(APPID) / "mesa_shader_cache_sf").exists())


class RequeueTest(Fixture):
    def requeue(self):
        config = self.steam / "config/config.vdf"
        subprocess.run(
            self.command(REQUEUE, [str(self.steam)]),
            env=self.environment(ARMADA_PROC=str(self.work / "proc")), check=True)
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
                self.home, APPID, policy.signature(
                    settings, APPID, [self.steam], str(self.home)), state.CANNOT)
            self.configure()
            self.assertIn('"ProcessingQueue"\t\t"1;"', self.requeue(), path)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
            self.assertIn(f'"{APPID};1;"', self.requeue(), path)

    def archive(self):
        return self.steam / "steamapps/shadercache" / APPID / "fozpipelinesv6/steam_pipeline_cache.foz"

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
        (self.work / "proc/4").mkdir(parents=True)
        (self.work / "proc/4/comm").write_text("steam\n")
        self.assertIn('"ProcessingQueue"\t\t"1;"', self.requeue())


if __name__ == "__main__":
    unittest.main()
