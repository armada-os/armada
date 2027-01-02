import time
from contextlib import ExitStack, contextmanager
from pathlib import Path

from armada_files import atomic_write
from armada_perf import device_env


CONFIG = Path("/etc/armada/controller.conf")
SERVICE = "org.shadowblip.InputPlumber"
TARGET = "org.shadowblip.Input.Target"
COMPOSITE = "org.shadowblip.Input.CompositeDevice"
MANAGER = "org.freedesktop.DBus.ObjectManager"
POLL_INTERVAL = 0.1
DBUS_TIMEOUT = 3
ATTACH_TIMEOUT = 6
RETRY_INTERVAL = 2
STARTUP_TIMEOUT = 15
DISPLAY_NAMES = {
    "deck-uhid": "Steam Deck",
    "xbox-series": "Xbox Series",
    "xb360": "Xbox 360",
    "ds5": "DualSense",
}


def target_devices(value):
    # The set OpenGamepadUI sends. Not read back from TargetDevices, which lags target creation.
    targets = [value, "keyboard", "mouse"]
    if value in ("xb360", "xbox-series"):
        targets.append("touchpad")
    return targets


def emulation_modes():
    configured = device_env().get("ARMADA_IP_TARGETS", "")
    return {key: target_devices(key) for key in map(str.strip, configured.split(",")) if key}


def settings(modes=None):
    modes = emulation_modes() if modes is None else modes
    if not modes:
        raise ValueError("remapping.unavailableControls")
    default = next(iter(modes))
    try:
        lines = CONFIG.read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        lines = []
    values = dict(line.split("=", 1) for line in lines if "=" in line)
    mode = values.get("controller_type")
    if mode != "custom" and mode not in modes:
        mode = default
    base = values.get("custom_base")
    if base not in modes:
        base = default if mode == "custom" else None
    return mode, base


def configuration():
    modes = emulation_modes()
    return {"controllerType": settings(modes)[0] if modes else "", "controllerTypes": [
        {"data": key, "label": DISPLAY_NAMES.get(key, key)} for key in modes
    ]}


def save_mode(mode, base=None):
    extra = f"custom_base={base}\n" if base else ""
    atomic_write(CONFIG, f"controller_type={mode}\n{extra}")


def call(path, interface, method, argument=None):
    from gi.repository import Gio, GLib

    signature = "(as)" if isinstance(argument, list) else "(s)"
    params = GLib.Variant(signature, (argument,)) if argument is not None else None
    try:
        bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
        return bus.call_sync(SERVICE, path, interface, method, params, None,
                             Gio.DBusCallFlags.NO_AUTO_START, DBUS_TIMEOUT * 1000, None).unpack()
    except GLib.Error as error:
        if interface == MANAGER and Gio.DBusError.get_remote_error(error) in (
            "org.freedesktop.DBus.Error.ServiceUnknown", "org.freedesktop.DBus.Error.NameHasNoOwner",
        ):
            return ({},)
        raise RuntimeError(error.message) from error


def objects():
    devices, = call("/org/shadowblip/InputPlumber", MANAGER, "GetManagedObjects")
    return devices


def target_types(devices, props):
    return [devices.get(path, {}).get(TARGET, {}).get("DeviceType") for path in props["TargetDevices"]]


def composites(devices, names=None):
    return {path: props for path, interfaces in devices.items()
            if (props := interfaces.get(COMPOSITE)) and (names is None or props["Name"] in names)}


def attach_targets(pads, desired, snapshot=None, rollback=None):
    expected = set(desired)
    requests = {}
    deadline = time.monotonic() + ATTACH_TIMEOUT
    devices = objects() if snapshot is None else snapshot
    while True:
        now = time.monotonic()
        waiting = False
        for path, pad in pads.items():
            props = devices.get(path, {}).get(COMPOSITE)
            if not props or props["Name"] != pad["Name"]:
                raise ValueError("remapping.disconnected")
            original = target_types(devices, props)
            active = set(original)
            if active == expected:
                continue
            waiting = True
            if now >= deadline:
                raise RuntimeError("remapping.attachFailed")
            requested, retry = requests.get(path, (active, now))
            if None in active or (active != requested and now < retry):
                continue
            if rollback is not None and path not in requests and original:
                rollback.callback(attach_targets, {path: pad}, original)
            # Parallel creations can attach before InputPlumber finishes queuing them.
            next_target = next((kind for kind in desired if kind not in active), None)
            step = [kind for kind in desired if kind in active or kind == next_target]
            call(path, COMPOSITE, "SetTargetDevices", step)
            requests[path] = (set(step), now + RETRY_INTERVAL)
        if not waiting:
            return devices, deadline
        time.sleep(POLL_INTERVAL)
        devices = objects()


@contextmanager
def switch_targets(desired, startup, names=None):
    deadline = time.monotonic() + STARTUP_TIMEOUT
    snapshot = objects()
    while not (pads := composites(snapshot, names)):
        if not startup or time.monotonic() >= deadline:
            raise ValueError("remapping.noControllers")
        time.sleep(POLL_INTERVAL)
        snapshot = objects()

    with ExitStack() as rollback:
        devices, deadline = attach_targets(pads, desired, snapshot, rollback)
        yield devices, rollback, deadline
        rollback.pop_all()


def apply_mode(mode=None, *, startup=False):
    modes = emulation_modes()
    previous, base = settings(modes)
    if startup:
        mode = previous
    if mode == "custom":
        from armada_controller_remap import apply_custom

        apply_custom(modes, previous, base, startup=startup)
        return
    if not isinstance(mode, str) or mode not in modes:
        raise ValueError("remapping.invalid")

    with switch_targets(modes[mode], startup) as (devices, rollback, _):
        if previous == "custom":
            from armada_controller_remap import load_profile

            load_profile(composites(devices), None, rollback)
        if mode != previous:
            save_mode(mode, base)
