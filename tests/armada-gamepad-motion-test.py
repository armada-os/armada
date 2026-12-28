#!/usr/bin/env python3
"""armada-gamepad-motion's gyro settings (packages/armada-gamepad-motion/src/armada-gamepad-motion.c), compiled with the C compiler around a small test main:
the four gyro orientations Armada Control offers parse as rotations and anything else is refused as InputPlumber refuses it, the orientation turns gyro
samples and leaves accelerometer samples alone, and --no-gyro is accepted. Skipped without a C compiler."""
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "packages/armada-gamepad-motion/src/armada-gamepad-motion.c"

TEST_MAIN = r'''
#include <assert.h>
static int check_rotation(const char *text) { double m[9]; return parse_rotation(text, m); }
static void read_sample(int fd, int out[3]) {
    struct input_event ev[5];
    assert(read(fd, ev, sizeof ev) == (ssize_t)sizeof ev);
    for (int i = 0; i < 3; i++) out[i] = ev[i].value;
}
int main(void) {
    /* armada-control's GYRO_ORIENTATIONS */
    assert(check_rotation("1,0,0;0,-1,0;0,0,-1"));
    assert(check_rotation("-1,0,0;0,-1,0;0,0,1"));
    assert(check_rotation("-1,0,0;0,1,0;0,0,-1"));
    assert(check_rotation("1,0,0;0,1,0;0,0,1"));
    /* InputPlumber trims each number: spaces around them are accepted */
    assert(check_rotation("1 ,0,0; 0, -1 ,0 ;0,0, -1 "));
    assert(check_rotation(" 1, 0, 0; 0, 1, 0; 0, 0, 1"));
    assert(!check_rotation("1,0,0;0,1,0;0,0,1 x"));
    /* InputPlumber's rejects_everything_else */
    const char *bad[] = {"", "1,0,0;0,1,0", "1,0,0;0,1,0;0,0,1;1,0,0", "1,0,0,0;0,1,0;0,0,1", "1,0,0;0,1,0;0,0,x",
                         "1,0,0;0,1,0;0,0,-1", "2,0,0;0,1,0;0,0,1", "1,0,0;1,0,0;0,0,1"};
    for (unsigned i = 0; i < sizeof bad / sizeof bad[0]; i++) assert(!check_rotation(bad[i]));

    int ends[2];
    assert(pipe(ends) == 0);
    motion_fd = ends[1];
    float rate = 0;
    char *argv[] = {"t", "--gyro-correction", "1,0,0;0,-1,0;0,0,-1", "--no-gyro", NULL};
    parse_args(4, argv, &rate);
    assert(gyro_off);
    int v[3];
    /* gyro: y and z turned by the pitch-roll orientation; 1 rad/s is 16 * 180 / pi counts */
    on_measurement(NULL, 1.0f, 1.0f, 1.0f, (void *)(long)GYRO);
    read_sample(ends[0], v);
    assert(v[0] == 917 && v[1] == -917 && v[2] == -917);
    /* accelerometer: not turned; 9.80665 m/s^2 is 4096 counts */
    on_measurement(NULL, 9.80665f, 9.80665f, 9.80665f, (void *)(long)ACCEL);
    read_sample(ends[0], v);
    assert(v[0] == 4096 && v[1] == 4096 && v[2] == 4096);

    /* a value that is not a rotation leaves the gyro as it was */
    gyro_correction[4] = 1; gyro_correction[8] = 1;
    char *argv2[] = {"t", "--gyro-correction", "1,0,0;0,1,0;0,0,-1", NULL};
    parse_args(3, argv2, &rate);
    on_measurement(NULL, 1.0f, 1.0f, 1.0f, (void *)(long)GYRO);
    read_sample(ends[0], v);
    assert(v[1] == 917 && v[2] == 917);
    puts("armada-gamepad-motion: ok");
    return 0;
}
'''


@unittest.skipUnless(shutil.which("cc"), "needs a C compiler")
class GamepadMotion(unittest.TestCase):
    def test_gyro_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "test.c"
            source.write_text(f'#define ARMADA_GAMEPAD_MOTION_TEST 1\n#include "{SOURCE}"\n{TEST_MAIN}', encoding="utf-8")
            exe = os.path.join(tmp, "test")
            subprocess.run(["cc", "-O1", "-Wall", "-Wno-unused-function", "-o", exe, str(source), "-ldl", "-lm"], check=True)
            run = subprocess.run([exe], capture_output=True, text=True, timeout=30)
            self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
            self.assertIn("armada-gamepad-motion: ok", run.stdout)


if __name__ == "__main__":
    unittest.main()
