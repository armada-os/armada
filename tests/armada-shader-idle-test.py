#!/usr/bin/env python3
"""armada-shaderd's idle-time compiles."""
import json
import os
import shutil
import subprocess
import sys
import time
import unittest

from shader_fixture import APPID, Fixture, wait_for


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

    def test_does_nothing_on_the_desktop(self):
        shutil.rmtree(self.proc / "2")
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

    def test_a_starved_compile_is_not_counted_as_a_failure(self):
        marker = self.work / "ran"
        self.fake("open(%r, 'a').write('x')\nprint('steam-step compile', flush=True)\ntime.sleep(60)\n"
                  % str(marker))
        self.start_daemon(ARMADA_SHADER_IDLE="0", ARMADA_SHADER_STALL="1")
        self.assertTrue(wait_for(marker.exists, 20))
        self.quiet(4)
        self.assertFalse(self.stamp().with_name(APPID + ".failures").exists())
        self.assertEqual(marker.read_text(), "x")

    def test_a_compile_that_took_the_service_down_is_not_retried(self):
        marker = self.work / "ran"
        self.idle("open(%r, 'a').write('x')\nprint('steam-step compile', flush=True)\n"
                  "time.sleep(0.3)\nos.kill(os.getppid(), 9)\ntime.sleep(5)\n" % str(marker))
        self.assertTrue(wait_for(marker.exists, 20))
        self.assertTrue(wait_for(lambda: self.daemon.poll() is not None, 10))
        self.start_daemon(ARMADA_SHADER_IDLE="0")
        self.quiet(4)
        self.assertEqual(marker.read_text(), "x")
        self.assertTrue(self.stamp().with_name(APPID + ".failures").exists())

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


if __name__ == "__main__":
    unittest.main()
