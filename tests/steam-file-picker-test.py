#!/usr/bin/env python3
import importlib.machinery
import importlib.util
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
PATH = ROOT / "system_files/usr/libexec/armada/steam-file-picker"
sys.modules.setdefault("websocket", types.ModuleType("websocket"))
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "system_files/usr/lib/armada"))
import armada_steam_ui  # noqa: E402,F401  Imported first so the installed copy does not win.

LOADER = importlib.machinery.SourceFileLoader("steam_file_picker", str(PATH))
picker = importlib.util.module_from_spec(importlib.util.spec_from_loader("steam_file_picker", LOADER))
LOADER.exec_module(picker)


class PortalCallTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name

    def test_browse_for_a_program(self):
        self.assertEqual(
            picker.portal_call({
                "strTitle": "Select a program",
                "strInitialFile": "",
                "rgFilters": [
                    {"strFileTypeName": "Programs", "rFilePatterns": ["*.exe", "*.sh"], "bUseAsDefault": True},
                    {"strFileTypeName": "All Files", "rFilePatterns": ["*"]},
                ],
            }),
            ("OpenFile", "Select a program",
             {"filters": [("Programs", [(0, "*.exe"), (0, "*.sh")]), ("All Files", [(0, "*")])]}),
        )

    def test_a_folder_is_chosen_starting_in_the_given_one(self):
        self.assertEqual(
            picker.portal_call({"strTitle": "Folder", "strInitialFile": self.folder, "bChooseDirectory": True,
                                "rgFilters": [{"strFileTypeName": "All", "rFilePatterns": ["*"]}]}),
            ("OpenFile", "Folder", {"current_folder": self.folder, "directory": True}),
        )

    def test_a_file_starts_in_its_folder(self):
        self.assertEqual(picker.portal_call({"strInitialFile": f"{self.folder}/game.sh"}),
                         ("OpenFile", "", {"current_folder": self.folder}))

    def test_saving_keeps_the_proposed_name(self):
        self.assertEqual(picker.portal_call({"bSaveMode": True, "strInitialFile": "clip.mp4"}),
                         ("SaveFile", "", {"current_name": "clip.mp4"}))
        self.assertEqual(
            picker.portal_call({"bSaveMode": True, "bChooseDirectory": True, "strInitialFile": f"{self.folder}/a.png"}),
            ("SaveFile", "", {"current_name": "a.png", "current_folder": self.folder}),
        )

    def test_a_missing_or_relative_start_folder_is_left_out(self):
        for start in ("/nonexistent/armada/game.sh", "relative/game.sh", "."):
            self.assertEqual(picker.portal_call({"strInitialFile": start}), ("OpenFile", "", {}))

    def test_unknown_and_malformed_options_are_ignored(self):
        for options in (None, [], "text", {"strTitle": 5, "strInitialFile": 7, "rgFilters": "x", "bSaveMode": "yes",
                                           "bChooseDirectory": 1, "bFuture": True},
                        {"rgFilters": [None, {}, {"rFilePatterns": "*"}, {"rFilePatterns": [3, ""]}]}):
            self.assertEqual(picker.portal_call(options), ("OpenFile", "", {}))

    def test_a_filter_without_a_name_shows_its_patterns(self):
        self.assertEqual(picker.portal_call({"rgFilters": [{"rFilePatterns": ["*.tga", "*.png"]}]})[2],
                         {"filters": [("*.tga *.png", [(0, "*.tga"), (0, "*.png")])]})


class RequestsTest(unittest.TestCase):
    def test_each_answer_goes_back_with_the_next_question(self):
        steam = Mock()
        steam.__enter__ = Mock(return_value=steam)
        steam.__exit__ = Mock(return_value=False)
        steam.ask.side_effect = ['{"strTitle": "One"}', "{}", RuntimeError("gone")]
        answers = iter([{"path": "/a b"}, {"cancelled": True}])
        asked = []

        def answer_to(options, connection):
            self.assertIs(connection, steam.socket.fileno.return_value)
            asked.append(options)
            return next(answers)

        with patch.object(picker.steam_ui, "pages", return_value="pages"), \
                patch.object(picker.steam_ui, "Connection", return_value=steam) as connect:
            with self.assertRaises(RuntimeError):
                picker.requests(answer_to)
        connect.assert_called_once_with("pages", "armadaFilePickerNext")
        steam.__exit__.assert_called_once()
        self.assertEqual(asked, [{"strTitle": "One"}, {}])
        self.assertEqual([call.args[0].rsplit(")(", 1)[1] for call in steam.ask.call_args_list],
                         ["null)", '{"path": "/a b"})', '{"cancelled": true})'])


if __name__ == "__main__":
    unittest.main()
