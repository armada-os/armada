LEFT_STICK = "Gamepad:Axis:LeftStick"
RIGHT_STICK = "Gamepad:Axis:RightStick"
STICK_SWAP = {LEFT_STICK: RIGHT_STICK, RIGHT_STICK: LEFT_STICK}
STICK_DIRECTIONS = {f"{stick}:{direction}": stick for stick in STICK_SWAP
                    for direction in ("up", "down", "left", "right")}

# Leave the remaining navigation, shortcut and touch inputs alone.
RESERVED_BUTTONS = {"Start", "Select", "Keyboard", "Mute", "Screenshot"}


def remappable(capability, *, output=False):
    if capability in STICK_SWAP or (output and capability in STICK_DIRECTIONS):
        return True
    if not capability:
        return False
    prefix, _, name = capability.rpartition(":")
    if prefix == "Gamepad:Button" and name:
        return output or (name not in RESERVED_BUTTONS and not name.endswith("Touch"))
    return prefix == "Gamepad:Trigger" and name.endswith("Trigger")


def control(event):
    match event:
        case {"gamepad": {"button": str(name)}}:
            return f"Gamepad:Button:{name}"
        case {"gamepad": {"trigger": {"name": str(name)}}}:
            return f"Gamepad:Trigger:{name}"
        case {"gamepad": {"axis": {"name": str(name), "direction": str(direction)}}}:
            return f"Gamepad:Axis:{name}:{direction}"
        case {"gamepad": {"axis": {"name": str(name)}}}:
            return f"Gamepad:Axis:{name}"
