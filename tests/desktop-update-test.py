#!/usr/bin/env python3
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "decky/armada-control/py_modules"))
from armada_control import system


class UpdateHookTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.bin = self.base / "bin"
        self.bin.mkdir()
        bootc = self.bin / "bootc"
        bootc.write_text('#!/bin/sh\n[ "${BAD_BOOTC:-0}" = 0 ] || exit 1\ncat "$BOOTC_STATE"\n')
        bootc.chmod(0o755)
        (self.base / "bootc.json").write_text(json.dumps({"status": {"booted": {"image": {}}, "rollbackQueued": False}}))
        library = self.base / "update-lib"
        library.write_text((ROOT / "system_files/usr/lib/armada/update-lib").read_text() + '''
ARMADA_CHANNEL_STATE="$TEST_CHANNEL_STATE"
ARMADA_UPDATE_STATUS="$TEST_UPDATE_STATUS"
armada_update_log() { echo "$*" >&2; }
armada_booted_ref() { echo "${BOOTED_REF:-ostree-image-signed:docker://ghcr.io/armada-os/armada:stable}"; }
armada_update_reserve_bytes() { echo 0; }
armada_available_bytes() { echo "${AVAILABLE_BYTES:-1000}"; }
armada_update_target() { echo ghcr.io/armada-os/armada stable; }
armada_local_state() { echo "${BOOTED_DIGEST:-sha256:booted} ${STAGED_DIGEST:--} ${STAGED_REF:--} staged-version"; }
armada_staged_ref() { echo "${STAGED_REF:-}"; }
armada_remote_info() {
    [[ "${NETWORK_FAILURE:-0}" = 0 ]] || return "$NETWORK_FAILURE"
    echo "${REMOTE_BYTES:-100} ${REMOTE_DIGEST:-sha256:new} new-version"
}
armada_bootc_with_progress() { echo "$*" >> "$BOOTC_CALLS"; echo '70%'; return "${BOOTC_EXIT:-0}"; }
''')
        self.hook = self.base / "update"
        self.hook.write_text((ROOT / "system_files/usr/libexec/armada/armada-update").read_text().replace(
            "source /usr/lib/armada/update-lib", f"source {library}"))
        self.hook.chmod(0o755)
        self.login = self.base / "loginusers.vdf"
        self.wrapper = self.base / "steamos-update"
        self.wrapper.write_text((ROOT / "system_files/usr/bin/steamos-update").read_text().replace(
            "/var/home/armada/.local/share/Steam/config/loginusers.vdf", str(self.login)).replace(
            "/usr/libexec/armada/armada-update", str(self.hook)))
        self.wrapper.chmod(0o755)
        self.selector = self.base / "select-branch"
        self.selector.write_text((ROOT / "system_files/usr/libexec/armada/armada-select-branch").read_text().replace(
            "source /usr/lib/armada/update-lib", f"source {library}"))
        self.env = {**os.environ, "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
                    "BOOTC_STATE": str(self.base / "bootc.json"), "BOOTC_CALLS": str(self.base / "calls"),
                    "TEST_CHANNEL_STATE": str(self.base / "channel"),
                    "TEST_UPDATE_STATUS": str(self.base / "update-status")}
        self.status = self.base / "update-status"

    def run_hook(self, *arguments, **kwargs):
        return subprocess.run(["bash", str(self.hook), *arguments], env=self.env,
                              text=True, capture_output=True, timeout=5, **kwargs)

    def run_wrapper(self, *arguments):
        return subprocess.run([str(self.wrapper), *arguments], env=self.env,
                              text=True, capture_output=True, timeout=5)

    def test_direct_update_and_check_do_not_require_steam_login(self):
        result = self.run_hook("check")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "new-version")
        result = self.run_hook()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.base / "calls").read_text().strip(), "bootc upgrade")

    def test_steam_suppresses_check_and_apply_without_saved_account(self):
        self.hook.write_text('#!/bin/sh\necho "Updater must not run"\nexit 99\n')
        for contents in (None, '"users" {}\n'):
            if contents is not None:
                self.login.write_text(contents)
            for arguments in ((), ("--enable-duplicate-detection", "check")):
                with self.subTest(contents=contents, arguments=arguments):
                    result = self.run_wrapper(*arguments)
                    self.assertEqual(result.returncode, 7)
                    self.assertEqual(result.stdout, "")
                    self.assertEqual(result.stderr, "")

    def test_steam_capability_probe_works_before_login(self):
        self.hook.write_text('#!/bin/sh\nexit 99\n')
        for arguments in (("--supports-duplicate-detection",), ("check", "--supports-duplicate-detection")):
            result = self.run_wrapper(*arguments)
            self.assertEqual(result.returncode, 0)
            self.assertEqual(result.stdout, "")
            self.assertEqual(result.stderr, "")

    def test_steam_check_and_apply_work_with_saved_account(self):
        self.login.write_text('"users" { "123" { "AccountName" "test" } }\n')
        result = self.run_wrapper("--enable-duplicate-detection", "check")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "new-version")
        result = self.run_wrapper()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "70%\n")
        self.assertEqual((self.base / "calls").read_text().strip(), "bootc upgrade")

    def test_steam_wrapper_preserves_arguments_output_and_exit_status(self):
        self.login.write_text('"AccountName" "test"\n')
        self.hook.write_text('#!/usr/bin/python3\nimport json,os,sys\n'
                             'print(json.dumps(sys.argv[1:]))\nprint("diagnostic", file=sys.stderr)\n'
                             'sys.exit(int(os.environ["UPDATE_EXIT"]))\n')
        arguments = ("--enable-duplicate-detection", "check", "argument with spaces", "*")
        for code in (0, 1, 7):
            self.env["UPDATE_EXIT"] = str(code)
            result = self.run_wrapper(*arguments)
            self.assertEqual(result.returncode, code)
            self.assertEqual(json.loads(result.stdout), list(arguments))
            self.assertEqual(result.stderr, "diagnostic\n")

    def test_check_retains_steam_version_and_exit_code_contract(self):
        self.env["REMOTE_DIGEST"] = "sha256:booted"
        self.assertEqual(self.run_hook("check").returncode, 7)
        self.env.update(REMOTE_DIGEST="sha256:staged", STAGED_DIGEST="sha256:staged", STAGED_REF="ghcr.io/armada-os/armada:stable")
        self.assertEqual(self.run_hook("check").stdout.strip(), "staged-version")
        self.env["NETWORK_FAILURE"] = "1"
        result = self.run_hook("check")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.returncode, 7)

    def record(self, *arguments):
        result = self.run_hook(*arguments)
        self.assertEqual(result.stderr.count("No such file"), 0, result.stderr)
        self.assertEqual(list(self.base.glob("update-status.*")), [])
        status = self.status.read_text().splitlines() if self.status.exists() else None
        return result.returncode, result.stdout, status

    def test_failures_are_recorded_until_the_next_run_succeeds(self):
        available = (0, "new-version\n", None)
        self.assertEqual(self.record("check"), available)
        for environment, status in (
            ({"AVAILABLE_BYTES": "40"}, ["result=no_space", "version=new-version", "needed=100"]),
            ({"NETWORK_FAILURE": "1"}, ["result=unreachable", "version=", "needed=0"]),
            ({"NETWORK_FAILURE": "2"}, ["result=check_failed", "version=", "needed=0"]),
            ({"REMOTE_BYTES": "unknown"}, ["result=check_failed", "version=new-version", "needed=0"]),
            ({"AVAILABLE_BYTES": "unknown"}, ["result=check_failed", "version=new-version", "needed=0"]),
        ):
            for arguments in (("check",), ()):
                with self.subTest(environment=environment, arguments=arguments):
                    self.env.update(environment)
                    expected = status if arguments else [line.replace("check_failed", "apply_failed") for line in status]
                    self.assertEqual(self.record(*arguments), (7, "", expected))
                    self.assertFalse((self.base / "calls").exists())
                    for key in environment:
                        del self.env[key]
                    self.assertEqual(self.record("check"), available)

    def test_failed_install_is_recorded_until_an_install_succeeds(self):
        self.env["BOOTC_EXIT"] = "1"
        failed = (7, "70%\n", ["result=apply_failed", "version=new-version", "needed=0"])
        self.assertEqual(self.record(), failed)
        self.env["BOOTED_REF"] = "ostree-unverified-registry:ghcr.io/armada-os/armada:stable"
        self.assertEqual(self.record(), failed)
        self.env["BOOTC_EXIT"] = "0"
        self.assertEqual(self.record(), (0, "70%\n", None))

    def test_rpm_ostree_changes_are_named(self):
        def state(slot):
            (self.base / "bootc.json").write_text(json.dumps({"status": {"booted": {"image": {}}, "staged": None, slot: {"incompatible": True}}}))
        self.env["BOOTED_DIGEST"] = "-"
        self.assertEqual(self.record("check"), (7, "", ["result=check_failed", "version=", "needed=0"]))
        state("booted")
        self.assertEqual(self.record("check"), (7, "", ["result=modified", "version=", "needed=0"]))
        self.env["BOOTC_EXIT"] = "1"
        self.assertEqual(self.record(), (7, "70%\n", ["result=modified", "version=new-version", "needed=0"]))
        state("staged")
        self.assertEqual(self.record(), (7, "70%\n", ["result=modified", "version=new-version", "needed=0"]))

    def test_no_update_clears_the_record(self):
        for environment, expected in (
            ({"REMOTE_DIGEST": "sha256:booted"}, (7, "", None)),
            ({"REMOTE_DIGEST": "sha256:staged", "STAGED_DIGEST": "sha256:staged",
              "STAGED_REF": "ghcr.io/armada-os/armada:stable"}, (0, "staged-version\n", None)),
        ):
            self.status.write_text("result=check_failed\nversion=\nneeded=0\n")
            self.env.update(environment)
            self.assertEqual(self.record("check"), expected)

    def test_unwritable_record_changes_nothing(self):
        self.env["TEST_UPDATE_STATUS"] = "/proc/armada/update-status"
        result = self.run_hook("check")
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "new-version\n", ""))
        self.env["AVAILABLE_BYTES"] = "40"
        result = self.run_hook("check")
        self.assertEqual((result.returncode, result.stdout), (7, ""))
        self.assertNotIn("/proc", result.stderr)

    def test_plugin_reads_the_record_with_live_free_space(self):
        self.env["AVAILABLE_BYTES"] = "40"
        self.run_hook("check")
        with patch.object(system, "UPDATE_STATUS", self.status), \
                patch.object(system.shutil, "disk_usage", return_value=SimpleNamespace(free=70)) as disk:
            status = system.update_status()
            self.assertEqual((status["result"], status["version"], status["missing"]), ("no_space", "new-version", 30))
            disk.return_value.free = 100
            self.assertIsNone(system.update_status())
            self.status.write_text("result=apply_failed\nversion=\nneeded=0\n")
            self.assertEqual(system.update_status()["result"], "apply_failed")
            for contents in ("", "damaged", "result=no_space\nversion=\nneeded=\n"):
                self.status.write_text(contents)
                self.assertIsNone(system.update_status())
            self.status.unlink()
            self.assertIsNone(system.update_status())

    def test_storage_failure_does_not_apply(self):
        self.env["AVAILABLE_BYTES"] = "1"
        self.assertNotEqual(self.run_hook().returncode, 0)
        self.assertFalse((self.base / "calls").exists())

    def test_desktop_apply_keeps_signature_policy(self):
        self.env["BOOTED_REF"] = "ostree-unverified-registry:ghcr.io/armada-os/armada:stable"
        result = self.run_hook()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.base / "calls").read_text().strip(), "bootc switch --enforce-container-sigpolicy ghcr.io/armada-os/armada:stable")

    def test_queued_rollback_does_not_block_explicit_updates(self):
        (self.base / "bootc.json").write_text(json.dumps({"status": {"booted": {"image": {}}, "rollbackQueued": True}}))
        result = self.run_hook()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.base / "calls").read_text().splitlines(), ["bootc upgrade"])

    def test_channel_selection_replaces_state_and_allows_queued_rollback(self):
        (self.base / "bootc.json").write_text(json.dumps({"status": {"booted": {"image": {}}, "rollbackQueued": True}}))
        for channel in ("beta", "testing"):
            result = subprocess.run(["bash", str(self.selector), channel], env=self.env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual((self.base / "channel").read_text(), channel + "\n")
        self.assertEqual((self.base / "channel").stat().st_mode & 0o777, 0o644)
        self.assertFalse(list(self.base.glob("channel.*")))


if __name__ == "__main__":
    unittest.main()
