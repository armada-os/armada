#!/usr/bin/env python3
"""armada-fossilize-wrapper and armada-shader-requeue against fakes of Steam and SCSKiller."""
import json
import os
import pathlib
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
                "ARMADA_SHADER_MIN_FREE": "0", **extra}

    def stamp(self):
        return self.home / ".local/share/armada/shader-step" / APPID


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
        environment = self.environment(
            ARMADA_SCSKILLER=str(scskiller),
            FOSSILIZE_REPLAY_WRAPPER=str(WRAPPER),
            FOSSILIZE_REPLAY_WRAPPER_ORIGINAL_APP=str(self.original), **extra)
        process = subprocess.Popen(
            self.command(WRAPPER, args), env=environment, pass_fds=(shmem, theirs.fileno()),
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
        sys.path.insert(0, str(LIB))
        import armada_shader_step
        settings = {"precompileShaders": True}
        apps = self.steam / "steamapps"
        download = apps / "shadercache" / APPID / "fozpipelinesv6/steam_pipeline_cache.foz"
        prefix = apps / "compatdata" / APPID / "config_info"
        manifest = apps / f"appmanifest_{APPID}.acf"
        for path, content in ((download, "pipelines"), (prefix, "proton-11"),
                              (manifest, '\t"buildid"\t\t"8"\n')):
            armada_shader_step.write_stamp(
                self.home, APPID, armada_shader_step.signature(
                    settings, APPID, [self.steam], str(self.home)))
            self.configure()
            self.assertIn('"ProcessingQueue"\t\t"1;"', self.requeue(), path)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
            self.assertIn(f'"{APPID};1;"', self.requeue(), path)

    def test_never_edits_while_steam_runs(self):
        self.configure()
        (self.work / "proc/4").mkdir(parents=True)
        (self.work / "proc/4/comm").write_text("steam\n")
        self.assertIn('"ProcessingQueue"\t\t"1;"', self.requeue())


if __name__ == "__main__":
    unittest.main()
