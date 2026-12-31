import importlib.machinery
import importlib.util
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import DEFAULT, patch


ROOT = Path(__file__).resolve().parents[1]
loader = importlib.machinery.SourceFileLoader(
    "armada_fixups", str(ROOT / "system_files/usr/libexec/armada/armada-fixups")
)
spec = importlib.util.spec_from_loader(loader.name, loader)
fixups = importlib.util.module_from_spec(spec)
loader.exec_module(fixups)

FALLBACK = "# This is the fallback locale configuration provided by systemd.\n\nLANG=\"C.UTF-8\"\n"


class DefaultLocaleTest(unittest.TestCase):
    def migrate(self, text):
        with tempfile.TemporaryDirectory() as tmp:
            conf = Path(tmp) / "locale.conf"
            conf.write_text(text)
            with patch.object(fixups, "LOCALE_CONF", conf):
                fixups.migrate_default_locale()
            return conf.read_text()

    def test_fallback_is_replaced(self):
        self.assertEqual(self.migrate(FALLBACK), "LANG=en_US.UTF-8\n")

    def test_chosen_language_is_kept(self):
        for text in ("LANG=C.UTF-8\n", "LANG=de_DE.UTF-8\n", FALLBACK + "LC_TIME=de_DE.UTF-8\n"):
            with self.subTest(text=text):
                self.assertEqual(self.migrate(text), text)


class RtkitUidTest(unittest.TestCase):
    def separate(self, text):
        with tempfile.TemporaryDirectory() as tmp:
            passwd, base = Path(tmp) / "passwd", Path(tmp) / "base"
            passwd.write_text(text)
            base.write_text("systemd-oom:x:979:979:OOM Killer:/:/usr/sbin/nologin\n")
            with patch.multiple(fixups, PASSWD=passwd, BASE_PASSWD=base):
                fixups.separate_rtkit_uid()
            return passwd.read_text()

    def test_only_a_shared_uid_is_moved(self):
        text = "root:x:0:0:root:/root:/bin/bash\nrtkit:x:{}:979:RealtimeKit:/:/usr/sbin/nologin\n"
        for uid, expected in ((979, 172), (978, 978), (172, 172)):
            with self.subTest(uid=uid):
                self.assertEqual(self.separate(text.format(uid)), text.format(expected))


class OutputVolumeTest(unittest.TestCase):
    SPEAKER = 'alsa_card.platform-sound:output:\\oOut\\c\\sSpeaker={"channelVolumes":[1.0, 1.0]}\n'
    OTHER = (
        "[default-routes]\n"
        'alsa_card.platform-sound:profile:HiFi=["[Out] Speaker"]\n'
        'bluez_card.00:output:headset-output={"channelVolumes":[1.0]}\n'
    )

    def reset(self, root, text, soc, state=None):
        routes = root / "default-routes"
        if text is not None:
            routes.write_text(text)
        if soc is not None:
            (root / "compatible").write_bytes(b"vendor,board\0" + soc + b"\0")
        if state is not None:
            (root / "asound.state").touch()
            os.utime(root / "asound.state", (state, state))
        with patch.multiple(
            fixups,
            AUDIO_ROUTES=routes,
            ALSA_STATE=root / "asound.state",
            DT_COMPATIBLE=root / "compatible",
            FIXUP_STATE_DIR=root / "fixups",
        ):
            fixups.reset_sm8250_output_volume()
        return routes.read_text() if routes.exists() else None

    def test_card_outputs_are_reset_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(self.reset(root, self.OTHER + self.SPEAKER, b"qcom,sm8250"), self.OTHER)
            self.assertEqual(
                self.reset(root, self.OTHER + self.SPEAKER, b"qcom,sm8250"), self.OTHER + self.SPEAKER
            )

    def test_a_failed_write_drops_the_louder_routes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            text = self.OTHER + self.SPEAKER
            with patch.object(fixups.os, "replace", side_effect=OSError):
                self.assertIsNone(self.reset(root, text, b"qcom,sm8250"))

    def test_a_failure_does_not_stop_the_other_fixups(self):
        with patch.multiple(
            fixups,
            reset_sm8250_output_volume=DEFAULT,
            fix_desktop_ownership=DEFAULT,
            strip_compat_wildcard=DEFAULT,
            migrate_sddm_autologin=DEFAULT,
            migrate_default_locale=DEFAULT,
            separate_rtkit_uid=DEFAULT,
        ) as mocks:
            mocks["reset_sm8250_output_volume"].side_effect = OSError
            fixups.main()
            for mock in mocks.values():
                mock.assert_called_once()

    def test_a_rollback_resets_again(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            text = self.OTHER + self.SPEAKER
            self.assertEqual(self.reset(root, text, b"qcom,sm8250", state=1), self.OTHER)
            self.assertEqual(self.reset(root, text, b"qcom,sm8250", state=1), text)
            self.assertEqual(self.reset(root, text, b"qcom,sm8250", state=2), self.OTHER)

    def test_nothing_saves_the_alsa_state(self):
        units = Path(__file__).parents[1] / "system_files/usr/lib/systemd/system"
        for unit in ("alsa-restore", "alsa-state"):
            text = (units / f"{unit}.service.d/10-armada-sm8250.conf").read_text()
            self.assertIn("ConditionFirmware=!device-tree-compatible(qcom,sm8250)", text)

    def test_other_socs_are_left_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            text = self.OTHER + self.SPEAKER
            self.assertEqual(self.reset(Path(tmp), text, b"qcom,sm8550"), text)

    def test_no_device_tree(self):
        with tempfile.TemporaryDirectory() as tmp:
            text = self.OTHER + self.SPEAKER
            self.assertEqual(self.reset(Path(tmp), text, None), text)

    def test_fresh_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(self.reset(Path(tmp), None, b"qcom,sm8250"))
            self.assertTrue((Path(tmp) / "fixups/sm8250-output-volume-reset").exists())


if __name__ == "__main__":
    unittest.main()
