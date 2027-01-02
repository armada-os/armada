import json
import subprocess

from .privileged import call
from .proc import clean_env


def controller_config():
    try:
        return call("get_controller_type")
    except (OSError, RuntimeError, ValueError):
        pass
    try:
        return json.loads(subprocess.check_output(
            ["/usr/libexec/armada/controller-type", "get", "--json"], timeout=3, env=clean_env(),
        ))
    except (OSError, ValueError, subprocess.SubprocessError):
        return {"controllerType": "", "controllerTypes": []}


def set_controller_type(value):
    return call("set_controller_type", value=value)["value"]
