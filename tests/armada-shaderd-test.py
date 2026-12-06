#!/usr/bin/env python3
"""armada-shaderd and the game launch gate against fakes of Steam and SCSKiller."""
import os
import shutil
import subprocess
import sys
import threading
import time
import unittest

from shader_fixture import APPID, Fixture, protocol, wait_for
import armada_steam_library as library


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

    def test_a_mesa_cache_the_user_set_for_every_game_is_not_compiled_into(self):
        chosen = self.work / "user-cache"
        self.fake("sys.exit(9)")
        self.ensure_daemon()
        command, environment = self.launch_command()
        environment["MESA_SHADER_CACHE_DIR"] = str(chosen)
        result = subprocess.run(command, env=environment, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.stdout.split(), ["launched", str(chosen)])
        self.assertIn("(cannot)", result.stderr)
        self.assertFalse(self.stamp().exists())
        foreign = self.stamp().with_name(APPID + ".foreign")
        self.assertTrue(foreign.exists())
        self.launch("sys.exit(9)")
        self.assertFalse(foreign.exists())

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

    def test_stopping_the_service_settles_the_compile_before_it_exits(self):
        process, stopped = self.start_slow_launch()
        self.stop_daemon()
        self.assertTrue(stopped.exists())
        self.assertFalse(self.attempt().exists())
        output, _ = process.communicate(timeout=30)
        self.assertIn("launched", output)

    def test_a_compile_that_ignores_the_stop_is_killed(self):
        pid = self.work / "pid"
        self.fake(f"open({str(pid)!r}, 'w').write(str(os.getpid()))\n"
                  "signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
                  "print('steam-step compile', flush=True)\ntime.sleep(60)\n")
        self.start_daemon(ARMADA_SHADER_STOP_WAIT="1")
        command, environment = self.launch_command()
        process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE, text=True)
        self.addCleanup(process.kill)
        self.assertTrue(wait_for(pid.exists, 20))
        self.assertTrue(wait_for(lambda: self.ask(op="skip", appid=APPID) == {"ok": True}, 10))
        process.communicate(timeout=30)
        gone = lambda: not os.path.exists(f"/proc/{pid.read_text()}")  # noqa: E731
        self.assertTrue(wait_for(gone, 10))
        self.assertTrue(wait_for(lambda: self.ask(op="status")["compiling"] is None, 10))

    def test_what_the_compiler_leaves_running_is_ended(self):
        pid = self.work / "pid"
        self.fake("import subprocess\n"
                  "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\n"
                  f"open({str(pid)!r}, 'w').write(str(child.pid))\n"
                  "signal.signal(signal.SIGTERM, lambda *_: os._exit(1))\n"
                  "print('steam-step compile', flush=True)\ntime.sleep(60)\n")
        self.start_daemon(ARMADA_SHADER_STOP_WAIT="1")
        command, environment = self.launch_command()
        process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE, text=True)
        self.addCleanup(process.kill)
        self.assertTrue(wait_for(pid.exists, 20))
        self.assertTrue(wait_for(lambda: self.ask(op="skip", appid=APPID) == {"ok": True}, 10))
        process.communicate(timeout=30)
        gone = lambda: not os.path.exists(f"/proc/{pid.read_text()}")  # noqa: E731
        self.assertTrue(wait_for(gone, 10))

    def test_expect_answers_once_the_launch_compiles(self):
        self.ensure_daemon()
        answer = []
        asking = threading.Thread(target=lambda: answer.append(
            protocol.request({"op": "expect", "appid": APPID}, str(self.socket), timeout=30)))
        asking.start()
        self.start_slow_launch()
        asking.join(30)
        self.assertEqual(answer, [{"compile": "compiling"}])

    def test_expect_answers_none_when_the_launch_will_not_compile(self):
        self.ensure_daemon()
        self.enable(False)
        self.assertEqual(self.ask(op="expect", appid=APPID), {"compile": "none"})
        self.enable(True)
        self.launch("print('steam-step current', flush=True); sys.exit(2)")
        started = time.monotonic()
        self.assertEqual(self.ask(op="expect", appid=APPID), {"compile": "none"})
        self.assertLess(time.monotonic() - started, 2)

    def test_expect_answers_none_once_a_launch_is_answered_without_a_compile(self):
        self.fake("sys.exit(9)")
        self.ensure_daemon()
        answer = []
        asking = threading.Thread(target=lambda: answer.append(
            protocol.request({"op": "expect", "appid": APPID}, str(self.socket), timeout=30)))
        started = time.monotonic()
        asking.start()
        command, environment = self.launch_command()
        environment["MESA_SHADER_CACHE_DIR"] = str(self.work / "user-cache")
        subprocess.run(command, env=environment, capture_output=True, timeout=60, check=True)
        asking.join(30)
        self.assertEqual(answer, [{"compile": "none"}])
        self.assertLess(time.monotonic() - started, 4)

    def test_only_a_compiling_launch_can_be_skipped_or_stopped(self):
        self.ensure_daemon()
        self.assertEqual(self.ask(op="skip", appid=APPID), {"ok": False})
        self.assertEqual(self.ask(op="stop", appid=APPID), {"ok": False})
        self.assertEqual(self.ask(op="nonsense"), {"error": "unknown op"})

    def test_tools_are_not_games(self):
        apps = self.steam / "steamapps"
        for appid, folder in (("4628740", "Proton 11.0 (ARM64)"), ("1628350", "SteamLinuxRuntime_sniper"),
                              ("228980", "Steamworks Shared")):
            (apps / f"appmanifest_{appid}.acf").write_text(f'\t"installdir"\t\t"{folder}"\n')
        (apps / "appmanifest_5.acf").write_text('\t"installdir"\t\t"Game"\n')
        self.assertEqual(library.installed([self.steam]), ["5", APPID])


    def test_a_non_steam_shortcut_is_not_compiled(self):
        (self.steam / "steamapps" / f"appmanifest_{APPID}.acf").unlink()
        self.assertEqual(self.launch("sys.exit(9)"), ["launched"])
        self.assertFalse(self.stamp().exists())

    def test_a_compile_past_the_wait_limit_is_left_and_the_game_launches(self):
        stopped = self.work / "stopped"
        self.fake("def stop(*_):\n"
                  f"    open({str(stopped)!r}, 'w').close(); sys.exit(1)\n"
                  "signal.signal(signal.SIGTERM, stop)\n"
                  "print('steam-step compile', flush=True)\ntime.sleep(60)\n")
        self.ensure_daemon()
        command, environment = self.launch_command(ARMADA_SHADER_LAUNCH_WAIT="1")
        result = subprocess.run(command, env=environment, capture_output=True, text=True, timeout=30)
        self.assertIn("launched", result.stdout)
        self.assertTrue(wait_for(stopped.exists, 10))
        self.assertFalse(self.stamp().exists())

    def test_watch_sends_the_status_each_time_it_changes(self):
        self.ensure_daemon()
        channel = protocol.connect(str(self.socket))
        self.addCleanup(channel.close)
        channel.send({"op": "watch"})
        self.assertEqual(channel.receive(5), {"compiling": None})
        self.start_slow_launch()
        seen = []
        while not (seen and seen[-1]["compiling"] and seen[-1]["compiling"]["total"] == 100):
            seen.append(channel.receive(10))
        self.assertEqual(seen[-1]["compiling"]["appid"], APPID)


if __name__ == "__main__":
    unittest.main()
