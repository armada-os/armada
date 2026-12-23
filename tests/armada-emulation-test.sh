#!/usr/bin/env bash

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
EMU="$ROOT/decky/armada-emulation"
SHARED="$ROOT/decky/shared/armada-apps/py_modules"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
# The shared engine is copied into each plugin at build time; tests use it in place.
export PYTHONPATH="$SHARED:$EMU/py_modules:$ROOT/system_files/usr/lib/armada${PYTHONPATH:+:$PYTHONPATH}"
export DECKY_PLUGIN_DIR="$EMU"

python3 -m compileall -q "$EMU/main.py" "$EMU/py_modules/armada_emulation"

# The catalog ships inside the plugin; every entry must pass the engine's check.
# The Store hides exactly the apps Emulation took over.
MOVED=$(PYTHONPATH="$SHARED:$ROOT/decky/armada-store/py_modules" python3 -c \
    'import json, armada_store; print(json.dumps(sorted(armada_store.MOVED_TO_EMULATION)))')
python3 - "$EMU" "$MOVED" <<'PY'
import json, pathlib, sys
emu = pathlib.Path(sys.argv[1])
moved = json.loads(sys.argv[2])
import armada_emulation
from armada_apps import catalog
from armada_emulation import setup

doc = json.loads((emu / "catalog.json").read_text())
catalog.parse_document((emu / "catalog.json").read_bytes())
apps = doc["apps"]
ids = {a["id"] for a in apps}
assert ids == set(moved), (ids ^ set(moved))
shown = {c["id"] for c in doc["categories"]}
for category in doc["categories"]:
    assert catalog.category_problem(category) is None, category
for app in apps:
    assert catalog.entry_problem(app, shown) is None, (app["id"], catalog.entry_problem(app, shown))
assert [a["id"] for a in catalog.catalog_apps()] == [a["id"] for a in apps]
# Setup is keyed by id, so a renamed id would silently lose its config.
assert set(setup.TEMPLATES) | set(setup.STEPS) <= ids
for app_id, (folder, dest, names) in setup.TEMPLATES.items():
    for name in names:
        assert (emu / "templates" / folder / name).is_file(), (app_id, name)
on_disk = {p.relative_to(emu / "templates") for p in (emu / "templates").rglob("*") if p.is_file()}
listed = {pathlib.Path(folder) / name for folder, _, names in setup.TEMPLATES.values() for name in names}
assert on_disk == listed, on_disk ^ listed

# Every app that changed packaging must declare the ref it displaces, or an
# existing install is stranded with no way to remove it.
declared = {c.get("ref") for a in apps for c in (a.get("conflicts") or [])}
assert {"org.duckstation.DuckStation", "net.rpcs3.RPCS3", "net.kuribo64.melonDS",
        "org.azahar_emu.Azahar", "app.xemu.xemu"} <= declared, declared
duck = next(a for a in apps if a["id"] == "duckstation")
assert catalog.present_conflicts(duck, set()) == []
assert len(catalog.present_conflicts(duck, {"org.duckstation.DuckStation"})) == 1
print("emulation catalog: %d apps, %d with templates" % (len(apps), len(setup.TEMPLATES)))
PY

# ES-DE's custom files are XML that ES-DE parses at startup; malformed ones
# are silently ignored and every custom emulator disappears.
python3 - "$EMU" <<'PY'
import sys, pathlib, re, xml.etree.ElementTree as ET
emu = pathlib.Path(sys.argv[1])
rules = ET.parse(emu / "templates/es-de/es_find_rules.xml").getroot()
names = {e.get("name") for e in rules.findall("emulator")}
# The emulators Emulation installs that ES-DE's linuxarm rules cannot find.
assert names == {"ARMSX2", "BIGPEMU", "CEMU", "PICO-8_64", "VITA3K", "XENIAEDGE"}, names
# Every entry here REPLACES the bundled one and takes its extensions and
# alternative launch commands with it, so it must carry ES-DE's whole entry.
systems = ET.parse(emu / "templates/es-de/es_systems.xml").getroot()
assert {s.findtext("name") for s in systems.findall("system")} == {
    "pico8", "ps2", "psvita", "scummvm", "wiiu", "xbox360"}
ps2 = next(s for s in systems.findall("system") if s.findtext("name") == "ps2")
assert {c.get("label") for c in ps2.findall("command")} == {
    "ARMSX2", "LRPS2", "Shortcut or script"}
assert ".desktop" in (ps2.findtext("extension") or "").split()
# A system whose emulator is unreachable is worse than no override at all.
BUNDLED = {"RETROARCH", "OS-SHELL", "PICO-8", "SCUMMVM", "DREAMM"}
for system in systems.findall("system"):
    for command in system.findall("command"):
        for used in re.findall(r"%EMULATOR_([A-Z0-9_.!-]+)%", command.text or ""):
            assert used in names | BUNDLED, (system.findtext("name"), used)
    assert system.findtext("platform"), system.findtext("name")
print("es-de templates: %d rules, %d systems" % (len(names), len(systems.findall("system"))))
PY

# Setup, overrides, takeover from the Store and the rollback guard.
python3 - "$EMU" "$WORK" <<'PY'
import asyncio, fcntl, json, os, pathlib, shutil, stat, subprocess, sys, threading
emu, work = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
home, state, bundled = work / "home", work / "state", work / "bundled"
for path in (home / "Applications", state, bundled):
    path.mkdir(parents=True)
store_state = work / "store-state.json"
os.environ.update({"DECKY_USER_HOME": str(home), "DECKY_USER": os.environ.get("USER", "nobody"),
                   "ARMADA_EMULATION_STATE_DIR": str(state), "ARMADA_BUNDLED_PLUGINS": str(bundled),
                   "ARMADA_EMULATION_STORE_STATE": str(store_state)})
saved_xdg = os.environ.get("XDG_CONFIG_HOME")
os.environ.pop("XDG_CONFIG_HOME", None)
import armada_emulation
from armada_apps import catalog, installers, jobs, paths, records, userfs
from armada_emulation import setup, takeover
assert str(paths.state_root()) == str(state)
import armada_game_tweaks
original_tweaks_load = armada_game_tweaks.load
armada_game_tweaks.load = lambda *args, **kwargs: {}
saved_system_exchange = setup.userfs.exchange
def portable_exchange(src_fd, src, dst_fd, dst):
    try:
        return saved_system_exchange(src_fd, src, dst_fd, dst)
    except NotImplementedError:
        tmp = ".exchange." + src
        setup.userfs.rename(src_fd, src, src_fd, tmp)
        setup.userfs.rename(dst_fd, dst, src_fd, src)
        setup.userfs.rename(src_fd, tmp, dst_fd, dst)
setup.userfs.exchange = portable_exchange

# open_path never follows symlinks.
outside = work / "outside"
outside.mkdir()
home_real = pathlib.Path(os.path.realpath(home))
(home_real / "escape").symlink_to(outside)
try:
    userfs.open_path(str(home_real / "escape" / "nested"), create=True)
except userfs.UnsafePathError:
    pass
else:
    raise AssertionError("open_path followed a symlink")
assert not (outside / "nested").exists()

# RetroArch seeding keeps the flatpak skeleton and never clobbers user edits.
setup._skeleton = lambda: 'assets_directory = "/app/share/libretro/assets/"\n'
retroarch = catalog.find_app("retroarch")
setup.after_install(retroarch)
cfg = home / ".var/app/org.libretro.RetroArch/config/retroarch/retroarch.cfg"
seeded = cfg.read_text()
assert setup.CORES_URL in seeded and "assets_directory" in seeded, seeded
setup.after_install(retroarch)
assert cfg.read_text() == seeded, "second run rewrote the config"
# A value the user picked must survive reseeding.
cfg.write_text('%s = "https://example.invalid/mine/"\n' % setup.CORES_URL_KEY)
setup.after_install(retroarch)
assert "example.invalid" in cfg.read_text(), "clobbered a user-chosen URL"
# ...but an empty value is the broken state the seeding exists to fix.
cfg.write_text('%s = ""\n' % setup.CORES_URL_KEY)
setup.after_install(retroarch)
assert setup.CORES_URL in cfg.read_text(), "empty value was not seeded"

# RPCS3 gets a pad template; its launch wrapper follows the active controller name.
rpcs3 = catalog.find_app("rpcs3")
setup.after_install(rpcs3)
rpcs3_cfg = home / ".config/rpcs3/input_configs/global/Default.yml"
assert "Handler: SDL" in rpcs3_cfg.read_text()
assert "Device: SteamOS Handheld Controller 1" in rpcs3_cfg.read_text()

from armada_emulation import rpcs3_launch
wrapper = emu / "py_modules/armada_emulation/rpcs3_launch.py"
manifest = json.loads((emu / "plugin.json").read_text())
assert manifest["armada"]["launch"]["wrapper"] == "py_modules/armada_emulation/rpcs3_launch.py"
assert os.access(wrapper, os.X_OK)
(bundled / "armada-emulation").mkdir()
rpcs3_config_home = work / "rpcs3-config-home"
info = work / "virtualgamepadinfo.txt"
info.write_text("[slot 0]\nname=Xbox Series X Controller\nVID=0x045e\nPID=0x0b12\n")
saved_info = os.environ.get("SteamVirtualGamepadInfo")
saved_execv = os.execv


def run_wrapper(argv, env_updates=None, supported=True):
    calls = []
    saved_argv = sys.argv
    saved_bundled = rpcs3_launch.BUNDLED_PLUGINS
    saved_env = {}
    try:
        rpcs3_launch.BUNDLED_PLUGINS = bundled if supported else work / "no-bundled-plugins"
        for key, value in (env_updates or {}).items():
            saved_env[key] = os.environ.get(key)
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        sys.argv = [str(wrapper), *argv]
        os.execv = lambda path, args: calls.append((path, args))
        rpcs3_launch.main()
    finally:
        sys.argv = saved_argv
        os.execv = saved_execv
        rpcs3_launch.BUNDLED_PLUGINS = saved_bundled
        for key, value in saved_env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
    return calls


try:
    os.environ["XDG_CONFIG_HOME"] = str(rpcs3_config_home)
    os.environ["SteamVirtualGamepadInfo"] = str(info)
    assert rpcs3_launch.virtual_gamepad_name() == "Xbox Series X Controller"
    assert rpcs3_launch.parse_scalar(' "A # B" # comment') == "A # B"
    assert rpcs3_launch.parse_scalar(" 'It''s'") == "It's"
    assert rpcs3_launch.parse_scalar(" SDL # comment") == "SDL"
    rpcs3_launch.update_config("Xbox Series X Controller 1")
    wrap_cfg = rpcs3_config_home / "rpcs3/input_configs/global/Default.yml"
    commented = wrap_cfg.read_text().replace(
        "  Device: \"Xbox Series X Controller 1\"",
        "# boundary comment\n  Device: \"Xbox Series X Controller 1\"")
    wrap_cfg.write_text(commented)
    assert rpcs3_launch.config_device(commented) == "Xbox Series X Controller 1"
    rpcs3_launch.update_config("Xbox Series X Controller 1")
    assert rpcs3_launch.config_device(wrap_cfg.read_text()) == "Xbox Series X Controller 1"
    managed = wrap_cfg.with_name(wrap_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
    assert 'Device: "Xbox Series X Controller 1"' in wrap_cfg.read_text()
    assert json.loads(managed.read_text()) == {"device": "Xbox Series X Controller 1"}
    # user mappings and file permissions survive controller-type switches
    wrap_cfg.write_text(wrap_cfg.read_text().replace(
        "    Product ID: 616", "    Product ID: 616\n    Cross: North"))
    wrap_cfg.chmod(0o600)
    rpcs3_launch.update_config("SteamOS Handheld Controller 1")
    text = wrap_cfg.read_text()
    assert 'Device: "SteamOS Handheld Controller 1"' in text and "Cross: North" in text
    assert stat.S_IMODE(wrap_cfg.stat().st_mode) == 0o600
    # a private YAML reached through a symlink keeps its restrictive mode
    symlink_dir = work / "rpcs3-symlink/rpcs3/input_configs/global"
    symlink_dir.mkdir(parents=True)
    symlink_cfg = symlink_dir / "Default.yml"
    private_target = work / "private-rpcs3.yml"
    private_target.write_text(wrap_cfg.read_text())
    private_target.chmod(0o600)
    symlink_cfg.symlink_to(private_target)
    os.environ["XDG_CONFIG_HOME"] = str(work / "rpcs3-symlink")
    rpcs3_launch.update_config("Xbox Series X Controller 1")
    assert stat.S_IMODE(symlink_cfg.stat().st_mode) == 0o600
    assert 'Device: "Xbox Series X Controller 1"' in symlink_cfg.read_text()
    os.environ["XDG_CONFIG_HOME"] = str(rpcs3_config_home)
    # an explicit external device choice is left alone
    wrap_cfg.write_text(text.replace(
        'Device: "SteamOS Handheld Controller 1"', 'Device: "8BitDo Controller 1"'))
    rpcs3_launch.update_config("Xbox 360 Controller 1")
    assert "8BitDo Controller 1" in wrap_cfg.read_text()
    # quoted scalar values are parsed for ownership checks
    managed.unlink()
    wrap_cfg.write_text(text.replace("  Handler: SDL", '  Handler: "SDL"'))
    rpcs3_launch.update_config("Xbox 360 Controller 1")
    assert 'Device: "Xbox 360 Controller 1"' in wrap_cfg.read_text()
    # a deliberate choice of a default-like name is kept after managed state exists
    wrap_cfg.write_text(wrap_cfg.read_text().replace(
        'Device: "Xbox 360 Controller 1"', 'Device: "DualSense Wireless Controller 1"'))
    rpcs3_launch.update_config("Xbox Series X Controller 1")
    assert 'Device: "DualSense Wireless Controller 1"' in wrap_cfg.read_text()
    # an explicit non-allowlisted device matching the active controller stays unmanaged
    explicit_cfg = work / "rpcs3-explicit/rpcs3/input_configs/global/Default.yml"
    explicit_cfg.parent.mkdir(parents=True)
    explicit_cfg.write_text(text.replace(
        "  Handler: SDL", '  Handler: "SDL"').replace(
        'Device: "SteamOS Handheld Controller 1"',
        'Device: "#SettingsController_SteamController 1"'))
    explicit_managed = explicit_cfg.with_name(explicit_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
    os.environ["XDG_CONFIG_HOME"] = str(work / "rpcs3-explicit")
    rpcs3_launch.update_config("#SettingsController_SteamController 1")
    assert not explicit_managed.exists()
    rpcs3_launch.update_config("Xbox Series X Controller 1")
    assert '"#SettingsController_SteamController 1"' in explicit_cfg.read_text()
    os.environ["XDG_CONFIG_HOME"] = str(rpcs3_config_home)
    # an auto-written name outside the legacy allowlist stays managed and quoted
    managed.unlink()
    wrap_cfg.write_text(text.replace("  Handler: SDL", '  Handler: "SDL"'))
    rpcs3_launch.update_config("#SettingsController_SteamController 1")
    assert 'Device: "#SettingsController_SteamController 1"' in wrap_cfg.read_text()
    rpcs3_launch.update_config("Xbox Series X Controller 1")
    assert 'Device: "Xbox Series X Controller 1"' in wrap_cfg.read_text()
    # an interrupted marker update is repaired on the next launch
    wrap_cfg.write_text(text)
    managed.unlink()
    saved_write_managed = rpcs3_launch.write_managed
    def fail_marker(path, device):
        raise OSError("disk full")
    rpcs3_launch.write_managed = fail_marker
    try:
        try:
            rpcs3_launch.update_config("Xbox Series X Controller 1")
        except OSError:
            pass
        else:
            raise AssertionError("failed marker write was accepted")
    finally:
        rpcs3_launch.write_managed = saved_write_managed
    assert 'Device: "Xbox Series X Controller 1"' in wrap_cfg.read_text()
    assert json.loads(managed.read_text())["pending"] == "Xbox Series X Controller 1"
    rpcs3_launch.update_config("Xbox Series X Controller 1")
    assert json.loads(managed.read_text()) == {"device": "Xbox Series X Controller 1"}
    rpcs3_launch.update_config("DualSense Wireless Controller 1")
    assert 'Device: "DualSense Wireless Controller 1"' in wrap_cfg.read_text()
    # a failed config write restores the previous marker state
    wrap_cfg.write_text(text)
    managed.unlink()
    saved_atomic_write = rpcs3_launch._write_atomic
    def fail_config_write(path, value, mode=None):
        if path == wrap_cfg:
            raise OSError("disk full")
        return saved_atomic_write(path, value, mode)
    rpcs3_launch._write_atomic = fail_config_write
    try:
        try:
            rpcs3_launch.update_config("Xbox Series X Controller 1")
        except OSError:
            pass
        else:
            raise AssertionError("failed config write was accepted")
    finally:
        rpcs3_launch._write_atomic = saved_atomic_write
    assert 'Device: "SteamOS Handheld Controller 1"' in wrap_cfg.read_text()
    assert not managed.exists()
    # an oversized updated config is refused before publication
    large_dir = work / "rpcs3-too-large"
    large_cfg = large_dir / "rpcs3/input_configs/global/Default.yml"
    large_cfg.parent.mkdir(parents=True)
    base = "Player 1 Input:\n  Handler: SDL\n  Device: SteamOS Handheld Controller 1\n  Config:\n    Cross: South\n"
    old_line = "  Device: SteamOS Handheld Controller 1\n"
    new_line = "  Device: " + rpcs3_launch.format_scalar("#SettingsController_SteamController 1") + "\n"
    delta = len(new_line) - len(old_line)
    target = rpcs3_launch.MAX_READ_BYTES - delta + 1
    padding = "#" + "x" * (target - len(base) - 2) + "\n"
    large_cfg.write_text(base + padding)
    os.environ["XDG_CONFIG_HOME"] = str(large_dir)
    try:
        rpcs3_launch.update_config("#SettingsController_SteamController 1")
    except ValueError:
        pass
    else:
        raise AssertionError("oversized config update was accepted")
    assert large_cfg.read_text() == base + padding
    os.environ["XDG_CONFIG_HOME"] = str(rpcs3_config_home)
    # a stalled lock holder does not block the launch indefinitely
    timeout_dir = work / "rpcs3-lock-timeout"
    os.environ["XDG_CONFIG_HOME"] = str(timeout_dir)
    saved_flock = rpcs3_launch.fcntl.flock
    saved_lock_timeout = rpcs3_launch.LOCK_TIMEOUT_SECONDS
    def busy_lock(fd, operation):
        if operation & fcntl.LOCK_NB:
            raise BlockingIOError()
        return saved_flock(fd, operation)
    rpcs3_launch.fcntl.flock = busy_lock
    rpcs3_launch.LOCK_TIMEOUT_SECONDS = 0.01
    try:
        try:
            rpcs3_launch.update_config("Xbox Series X Controller 1")
        except TimeoutError:
            pass
        else:
            raise AssertionError("lock timeout was accepted")
    finally:
        rpcs3_launch.fcntl.flock = saved_flock
        rpcs3_launch.LOCK_TIMEOUT_SECONDS = saved_lock_timeout
    assert not (timeout_dir / "rpcs3/input_configs/global/Default.yml").exists()
    os.environ["XDG_CONFIG_HOME"] = str(rpcs3_config_home)
    # blocking metadata, config, and marker paths do not stall the launch
    info_fifo = work / "virtualgamepadinfo.fifo"
    os.mkfifo(info_fifo)
    os.environ["SteamVirtualGamepadInfo"] = str(info_fifo)
    assert rpcs3_launch.virtual_gamepad_name() is None
    os.environ["SteamVirtualGamepadInfo"] = str(info)
    fifo_cfg = work / "rpcs3-fifo/rpcs3/input_configs/global/Default.yml"
    fifo_cfg.parent.mkdir(parents=True)
    os.mkfifo(fifo_cfg)
    os.environ["XDG_CONFIG_HOME"] = str(work / "rpcs3-fifo")
    rpcs3_launch.update_config("Xbox Series X Controller 1")
    assert stat.S_ISFIFO(os.stat(fifo_cfg).st_mode)
    os.environ["XDG_CONFIG_HOME"] = str(rpcs3_config_home)
    marker_fifo_cfg = work / "rpcs3-marker-fifo/rpcs3/input_configs/global/Default.yml"
    marker_fifo_cfg.parent.mkdir(parents=True)
    marker_fifo_cfg.write_text("Player 1 Input:\n  Handler: SDL\n  Device: SteamOS Handheld Controller 1\n")
    os.mkfifo(marker_fifo_cfg.with_name(marker_fifo_cfg.name + rpcs3_launch.MANAGED_SUFFIX))
    try:
        rpcs3_launch.read_managed(marker_fifo_cfg)
    except rpcs3_launch.ReadError:
        pass
    else:
        raise AssertionError("unreadable marker was treated as absent")
    # the effective config root includes per-game env and portable folders
    import armada_game_tweaks
    saved_load, saved_merged = armada_game_tweaks.load, armada_game_tweaks.merged_settings
    try:
        armada_game_tweaks.load = lambda *args, **kwargs: {}
        armada_game_tweaks.merged_settings = lambda tweaks, appid: {
            "env": {"XDG_CONFIG_HOME": "/from-game", "HOME": "/game-home"}}
        assert rpcs3_launch.config_path(
            env={"HOME": "/home", "SteamAppId": "2554053337"}) == pathlib.Path(
                "/from-game/rpcs3/input_configs/global/Default.yml")
    finally:
        armada_game_tweaks.load, armada_game_tweaks.merged_settings = saved_load, saved_merged
    portable_app = work / "PortableApps/rpcs3.AppImage"
    portable_app.parent.mkdir()
    portable_app.write_text("")
    real_portable_app = pathlib.Path(os.path.realpath(portable_app))
    portable_config = pathlib.Path(str(real_portable_app) + ".config")
    portable_config.mkdir()
    assert rpcs3_launch.config_path(
        env={"HOME": "/home", "XDG_CONFIG_HOME": "/inherited"},
        command=str(portable_app), game={"XDG_CONFIG_HOME": "/from-game"}) == (
            portable_config / "rpcs3/input_configs/global/Default.yml")
    portable_config.rmdir()
    portable_home = pathlib.Path(str(real_portable_app) + ".home")
    portable_home.mkdir()
    assert rpcs3_launch.config_path(
        env={"HOME": "/home"}, command=str(portable_app), game={}) == (
            portable_home / ".config/rpcs3/input_configs/global/Default.yml")
    # the wrapper updates only the real RPCS3 command and keeps exec args unchanged
    true_cmd = shutil.which("true")
    assert true_cmd
    rpcs3_cmd = work / "Applications/rpcs3.AppImage"
    rpcs3_cmd.parent.mkdir()
    rpcs3_cmd.write_text("#!/bin/sh\nexit 0\n")
    rpcs3_cmd.chmod(0o755)
    passthrough = work / "rpcs3-wrapper-pass"
    calls = run_wrapper([true_cmd, str(rpcs3_cmd)], {"XDG_CONFIG_HOME": str(passthrough)})
    assert calls == [(true_cmd, [true_cmd, str(rpcs3_cmd)])]
    assert not (passthrough / "rpcs3").exists()
    run_dir = work / "rpcs3-wrapper-run"
    calls = run_wrapper([str(rpcs3_cmd)], {"XDG_CONFIG_HOME": str(run_dir)})
    assert calls == [(str(rpcs3_cmd), [str(rpcs3_cmd)])]
    assert 'Device: "Xbox Series X Controller 1"' in (
        run_dir / "rpcs3/input_configs/global/Default.yml").read_text()
    fake_launcher = work / "bin/armada-game-launch"
    fake_launcher.parent.mkdir()
    fake_launcher.write_text("#!/bin/sh\nexit 0\n")
    fake_launcher.chmod(0o755)
    chain_dir = work / "rpcs3-wrapper-chain"
    chain_args = [
        str(fake_launcher),
        "/path/steam-launch-wrapper", "--oom-score-adjust", "900", "--",
        "/path/reaper", "SteamLaunch", "AppId=2554053337", "--", str(rpcs3_cmd),
    ]
    calls = run_wrapper(chain_args, {"XDG_CONFIG_HOME": str(chain_dir)})
    assert calls == [(str(fake_launcher), chain_args)]
    assert 'Device: "Xbox Series X Controller 1"' in (
        chain_dir / "rpcs3/input_configs/global/Default.yml").read_text()
    portable_run = work / "PortableRun/rpcs3.AppImage"
    portable_run.parent.mkdir()
    portable_run.write_text("#!/bin/sh\nexit 0\n")
    portable_run.chmod(0o755)
    real_portable_run = pathlib.Path(os.path.realpath(portable_run))
    portable_run_config = pathlib.Path(str(real_portable_run) + ".config")
    portable_run_config.mkdir()
    calls = run_wrapper([str(portable_run)], {"XDG_CONFIG_HOME": str(work / "ignored")})
    assert calls == [(str(portable_run), [str(portable_run)])]
    assert 'Device: "Xbox Series X Controller 1"' in (
        portable_run_config / "rpcs3/input_configs/global/Default.yml").read_text()
    # without the real image plugin path the wrapper leaves RPCS3 alone
    blocked = work / "rpcs3-wrapper-blocked"
    run_wrapper([str(rpcs3_cmd)], {"XDG_CONFIG_HOME": str(blocked)}, supported=False)
    assert not (blocked / "rpcs3").exists()
    # setup and reset follow XDG_CONFIG_HOME
    alt_config = home / "rpcs3-alt-config"
    os.environ["XDG_CONFIG_HOME"] = str(alt_config)
    setup.after_install(rpcs3)
    alt_cfg = alt_config / "rpcs3/input_configs/global/Default.yml"
    assert "Device: SteamOS Handheld Controller 1" in alt_cfg.read_text()
    alt_managed = alt_cfg.with_name(alt_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
    alt_managed.write_text('{"device": "Xbox 360 Controller 1"}\n')
    setup.reset_config("rpcs3")
    assert not alt_managed.exists()
    assert "Device: SteamOS Handheld Controller 1" in alt_cfg.read_text()
    os.environ["XDG_CONFIG_HOME"] = str(rpcs3_config_home)
    # reset targets the portable configuration of the installed RPCS3 AppImage
    portable_rpcs3 = home / "Applications/rpcs3.AppImage"
    portable_rpcs3.write_text("")
    portable_rpcs3_config = pathlib.Path(str(portable_rpcs3) + ".config")
    portable_rpcs3_cfg = portable_rpcs3_config / "rpcs3/input_configs/global/Default.yml"
    portable_rpcs3_cfg.parent.mkdir(parents=True)
    portable_rpcs3_cfg.write_text("Player 1 Input:\n  Handler: SDL\n  Device: Xbox 360 Controller 1\n")
    portable_rpcs3_marker = portable_rpcs3_cfg.with_name(
        portable_rpcs3_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
    portable_rpcs3_marker.write_text('{"device": "Xbox 360 Controller 1"}\n')
    os.environ.pop("XDG_CONFIG_HOME", None)
    setup.reset_config("rpcs3")
    assert "Device: SteamOS Handheld Controller 1" in portable_rpcs3_cfg.read_text()
    assert not portable_rpcs3_marker.exists()
    portable_rpcs3.unlink()
    shutil.rmtree(portable_rpcs3_config)
finally:
    os.environ.pop("XDG_CONFIG_HOME", None)
    if saved_info is None:
        os.environ.pop("SteamVirtualGamepadInfo", None)
    else:
        os.environ["SteamVirtualGamepadInfo"] = saved_info
home_managed = rpcs3_cfg.with_name(rpcs3_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
home_managed.write_text("Xbox 360 Controller 1\n")
seen_markers = []
saved_write_reset_state = setup._write_reset_state
def capture_reset_state(dir_fd, name, backup, swap):
    seen_markers.append(setup._read_fd_text(dir_fd, "Default.yml" + rpcs3_launch.MANAGED_SUFFIX))
    return saved_write_reset_state(dir_fd, name, backup, swap)
setup._write_reset_state = capture_reset_state
try:
    setup.reset_config("rpcs3")
finally:
    setup._write_reset_state = saved_write_reset_state
assert seen_markers and seen_markers[0] and json.loads(seen_markers[0])["pending"] == "SteamOS Handheld Controller 1"
assert not home_managed.exists()
assert "Device: SteamOS Handheld Controller 1" in rpcs3_cfg.read_text()

# Failed publication restores the old marker and is reported.
rpcs3_cfg.write_text(rpcs3_cfg.read_text().replace(
    "Device: SteamOS Handheld Controller 1", 'Device: "Xbox 360 Controller 1"').replace(
    "  Handler: SDL", "  Handler: SDL\n  Extra: 1"))
home_managed.write_text('{"device": "Xbox 360 Controller 1"}\n')
saved_exchange = setup.userfs.exchange
def fail_exchange(dir_fd, src, dst_fd, dst):
    raise RuntimeError("exchange failed")
setup.userfs.exchange = fail_exchange
try:
    try:
        setup.reset_config("rpcs3")
    except RuntimeError as error:
        assert "exchange failed" in str(error)
    else:
        raise AssertionError("failed exchange was accepted")
finally:
    setup.userfs.exchange = saved_exchange
assert json.loads(home_managed.read_text()) == {"device": "Xbox 360 Controller 1"}
assert 'Device: "Xbox 360 Controller 1"' in rpcs3_cfg.read_text()

# A failure after exchange keeps the template marker and leaves the backup recoverable.
bak = rpcs3_cfg.with_name(rpcs3_cfg.name + ".bak")
bak.unlink(missing_ok=True)
rpcs3_cfg.with_name("Default.yml" + setup.RESET_SUFFIX).unlink(missing_ok=True)
def fail_state_write(dir_fd, name, backup, swap):
    raise RuntimeError("state failed")
setup.userfs.exchange = portable_exchange
setup._write_reset_state = fail_state_write
try:
    try:
        setup.reset_config("rpcs3")
    except RuntimeError as error:
        assert "state failed" in str(error)
    else:
        raise AssertionError("failed state write was accepted")
finally:
    setup._write_reset_state = saved_write_reset_state
    setup.userfs.exchange = saved_exchange
assert json.loads(home_managed.read_text()) == {"device": "SteamOS Handheld Controller 1"}
assert "Device: SteamOS Handheld Controller 1" in rpcs3_cfg.read_text()
setup.reset_config("rpcs3")
assert not home_managed.exists()
assert "Device: SteamOS Handheld Controller 1" in rpcs3_cfg.read_text()
assert "Xbox 360 Controller 1" in bak.read_text()

# A retried reset after an interrupted backup preserves the original backup.
original_backup = "<original custom mappings>\n"
rpcs3_cfg.write_text('Player 1 Input:\n  Handler: SDL\n  Device: "#SettingsController_SteamController 1"\n')
bak.write_text(original_backup)
rpcs3_cfg.with_name("Default.yml" + setup.RESET_SUFFIX).write_text('{"backup": true, "swap": false}\n')
setup.reset_config("rpcs3")
assert "Device: SteamOS Handheld Controller 1" in rpcs3_cfg.read_text()
assert bak.read_text() == original_backup
assert not rpcs3_cfg.with_name("Default.yml" + setup.RESET_SUFFIX).exists()

template_bytes = (setup.plugin_dir() / "templates/rpcs3/Default.yml").read_bytes()
state_file = rpcs3_cfg.with_name("Default.yml" + setup.RESET_SUFFIX)
swap_file = rpcs3_cfg.with_name("." + "Default.yml" + setup.SWAP_SUFFIX)
stage_file = rpcs3_cfg.with_name("." + "Default.yml" + setup.STAGE_SUFFIX)

# A recovery swap larger than the comparison limit is published by size.
big_original = b"<original>\n" + b"x" * (1024 * 1024 + 64)
rpcs3_cfg.write_bytes(template_bytes)
swap_file.write_bytes(big_original)
bak.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
setup.reset_config("rpcs3")
assert bak.read_bytes() == big_original
assert not swap_file.exists() and not state_file.exists()

# Post-install seeding records a recovered reset backup for the next reset.
original = "<pre-reset original>\n"
rpcs3_cfg.write_bytes(template_bytes)
swap_file.write_text(original)
bak.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
setup.after_install(rpcs3)
assert bak.read_text() == original
assert json.loads(state_file.read_text()) == {"backup": True, "swap": False}
setup.reset_config("rpcs3")
assert bak.read_text() == original
assert not state_file.exists()

# Repeated state publication failures leave the recovery swap in place.
rpcs3_cfg.write_bytes(template_bytes)
original = "<state retry original>\n"
swap_file.write_text(original)
bak.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
def fail_state_retry(dir_fd, name, backup, swap):
    raise RuntimeError("state failed")
setup._write_reset_state = fail_state_retry
try:
    for _ in range(2):
        try:
            setup.reset_config("rpcs3")
        except RuntimeError as error:
            assert "state failed" in str(error)
        else:
            raise AssertionError("state failure was accepted")
        assert swap_file.read_text() == original
        assert not state_file.exists()
finally:
    setup._write_reset_state = saved_write_reset_state
setup.reset_config("rpcs3")
assert bak.read_text() == original
assert not swap_file.exists() and not state_file.exists()

# Without atomic exchange the reset fails closed and leaves both files alone.
rpcs3_cfg.write_text("<custom live>\n")
bak.write_text("<backup keep>\n")
state_file.unlink(missing_ok=True)
swap_file.unlink(missing_ok=True)
def unsupported_exchange(*args, **kwargs):
    raise NotImplementedError("unsupported")
setup.userfs.exchange = unsupported_exchange
try:
    try:
        setup.reset_config("rpcs3")
    except RuntimeError as error:
        assert "atomic config exchange" in str(error)
    else:
        raise AssertionError("unsupported exchange was accepted")
finally:
    setup.userfs.exchange = portable_exchange
assert rpcs3_cfg.read_text() == "<custom live>\n"
assert bak.read_text() == "<backup keep>\n"
assert not swap_file.exists() and not state_file.exists()

# Marker cleanup failures do not replace the unsupported-exchange error.
rpcs3_cfg.write_text("<custom live>\n")
bak.write_text("<backup keep>\n")
state_file.unlink(missing_ok=True)
swap_file.unlink(missing_ok=True)
saved_os_unlink = os.unlink
def fail_exposed_unlink(path, *args, **kwargs):
    if str(path).endswith(setup.EXPOSED_SUFFIX):
        try:
            os.stat(path, dir_fd=kwargs.get("dir_fd"), follow_symlinks=False)
        except FileNotFoundError:
            return saved_os_unlink(path, *args, **kwargs)
        raise PermissionError("exposed cleanup failed")
    return saved_os_unlink(path, *args, **kwargs)
setup.userfs.exchange = unsupported_exchange
os.unlink = fail_exposed_unlink
try:
    try:
        setup.reset_config("rpcs3")
    except RuntimeError as error:
        assert "atomic config exchange" in str(error), error
    else:
        raise AssertionError("unsupported exchange was accepted")
finally:
    os.unlink = saved_os_unlink
    setup.userfs.exchange = portable_exchange
assert rpcs3_cfg.read_text() == "<custom live>\n"
assert bak.read_text() == "<backup keep>\n"

# Non-regular backup entries are rejected before live configs are displaced.
rpcs3_cfg.write_text("<protected live>\n")
backup_path = rpcs3_cfg.with_name(rpcs3_cfg.name + ".bak")
backup_path.unlink(missing_ok=True)
backup_path.mkdir()
state_file.unlink(missing_ok=True)
swap_file.unlink(missing_ok=True)
stage_file.unlink(missing_ok=True)
try:
    try:
        setup.reset_config("rpcs3")
    except RuntimeError as error:
        assert "Not a regular file" in str(error)
    else:
        raise AssertionError("directory backup was accepted")
finally:
    backup_path.rmdir()
assert rpcs3_cfg.read_text() == "<protected live>\n"

# Failed fresh exchange keeps a managed custom Device in the ownership marker.
managed_custom = template_bytes.replace(
    b"Device: SteamOS Handheld Controller 1",
    b'Device: "#SettingsController_SteamController 1"')
rpcs3_cfg.write_bytes(managed_custom)
bak.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
swap_file.unlink(missing_ok=True)
managed_marker = rpcs3_cfg.with_name(rpcs3_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
managed_marker.write_text('{"device": "#SettingsController_SteamController 1"}\n')
setup.userfs.exchange = unsupported_exchange
try:
    try:
        setup.reset_config("rpcs3")
    except RuntimeError as error:
        assert "atomic config exchange" in str(error)
    else:
        raise AssertionError("unsupported exchange was accepted")
finally:
    setup.userfs.exchange = portable_exchange
assert json.loads(managed_marker.read_text()) == {"device": "#SettingsController_SteamController 1"}
assert rpcs3_cfg.read_bytes() == managed_custom

# An interrupted exchange recovers the displaced config from stage before cleanup.
rpcs3_cfg.write_text("<custom live>\n")
bak.write_text("<backup keep>\n")
state_file.write_text('{"backup": true, "swap": false}\n')
stage_file.write_text("<intervening save>\n")
setup.reset_config("rpcs3")
assert rpcs3_cfg.read_bytes() == template_bytes
assert bak.read_text() == "<backup keep>\n"
assert any(path.read_text() == "<intervening save>\n"
           for path in rpcs3_cfg.parent.glob("Default.yml.bak.*"))
assert not stage_file.exists() and not state_file.exists()

# Comparison failures during cleanup keep the original error and stage contents.
rpcs3_cfg.write_text("<custom live>\n")
bak.write_text("<backup keep>\n")
state_file.unlink(missing_ok=True)
swap_file.unlink(missing_ok=True)
stage_file.unlink(missing_ok=True)
saved_matches = setup._matches_template
exchange_failed = [False]
def fail_compare(*args, **kwargs):
    if exchange_failed[0]:
        raise RuntimeError("compare failed")
    return saved_matches(*args, **kwargs)
def fail_exchange_after_compare(dir_fd, src, dst_fd, dst):
    exchange_failed[0] = True
    raise RuntimeError("exchange failed")
setup._matches_template = fail_compare
setup.userfs.exchange = fail_exchange_after_compare
try:
    try:
        setup.reset_config("rpcs3")
    except RuntimeError as error:
        assert "exchange failed" in str(error), error
    else:
        raise AssertionError("exchange failure was accepted")
finally:
    setup._matches_template = saved_matches
    setup.userfs.exchange = portable_exchange
assert stage_file.read_bytes() == template_bytes
rpcs3_marker = rpcs3_cfg.with_name(rpcs3_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
assert rpcs3_marker.exists() and json.loads(rpcs3_marker.read_text())["pending"] == "SteamOS Handheld Controller 1"

# Reset covers the default root, global tweaks and per-game config roots.
game_config_root = home / "rpcs3-game-config"
game_cfg = game_config_root / "rpcs3/input_configs/global/Default.yml"
game_cfg.parent.mkdir(parents=True)
game_cfg.write_text("<game custom>\n")
game_marker = game_cfg.with_name(game_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
game_marker.write_text('{"device": "Xbox 360 Controller 1"}\n')
global_config_root = home / "rpcs3-global-config"
global_cfg = global_config_root / "rpcs3/input_configs/global/Default.yml"
global_cfg.parent.mkdir(parents=True)
global_cfg.write_text("<global custom>\n")
global_marker = global_cfg.with_name(global_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
global_marker.write_text('{"device": "Xbox 360 Controller 1"}\n')
rpcs3_cfg.write_text("<default custom>\n")
saved_tweaks_load = armada_game_tweaks.load
armada_game_tweaks.load = lambda *args, **kwargs: {
    "global": {"env": {"XDG_CONFIG_HOME": str(global_config_root)}},
    "games": {"2554053337": {"env": {"XDG_CONFIG_HOME": str(game_config_root)}}},
}
try:
    setup.reset_config("rpcs3")
finally:
    armada_game_tweaks.load = saved_tweaks_load
assert rpcs3_cfg.read_bytes() == template_bytes
assert game_cfg.read_bytes() == template_bytes
assert not game_marker.exists()
assert global_cfg.read_bytes() == template_bytes
assert not global_marker.exists()

# A root outside home is skipped and reported, preserving completed-root state.
outside_config_root = work / "outside-rpcs3-config"
rpcs3_cfg.write_text("<default backup source>\n")
bak.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
armada_game_tweaks.load = lambda *args, **kwargs: {
    "global": {},
    "games": {"2554053337": {"env": {"XDG_CONFIG_HOME": str(outside_config_root)}}},
}
try:
    try:
        setup.reset_config("rpcs3")
    except userfs.UnsafePathError as error:
        assert str(outside_config_root) in str(error)
    else:
        raise AssertionError("external RPCS3 root was accepted")
finally:
    armada_game_tweaks.load = lambda *args, **kwargs: {}
assert rpcs3_cfg.read_bytes() == template_bytes
assert bak.read_text() == "<default backup source>\n"
assert json.loads(state_file.read_text()) == {"backup": True, "swap": False}
setup.reset_config("rpcs3")
assert bak.read_text() == "<default backup source>\n"
assert not state_file.exists()

# An unreadable root is reported while the default root still resets.
locked_root = home / "rpcs3-locked-config"
locked_cfg = locked_root / "rpcs3/input_configs/global/Default.yml"
rpcs3_cfg.write_text("<default locked test>\n")
bak.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
saved_open_user_dir = setup._open_user_dir
def fail_locked(path, *args, **kwargs):
    if str(path) == str(locked_cfg.parent):
        raise PermissionError("read-only parent")
    return saved_open_user_dir(path, *args, **kwargs)
setup._open_user_dir = fail_locked
armada_game_tweaks.load = lambda *args, **kwargs: {
    "global": {},
    "games": {"2554053337": {"env": {"XDG_CONFIG_HOME": str(locked_root)}}},
}
try:
    try:
        setup.reset_config("rpcs3")
    except userfs.UnsafePathError as error:
        assert str(locked_cfg) in str(error) and "read-only parent" in str(error)
    else:
        raise AssertionError("unreadable RPCS3 root was accepted")
finally:
    setup._open_user_dir = saved_open_user_dir
    armada_game_tweaks.load = lambda *args, **kwargs: {}
assert rpcs3_cfg.read_bytes() == template_bytes
assert json.loads(state_file.read_text()) == {"backup": True, "swap": False}
setup.reset_config("rpcs3")
assert not state_file.exists()

# An existing unreadable state file fails closed instead of looking fresh.
state_file.write_text('{"backup": true, "swap": false}\n')
saved_read_fd_bytes = setup._read_fd_bytes
setup._read_fd_bytes = lambda *args, **kwargs: None
try:
    dir_fd = setup._open_user_dir(str(rpcs3_cfg.parent))
    try:
        try:
            setup._read_reset_state(dir_fd, "Default.yml")
        except OSError as error:
            assert "Could not read RPCS3 reset state" in str(error)
        else:
            raise AssertionError("unreadable reset state was treated as fresh")
    finally:
        os.close(dir_fd)
finally:
    setup._read_fd_bytes = saved_read_fd_bytes
state_file.unlink(missing_ok=True)

# Non-boolean or missing reset-state fields fail closed independently.
dir_fd = setup._open_user_dir(str(rpcs3_cfg.parent))
try:
    for invalid in ('{"backup": "false", "swap": false}',
                    '{"backup": true, "swap": "false"}',
                    '{"backup": true}', '{"swap": false}'):
        state_file.write_text(invalid + "\n")
        try:
            setup._read_reset_state(dir_fd, "Default.yml")
        except RuntimeError as error:
            assert "Invalid RPCS3 reset state" in str(error)
        else:
            raise AssertionError("invalid reset state was accepted: " + invalid)
finally:
    os.close(dir_fd)
state_file.unlink(missing_ok=True)

# Retrying a completed reset keeps the original backup when live is the template.
rpcs3_cfg.write_text("<first original>\n")
bak.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
setup.reset_config("rpcs3")
assert bak.read_text() == "<first original>\n"
setup.reset_config("rpcs3")
assert bak.read_text() == "<first original>\n"
assert not state_file.exists()

# Reset, edit, reset again keeps the original .bak and saves the edited file.
rpcs3_cfg.write_text("<first original>\n")
bak.unlink(missing_ok=True)
backup_one = rpcs3_cfg.with_name(rpcs3_cfg.name + ".bak.1")
backup_one.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
setup.reset_config("rpcs3")
assert bak.read_text() == "<first original>\n"
rpcs3_cfg.write_text("<edited settings>\n")
setup.reset_config("rpcs3")
assert rpcs3_cfg.read_bytes() == template_bytes
assert bak.read_text() == "<first original>\n"
assert backup_one.read_text() == "<edited settings>\n"

# A launch-updated managed Device still counts as installed and keeps the backup.
rpcs3_cfg.write_bytes(template_bytes)
os.environ["XDG_CONFIG_HOME"] = str(home / ".config")
rpcs3_launch.update_config("#SettingsController_SteamController 1")
assert 'Device: "#SettingsController_SteamController 1"' in rpcs3_cfg.read_text()
os.environ.pop("XDG_CONFIG_HOME", None)
setup.reset_config("rpcs3")
assert bak.read_text() == "<first original>\n"
owned_marker = rpcs3_cfg.with_name(rpcs3_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
assert json.loads(owned_marker.read_text()) == {"device": "#SettingsController_SteamController 1"}
os.environ["XDG_CONFIG_HOME"] = str(home / ".config")
rpcs3_launch.update_config("Xbox Series X Controller 1")
os.environ.pop("XDG_CONFIG_HOME", None)
assert 'Device: "Xbox Series X Controller 1"' in rpcs3_cfg.read_text()
assert bak.read_text() == "<first original>\n"

# Ownership comes from the validated snapshot, not a later config edit.
rpcs3_cfg.write_bytes(template_bytes)
rpcs3_cfg.with_name(rpcs3_cfg.name + rpcs3_launch.MANAGED_SUFFIX).unlink(missing_ok=True)
os.environ["XDG_CONFIG_HOME"] = str(home / ".config")
rpcs3_launch.update_config("Xbox Series X Controller 1")
os.environ.pop("XDG_CONFIG_HOME", None)
saved_atomic_snapshot = setup._write_fd_atomic
def write_marker_then_change_device(dir_fd, name, data):
    result = saved_atomic_snapshot(dir_fd, name, data)
    if name.endswith(rpcs3_launch.MANAGED_SUFFIX):
        rpcs3_cfg.write_text(
            rpcs3_cfg.read_text().replace(
                "Xbox Series X Controller 1",
                "#SettingsController_SteamController 1"))
    return result
setup._write_fd_atomic = write_marker_then_change_device
try:
    setup.reset_config("rpcs3")
finally:
    setup._write_fd_atomic = saved_atomic_snapshot
snapshot_marker = rpcs3_cfg.with_name(rpcs3_cfg.name + rpcs3_launch.MANAGED_SUFFIX)
assert json.loads(snapshot_marker.read_text()) == {"device": "Xbox Series X Controller 1"}
assert "#SettingsController_SteamController 1" in rpcs3_cfg.read_text()

# Malformed trailing content after a quoted Device is not accepted as installed.
malformed = template_bytes.replace(
    b"Device: SteamOS Handheld Controller 1",
    b'Device: "SteamOS Handheld Controller 1" trailing')
rpcs3_cfg.write_bytes(malformed)
setup.reset_config("rpcs3")
assert rpcs3_cfg.read_bytes() == template_bytes

# Publication failure rolls the exchange back and keeps the edited config live.
rpcs3_cfg.write_text("<edited before publish failure>\n")
saved_publish_backup = setup._publish_backup
def fail_publish_backup(*args, **kwargs):
    raise OSError("publish failed")
setup._publish_backup = fail_publish_backup
try:
    try:
        setup.reset_config("rpcs3")
    except OSError as error:
        assert "publish failed" in str(error)
    else:
        raise AssertionError("publication failure was accepted")
finally:
    setup._publish_backup = saved_publish_backup
assert rpcs3_cfg.read_text() == "<edited before publish failure>\n"
assert not stage_file.exists()

# A save made during failed publication survives in stage and is recovered later.
swap_file.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
stage_file.unlink(missing_ok=True)
stage_file.with_name("." + "Default.yml" + setup.EXPOSED_SUFFIX).unlink(missing_ok=True)
rpcs3_cfg.write_text("<before editor save>\n")
editor_saved = [False]
def fail_publish_after_editor(*args, **kwargs):
    if not editor_saved[0]:
        editor_saved[0] = True
        rpcs3_cfg.write_text("<new editor save>\n")
    raise OSError("publish failed after editor save")
setup._publish_backup = fail_publish_after_editor
try:
    try:
        setup.reset_config("rpcs3")
    except OSError as error:
        assert "publish failed" in str(error)
    else:
        raise AssertionError("publication failure was accepted")
finally:
    setup._publish_backup = saved_publish_backup
assert rpcs3_cfg.read_text() == "<before editor save>\n"
assert swap_file.read_text() == "<new editor save>\n"
setup.reset_config("rpcs3")
assert any(path.read_text() == "<new editor save>\n"
           for path in rpcs3_cfg.parent.glob("Default.yml.bak.*"))

# An exposed template inode left after a failed exchange is retained as backup.
exposed_stage = stage_file.with_name("." + "Default.yml" + setup.EXPOSED_SUFFIX)
rpcs3_cfg.write_bytes(template_bytes)
stage_file.write_bytes(template_bytes)
exposed_stage.write_text("")
existing_backups = set(rpcs3_cfg.parent.glob("Default.yml.bak.*"))
setup.reset_config("rpcs3")
assert not stage_file.exists() and not exposed_stage.exists()
assert any(path.read_bytes() == template_bytes
           for path in rpcs3_cfg.parent.glob("Default.yml.bak.*")
           if path not in existing_backups)

# Failed recovery-intent write leaves the displaced config in stage for recovery.
rpcs3_cfg.write_text("<recovery intent failure config>\n")
saved_write_recovery_state = setup._write_reset_state
def fail_recovery_state(dir_fd, name, backup, swap):
    raise OSError("recovery state failed")
setup._write_reset_state = fail_recovery_state
setup._publish_backup = fail_publish_backup
saved_exchange_for_intent = setup.userfs.exchange
intent_exchange_calls = [0]
def fail_intent_rollback(dir_fd, src, dst_fd, dst):
    intent_exchange_calls[0] += 1
    if intent_exchange_calls[0] == 1:
        return saved_exchange_for_intent(dir_fd, src, dst_fd, dst)
    raise RuntimeError("rollback exchange failed")
setup.userfs.exchange = fail_intent_rollback
try:
    try:
        setup.reset_config("rpcs3")
    except OSError as error:
        assert "publish failed" in str(error)
    else:
        raise AssertionError("publication failure was accepted")
finally:
    setup._write_reset_state = saved_write_recovery_state
    setup._publish_backup = saved_publish_backup
    setup.userfs.exchange = portable_exchange
assert stage_file.read_text() == "<recovery intent failure config>\n"
assert not swap_file.exists()
setup.reset_config("rpcs3")
assert any(path.read_text() == "<recovery intent failure config>\n"
           for path in rpcs3_cfg.parent.glob("Default.yml.bak.*"))

# If rollback also fails, the displaced config survives in swap for recovery.
rpcs3_cfg.write_text("<rollback failure config>\n")
saved_exchange_for_rollback = setup.userfs.exchange
exchange_calls = [0]
def fail_rollback_exchange(dir_fd, src, dst_fd, dst):
    exchange_calls[0] += 1
    if exchange_calls[0] == 1:
        return saved_exchange_for_rollback(dir_fd, src, dst_fd, dst)
    raise RuntimeError("rollback exchange failed")
setup._publish_backup = fail_publish_backup
setup.userfs.exchange = fail_rollback_exchange
try:
    try:
        setup.reset_config("rpcs3")
    except OSError as error:
        assert "publish failed" in str(error)
    else:
        raise AssertionError("publication failure was accepted")
finally:
    setup._publish_backup = saved_publish_backup
    setup.userfs.exchange = portable_exchange
assert swap_file.exists()
setup.reset_config("rpcs3")
assert rpcs3_cfg.read_bytes() == template_bytes
assert any(path.read_text() == "<rollback failure config>\n"
           for path in rpcs3_cfg.parent.glob("Default.yml.bak.*"))

# A save made after the installed check remains in live instead of being replaced.
later_save = "<later editor save>\n"
rpcs3_cfg.write_bytes(template_bytes)
saved_atomic = setup._write_fd_atomic
def write_marker_then_save(dir_fd, name, data):
    result = saved_atomic(dir_fd, name, data)
    if name.endswith(rpcs3_launch.MANAGED_SUFFIX):
        rpcs3_cfg.write_text(later_save)
    return result
setup._write_fd_atomic = write_marker_then_save
try:
    setup.reset_config("rpcs3")
finally:
    setup._write_fd_atomic = saved_atomic
assert rpcs3_cfg.read_text() == later_save
assert bak.read_text() == "<first original>\n"

# Finalization stops when the reset state cannot be read.
rpcs3_cfg.write_text("<finalization custom>\n")
bak.unlink(missing_ok=True)
saved_reset_at = setup._reset_rpcs3_at
cleanup_reads = [False]
def reset_then_unreadable(*args, **kwargs):
    result = saved_reset_at(*args, **kwargs)
    cleanup_reads[0] = True
    return result
saved_read_state = setup._read_fd_bytes
def unreadable_cleanup_state(dir_fd, name, limit=1024 * 1024):
    if cleanup_reads[0] and name.endswith(setup.RESET_SUFFIX):
        return None
    return saved_read_state(dir_fd, name, limit)
setup._reset_rpcs3_at = reset_then_unreadable
setup._read_fd_bytes = unreadable_cleanup_state
try:
    try:
        setup.reset_config("rpcs3")
    except OSError as error:
        assert "Could not read RPCS3 reset state" in str(error)
    else:
        raise AssertionError("unreadable finalization state was accepted")
finally:
    setup._reset_rpcs3_at = saved_reset_at
    setup._read_fd_bytes = saved_read_state
assert rpcs3_cfg.read_bytes() == template_bytes
assert state_file.exists()
assert json.loads(state_file.read_text()) == {"backup": True, "swap": False}
setup.reset_config("rpcs3")
assert bak.read_text() == "<finalization custom>\n"
assert not state_file.exists()

# A failed state cleanup restores earlier state files and preserves backups.
global_cfg.write_text("<global backup source>\n")
rpcs3_cfg.write_text("<default cleanup source>\n")
bak.unlink(missing_ok=True)
state_file.unlink(missing_ok=True)
global_state = global_cfg.with_name(global_cfg.name + setup.RESET_SUFFIX)
global_state.unlink(missing_ok=True)
global_bak = global_cfg.with_name(global_cfg.name + ".bak")
global_bak.unlink(missing_ok=True)
armada_game_tweaks.load = lambda *args, **kwargs: {
    "global": {"env": {"XDG_CONFIG_HOME": str(global_config_root)}},
    "games": {},
}
real_unlink_quiet = setup._unlink_quiet
state_deletions = [0]
def fail_second_state(dir_fd, name):
    if name.endswith(setup.RESET_SUFFIX):
        state_deletions[0] += 1
        if state_deletions[0] == 2:
            raise PermissionError("state cleanup failed")
    return real_unlink_quiet(dir_fd, name)
setup._unlink_quiet = fail_second_state
try:
    try:
        setup.reset_config("rpcs3")
    except PermissionError as error:
        assert "state cleanup failed" in str(error)
    else:
        raise AssertionError("state cleanup failure was accepted")
finally:
    setup._unlink_quiet = real_unlink_quiet
assert rpcs3_cfg.read_bytes() == template_bytes
assert global_cfg.read_bytes() == template_bytes
assert state_file.exists() and global_state.exists()
setup.reset_config("rpcs3")
assert bak.read_text() == "<default cleanup source>\n"
assert global_bak.read_text() == "<global backup source>\n"
assert not state_file.exists() and not global_state.exists()
armada_game_tweaks.load = lambda *args, **kwargs: {}

if saved_xdg is None:
    os.environ.pop("XDG_CONFIG_HOME", None)
else:
    os.environ["XDG_CONFIG_HOME"] = saved_xdg

# ES-DE templates land once and are then left alone; Reset rewrites them and
# keeps the old file.
es_de = catalog.find_app("es-de")
setup.after_install(es_de)
rules = home / "ES-DE/custom_systems/es_find_rules.xml"
assert "ARMSX2" in rules.read_text()
rules.write_text("<ruleList/>\n")
setup.after_install(es_de)
assert rules.read_text() == "<ruleList/>\n", "reinstall clobbered a customised file"
setup.reset_config("es-de")
assert "ARMSX2" in rules.read_text() and (rules.parent / "es_find_rules.xml.bak").read_text() == "<ruleList/>\n"

es_template = (setup.plugin_dir() / "templates/es-de/es_find_rules.xml").read_bytes()
rules_swap = rules.with_name("." + rules.name + setup.SWAP_SUFFIX)
rules_bak = rules.with_name(rules.name + ".bak")
big_original = b"<ruleList><rule>" + b"x" * (1024 * 1024 + 100) + b"</rule></ruleList>\n"
rules.write_bytes(es_template)
rules_swap.write_bytes(big_original)
rules_bak.unlink(missing_ok=True)
setup.reset_config("es-de")
assert rules_bak.read_bytes() == big_original
assert not rules_swap.exists()

original = "<recovered original/>\n"
rules.write_bytes(es_template)
rules_swap.write_text(original)
rules_bak.unlink(missing_ok=True)
setup.reset_config("es-de")
assert rules_bak.read_text() == original
assert rules.read_bytes() == es_template
assert not rules_swap.exists()

rules.write_text("<intervening save/>\n")
rules_swap.write_text(original)
setup.reset_config("es-de")
assert rules_bak.read_text() == original
assert rules.read_bytes() == es_template

rules.write_bytes(es_template)
rules_bak.write_text(original)
rules_stage = rules.with_name("." + rules.name + setup.STAGE_SUFFIX)
rules_stage.write_text("<intervening save>\n")
rules_state = rules.with_name(rules.name + setup.RESET_SUFFIX)
rules_state.write_text('{"backup": true, "swap": false}\n')
setup.reset_config("es-de")
assert rules_bak.read_text() == original
assert rules.read_bytes() == es_template
assert not rules_stage.exists() and not rules_state.exists()

rules.write_text("<es retry original/>\n")
rules_bak.unlink(missing_ok=True)
setup.reset_config("es-de")
assert rules_bak.read_text() == "<es retry original/>\n"
setup.reset_config("es-de")
assert rules_bak.read_text() == "<es retry original/>\n"

rules_one = rules.with_name(rules.name + ".bak.1")
rules.write_text("<first es original/>\n")
rules_bak.unlink(missing_ok=True)
rules_one.unlink(missing_ok=True)
setup.reset_config("es-de")
assert rules_bak.read_text() == "<first es original/>\n"
rules.write_text("<edited es settings/>\n")
setup.reset_config("es-de")
assert rules.read_bytes() == es_template
assert rules_bak.read_text() == "<first es original/>\n"
assert rules_one.read_text() == "<edited es settings/>\n"

rules.write_text("<keep live/>\n")
rules_bak.write_text("<keep backup/>\n")
setup.userfs.exchange = unsupported_exchange
try:
    try:
        setup.reset_config("es-de")
    except RuntimeError as error:
        assert "atomic config exchange" in str(error)
    else:
        raise AssertionError("unsupported exchange was accepted")
finally:
    setup.userfs.exchange = portable_exchange
assert rules.read_text() == "<keep live/>\n"
assert rules_bak.read_text() == "<keep backup/>\n"
assert not rules_swap.exists()
try:
    setup.reset_config("dolphin")
    raise AssertionError("reset an app without templates")
except RuntimeError:
    pass
# A FIFO in the destination is refused, not opened.
melon = home / ".config/melonDS"
melon.mkdir(parents=True)
os.mkfifo(melon / "melonDS.toml")
try:
    setup.after_install(catalog.find_app("melonds"))
    raise AssertionError("seeded over a FIFO")
except RuntimeError as error:
    assert "regular file" in str(error), error
(melon / "melonDS.toml").unlink()

# Every emulator Flatpak gets removable media, plus anything its entry asks for.
sent = []
installers.override_flatpak = lambda ref, options: sent.append((ref, list(options)))
installers.install_flatpak = lambda ref, cancel, on_percent: None
catalog.invalidate_flatpak_cache = lambda: None
job = jobs.Job("dolphin", "install", catalog.find_app("dolphin"))
jobs._execute(job)
assert job.phase == "done", job.error
assert sent == [("org.DolphinEmu.dolphin-emu", list(setup.BASE_OVERRIDES))], sent
payload = {a["id"]: a for a in catalog.catalog_payload()["apps"]}
assert payload["es-de"]["hasConfig"] and not payload["dolphin"]["hasConfig"]

# Taking over from the Store: entries, live AppImage records and shortcuts for
# Emulation's own apps, without touching the Store's file.
for key in ("entries", "shortcuts", "pendingShortcuts", "appimages", takeover.DONE_KEY):
    records._mutate_state(lambda s, key=key: s.pop(key, None))
(home / "Applications/Cemu.AppImage").write_text("")
old = {
    "appimages": {"cemu": {"filename": "Cemu.AppImage", "tag": "v1", "stamp": "2026-01-01T00:00:00Z"},
                  "ppsspp": {"filename": "PPSSPP.AppImage", "tag": "v9", "stamp": ""},
                  "quiver-launcher": {"filename": "QuiverLauncher.AppImage", "tag": "v3"}},
    "entries": {"cemu": {"id": "cemu"}, "moonlight": {"id": "moonlight"}},
    "shortcuts": {"cemu": 101, "moonlight": 202, "dolphin": True},
    "pendingShortcuts": ["vita3k", "moonlight"],
}
ids = [a["id"] for a in catalog.catalog_apps()]
store_state.write_text("not json")
takeover.run(ids)
assert takeover.DONE_KEY not in records.load_state(), "marked done after a failed read"
store_state.write_text(json.dumps(old))
before = store_state.read_text()
takeover.run(ids)
mine = records.load_state()
assert mine["appimages"] == {"cemu": old["appimages"]["cemu"]}, mine["appimages"]
assert mine["shortcuts"] == {"cemu": 101}, mine["shortcuts"]
assert mine["pendingShortcuts"] == ["vita3k"], mine["pendingShortcuts"]
assert set(mine["entries"]) == {"cemu"}, mine["entries"]
assert store_state.read_text() == before, "wrote to the Store's records"
# What happened here since stands: a shortcut removed or replaced here is not
# brought back by the same Store record.
records.clear_shortcut("cemu")
records.clear_pending_shortcut("vita3k")
takeover.run(ids)
assert "cemu" not in records.load_state()["shortcuts"], "re-adopted a removed shortcut"
assert records.load_state()["pendingShortcuts"] == [], "re-queued a shortcut"
# After a rollback, the older Store installs an emulator and adds its shortcut;
# back on this image, Emulation adopts it instead of offering a second one.
old["shortcuts"]["dolphin"] = 404
old["shortcuts"]["cemu"] = 505
store_state.write_text(json.dumps(old))
takeover.run(ids)
assert records.load_state()["shortcuts"] == {"dolphin": 404, "cemu": 505}, records.load_state()["shortcuts"]
records.record_shortcut("cemu", 606)
takeover.run(ids)
assert records.load_state()["shortcuts"]["cemu"] == 606, "an older record replaced a newer one"
# A Store that never ran leaves nothing to import.
store_state.unlink()
takeover.run([])

# The rollback guard: on an image that doesn't ship Emulation, it does nothing.
shutil.rmtree(bundled / "armada-emulation")
sys.path.insert(0, str(emu))
import main
plugin = main.Plugin()
payload = asyncio.run(plugin.get_catalog())
assert payload["notice"] and payload["apps"] == [], payload
try:
    asyncio.run(plugin.install_app("dolphin"))
    raise AssertionError("installed on an image without Emulation")
except RuntimeError:
    pass
(bundled / "armada-emulation").mkdir()
payload = asyncio.run(plugin.get_catalog())
assert "notice" not in payload and len(payload["apps"]) == 19, payload.get("notice")
armada_game_tweaks.load = original_tweaks_load
print("emulation: setup, overrides, takeover and rollback guard OK")
PY

printf 'Armada Emulation test passed\n'
