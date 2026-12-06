#!/usr/bin/env python3
"""armada-fossilize-skip, which stands in for Steam's shader replay."""
import os
import struct
import subprocess
import sys
import unittest

from shader_fixture import APPID, LIBEXEC, Fixture

SKIP = LIBEXEC / "armada-fossilize-skip"


@unittest.skipUnless(hasattr(os, "memfd_create"), "needs Linux")
class ReplayTest(Fixture):
    def replay(self, magic=0x19BCDE1D, appid=APPID):
        shmem = os.memfd_create("block", 0)
        self.addCleanup(os.close, shmem)
        os.ftruncate(shmem, 4096)
        os.pwrite(shmem, struct.pack("<I", magic), 0)
        args = [f"{self.cache(appid)}/fozpipelinesv6/steam_pipeline_cache.foz", "--shmem-fd", str(shmem)]
        environment = self.environment(FOSSILIZE_REPLAY_WRAPPER=str(SKIP),
                                       FOSSILIZE_REPLAY_WRAPPER_ORIGINAL_APP=str(self.original))
        result = subprocess.run(self.command(SKIP, args), env=environment, pass_fds=(shmem,),
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        words = [struct.unpack("<I", os.pread(shmem, 4, offset))[0] for offset in (12, 84, 108, 112, 116)]
        return result.stdout.split(), words, args

    def test_a_game_armada_compiles_is_reported_done_without_replaying(self):
        output, words, _ = self.replay()
        self.assertEqual(output, [])
        self.assertEqual(words, [1, 1, 1, 1, 1])

    def test_other_games_get_steams_replay(self):
        self.enable(False)
        output, words, args = self.replay()
        self.assertEqual(output, ["original", *args])
        self.assertEqual(words, [0, 0, 0, 0, 0])

    def test_an_unknown_control_block_gets_steams_replay(self):
        output, words, args = self.replay(magic=1)
        self.assertEqual(output, ["original", *args])


if __name__ == "__main__":
    unittest.main()
