"""Shader precompilation settings. Read at call time so tests can set them."""
import os
import pathlib

SETTING = "precompileShaders"
BACKGROUND_SETTING = "backgroundShaders"
MAX_FAILURES = 3


def background(tweaks):
    return (tweaks.get("global") or {}).get(BACKGROUND_SETTING) is True


def scskiller():
    return os.environ.get("ARMADA_SCSKILLER", "/usr/lib/armada/scskiller/scskiller")


def min_free_bytes():
    return int(os.environ.get("ARMADA_SHADER_MIN_FREE", str(2 << 30)))


# A running compile only stops when the space left is this low.
def abort_free_bytes():
    return int(os.environ.get("ARMADA_SHADER_ABORT_FREE", str(min_free_bytes() // 4)))


# How long a compile asked to stop may take before it is killed.
def stop_seconds():
    return float(os.environ.get("ARMADA_SHADER_STOP_WAIT", "20"))


# A compile that prints nothing for this long is hung.
def stall_seconds():
    return float(os.environ.get("ARMADA_SHADER_STALL", "600"))


# Threads the compiler may use: half the cores for a launch, a quarter at idle.
def compile_threads(idle):
    cores = os.cpu_count() or 4
    return max(1, int(os.environ.get("ARMADA_SHADER_THREADS", cores // (4 if idle else 2))))


# The longest a launch waits for its compile; past it the game starts without it.
def launch_wait_seconds():
    return float(os.environ.get("ARMADA_SHADER_LAUNCH_WAIT", "1800"))


# A game that just closed is still saving and suspending.
def idle_seconds():
    return float(os.environ.get("ARMADA_SHADER_IDLE", "60"))


# Background compiles pause below this charge while discharging.
def low_battery_percent():
    return int(os.environ.get("ARMADA_SHADER_LOW_BATTERY", "50"))


def proc():
    return pathlib.Path(os.environ.get("ARMADA_PROC", "/proc"))


def power_supply():
    return pathlib.Path(os.environ.get("ARMADA_POWER_SUPPLY", "/sys/class/power_supply"))
