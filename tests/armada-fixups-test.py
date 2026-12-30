import importlib.machinery
import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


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


if __name__ == "__main__":
    unittest.main()
