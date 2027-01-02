#!/usr/bin/env python3
import runpy
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "system_files/usr/lib/armada"))
import armada_controller as ct

env = {"ARMADA_IP_TARGETS": "ds5,xb360,ds5,deck-uhid,xbox-series"}
with patch.object(ct, "device_env", return_value={}):
    assert ct.configuration()["controllerTypes"] == []

ct.device_env = lambda: env
modes = ct.emulation_modes()
for mode in ("deck-uhid", "ds5", "xb360", "xbox-series"):
    extra = ["touchpad"] if mode in ("xb360", "xbox-series") else []
    assert modes[mode] == [mode, "keyboard", "mouse", *extra]

devices = {"/pad": {ct.COMPOSITE: {"Name": "Pad", "TargetDevices": []}}}
attached = []


def attach(path, interface, method, targets):
    assert (path, interface, method) == ("/pad", ct.COMPOSITE, "SetTargetDevices")
    assert len(set(targets) - set(attached)) <= 1
    attached[:] = targets
    devices[path][ct.COMPOSITE]["TargetDevices"] = targets
    devices.update({key: {ct.TARGET: {"DeviceType": key}} for key in targets})


with (
    tempfile.TemporaryDirectory() as tmp,
    patch.object(ct, "CONFIG", Path(tmp) / "controller.conf"),
    patch.dict(sys.modules, {"armada_controller_remap": None}),
    patch.object(ct, "objects", return_value=devices),
    patch.object(ct, "call", side_effect=attach) as bus,
    patch.object(ct.time, "sleep"),
):
    for mode in ("deck-uhid", "xb360", "xbox-series", "ds5", "deck-uhid"):
        ct.attach_targets(ct.composites(devices), modes[mode])
        assert attached == modes[mode]
    bus.reset_mock()
    ct.attach_targets(ct.composites(devices), modes[mode])
    bus.assert_not_called()

    def drop_first(*args):
        if bus.call_count > 1:
            attach(*args)

    with patch.object(ct.time, "monotonic", side_effect=[0, 0, 1, 2, 3]):
        bus.side_effect = drop_first
        ct.attach_targets(ct.composites(devices), modes["ds5"])
        assert bus.call_count == 2 and attached == modes["ds5"]

    bus.side_effect = attach
    cli = runpy.run_path(str(Path(ct.__file__).parents[2] / "libexec/armada/controller-type"))["main"]
    env["ARMADA_IP_TARGETS"] = "ds5,xb360,ds5"
    assert list(ct.emulation_modes()) == ["ds5", "xb360"]
    assert ct.configuration()["controllerType"] == "ds5"
    try:
        ct.apply_mode("deck-uhid")
        raise AssertionError("Unsupported emulation mode accepted")
    except ValueError as error:
        assert str(error) == "remapping.invalid"
    assert cli(["controller-type", "set", "xb360"]) == 0
    assert ct.CONFIG.read_text() == "controller_type=xb360\n"
    attached.clear()
    devices["/pad"][ct.COMPOSITE]["TargetDevices"] = []
    assert cli(["controller-type", "apply"]) == 0
    assert attached == modes["xb360"]

print("controller-type tests passed")
