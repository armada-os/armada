import os
import pathlib
import tempfile

LEVELS = ("low", "medium", "high", "strong")
DEFAULT_LEVEL = "medium"
CONFIG = pathlib.Path("/etc/armada/vibration.conf")
KEY = "vibration_level"
# Add a path here when another haptics driver exposes vibration_level.
BACKENDS = (
    pathlib.Path("/sys/class/qcom-haptics/vibration_level"),
    pathlib.Path("/sys/class/aw86927-haptics/vibration_level"),
    pathlib.Path("/sys/class/qcom-spmi-haptics/vibration_level"),
    pathlib.Path("/sys/class/armada-haptics/vibration_level"),
)


def backend():
    return next((path for path in BACKENDS if path.is_file()), None)


def config_level():
    try:
        lines = CONFIG.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None
    for line in lines:
        key, sep, value = line.partition("=")
        if sep and key.strip() == KEY:
            value = value.strip()
            return value if value in LEVELS else None
    return None


def current_level():
    path = backend()
    if path is not None:
        try:
            value = path.read_text(encoding="utf-8").strip()
            if value in LEVELS:
                return value
        except OSError:
            pass
    return config_level() or DEFAULT_LEVEL


def state():
    apply_saved()
    return {"supported": backend() is not None, "level": current_level()}


def _write_config(text):
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=f".{CONFIG.name}.", dir=CONFIG.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(text)
        os.chmod(name, 0o644)
        os.replace(name, CONFIG)
    finally:
        try:
            os.unlink(name)
        except FileNotFoundError:
            pass


def apply_saved():
    path = backend()
    level = config_level()
    if path is None or level is None:
        return False
    try:
        if path.read_text(encoding="utf-8").strip() == level:
            return True
    except OSError:
        pass
    try:
        path.write_text(f"{level}\n", encoding="utf-8")
    except OSError:
        return False
    return True


def set_level(level):
    if level not in LEVELS:
        raise ValueError("invalid vibration level")
    path = backend()
    if path is None:
        raise RuntimeError("this device has no vibration control")
    try:
        previous_live = path.read_text(encoding="utf-8").strip()
    except OSError:
        previous_live = None
    if previous_live not in LEVELS:
        previous_live = None
    try:
        path.write_text(f"{level}\n", encoding="utf-8")
    except OSError as error:
        raise RuntimeError("could not set vibration level") from error
    try:
        _write_config(f"{KEY}={level}\n")
    except OSError as error:
        if previous_live is not None:
            try:
                path.write_text(f"{previous_live}\n", encoding="utf-8")
            except OSError:
                pass
        raise RuntimeError("could not save vibration level") from error
    return state()
