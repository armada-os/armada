#!/usr/bin/env python3
"""armada-gamepad-motion's gyro settings (packages/armada-gamepad-motion/src/armada-gamepad-motion.c), compiled with the C compiler around a small test main:
the four gyro orientations Armada Control offers parse as rotations and anything else is refused as InputPlumber refuses it, the orientation turns gyro
samples and leaves accelerometer samples alone, and --no-gyro is accepted. The gyro stillness calibration learns a resting offset in the time
InputPlumber's gyro_bias.rs tests allow, passes motion through, restarts after a stream pause and skips all-zero reports, and relearns a changed offset under the Odin 3 Portal's resting noise. Skipped without a C compiler."""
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

CALIBRATION_MAIN = r"""
#include <assert.h>
#define DT 0.005
static const double OFFSET[3] = {0.0002, 0.0105, 0.0026};
static void still(double t, double rate[3]) { (void)t; memcpy(rate, OFFSET, sizeof OFFSET); }
static void flat(double t, double accel[3]) { (void)t; accel[0] = 0; accel[1] = 0; accel[2] = STANDARD_GRAVITY; }
static double swing(double t) { return 20 * M_PI / 180 * sin(2 * M_PI * t); }
static void swinging(double t, double rate[3]) { still(t, rate); rate[0] += swing(t); }
static void tilting(double t, double accel[3]) {
    double angle = 20 * M_PI / 180 / (2 * M_PI) * (1 - cos(2 * M_PI * t));
    accel[0] = 0; accel[1] = STANDARD_GRAVITY * sin(angle); accel[2] = STANDARD_GRAVITY * cos(angle);
}
static void zero(double t, double v[3]) { (void)t; v[0] = v[1] = v[2] = 0; }
/* 200 Hz gyro plus alternating noise, an accelerometer sample before each; out is the last corrected sample and in its input */
static void feed(double secs, double noise, void (*rate)(double, double[3]), void (*gravity)(double, double[3]),
                 double in[3], double out[3]) {
    for (int i = 0; i < (int)(secs / DT); i++) {
        double t = i * DT, accel[3];
        gravity(t, accel);
        calibration_accel(accel);
        rate(t, in);
        for (int a = 0; a < 3; a++) in[a] += (i % 2 ? -1 : 1) * noise;
        memcpy(out, in, 3 * sizeof *in);
        calibration_apply(out, DT);
    }
}
static void reset(void) { cal = (struct gyro_calibration)GYRO_CALIBRATION_START; }
static double gauss(void) { return sqrt(-2 * log((rand() + 1.0) / (RAND_MAX + 2.0))) * cos(2 * M_PI * rand() / RAND_MAX); }
/* Odin 3 Portal at rest: gyro noise in deg/s per axis, accelerometer noise in g, tilted 29 degrees */
static const double PORTAL_GYRO_SD[3] = {0.35, 0.26, 0.94};
static void feed_portal(double secs, const double offset_dps[3], double noise_scale, double swing_dps) {
    for (int i = 0; i < (int)(secs / DT); i++) {
        double t = i * DT, accel[3] = {-4.73, -0.37, 8.58}, gyro[3];
        for (int a = 0; a < 3; a++) {
            accel[a] += STANDARD_GRAVITY * 0.0015 * noise_scale * gauss() + (a == 1 ? swing_dps / 20 * sin(2 * M_PI * t) : 0);
            gyro[a] = (offset_dps[a] + PORTAL_GYRO_SD[a] * noise_scale * gauss() + swing_dps * sin(2 * M_PI * t + a)) * M_PI / 180;
        }
        calibration_accel(accel);
        calibration_apply(gyro, DT);
    }
}
/* flat turning, 1 deg/s either side of mean_dps once a second, which the accelerometer cannot see */
static void feed_portal_yaw(double secs, double mean_dps) {
    for (int i = 0; i < (int)(secs / DT); i++) {
        double accel[3] = {-4.73, -0.37, 8.58}, gyro[3];
        for (int a = 0; a < 3; a++) {
            accel[a] += STANDARD_GRAVITY * 0.0015 * gauss();
            gyro[a] = (PORTAL_GYRO_SD[a] * gauss() + (a == 2 ? mean_dps + sin(2 * M_PI * i * DT) : 0)) * M_PI / 180;
        }
        calibration_accel(accel);
        calibration_apply(gyro, DT);
    }
}
static double bias_rad(int axis) { return cal.bias[axis] * M_PI / 180; }
int main(void) {
    double in[3], out[3], learned[3];

    /* passes samples through before learning, then converges within 10 s like gyro_bias.rs learns_offset_when_still */
    reset();
    feed(1.0, 0, still, flat, in, out);
    assert(memcmp(in, out, sizeof in) == 0);
    reset();
    feed(10.0, 0.0005, still, flat, in, out);
    for (int a = 0; a < 3; a++) assert(fabs(bias_rad(a) - OFFSET[a]) < 1e-5 && fabs(out[a]) < 0.0005 + 1e-5);

    /* a sensor noisier than the initial floor, 2.3 deg/s peak to peak, within 30 s */
    reset();
    feed(30.0, 0.02, still, flat, in, out);
    assert(fabs(bias_rad(1) - OFFSET[1]) < 1e-4);

    /* motion after calibrating: bias kept, samples pass through less the bias */
    reset();
    feed(10.0, 0.0005, still, flat, in, out);
    memcpy(learned, cal.bias, sizeof learned);
    for (int i = 0; i < 2000; i++) {
        double t = i * DT, accel[3];
        tilting(t, accel);
        calibration_accel(accel);
        swinging(t, in);
        memcpy(out, in, sizeof in);
        calibration_apply(out, DT);
        for (int a = 0; a < 3; a++) assert(fabs(out[a] - (in[a] - bias_rad(a))) < 1e-12);
    }
    /* the first moving samples still land in the last still window */
    for (int a = 0; a < 3; a++) assert(fabs(cal.bias[a] - learned[a]) < 0.01);

    /* a pause longer than 100 ms every 1.5 s keeps any window short of 2 s; without pauses the same stream learns */
    for (int pauses = 1; pauses >= 0; pauses--) {
        reset();
        double t = 100;
        for (int i = 0; i < 800; i++) {
            t += pauses && i % 300 == 299 ? 0.15 : DT;
            flat(t, in);
            calibration_accel(in);
            memcpy(out, OFFSET, sizeof out);
            calibration_apply(out, gyro_sample_interval(t));
        }
        assert(pauses ? all_zero(cal.bias) : !all_zero(cal.bias));
    }

    /* all-zero reports from a stopped sensor */
    reset();
    feed(10.0, 0.0005, still, flat, in, out);
    memcpy(learned, cal.bias, sizeof learned);
    feed(10.0, 0, zero, zero, in, out);
    assert(memcmp(cal.bias, learned, sizeof learned) == 0 && all_zero(out));

    /* a quieter start, motion, then 45 s at rest with a 1.2 deg/s offset and the Portal's usual noise */
    reset();
    srand(1);
    const double startup[3] = {0.087, -0.052, -0.199}, resting[3] = {-0.94, -1.22, 0.34};
    feed_portal(30.0, startup, 0.4, 0);
    feed_portal(20.0, startup, 1, 40);
    feed_portal(45.0, resting, 1, 0);
    for (int a = 0; a < 3; a++) assert(fabs(cal.bias[a] - resting[a]) < 0.1);

    /* slow turning with the Portal's noise is not learned as an offset, before or after calibrating */
    reset();
    feed_portal_yaw(60.0, 2);
    assert(all_zero(cal.bias));
    feed_portal(45.0, resting, 1, 0);
    memcpy(learned, cal.bias, sizeof learned);
    feed_portal_yaw(60.0, 2);
    for (int a = 0; a < 3; a++) assert(fabs(cal.bias[a] - learned[a]) < 0.15);

    /* end to end: --gyro-auto-calibration removes the learned offset before the motion node */
    int ends[2];
    assert(pipe(ends) == 0);
    motion_fd = ends[1];
    float rate = 0;
    char *argv[] = {"t", "--gyro-auto-calibration", NULL};
    parse_args(2, argv, &rate);
    assert(gyro_auto_calibration);
    reset();
    feed(10.0, 0.0005, still, flat, in, out);
    on_measurement(NULL, 0.0002f, 0.0105f, 0.0026f, (void *)(long)GYRO);
    struct input_event ev[5];
    assert(read(ends[0], ev, sizeof ev) == (ssize_t)sizeof ev);
    assert(ev[0].value == 0 && ev[1].value == 0 && ev[2].value == 0);
    puts("armada-gamepad-motion: ok");
    return 0;
}
"""


def run_test_main(case, main):
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "test.c"
        source.write_text(f'#define ARMADA_GAMEPAD_MOTION_TEST 1\n#include "{SOURCE}"\n{main}', encoding="utf-8")
        exe = os.path.join(tmp, "test")
        subprocess.run(["cc", "-O1", "-Wall", "-Wno-unused-function", "-o", exe, str(source), "-ldl", "-lm"], check=True)
        run = subprocess.run([exe], capture_output=True, text=True, timeout=60)
        case.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        case.assertIn("armada-gamepad-motion: ok", run.stdout)


@unittest.skipUnless(shutil.which("cc"), "needs a C compiler")
class GamepadMotion(unittest.TestCase):
    def test_gyro_settings(self):
        run_test_main(self, TEST_MAIN)

    def test_gyro_auto_calibration(self):
        run_test_main(self, CALIBRATION_MAIN)


if __name__ == "__main__":
    unittest.main()
