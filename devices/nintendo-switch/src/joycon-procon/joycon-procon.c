// SPDX-License-Identifier: GPL-2.0-or-later
/*
 * joycon-procon: the Joy-Cons on a Nintendo Switch's rails (or a Switch
 * Lite's built-in controls), with the console's motion sensor, as one wired
 * Nintendo Switch Pro Controller.
 *
 * The rail driver (joycon-serdev) gives each Joy-Con, or the Lite's
 * controls, a plain evdev device.
 * Steam and the kernel's hid-nintendo only treat a controller as a Nintendo
 * one when it speaks Nintendo's HID protocol, so this creates a uhid device
 * with the Pro Controller's USB IDs and report descriptor and answers that
 * protocol: USB handshake, device info, SPI flash reads (stick and IMU
 * calibration, colors), input modes, player lights, rumble.
 *
 * Inputs: the rail Joy-Cons or Lite controls (evdev, grabbed), the console's
 * accelerometer and gyroscope (IIO buffers: on an hrtimer trigger, or the
 * sensor's own FIFO where the driver has one). The console's IMU
 * calibration comes from hekate's switchroot/switch.cal when present.
 * Outputs: rumble (evdev force feedback) and player/home LEDs on the
 * Joy-Cons.
 */
#define _GNU_SOURCE
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/input.h>
#include <linux/uhid.h>
#include <math.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/inotify.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <sys/timerfd.h>
#include <time.h>
#include <unistd.h>

#define REPORT_PERIOD_MS 10	/* input report and IMU sample rate: 100 Hz */
#define STICK_CENTER 2048
#define STICK_RANGE 1600	/* 12-bit units from center to full tilt */
#define JC_STICK_MAX 32767	/* joycon-serdev's calibrated axis range */
#define TRIGGER_NAME "joycon-procon"
#define CONFIGFS_TRIGGER "/sys/kernel/config/iio/triggers/hrtimer/" TRIGGER_NAME
#define USER_CAL_FILE "/var/lib/armada-switch/joycon-procon-user-cal.bin"
#define CONF_FILE "/etc/armada-switch/joycon-procon.conf"

/* Nintendo Switch Pro Controller, USB HID report descriptor (203 bytes). */
static const uint8_t report_desc[] = {
	0x05, 0x01, 0x15, 0x00, 0x09, 0x04, 0xa1, 0x01, 0x85, 0x30, 0x05, 0x01,
	0x05, 0x09, 0x19, 0x01, 0x29, 0x0a, 0x15, 0x00, 0x25, 0x01, 0x75, 0x01,
	0x95, 0x0a, 0x55, 0x00, 0x65, 0x00, 0x81, 0x02, 0x05, 0x09, 0x19, 0x0b,
	0x29, 0x0e, 0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95, 0x04, 0x81, 0x02,
	0x75, 0x01, 0x95, 0x02, 0x81, 0x03, 0x0b, 0x01, 0x00, 0x01, 0x00, 0xa1,
	0x00, 0x0b, 0x30, 0x00, 0x01, 0x00, 0x0b, 0x31, 0x00, 0x01, 0x00, 0x0b,
	0x32, 0x00, 0x01, 0x00, 0x0b, 0x35, 0x00, 0x01, 0x00, 0x15, 0x00, 0x27,
	0xff, 0xff, 0x00, 0x00, 0x75, 0x10, 0x95, 0x04, 0x81, 0x02, 0xc0, 0x0b,
	0x39, 0x00, 0x01, 0x00, 0x15, 0x00, 0x25, 0x07, 0x35, 0x00, 0x46, 0x3b,
	0x01, 0x65, 0x14, 0x75, 0x04, 0x95, 0x01, 0x81, 0x02, 0x05, 0x09, 0x19,
	0x0f, 0x29, 0x12, 0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95, 0x04, 0x81,
	0x02, 0x75, 0x08, 0x95, 0x34, 0x81, 0x03, 0x06, 0x00, 0xff, 0x85, 0x21,
	0x09, 0x01, 0x75, 0x08, 0x95, 0x3f, 0x81, 0x03, 0x85, 0x81, 0x09, 0x02,
	0x75, 0x08, 0x95, 0x3f, 0x81, 0x03, 0x85, 0x01, 0x09, 0x03, 0x75, 0x08,
	0x95, 0x3f, 0x91, 0x83, 0x85, 0x10, 0x09, 0x04, 0x75, 0x08, 0x95, 0x3f,
	0x91, 0x83, 0x85, 0x80, 0x09, 0x05, 0x75, 0x08, 0x95, 0x3f, 0x91, 0x83,
	0x85, 0x82, 0x09, 0x06, 0x75, 0x08, 0x95, 0x3f, 0x91, 0x83, 0xc0,
};

enum { LEFT, RIGHT, LITE, NRAILS };

struct rail {
	int fd;
	char node[300];		/* /dev/input/eventN */
	char serdev[PATH_MAX];	/* the Joy-Con's serdev device in sysfs */
	int ff_id;
	uint16_t ff_mag;
	struct timespec ff_at;
};

struct imu {
	int fd;
	char sys[PATH_MAX];
	bool big_endian;
	double scale;		/* SI units (m/s^2, rad/s) per LSB */
};

static const char *const rail_name[NRAILS] = {
	"Nintendo Switch Left Joy-Con Serial",
	"Nintendo Switch Right Joy-Con Serial",
	"Nintendo Switch Lite Gamepad",
};

static struct rail rails[NRAILS] = {
	{ .fd = -1, .ff_id = -1 }, { .fd = -1, .ff_id = -1 }, { .fd = -1, .ff_id = -1 },
};
static struct imu accel = { .fd = -1 }, gyro = { .fd = -1 };
static int uhid = -1;
static bool started;
static uint8_t buttons[3];	/* report bytes 3 (right), 4 (shared), 5 (left) */
static int sticks[4];		/* LX, LY, RX, RY as joycon-serdev reports them */
static int16_t acc_raw[3], gyr_raw[3];	/* latest samples, sensor frame */
static int matrix[9] = { 0, 1, 0, -1, 0, 0, 0, 0, 1 };	/* Pro = M * sensor */
static uint8_t timer_byte;
static uint8_t battery_byte = 0x91;
static uint8_t player_lights;
static uint8_t mac[6];
static uint8_t spi[0x10000];
static volatile sig_atomic_t quit;

static void logmsg(const char *fmt, ...)
{
	va_list ap;

	va_start(ap, fmt);
	vfprintf(stderr, fmt, ap);
	va_end(ap);
	fputc('\n', stderr);
}

static int read_file(const char *path, char *buf, size_t n)
{
	int fd = open(path, O_RDONLY | O_CLOEXEC);
	ssize_t r;

	if (fd < 0)
		return -1;
	r = read(fd, buf, n - 1);
	close(fd);
	if (r < 0)
		return -1;
	buf[r] = 0;
	while (r > 0 && isspace((unsigned char)buf[r - 1]))
		buf[--r] = 0;
	return 0;
}

static int write_file(const char *path, const char *val)
{
	int fd = open(path, O_WRONLY | O_CLOEXEC);
	ssize_t r;

	if (fd < 0)
		return -1;
	r = write(fd, val, strlen(val));
	close(fd);
	return r < 0 ? -1 : 0;
}

static long ms_since(const struct timespec *t)
{
	struct timespec now;

	clock_gettime(CLOCK_MONOTONIC, &now);
	return (now.tv_sec - t->tv_sec) * 1000 + (now.tv_nsec - t->tv_nsec) / 1000000;
}

static void put_le16(uint8_t *p, int v)
{
	p[0] = v & 0xff;
	p[1] = (v >> 8) & 0xff;
}

/* Two 12-bit values packed into three bytes, as in the calibration data. */
static void put_pair12(uint8_t *p, int a, int b)
{
	p[0] = a & 0xff;
	p[1] = ((a >> 8) & 0x0f) | ((b & 0x0f) << 4);
	p[2] = (b >> 4) & 0xff;
}

/* --- configuration and calibration ----------------------------------- */

static void load_config(void)
{
	char buf[512], *line, *save = NULL;

	if (read_file(CONF_FILE, buf, sizeof(buf)))
		return;
	for (line = strtok_r(buf, "\n", &save); line; line = strtok_r(NULL, "\n", &save)) {
		int m[9];

		if (sscanf(line, "imu_matrix=%d,%d,%d,%d,%d,%d,%d,%d,%d", &m[0], &m[1],
			   &m[2], &m[3], &m[4], &m[5], &m[6], &m[7], &m[8]) == 9)
			memcpy(matrix, m, sizeof(matrix));
	}
}

static void rotate(const int16_t in[3], int16_t out[3])
{
	for (int i = 0; i < 3; i++) {
		long v = 0;

		for (int j = 0; j < 3; j++)
			v += (long)matrix[i * 3 + j] * in[j];
		out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
	}
}

/*
 * Console IMU calibration from hekate's dump (cal0, same format as a
 * controller's SPI IMU calibration: offsets in raw counts, sensitivity
 * coefficients), used when it agrees with the sensor's actual scale.
 */
static bool load_switch_cal(int acc_off[3], int acc_scl[3], int gyr_off[3], int gyr_scl[3])
{
	static const char *const paths[] = {
		"/run/armada-switch/fat-early/switchroot/switch.cal",
		"/run/armada-switch/fat/switchroot/switch.cal",
	};
	static const char *const keys[] = {
		"acc_cal_off_", "acc_cal_scl_", "gyr_cal_off_", "gyr_cal_scl_",
	};
	int *dst[] = { acc_off, acc_scl, gyr_off, gyr_scl };
	int found = 0;
	char buf[1024];

	for (size_t p = 0; p < sizeof(paths) / sizeof(*paths); p++) {
		if (read_file(paths[p], buf, sizeof(buf)))
			continue;
		for (int k = 0; k < 4; k++) {
			for (int a = 0; a < 3; a++) {
				char key[32], *s;

				snprintf(key, sizeof(key), "%s%c=", keys[k], 'x' + a);
				s = strstr(buf, key);
				if (!s)
					continue;
				dst[k][a] = (int16_t)strtol(s + strlen(key), NULL, 0);
				found++;
			}
		}
		break;
	}
	return found == 12;
}

static void spi_init(void)
{
	int acc_off[3] = { 0 }, gyr_off[3] = { 0 }, acc_scl[3], gyr_scl[3];
	int nom_acc = 16384, nom_gyr = 13371;
	int d_acc_off[3], d_acc_scl[3], d_gyr_off[3], d_gyr_scl[3];
	int r_acc_off[3], r_gyr_off[3];
	int16_t tmp[3], rot[3];
	bool use_dump;
	int fd;

	/*
	 * Nominal coefficients for the raw counts sent: the hosts compute
	 * g = raw * 4 / coeff and dps = raw * 936 / coeff.
	 */
	if (accel.scale > 0)
		nom_acc = (int)lround(4.0 * 9.80665 / accel.scale);
	if (gyro.scale > 0)
		nom_gyr = (int)lround(936.0 * (M_PI / 180.0) / gyro.scale);
	for (int i = 0; i < 3; i++) {
		acc_scl[i] = nom_acc;
		gyr_scl[i] = nom_gyr;
	}

	use_dump = load_switch_cal(d_acc_off, d_acc_scl, d_gyr_off, d_gyr_scl);
	for (int i = 0; use_dump && i < 3; i++) {
		if (abs(d_acc_off[i]) > 2000 || abs(d_gyr_off[i]) > 2000 ||
		    abs(d_acc_scl[i] - nom_acc) > nom_acc * 0.15 ||
		    abs(d_gyr_scl[i] - nom_gyr) > nom_gyr * 0.15)
			use_dump = false;
	}
	if (use_dump) {
		/* Into the Pro frame: offsets rotate, coefficients permute. */
		for (int i = 0; i < 3; i++)
			tmp[i] = d_acc_off[i];
		rotate(tmp, rot);
		for (int i = 0; i < 3; i++)
			r_acc_off[i] = rot[i];
		for (int i = 0; i < 3; i++)
			tmp[i] = d_gyr_off[i];
		rotate(tmp, rot);
		for (int i = 0; i < 3; i++)
			r_gyr_off[i] = rot[i];
		for (int i = 0; i < 3; i++) {
			for (int j = 0; j < 3; j++) {
				if (!matrix[i * 3 + j])
					continue;
				acc_off[i] = r_acc_off[i];
				gyr_off[i] = r_gyr_off[i];
				acc_scl[i] = d_acc_scl[j];
				gyr_scl[i] = d_gyr_scl[j];
			}
		}
		logmsg("IMU calibration from switch.cal");
	} else {
		logmsg("IMU calibration: nominal (accel %d, gyro %d)", nom_acc, nom_gyr);
	}

	memset(spi, 0xff, sizeof(spi));
	spi[0x6012] = 0x03;		/* device type: Pro Controller */
	spi[0x601b] = 0x01;		/* colors at 0x6050 are valid */
	for (int i = 0; i < 3; i++) {
		put_le16(&spi[0x6020 + 2 * i], acc_off[i]);
		put_le16(&spi[0x6026 + 2 * i], acc_scl[i]);
		put_le16(&spi[0x602c + 2 * i], gyr_off[i]);
		put_le16(&spi[0x6032 + 2 * i], gyr_scl[i]);
	}
	/* Factory stick calibration: left is max, center, min; right is center, min, max. */
	put_pair12(&spi[0x603d], STICK_RANGE, STICK_RANGE);
	put_pair12(&spi[0x6040], STICK_CENTER, STICK_CENTER);
	put_pair12(&spi[0x6043], STICK_RANGE, STICK_RANGE);
	put_pair12(&spi[0x6046], STICK_CENTER, STICK_CENTER);
	put_pair12(&spi[0x6049], STICK_RANGE, STICK_RANGE);
	put_pair12(&spi[0x604c], STICK_RANGE, STICK_RANGE);
	/* Colors: body, buttons, left grip, right grip (neon blue and red). */
	static const uint8_t colors[] = {
		0x32, 0x32, 0x32, 0xff, 0xff, 0xff, 0x0a, 0xb9, 0xe6, 0xff, 0x3c, 0x28,
	};
	memcpy(&spi[0x6050], colors, sizeof(colors));
	/* Sensor and stick parameters, the values genuine controllers ship with. */
	static const uint8_t params[] = {
		0x50, 0xfd, 0x00, 0x00, 0xc6, 0x0f, 0x0f, 0x30, 0x61, 0x96, 0x30, 0xf3,
		0xd4, 0x14, 0x54, 0x41, 0x15, 0x54, 0xc7, 0x79, 0x9c, 0x33, 0x36, 0x63,
	};
	memcpy(&spi[0x6080], params, sizeof(params));
	memcpy(&spi[0x6098], params + 6, sizeof(params) - 6);

	/* User calibration written by Steam or games (0x8010-0x803f). */
	fd = open(USER_CAL_FILE, O_RDONLY | O_CLOEXEC);
	if (fd >= 0) {
		if (read(fd, &spi[0x8000], 0x40) != 0x40)
			memset(&spi[0x8000], 0xff, 0x40);
		close(fd);
	}
}

static void save_user_cal(void)
{
	char tmp[] = USER_CAL_FILE ".tmp";
	int fd;

	mkdir("/var/lib/armada-switch", 0755);
	fd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
	if (fd < 0)
		return;
	if (write(fd, &spi[0x8000], 0x40) == 0x40 && fsync(fd) == 0) {
		close(fd);
		rename(tmp, USER_CAL_FILE);
		return;
	}
	close(fd);
	unlink(tmp);
}

/* A stable, locally administered address from the machine ID. */
static void make_mac(void)
{
	char id[64] = "";
	uint32_t h = 2166136261u;

	read_file("/etc/machine-id", id, sizeof(id));
	for (char *c = id; *c; c++)
		h = (h ^ (uint8_t)*c) * 16777619u;
	mac[0] = 0x02;
	mac[1] = 0x4a;	/* "J" */
	mac[2] = h >> 24;
	mac[3] = h >> 16;
	mac[4] = h >> 8;
	mac[5] = h;
}

/* --- Joy-Cons on the rails ------------------------------------------- */

static void rail_leds(int side, uint8_t lights)
{
	char path[PATH_MAX + 64];

	if (rails[side].fd < 0)
		return;
	for (int i = 0; i < 4; i++) {
		bool on = (lights >> i) & 0x11;

		snprintf(path, sizeof(path), "%s/leds/%s:player%d/brightness",
			 rails[side].serdev, strrchr(rails[side].serdev, '/') + 1, i + 1);
		write_file(path, on ? "1" : "0");
	}
}

static void home_led(int intensity)
{
	char path[PATH_MAX + 64], val[16];

	if (rails[RIGHT].fd < 0)
		return;
	snprintf(path, sizeof(path), "%s/leds/%s:home/brightness", rails[RIGHT].serdev,
		 strrchr(rails[RIGHT].serdev, '/') + 1);
	snprintf(val, sizeof(val), "%d", intensity * 255 / 15);
	write_file(path, val);
}

static void rail_close(int side)
{
	struct rail *r = &rails[side];

	if (r->fd < 0)
		return;
	close(r->fd);
	r->fd = -1;
	r->ff_id = -1;
	r->ff_mag = 0;
	if (side == LITE) {
		memset(buttons, 0, sizeof(buttons));
		memset(sticks, 0, sizeof(sticks));
	} else if (side == LEFT) {
		buttons[2] = 0;
		buttons[1] &= ~(0x01 | 0x08 | 0x20);
		sticks[0] = sticks[1] = 0;
	} else {
		buttons[0] = 0;
		buttons[1] &= ~(0x02 | 0x04 | 0x10);
		sticks[2] = sticks[3] = 0;
	}
	logmsg("%s gone", rail_name[side]);
}

static void rail_key(int side, int code, int down)
{
	if (side == LITE) {
		rail_key(LEFT, code, down);
		rail_key(RIGHT, code, down);
		return;
	}

	static const struct { int code, byte; uint8_t bit; } map[2][10] = {
		[LEFT] = {
			{ BTN_TL, 2, 0x40 }, { BTN_TL2, 2, 0x80 }, { BTN_SELECT, 1, 0x01 },
			{ BTN_THUMBL, 1, 0x08 }, { BTN_Z, 1, 0x20 }, { BTN_DPAD_DOWN, 2, 0x01 },
			{ BTN_DPAD_UP, 2, 0x02 }, { BTN_DPAD_RIGHT, 2, 0x04 },
			{ BTN_DPAD_LEFT, 2, 0x08 },
		},
		[RIGHT] = {
			{ BTN_TR, 0, 0x40 }, { BTN_TR2, 0, 0x80 }, { BTN_START, 1, 0x02 },
			{ BTN_THUMBR, 1, 0x04 }, { BTN_MODE, 1, 0x10 }, { BTN_WEST, 0, 0x01 },
			{ BTN_NORTH, 0, 0x02 }, { BTN_EAST, 0, 0x08 }, { BTN_SOUTH, 0, 0x04 },
		},
	};

	for (int i = 0; i < 10 && map[side][i].code; i++) {
		if (map[side][i].code != code)
			continue;
		if (down)
			buttons[map[side][i].byte] |= map[side][i].bit;
		else
			buttons[map[side][i].byte] &= ~map[side][i].bit;
	}
}

static void rail_sync_state(int side)
{
	unsigned long keys[KEY_MAX / (8 * sizeof(long)) + 1] = { 0 };
	struct input_absinfo abs;
	static const int axes[4] = { ABS_X, ABS_Y, ABS_RX, ABS_RY };
	int fd = rails[side].fd;
	int first = side == RIGHT ? 2 : 0, last = side == LEFT ? 2 : 4;

	if (ioctl(fd, EVIOCGKEY(sizeof(keys)), keys) >= 0) {
		for (int code = BTN_MISC; code < KEY_MAX; code++) {
			if (keys[code / (8 * sizeof(long))] & (1UL << (code % (8 * sizeof(long)))))
				rail_key(side, code, 1);
		}
	}
	for (int i = first; i < last; i++) {
		if (ioctl(fd, EVIOCGABS(axes[i]), &abs) >= 0)
			sticks[i] = abs.value;
	}
}

static void rail_open(int side, const char *event)
{
	char path[PATH_MAX], link[PATH_MAX];
	int fd;

	snprintf(rails[side].node, sizeof(rails[side].node), "/dev/input/%s", event);
	fd = open(rails[side].node, O_RDWR | O_NONBLOCK | O_CLOEXEC);
	if (fd < 0)
		return;
	if (ioctl(fd, EVIOCGRAB, 1) < 0) {
		close(fd);
		return;
	}
	snprintf(path, sizeof(path), "/sys/class/input/%s/device/device", event);
	if (!realpath(path, link)) {
		close(fd);
		return;
	}
	rails[side].fd = fd;
	strcpy(rails[side].serdev, link);
	rails[side].ff_id = -1;
	rail_sync_state(side);
	rail_leds(side, player_lights);
	logmsg("%s (%s)", rail_name[side], event);
}

static void scan_rails(void)
{
	struct dirent *de;
	DIR *d;

	if ((rails[LEFT].fd >= 0 && rails[RIGHT].fd >= 0) || rails[LITE].fd >= 0)
		return;
	d = opendir("/sys/class/input");
	if (!d)
		return;
	while ((de = readdir(d))) {
		char path[PATH_MAX], name[128];

		if (strncmp(de->d_name, "event", 5))
			continue;
		snprintf(path, sizeof(path), "/sys/class/input/%s/device/name", de->d_name);
		if (read_file(path, name, sizeof(name)))
			continue;
		for (int side = 0; side < NRAILS; side++) {
			if (rails[side].fd < 0 && !strcmp(name, rail_name[side]))
				rail_open(side, de->d_name);
		}
	}
	closedir(d);
}

static void rail_read(int side)
{
	struct input_event ev[32];
	ssize_t n;

	while ((n = read(rails[side].fd, ev, sizeof(ev))) > 0) {
		for (size_t i = 0; i < n / sizeof(*ev); i++) {
			if (ev[i].type == EV_KEY) {
				rail_key(side, ev[i].code, ev[i].value);
			} else if (ev[i].type == EV_ABS) {
				switch (ev[i].code) {
				case ABS_X: sticks[0] = ev[i].value; break;
				case ABS_Y: sticks[1] = ev[i].value; break;
				case ABS_RX: sticks[2] = ev[i].value; break;
				case ABS_RY: sticks[3] = ev[i].value; break;
				}
			}
		}
	}
	if (n < 0 && errno != EAGAIN)
		rail_close(side);
}

/* HD rumble: four bytes per side, high band then low band amplitude. */
static uint16_t rumble_magnitude(const uint8_t *b)
{
	int hf = b[1] >> 1;
	/* Low band amplitude codes start at 0x40; anything below is silence. */
	int lf = b[3] >= 0x40 ? (b[3] - 0x40) * 2 : 0;
	double a = (hf > lf ? hf : lf) / 100.0;

	if (a > 1.0)
		a = 1.0;
	return (uint16_t)(a * a * 65535.0);
}

static void rail_rumble(int side, uint16_t mag)
{
	struct rail *r = &rails[side];
	struct input_event play = { .type = EV_FF };
	struct ff_effect e = {
		.type = FF_RUMBLE,
		.id = r->ff_id,
		.u.rumble = { .strong_magnitude = mag, .weak_magnitude = mag },
	};

	if (r->fd < 0)
		return;
	if (abs((int)mag - r->ff_mag) < 2048 && (mag != 0) == (r->ff_mag != 0))
		return;
	if (mag && ms_since(&r->ff_at) < 20)
		return;
	clock_gettime(CLOCK_MONOTONIC, &r->ff_at);
	r->ff_mag = mag;
	if (!mag) {
		if (r->ff_id >= 0) {
			play.code = r->ff_id;
			play.value = 0;
			if (write(r->fd, &play, sizeof(play)) < 0)
				return;
		}
		return;
	}
	if (ioctl(r->fd, EVIOCSFF, &e) < 0)
		return;
	r->ff_id = e.id;
	play.code = e.id;
	play.value = 1;
	if (write(r->fd, &play, sizeof(play)) < 0)
		r->ff_id = -1;
}

static void rumble(const uint8_t *data)
{
	uint16_t l = rumble_magnitude(data), r = rumble_magnitude(data + 4);

	rail_rumble(LEFT, l);
	rail_rumble(RIGHT, r);
	rail_rumble(LITE, l > r ? l : r);
}

static void read_battery(void)
{
	int level = 100;
	bool charging = false, any = false;

	for (int side = 0; side < NRAILS; side++) {
		char path[PATH_MAX + 64], val[32];
		struct dirent *de;
		DIR *d;

		if (rails[side].fd < 0)
			continue;
		snprintf(path, sizeof(path), "%s/power_supply", rails[side].serdev);
		d = opendir(path);
		if (!d)
			continue;
		while ((de = readdir(d))) {
			if (de->d_name[0] == '.')
				continue;
			snprintf(path, sizeof(path), "%s/power_supply/%s/capacity",
				 rails[side].serdev, de->d_name);
			if (!read_file(path, val, sizeof(val))) {
				any = true;
				if (atoi(val) < level)
					level = atoi(val);
			}
			snprintf(path, sizeof(path), "%s/power_supply/%s/status",
				 rails[side].serdev, de->d_name);
			if (!read_file(path, val, sizeof(val)) && !strcmp(val, "Charging"))
				charging = true;
		}
		closedir(d);
	}
	if (!any)
		level = 100;
	/* High nibble: 8 full, 6 medium, 4 low, 2 critical; bit 0 charging. Low: wired. */
	battery_byte = ((level >= 70 ? 8 : level >= 40 ? 6 : level >= 15 ? 4 : 2) |
			(charging ? 1 : 0)) << 4 | 0x01;
}

/* --- motion sensor --------------------------------------------------- */

/*
 * The console's sensor by kind ("accel", "gyro"): icm42607p-accel on most
 * models, lsm6ds3h_accel on the first one. The Lite's controls carry their
 * own (sio-accel), used only when the console's is missing.
 */
static bool iio_find(const char *kind, char *out, size_t n)
{
	int best = 0;
	struct dirent *de;
	DIR *d = opendir("/sys/bus/iio/devices");

	if (!d)
		return false;
	while ((de = readdir(d))) {
		char path[PATH_MAX], val[64];
		size_t l = strlen(kind), vl;
		int score;

		if (strncmp(de->d_name, "iio:device", 10))
			continue;
		snprintf(path, sizeof(path), "/sys/bus/iio/devices/%s/name", de->d_name);
		if (read_file(path, val, sizeof(val)))
			continue;
		vl = strlen(val);
		if (vl <= l || strcmp(val + vl - l, kind) || (val[vl - l - 1] != '-' && val[vl - l - 1] != '_'))
			continue;
		score = strncmp(val, "sio", 3) ? 2 : 1;
		if (score > best) {
			best = score;
			snprintf(out, n, "/sys/bus/iio/devices/%s", de->d_name);
		}
	}
	closedir(d);
	return best > 0;
}

/* Pick the available scale nearest the wanted one (8 g, 2000 dps). */
static void iio_set_scale(struct imu *m, const char *type, double want)
{
	char path[PATH_MAX + 64], avail[256], best[32] = "", *tok, *save = NULL;
	double best_d = 1e9;

	snprintf(path, sizeof(path), "%s/in_%s_scale_available", m->sys, type);
	if (!read_file(path, avail, sizeof(avail))) {
		for (tok = strtok_r(avail, " ", &save); tok; tok = strtok_r(NULL, " ", &save)) {
			double d = fabs(atof(tok) - want);

			if (d < best_d) {
				best_d = d;
				snprintf(best, sizeof(best), "%s", tok);
			}
		}
		snprintf(path, sizeof(path), "%s/in_%s_scale", m->sys, type);
		if (best[0])
			write_file(path, best);
	}
	snprintf(path, sizeof(path), "%s/in_%s_scale", m->sys, type);
	if (!read_file(path, avail, sizeof(avail)))
		m->scale = atof(avail);
}

static void iio_stop(struct imu *m)
{
	char path[PATH_MAX + 64];

	if (m->fd >= 0)
		close(m->fd);
	m->fd = -1;
	if (!m->sys[0])
		return;
	snprintf(path, sizeof(path), "%s/buffer/enable", m->sys);
	write_file(path, "0");
	snprintf(path, sizeof(path), "%s/trigger/current_trigger", m->sys);
	write_file(path, "");
}

static bool iio_start(struct imu *m, const char *kind, const char *type, double want)
{
	static const char *const axes = "xyz";
	char path[PATH_MAX + 64], val[64], dev[64];
	struct dirent *de;
	DIR *d;

	if (!iio_find(kind, m->sys, sizeof(m->sys)))
		return false;
	iio_stop(m);
	iio_set_scale(m, type, want);

	/* Only X, Y and Z: the driver's scan mask allows nothing else. */
	snprintf(path, sizeof(path), "%s/scan_elements", m->sys);
	d = opendir(path);
	if (!d)
		return false;
	while ((de = readdir(d))) {
		size_t l = strlen(de->d_name);

		if (l > 3 && !strcmp(de->d_name + l - 3, "_en")) {
			snprintf(path, sizeof(path), "%s/scan_elements/%s", m->sys, de->d_name);
			write_file(path, "0");
		}
	}
	closedir(d);
	for (int i = 0; i < 3; i++) {
		snprintf(path, sizeof(path), "%s/scan_elements/in_%s_%c_en", m->sys, type, axes[i]);
		write_file(path, "1");
	}
	snprintf(path, sizeof(path), "%s/scan_elements/in_%s_x_type", m->sys, type);
	m->big_endian = !read_file(path, val, sizeof(val)) && !strncmp(val, "be", 2);

	/* No trigger: the driver fills the buffer from the sensor's FIFO. */
	snprintf(path, sizeof(path), "%s/trigger/current_trigger", m->sys);
	if (write_file(path, TRIGGER_NAME)) {
		snprintf(path, sizeof(path), "%s/sampling_frequency", m->sys);
		snprintf(val, sizeof(val), "%d", 1000 / REPORT_PERIOD_MS);
		write_file(path, val);
	}
	snprintf(path, sizeof(path), "%s/buffer/length", m->sys);
	write_file(path, "16");
	snprintf(path, sizeof(path), "%s/buffer/enable", m->sys);
	if (write_file(path, "1"))
		return false;
	snprintf(dev, sizeof(dev), "/dev/%s", strrchr(m->sys, '/') + 1);
	m->fd = open(dev, O_RDONLY | O_NONBLOCK | O_CLOEXEC);
	return m->fd >= 0;
}

static void imu_start(void)
{
	char trig[PATH_MAX], val[64];
	struct dirent *de;
	DIR *d;

	if (mkdir(CONFIGFS_TRIGGER, 0755) && errno != EEXIST) {
		logmsg("no hrtimer trigger (%s): motion controls off", strerror(errno));
		return;
	}
	d = opendir("/sys/bus/iio/devices");
	while (d && (de = readdir(d))) {
		snprintf(trig, sizeof(trig), "/sys/bus/iio/devices/%s/name", de->d_name);
		if (!strncmp(de->d_name, "trigger", 7) && !read_file(trig, val, sizeof(val)) &&
		    !strcmp(val, TRIGGER_NAME)) {
			snprintf(trig, sizeof(trig), "/sys/bus/iio/devices/%s/sampling_frequency",
				 de->d_name);
			snprintf(val, sizeof(val), "%d", 1000 / REPORT_PERIOD_MS);
			write_file(trig, val);
		}
	}
	if (d)
		closedir(d);
	if (!iio_start(&accel, "accel", "accel", 9.80665 * 8 / 32768) ||
	    !iio_start(&gyro, "gyro", "anglvel", 2000 * M_PI / 180 / 32768))
		logmsg("motion sensor not available: motion controls off");
	else
		logmsg("motion sensor: accel %.9f m/s^2, gyro %.9f rad/s per LSB",
		       accel.scale, gyro.scale);
}

static void imu_stop(void)
{
	iio_stop(&accel);
	iio_stop(&gyro);
	rmdir(CONFIGFS_TRIGGER);
}

static void imu_read(struct imu *m, int16_t out[3])
{
	uint8_t buf[6 * 16];
	ssize_t n;

	while ((n = read(m->fd, buf, sizeof(buf))) >= 6) {
		const uint8_t *s = buf + (n / 6 - 1) * 6;	/* newest sample */

		for (int i = 0; i < 3; i++)
			out[i] = m->big_endian ? (int16_t)(s[2 * i] << 8 | s[2 * i + 1])
					       : (int16_t)(s[2 * i + 1] << 8 | s[2 * i]);
	}
}

/* --- the virtual Pro Controller ------------------------------------- */

static void uhid_send(const uint8_t *data, size_t len)
{
	struct uhid_event ev = { .type = UHID_INPUT2 };

	if (uhid < 0 || !started)
		return;
	memcpy(ev.u.input2.data, data, len);
	ev.u.input2.size = len;
	if (write(uhid, &ev, sizeof(ev)) < 0 && errno != EAGAIN)
		logmsg("uhid input: %s", strerror(errno));
}

static void put_stick(uint8_t *p, int x, int y)
{
	int px = STICK_CENTER + (long)x * STICK_RANGE / JC_STICK_MAX;
	int py = STICK_CENTER - (long)y * STICK_RANGE / JC_STICK_MAX;

	px = px < 0 ? 0 : px > 4095 ? 4095 : px;
	py = py < 0 ? 0 : py > 4095 ? 4095 : py;
	put_pair12(p, px, py);
}

static void fill_state(uint8_t *r)
{
	r[1] = timer_byte++;
	r[2] = battery_byte;
	memcpy(&r[3], buttons, 3);
	put_stick(&r[6], sticks[0], sticks[1]);
	put_stick(&r[9], sticks[2], sticks[3]);
	r[12] = 0x00;
}

static void send_full_report(void)
{
	static int count;
	uint8_t r[64] = { 0x30 };
	int16_t a[3], g[3];

	/* Once, after 5 s: gravity shows how the sensor sits in the console. */
	if (++count == 5000 / REPORT_PERIOD_MS && accel.fd >= 0) {
		rotate(acc_raw, a);
		logmsg("gravity: sensor %d %d %d, Pro frame %d %d %d", acc_raw[0], acc_raw[1],
		       acc_raw[2], a[0], a[1], a[2]);
	}

	fill_state(r);
	rotate(acc_raw, a);
	rotate(gyr_raw, g);
	for (int s = 0; s < 3; s++) {
		uint8_t *p = &r[13 + 12 * s];

		for (int i = 0; i < 3; i++) {
			put_le16(&p[2 * i], a[i]);
			put_le16(&p[6 + 2 * i], g[i]);
		}
	}
	uhid_send(r, sizeof(r));
}

static void reply(uint8_t ack, uint8_t subcmd, const uint8_t *data, size_t len)
{
	uint8_t r[64] = { 0x21 };

	fill_state(r);
	r[13] = ack;
	r[14] = subcmd;
	if (len > sizeof(r) - 15)
		len = sizeof(r) - 15;
	if (len)
		memcpy(&r[15], data, len);
	uhid_send(r, sizeof(r));
}

static void subcommand(const uint8_t *d, size_t len)
{
	uint8_t id = d[10], out[48] = { 0 };
	const uint8_t *arg = &d[11];
	uint32_t addr;
	uint8_t n;

	switch (id) {
	case 0x02:	/* device info: firmware, type, MAC, colors in SPI */
		out[0] = 0x04;
		out[1] = 0x33;
		out[2] = 0x03;
		out[3] = 0x02;
		memcpy(&out[4], mac, 6);
		out[10] = 0x01;
		out[11] = 0x02;		/* body, button and grip colors in SPI */
		reply(0x82, id, out, 12);
		break;
	case 0x10:	/* SPI flash read */
		addr = arg[0] | arg[1] << 8 | arg[2] << 16 | (uint32_t)arg[3] << 24;
		n = arg[4] > 0x1d ? 0x1d : arg[4];
		memcpy(out, arg, 5);
		out[4] = n;
		for (int i = 0; i < n; i++)
			out[5 + i] = addr + i < sizeof(spi) ? spi[addr + i] : 0xff;
		reply(0x90, id, out, 5 + n);
		break;
	case 0x11:	/* SPI flash write: only the user calibration area */
		addr = arg[0] | arg[1] << 8 | arg[2] << 16 | (uint32_t)arg[3] << 24;
		n = arg[4];
		if (addr >= 0x8010 && addr + n <= 0x8040 && len >= 16u + n) {
			memcpy(&spi[addr], &arg[5], n);
			save_user_cal();
			out[0] = 0x00;
		} else {
			out[0] = 0x01;
		}
		reply(0x80, id, out, 1);
		break;
	case 0x12:	/* SPI sector erase */
		out[0] = 0x01;
		reply(0x80, id, out, 1);
		break;
	case 0x01:	/* Bluetooth pairing: not over USB */
		out[0] = 0x03;
		reply(0x81, id, out, 1);
		break;
	case 0x04:	/* trigger buttons elapsed time */
		reply(0x83, id, out, 14);
		break;
	case 0x21:	/* MCU configuration: report it as standby */
		out[0] = 0x01;
		out[2] = 0xff;
		out[4] = 0x03;
		out[6] = 0x01;
		reply(0xa0, id, out, 34);
		break;
	case 0x30:	/* player lights */
		player_lights = arg[0];
		rail_leds(LEFT, player_lights);
		rail_leds(RIGHT, player_lights);
		reply(0x80, id, NULL, 0);
		break;
	case 0x31:
		out[0] = player_lights;
		reply(0xb0, id, out, 1);
		break;
	case 0x38:	/* home light: the first cycle's intensity */
		home_led(len > 12 ? arg[1] >> 4 : 0);
		reply(0x80, id, NULL, 0);
		break;
	case 0x43:	/* read IMU registers */
		out[0] = arg[0];
		out[1] = arg[1];
		reply(0xc0, id, out, 2 + (arg[1] > 32 ? 32 : arg[1]));
		break;
	case 0x50:	/* regulated voltage: 1.6 V */
		put_le16(out, 0x0640);
		reply(0xd0, id, out, 2);
		break;
	default:	/* input mode, IMU on, vibration on, low power, ... */
		reply(0x80, id, NULL, 0);
		break;
	}
}

static void usb_command(uint8_t cmd)
{
	uint8_t r[64] = { 0x81, cmd };

	switch (cmd) {
	case 0x01:	/* status: connection, type, MAC (little endian) */
		r[3] = 0x03;
		for (int i = 0; i < 6; i++)
			r[4 + i] = mac[5 - i];
		break;
	case 0x02:	/* handshake */
	case 0x03:	/* 3 Mbit/s */
		break;
	default:	/* no timeout, timeout, reset: no reply */
		return;
	}
	uhid_send(r, sizeof(r));
}

static void output(const uint8_t *d, size_t len)
{
	if (!len)
		return;
	switch (d[0]) {
	case 0x80:
		if (len >= 2)
			usb_command(d[1]);
		break;
	case 0x01:
		if (len >= 11) {
			rumble(&d[2]);
			subcommand(d, len);
		}
		break;
	case 0x10:
		if (len >= 10)
			rumble(&d[2]);
		break;
	}
}

static int uhid_create(void)
{
	struct uhid_event ev = { .type = UHID_CREATE2 };

	uhid = open("/dev/uhid", O_RDWR | O_CLOEXEC | O_NONBLOCK);
	if (uhid < 0) {
		logmsg("/dev/uhid: %s", strerror(errno));
		return -1;
	}
	snprintf((char *)ev.u.create2.name, sizeof(ev.u.create2.name),
		 "Nintendo Co., Ltd. Pro Controller");
	snprintf((char *)ev.u.create2.phys, sizeof(ev.u.create2.phys), "joycon-procon");
	snprintf((char *)ev.u.create2.uniq, sizeof(ev.u.create2.uniq),
		 "%02x:%02x:%02x:%02x:%02x:%02x", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
	ev.u.create2.rd_size = sizeof(report_desc);
	memcpy(ev.u.create2.rd_data, report_desc, sizeof(report_desc));
	ev.u.create2.bus = BUS_USB;
	ev.u.create2.vendor = 0x057e;
	ev.u.create2.product = 0x2009;
	ev.u.create2.version = 0x0210;
	if (write(uhid, &ev, sizeof(ev)) < 0) {
		logmsg("uhid create: %s", strerror(errno));
		close(uhid);
		uhid = -1;
		return -1;
	}
	logmsg("Pro Controller created");
	return 0;
}

static void uhid_destroy(void)
{
	struct uhid_event ev = { .type = UHID_DESTROY };

	if (uhid < 0)
		return;
	if (write(uhid, &ev, sizeof(ev)) < 0)
		logmsg("uhid destroy: %s", strerror(errno));
	close(uhid);
	uhid = -1;
	started = false;
	logmsg("Pro Controller removed");
}

static void uhid_read(void)
{
	struct uhid_event ev;

	while (read(uhid, &ev, sizeof(ev)) > 0) {
		switch (ev.type) {
		case UHID_START:
			started = true;
			break;
		case UHID_STOP:
			started = false;
			break;
		case UHID_OUTPUT:
			output(ev.u.output.data, ev.u.output.size);
			break;
		case UHID_GET_REPORT: {
			struct uhid_event r = { .type = UHID_GET_REPORT_REPLY };

			r.u.get_report_reply.id = ev.u.get_report.id;
			r.u.get_report_reply.err = EIO;
			if (write(uhid, &r, sizeof(r)) < 0)
				logmsg("uhid reply: %s", strerror(errno));
			break;
		}
		case UHID_SET_REPORT: {
			struct uhid_event r = { .type = UHID_SET_REPORT_REPLY };

			output(ev.u.set_report.data, ev.u.set_report.size);
			r.u.set_report_reply.id = ev.u.set_report.id;
			if (write(uhid, &r, sizeof(r)) < 0)
				logmsg("uhid reply: %s", strerror(errno));
			break;
		}
		default:
			break;
		}
	}
}

static void on_signal(int sig)
{
	(void)sig;
	quit = 1;
}

int main(void)
{
	struct itimerspec period = {
		.it_interval = { .tv_nsec = REPORT_PERIOD_MS * 1000000L },
		.it_value = { .tv_nsec = REPORT_PERIOD_MS * 1000000L },
	};
	struct sigaction sa = { .sa_handler = on_signal };
	struct timespec battery_at = { 0 };
	/* Test hook: the controller without Joy-Cons, for protocol checks. */
	bool force = getenv("JOYCON_PROCON_FORCE") != NULL;
	int tfd, ifd;

	setvbuf(stderr, NULL, _IOLBF, 0);
	sigaction(SIGTERM, &sa, NULL);
	sigaction(SIGINT, &sa, NULL);
	signal(SIGPIPE, SIG_IGN);

	load_config();
	make_mac();
	imu_start();
	spi_init();

	tfd = timerfd_create(CLOCK_MONOTONIC, TFD_CLOEXEC | TFD_NONBLOCK);
	ifd = inotify_init1(IN_CLOEXEC | IN_NONBLOCK);
	if (tfd < 0 || ifd < 0 || timerfd_settime(tfd, 0, &period, NULL) < 0) {
		logmsg("timer/inotify: %s", strerror(errno));
		return 1;
	}
	inotify_add_watch(ifd, "/dev/input", IN_CREATE | IN_ATTRIB);
	scan_rails();

	while (!quit) {
		struct pollfd p[8];
		int n = 0, it = -1, iu = -1, ir[NRAILS] = { -1, -1, -1 }, ia = -1, ig = -1;
		bool any_rail = rails[LEFT].fd >= 0 || rails[RIGHT].fd >= 0 ||
				rails[LITE].fd >= 0 || force;

		/* The Pro Controller exists while at least one Joy-Con is on a rail. */
		if (any_rail && uhid < 0)
			uhid_create();
		else if (!any_rail && uhid >= 0)
			uhid_destroy();

		p[n] = (struct pollfd){ .fd = tfd, .events = POLLIN };
		it = n++;
		p[n] = (struct pollfd){ .fd = ifd, .events = POLLIN };
		n++;
		if (uhid >= 0) {
			p[n] = (struct pollfd){ .fd = uhid, .events = POLLIN };
			iu = n++;
		}
		for (int s = 0; s < NRAILS; s++) {
			if (rails[s].fd >= 0) {
				p[n] = (struct pollfd){ .fd = rails[s].fd, .events = POLLIN };
				ir[s] = n++;
			}
		}
		if (accel.fd >= 0 && uhid >= 0) {
			p[n] = (struct pollfd){ .fd = accel.fd, .events = POLLIN };
			ia = n++;
		}
		if (gyro.fd >= 0 && uhid >= 0) {
			p[n] = (struct pollfd){ .fd = gyro.fd, .events = POLLIN };
			ig = n++;
		}

		if (poll(p, n, -1) < 0) {
			if (errno == EINTR)
				continue;
			break;
		}
		if (p[1].revents) {
			char buf[4096];

			while (read(ifd, buf, sizeof(buf)) > 0)
				;
			scan_rails();
		}
		for (int s = 0; s < NRAILS; s++) {
			if (ir[s] < 0)
				continue;
			if (p[ir[s]].revents & (POLLERR | POLLHUP | POLLNVAL))
				rail_close(s);
			else if (p[ir[s]].revents & POLLIN)
				rail_read(s);
		}
		if (ia >= 0 && (p[ia].revents & POLLIN))
			imu_read(&accel, acc_raw);
		if (ig >= 0 && (p[ig].revents & POLLIN))
			imu_read(&gyro, gyr_raw);
		if (iu >= 0 && (p[iu].revents & POLLIN))
			uhid_read();
		if (p[it].revents & POLLIN) {
			uint64_t ticks;

			if (read(tfd, &ticks, sizeof(ticks)) < 0)
				continue;
			if (uhid >= 0)
				send_full_report();
			if (ms_since(&battery_at) > 10000) {
				clock_gettime(CLOCK_MONOTONIC, &battery_at);
				read_battery();
			}
		}
	}

	uhid_destroy();
	imu_stop();
	for (int s = 0; s < NRAILS; s++) {
		if (rails[s].fd >= 0)
			close(rails[s].fd);
	}
	return 0;
}
