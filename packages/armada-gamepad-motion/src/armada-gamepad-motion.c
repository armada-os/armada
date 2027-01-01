/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * Feeds the Snapdragon Sensor Core IMU into the rsinput motion node (motion_sensors=1). libssc and
 * GLib are loaded at runtime with the calls InputPlumber's SSC driver uses (Armada inputplumber 0005).
 */
#include <dirent.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <linux/input.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#define ACCEL_RES_PER_G   4096.0
#define GYRO_RES_PER_DPS  16.0
#define STANDARD_GRAVITY  9.80665
#define MOTION_PHYS       "rsinput-gamepad/input1"
/* A longer pause in the gyro stream restarts the stillness window. */
#define MAX_STREAM_GAP_SECS 0.1

typedef struct { unsigned int domain; int code; char *message; } GError;
typedef int (*FnIteration)(void *context, int may_block);
typedef void (*FnSignalConnect)(void *instance, const char *signal, void (*handler)(void),
                                void *data, void *destroy, unsigned int flags);
typedef void *(*FnSensorNew)(void *cancellable, GError **error);
typedef unsigned int (*FnSensorOpen)(void *sensor, void *cancellable, GError **error);
typedef void (*FnSetRate)(void *sensor, float rate);

enum sensor_kind { ACCEL, GYRO };

static int motion_fd = -1;
static int raw_mode;
static double matrix[9] = { 1, 0, 0, 0, 1, 0, 0, 0, 1 };
static double accel_offset[3] = { 0, 0, 0 };
static double accel_scale[3] = { 1, 1, 1 };
static double gyro_correction[9] = { 1, 0, 0, 0, 1, 0, 0, 0, 1 };
static int gyro_off;
static int gyro_auto_calibration;
static double nominal_gyro_interval = 1.0 / 200.0;

/*
 * Gyro zero-rate offset learned whenever the device holds still: the stillness calibration of
 * GamepadMotionHelpers (github.com/JibbSmart/GamepadMotionHelpers, f1a76007, MIT, see
 * LICENSE-GamepadMotionHelpers), Copyright (c) 2020-2023 Julian "Jibb" Smart, ported by way of
 * Armada inputplumber 0006 (src/drivers/gyro_bias.rs), with fixed noise floors instead of adaptive ones.
 */
#define CAL_MIN_SAMPLES             10
#define CAL_MIN_COLLECTION_SECS     0.5
#define CAL_MIN_CORRECTION_SECS     2.0
#define CAL_MAX_ERROR               2.0
#define CAL_ERROR_CLIMB_RATE        0.1
#define CAL_ERROR_DROP_ON_RECALIBRATE 0.1
#define CAL_EASE_IN_SECS            3.0
#define CAL_HALF_TIME_SECS          0.1
#define CAL_CONFIDENCE_RATE         1.0
/* Fixed noise floors (StillnessGyroDelta, StillnessAccelDelta) from Odin 3 Portal still captures, deg/s and g. */
#define CAL_STILL_GYRO_DELTA        4.0
#define CAL_STILL_ACCEL_DELTA       0.01
/* Slow turning hides under the noise floor but moves the gyro's short averages; at rest theirs span 0.8 deg/s. */
#define CAL_AVERAGE_SECS            0.25
#define CAL_STILL_AVERAGE_DELTA     1.2
/* Without a fresh accelerometer sample stillness cannot be judged. */
#define CAL_MAX_ACCEL_AGE_SECS      0.1

struct still_window {
    unsigned int samples;
    double secs;
    double min_gyro[3], max_gyro[3], mean_gyro[3], min_accel[3], max_accel[3];
    unsigned int averages, average_samples;
    double average_secs, average_sum[3], min_average[3], max_average[3];
};

struct gyro_calibration {
    struct still_window window;
    double min_gyro_delta[3], min_accel_delta[3];
    double threshold, confidence, steady_secs;
    double bias[3]; /* deg/s */
    double accel[3]; /* g */
    int have_accel;
    double accel_age;
    double last_gyro_time; /* 0 until the first gyro sample */
};

#define GYRO_CALIBRATION_START { .threshold = 1.0 }

static struct gyro_calibration cal = GYRO_CALIBRATION_START;

static int all_finite(const double v[3])
{
    return isfinite(v[0]) && isfinite(v[1]) && isfinite(v[2]);
}

static int all_zero(const double v[3])
{
    return v[0] == 0 && v[1] == 0 && v[2] == 0;
}

static void window_add_average(struct still_window *w, const double gyro[3], double dt)
{
    for (int i = 0; i < 3; i++)
        w->average_sum[i] += gyro[i];
    w->average_samples++;
    w->average_secs += dt;
    if (w->average_secs < CAL_AVERAGE_SECS)
        return;
    for (int i = 0; i < 3; i++) {
        double average = w->average_sum[i] / w->average_samples;
        w->min_average[i] = w->averages ? fmin(w->min_average[i], average) : average;
        w->max_average[i] = w->averages ? fmax(w->max_average[i], average) : average;
        w->average_sum[i] = 0;
    }
    w->averages++;
    w->average_samples = 0;
    w->average_secs = 0;
}

static void window_add(struct still_window *w, const double gyro[3], const double accel[3], double dt)
{
    window_add_average(w, gyro, dt);
    w->secs += dt;
    if (w->samples++ == 0) {
        memcpy(w->min_gyro, gyro, sizeof w->min_gyro);
        memcpy(w->max_gyro, gyro, sizeof w->max_gyro);
        memcpy(w->mean_gyro, gyro, sizeof w->mean_gyro);
        memcpy(w->min_accel, accel, sizeof w->min_accel);
        memcpy(w->max_accel, accel, sizeof w->max_accel);
        return;
    }
    for (int i = 0; i < 3; i++) {
        w->min_gyro[i] = fmin(w->min_gyro[i], gyro[i]);
        w->max_gyro[i] = fmax(w->max_gyro[i], gyro[i]);
        w->mean_gyro[i] += (gyro[i] - w->mean_gyro[i]) / w->samples;
        w->min_accel[i] = fmin(w->min_accel[i], accel[i]);
        w->max_accel[i] = fmax(w->max_accel[i], accel[i]);
    }
}

static void calibration_restart(void)
{
    cal.window = (struct still_window){ 0 };
}

static void calibration_accel(const double sample[3])
{
    if (!all_finite(sample))
        return;
    for (int i = 0; i < 3; i++)
        cal.accel[i] = sample[i] / STANDARD_GRAVITY;
    cal.have_accel = 1;
    cal.accel_age = 0;
}

static void climb_threshold(double dt)
{
    cal.threshold = fmin(cal.threshold + CAL_ERROR_CLIMB_RATE * dt, CAL_MAX_ERROR);
}

static void calibration_correct(double dt)
{
    cal.steady_secs = fmin(cal.steady_secs + dt, CAL_EASE_IN_SECS);
    double ease_in = cal.steady_secs / CAL_EASE_IN_SECS;
    double half_time = CAL_HALF_TIME_SECS * cal.confidence;
    double keep = half_time <= 0 ? 0 : exp2(-ease_in * dt / half_time);
    for (int i = 0; i < 3; i++)
        cal.bias[i] = cal.window.mean_gyro[i] + (cal.bias[i] - cal.window.mean_gyro[i]) * keep;
    if (cal.confidence == 0)
        fprintf(stderr, "armada-gamepad-motion: gyro bias learned: %.3f %.3f %.3f deg/s\n", cal.bias[0], cal.bias[1],
                cal.bias[2]);
    cal.confidence = fmin(cal.confidence + dt * CAL_CONFIDENCE_RATE, 1.0);
}

static void calibration_observe(const double gyro[3], double dt)
{
    if (isnan(dt) || dt < 0) {
        calibration_restart();
        return;
    }
    cal.accel_age += dt;
    if (!cal.have_accel || cal.accel_age > CAL_MAX_ACCEL_AGE_SECS) {
        calibration_restart();
        return;
    }
    window_add(&cal.window, gyro, cal.accel, dt);
    double gyro_delta[3], accel_delta[3];
    for (int i = 0; i < 3; i++) {
        gyro_delta[i] = cal.window.max_gyro[i] - cal.window.min_gyro[i];
        accel_delta[i] = cal.window.max_accel[i] - cal.window.min_accel[i];
    }
    /* Adaptive floors stop rising once confident and end below this sensor's still noise. */
    for (int i = 0; i < 3; i++) {
        cal.min_gyro_delta[i] = CAL_STILL_GYRO_DELTA;
        cal.min_accel_delta[i] = CAL_STILL_ACCEL_DELTA;
    }
    if (cal.window.samples < CAL_MIN_SAMPLES || cal.window.secs < CAL_MIN_COLLECTION_SECS) {
        climb_threshold(dt);
        return;
    }
    for (int i = 0; i < 3; i++) {
        cal.min_gyro_delta[i] = fmin(cal.min_gyro_delta[i], gyro_delta[i]);
        cal.min_accel_delta[i] = fmin(cal.min_accel_delta[i], accel_delta[i]);
    }
    int still = 1;
    for (int i = 0; i < 3; i++)
        still &= gyro_delta[i] <= cal.min_gyro_delta[i] * cal.threshold &&
                 accel_delta[i] <= cal.min_accel_delta[i] * cal.threshold &&
                 cal.window.max_average[i] - cal.window.min_average[i] <= CAL_STILL_AVERAGE_DELTA;
    if (still) {
        if (cal.window.secs >= CAL_MIN_CORRECTION_SECS)
            calibration_correct(dt);
        else
            climb_threshold(dt);
    } else if (cal.steady_secs > 0) {
        cal.threshold = fmax(cal.threshold - CAL_ERROR_DROP_ON_RECALIBRATE, 1.0);
        cal.steady_secs = 0;
        calibration_restart();
    } else {
        climb_threshold(dt);
        calibration_restart();
    }
}

/* Removes the learned bias from a gyro sample in rad/s; dt is the time since the previous one. */
static void calibration_apply(double sample[3], double dt)
{
    /* All-zero reports come from a sensor that is not running. */
    if (all_zero(sample) && cal.have_accel && all_zero(cal.accel))
        return;
    if (all_finite(sample)) {
        double degrees[3];
        for (int i = 0; i < 3; i++)
            degrees[i] = sample[i] * 180.0 / M_PI;
        calibration_observe(degrees, dt);
    } else {
        cal.accel_age += fmax(dt, 0);
        calibration_restart();
    }
    for (int i = 0; i < 3; i++)
        sample[i] -= cal.bias[i] * M_PI / 180.0;
}

static double gyro_sample_interval(double now)
{
    double last = cal.last_gyro_time;
    cal.last_gyro_time = now;
    if (last == 0)
        return nominal_gyro_interval;
    if (now - last > MAX_STREAM_GAP_SECS) {
        calibration_restart();
        return nominal_gyro_interval;
    }
    return now - last;
}

static double monotonic_secs(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec + ts.tv_nsec / 1e9;
}

static void *load(const char *soname)
{
    void *handle = dlopen(soname, RTLD_NOW | RTLD_GLOBAL);
    if (!handle) {
        fprintf(stderr, "dlopen %s: %s\n", soname, dlerror());
        exit(1);
    }
    return handle;
}

static void *symbol(void *handle, const char *name, int required)
{
    void *sym = dlsym(handle, name);
    if (!sym && required) {
        fprintf(stderr, "missing symbol %s\n", name);
        exit(1);
    }
    return sym;
}

static int open_motion_node(void)
{
    char path[300], phys[64];
    DIR *dir = opendir("/sys/class/input");
    struct dirent *entry;
    int fd = -1;
    while (dir && (entry = readdir(dir)) && fd < 0) {
        if (strncmp(entry->d_name, "event", 5) != 0)
            continue;
        snprintf(path, sizeof path, "/sys/class/input/%s/device/phys", entry->d_name);
        FILE *f = fopen(path, "r");
        if (!f)
            continue;
        if (fgets(phys, sizeof phys, f) && strncmp(phys, MOTION_PHYS, strlen(MOTION_PHYS)) == 0) {
            snprintf(path, sizeof path, "/dev/input/%s", entry->d_name);
            fd = open(path, O_WRONLY | O_CLOEXEC);
        }
        fclose(f);
    }
    if (dir)
        closedir(dir);
    return fd;
}

static void write_sample(unsigned int first_axis, const double counts[3])
{
    struct input_event ev[5];
    struct timespec ts;
    memset(ev, 0, sizeof ev);
    for (int i = 0; i < 3; i++) {
        ev[i].type = EV_ABS;
        ev[i].code = first_axis + i;
        ev[i].value = (int)lround(counts[i]);
    }
    clock_gettime(CLOCK_MONOTONIC, &ts);
    ev[3].type = EV_MSC;
    ev[3].code = MSC_TIMESTAMP;
    ev[3].value = (int)(ts.tv_sec * 1000000LL + ts.tv_nsec / 1000);
    ev[4].type = EV_SYN;
    ev[4].code = SYN_REPORT;
    if (write(motion_fd, ev, sizeof ev) != (ssize_t)sizeof ev) {
        perror("write motion node");
        exit(1);
    }
}

static void on_measurement(void *sensor, float x, float y, float z, void *data)
{
    enum sensor_kind kind = (enum sensor_kind)(long)data;
    double in[3] = { x, y, z };
    double out[3];
    (void)sensor;
    if (raw_mode) {
        printf("%s %.4f %.4f %.4f\n", kind == ACCEL ? "accel" : "gyro", x, y, z);
        fflush(stdout);
        return;
    }
    if (gyro_auto_calibration && kind == ACCEL)
        calibration_accel(in);
    if (gyro_auto_calibration && kind == GYRO)
        calibration_apply(in, gyro_sample_interval(monotonic_secs()));
    if (kind == ACCEL)
        for (int i = 0; i < 3; i++)
            in[i] = (in[i] - accel_offset[i]) * accel_scale[i];
    if (kind == GYRO) {
        double v[3] = { in[0], in[1], in[2] };
        for (int r = 0; r < 3; r++)
            in[r] = gyro_correction[r * 3] * v[0] + gyro_correction[r * 3 + 1] * v[1] + gyro_correction[r * 3 + 2] * v[2];
    }
    for (int r = 0; r < 3; r++) {
        out[r] = matrix[r * 3] * in[0] + matrix[r * 3 + 1] * in[1] + matrix[r * 3 + 2] * in[2];
        out[r] *= kind == ACCEL ? ACCEL_RES_PER_G / STANDARD_GRAVITY : GYRO_RES_PER_DPS * 180.0 / M_PI;
    }
    write_sample(kind == ACCEL ? ABS_X : ABS_RX, out);
}

static void parse_vector(const char *text, double vec[3], const char *option)
{
    if (sscanf(text, "%lf,%lf,%lf", &vec[0], &vec[1], &vec[2]) != 3) {
        fprintf(stderr, "%s needs 3 comma-separated numbers\n", option);
        exit(2);
    }
}

/* Same rules as InputPlumber's parse_mount_matrix (Armada inputplumber 0009). */
static int parse_rotation(const char *text, double m[9])
{
    char tail;
    if (sscanf(text, " %lf , %lf , %lf ; %lf , %lf , %lf ; %lf , %lf , %lf %c", &m[0], &m[1], &m[2], &m[3], &m[4],
               &m[5], &m[6], &m[7], &m[8], &tail) != 9)
        return 0;
    for (int i = 0; i < 3; i++)
        for (int j = 0; j < 3; j++) {
            double dot = m[i * 3] * m[j * 3] + m[i * 3 + 1] * m[j * 3 + 1] + m[i * 3 + 2] * m[j * 3 + 2];
            if (fabs(dot - (i == j)) > 1e-3)
                return 0;
        }
    double det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    return det > 0;
}

static void parse_args(int argc, char **argv, float *rate)
{
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--raw") == 0) {
            raw_mode = 1;
        } else if (strcmp(argv[i], "--rate") == 0 && i + 1 < argc) {
            *rate = strtof(argv[++i], NULL);
        } else if (strcmp(argv[i], "--matrix") == 0 && i + 1 < argc) {
            if (sscanf(argv[++i], "%lf,%lf,%lf,%lf,%lf,%lf,%lf,%lf,%lf", &matrix[0], &matrix[1], &matrix[2],
                       &matrix[3], &matrix[4], &matrix[5], &matrix[6], &matrix[7], &matrix[8]) != 9) {
                fprintf(stderr, "--matrix needs 9 comma-separated numbers\n");
                exit(2);
            }
        } else if (strcmp(argv[i], "--accel-offset") == 0 && i + 1 < argc) {
            parse_vector(argv[++i], accel_offset, "--accel-offset");
        } else if (strcmp(argv[i], "--accel-scale") == 0 && i + 1 < argc) {
            parse_vector(argv[++i], accel_scale, "--accel-scale");
        } else if (strcmp(argv[i], "--gyro-correction") == 0 && i + 1 < argc) {
            double m[9];
            if (parse_rotation(argv[++i], m))
                memcpy(gyro_correction, m, sizeof m);
            else
                fprintf(stderr, "ignoring --gyro-correction %s: not a rotation matrix\n", argv[i]);
        } else if (strcmp(argv[i], "--no-gyro") == 0) {
            gyro_off = 1;
        } else if (strcmp(argv[i], "--gyro-auto-calibration") == 0) {
            gyro_auto_calibration = 1;
        } else {
            fprintf(stderr, "usage: %s [--raw] [--rate HZ] [--matrix a,b,c,d,e,f,g,h,i] "
                            "[--accel-offset x,y,z] [--accel-scale x,y,z] "
                            "[--gyro-correction \"a,b,c;d,e,f;g,h,i\"] [--no-gyro] [--gyro-auto-calibration]\n", argv[0]);
            exit(2);
        }
    }
}

#ifndef ARMADA_GAMEPAD_MOTION_TEST
int main(int argc, char **argv)
{
    float rate = 200.0f;
    parse_args(argc, argv, &rate);
    nominal_gyro_interval = 1.0 / rate;
    if (!raw_mode && (motion_fd = open_motion_node()) < 0) {
        fprintf(stderr, "no input node with phys %s; load rsinput with motion_sensors=1\n", MOTION_PHYS);
        return 1;
    }
    void *glib = load("libglib-2.0.so.0");
    void *gobject = load("libgobject-2.0.so.0");
    load("libgio-2.0.so.0");
    void *ssc = load("libssc.so.2");
    FnIteration iterate = symbol(glib, "g_main_context_iteration", 1);
    FnSignalConnect connect = symbol(gobject, "g_signal_connect_data", 1);
    FnSetRate set_rate = symbol(ssc, "ssc_sensor_set_sample_rate", 0);
    const char *names[2][2] = {
        { "ssc_sensor_accelerometer_new_sync", "ssc_sensor_accelerometer_open_sync" },
        { "ssc_sensor_gyroscope_new_sync", "ssc_sensor_gyroscope_open_sync" },
    };
    for (long kind = ACCEL; kind <= (gyro_off ? ACCEL : GYRO); kind++) {
        GError *error = NULL;
        void *sensor = ((FnSensorNew)symbol(ssc, names[kind][0], 1))(NULL, &error);
        if (!sensor) {
            fprintf(stderr, "%s: %s\n", names[kind][0], error ? error->message : "failed");
            return 1;
        }
        if (set_rate)
            set_rate(sensor, rate);
        connect(sensor, "measurement", (void (*)(void))on_measurement, (void *)kind, NULL, 0);
        if (!((FnSensorOpen)symbol(ssc, names[kind][1], 1))(sensor, NULL, &error)) {
            fprintf(stderr, "%s: %s\n", names[kind][1], error ? error->message : "failed");
            return 1;
        }
    }
    fprintf(stderr, "armada-gamepad-motion: accelerometer%s open at %.0f Hz%s\n", gyro_off ? "" : " and gyroscope",
            rate, raw_mode ? " (raw)" : "");
    for (;;)
        iterate(NULL, 1);
}
#endif
