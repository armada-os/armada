import re
import subprocess

AUTO_HDR = "armada_auto_hdr"
FRAME_GENERATION = "frame_generation"
# Turnip has the block matching it needs on Adreno 740 and 750, but not on 650, 722 or 830.
FRAME_GENERATION_SOCS = ("SM8550", "SM8650")


def hdr_supported(env):
    try:
        return int(env.get("ARMADA_HDR_NITS", "0")) > 0
    except (TypeError, ValueError):
        return False


def auto_hdr_supported(env):
    return hdr_supported(env)


def frame_generation_supported(env):
    return env.get("ARMADA_SOC_CLASS") in FRAME_GENERATION_SOCS


class GamescopeSwitch:
    def __init__(self, control, supported, command):
        self.control = control
        self.supported = supported
        self.command = command
        self.available = None
        self.active = False

    def apply(self, enabled):
        enabled = bool(enabled)
        if not self.supported or enabled == self.active:
            return self.active
        if not self.control_available():
            return self.active
        try:
            self.command(self.control, str(int(enabled)))
        except (OSError, subprocess.SubprocessError):
            # Preserve uncertain state: the command may have reached Gamescope.
            self.active = None
        else:
            self.active = enabled
        return self.active

    def clear(self):
        return self.apply(False)

    def control_available(self):
        if self.available is not None:
            return self.available
        try:
            result = self.command("help")
        except (OSError, subprocess.SubprocessError):
            return False
        output = (result.stdout or "") + (result.stderr or "")
        self.available = bool(re.search(rf"\b{self.control}:", output))
        return self.available
