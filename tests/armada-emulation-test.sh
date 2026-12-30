#!/usr/bin/env bash

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
EMU="$ROOT/decky/armada-emulation"
SHARED="$ROOT/decky/shared/armada-apps/py_modules"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
# The host's own Flatpaks must not count as installed, nor be changed: the
# suite runs as if flatpak had none, the same on a device as in a container.
mkdir "$WORK/bin"
printf '#!/bin/sh\nexit 1\n' > "$WORK/bin/flatpak"
chmod +x "$WORK/bin/flatpak"
export PATH="$WORK/bin:$PATH"
# The shared engine is copied into each plugin at build time; tests use it in place.
export PYTHONPATH="$SHARED:$EMU/py_modules${PYTHONPATH:+:$PYTHONPATH}"
export DECKY_PLUGIN_DIR="$EMU"
# Emulators the user added in their own home must not count either; blocks that
# need a home set their own.
export DECKY_USER_HOME="$WORK/no-home"
# Kestrel and Osprey are made-up emulators that come only as drop-ins, in a
# home's ~/.local/share/armada/emulation the way a user adds them.
export DROP_INS="$ROOT/tests/fixtures/emulation-drop-ins"
drop_ins() {
    mkdir -p "$1/.local/share/armada/emulation"
    cp -r "$DROP_INS"/. "$1/.local/share/armada/emulation/"
}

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
from armada_emulation import setup, source

# catalog.json holds the apps that are not emulators; each emulator's are in its emulator.json.
catalog.parse_document((emu / "catalog.json").read_bytes())
doc, _ = source.bundled()
apps = doc["apps"]
ids = {a["id"] for a in apps}
# Everything the Store handed over is here; Emulation may add its own.
assert set(moved) <= ids, set(moved) - ids
assert all(a.get("desktopCategory") == "Game" for a in apps if a["install"]["type"] == "appimage"), apps
shown = {c["id"] for c in doc["categories"]}
for category in doc["categories"]:
    assert catalog.category_problem(category) is None, category
for app in apps:
    assert catalog.entry_problem(app, shown) is None, (app["id"], catalog.entry_problem(app, shown))
assert [a["id"] for a in catalog.catalog_apps()] == [a["id"] for a in apps]
# Setup is keyed by id, so a renamed id would silently lose its config.
from armada_emulation import esde
assert set(setup.STEPS) | {esde.APP_ID} <= ids
on_disk = {p.relative_to(emu / "templates").as_posix() for p in (emu / "templates").rglob("*") if p.is_file()}
assert on_disk == {"es-de/es_settings.xml"}, on_disk

# Every app that changed packaging must declare the ref it displaces, or an
# existing install is stranded with no way to remove it.
declared = {c.get("ref") for a in apps for c in (a.get("conflicts") or [])}
assert {"org.duckstation.DuckStation", "net.rpcs3.RPCS3", "net.kuribo64.melonDS",
        "org.azahar_emu.Azahar", "app.xemu.xemu"} <= declared, declared
duck = next(a for a in apps if a["id"] == "duckstation")
assert catalog.present_conflicts(duck, set()) == []
assert len(catalog.present_conflicts(duck, {"org.duckstation.DuckStation"})) == 1
print("emulation catalog: %d apps" % len(apps))
PY

# ES-DE as an AppImage: an ELF runtime with the squashfs right after its
# section headers, at 128. The fake unsquashfs serves the files of the image at
# that offset from ESDE_SQUASHFS.
export ESDE_SQUASHFS="$WORK/squashfs"
BUNDLED="$ESDE_SQUASHFS/128/usr/bin/resources/systems/linuxarm"
mkdir -p "$WORK/bin" "$BUNDLED"
cat > "$WORK/bin/unsquashfs" <<'SH'
#!/bin/sh
[ "$1" = -o ] && [ "$3" = -cat ] || exit 1
[ -f "$ESDE_SQUASHFS/$2/$5" ] || { echo "cat: no matches for $5" >&2; exit 2; }
exec cat "$ESDE_SQUASHFS/$2/$5"
SH
chmod +x "$WORK/bin/unsquashfs"
export PATH="$WORK/bin:$PATH"
python3 - "$BUNDLED" <<'PY'
import pathlib, sys
bundled = pathlib.Path(sys.argv[1])
def system(name, fullname, commands, extension=".zip .ZIP"):
    lines = "".join("        <command%s>%s</command>\n" % (' label="%s"' % label if label else "", command) for label, command in commands)
    return (f"    <system>\n        <name>{name}</name>\n        <fullname>{fullname}</fullname>\n        <path>%ROMPATH%/{name}</path>\n"
            f"        <extension>{extension}</extension>\n{lines}        <platform>{name}</platform>\n        <theme>{name}</theme>\n    </system>\n")
ra = lambda core: f"%EMULATOR_RETROARCH% -L %CORE_RETROARCH%/{core}_libretro.so %ROM%"
systems = [
    system("gb", "Nintendo Game Boy", [("Gambatte", ra("gambatte")), ("mGBA (Standalone)", "%EMULATOR_MGBA% -f %ROM%")]),
    system("gbc", "Nintendo Game Boy Color", [("Gambatte", ra("gambatte"))]),
    system("gba", "Nintendo Game Boy Advance", [("mGBA", ra("mgba"))]),
    system("psx", "Sony PlayStation", [("Beetle PSX", ra("mednafen_psx")), ("SwanStation", ra("swanstation")),
                                       ("DuckStation (Standalone)", "%EMULATOR_DUCKSTATION% -batch %ROM%")]),
    system("psp", "Sony PlayStation Portable", [("PPSSPP", ra("ppsspp")), ("PPSSPP (Standalone)", "%EMULATOR_PPSSPP% %ROM%")]),
    system("ps2", "Sony PlayStation 2", [("PCEE2", ra("pcee2")), ("LRPS2", ra("pcsx2")), ("ARMSX2 (Standalone)", "%EMULATOR_ARMSX2% %ROM%"),
                                         ("Shortcut or script", "%ENABLESHORTCUTS% %EMULATOR_OS-SHELL% %ROM%")]),
    system("scummvm", "ScummVM Game Engine", [("ScummVM", ra("scummvm")), ("ScummVM (Standalone)", "%STARTDIR%=%GAMEDIR% %EMULATOR_SCUMMVM% %BASENAME%")]),
    system("wiiu", "Nintendo Wii U", [("Cemu (Standalone)", "%EMULATOR_CEMU% -g %ROM%")]),
    system("xbox360", "Microsoft Xbox 360", [(None, "PLACEHOLDER %ROM%")], ".7z .7Z .zip .ZIP"),
    system("xbox", "Microsoft Xbox", [("xemu (Standalone)", "%EMULATOR_XEMU% -dvd_path %ROM%")], ".iso .ISO"),
    system("gamegear", "Sega Game Gear", [("Genesis Plus GX", ra("genesis_plus_gx")), ("Gearsystem", ra("gearsystem"))]),
    system("mastersystem", "Sega Master System", [("Genesis Plus GX", ra("genesis_plus_gx")), ("Gearsystem", ra("gearsystem"))]),
    system("n64", "Nintendo 64", [("ParaLLEl N64", ra("parallel_n64")), ("Mupen64Plus (Standalone)", "%EMULATOR_MUPEN64PLUS% --nogui %ROM%")]),
    system("psvita", "Sony PlayStation Vita", [("Vita3K (Standalone)", "%EMULATOR_VITA3K% -r %INJECT%=%BASENAME%.psvita")], ".psvita"),
    system("atarijaguar", "Atari Jaguar", [("Virtual Jaguar", ra("virtualjaguar")), ("BigPEmu", "%EMULATOR_BIGPEMU% %ROM%")]),
    system("atarilynx", "Atari Lynx", [("Handy", ra("handy")), ("Gearlynx", ra("gearlynx"))]),
    system("saturn", "Sega Saturn", [("Beetle Saturn", ra("mednafen_saturn")), ("Ymir (Standalone)", "%EMULATOR_YMIR% %ROM%")]),
    *(system(name, name, [("Dolphin", ra("dolphin")), ("Dolphin (Standalone)", "%EMULATOR_DOLPHIN% -b -e %ROM%")]) for name in ("gc", "wii")),
    *(system(name, name, [("Beetle PCE", ra("mednafen_pce")), ("Geargrafx", ra("geargrafx"))])
      for name in ("pcengine", "pcenginecd", "tg16", "tg-cd", "supergrafx")),
    *(system(name, name, [("Snes9x - Current", ra("snes9x")), ("bsnes", ra("bsnes"))]) for name in ("sfc", "snes", "snesna")),
    system("neogeo", "SNK Neo Geo", [("FinalBurn Neo", ra("fbneo")), ("Geolith", ra("geolith"))]),
    system("n3ds", "Nintendo 3DS", [("Azahar (Standalone)", "%EMULATOR_AZAHAR% %ROM%"), ("Citra", ra("citra"))]),
    system("nds", "Nintendo DS", [("melonDS DS", ra("melondsds")), ("melonDS (Standalone)", "%EMULATOR_MELONDS% -f %ROM%")]),
]
(bundled / "es_systems.xml").write_text('<?xml version="1.0"?>\n<!-- ES-DE &amp; friends -->\n<systemList>\n' + "".join(systems) + "</systemList>\n")
def rule(name, systempath, staticpath=()):
    entries = lambda kind, items: f'        <rule type="{kind}">\n' + "".join(f"            <entry>{item}</entry>\n" for item in items) + "        </rule>\n"
    return f'    <emulator name="{name}">\n' + entries("systempath", systempath) + (entries("staticpath", staticpath) if staticpath else "") + "    </emulator>\n"
rules = [rule("OS-SHELL", ["bash", "sh"]), rule("RETROARCH", ["retroarch", "org.libretro.RetroArch"]),
         rule("ARMSX2", ["armsx2-qt", "armsx2"], ["~/Applications/ARMSX2*.AppImage"]),
         rule("CEMU", ["cemu", "Cemu"], ["~/Applications/Cemu*.AppImage"]),
         rule("OSPREY", ["Osprey", "osprey", "org.example.Osprey"], ["/var/lib/flatpak/exports/bin/org.example.Osprey"]),
         rule("SCUMMVM", ["scummvm", "org.scummvm.ScummVM"])]
(bundled / "es_find_rules.xml").write_text('<?xml version="1.0"?>\n<ruleList>\n' + "".join(rules) + "</ruleList>\n")
PY

# What Armada adds to ES-DE is data: check its shape, and that the earlier
# versions' entries it recognises still parse.
python3 - "$EMU" "$BUNDLED" <<'PY'
import json, pathlib, re, sys, xml.etree.ElementTree as ET
emu, bundled = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
from armada_emulation import esde_files
spec = esde_files.data()
assert set(spec) == {"bundled", *esde_files.FILES}, spec.keys()
for name, rule in spec["es_find_rules.xml"].items():
    assert name == name.upper() and rule and set(rule) <= {"systempath", "staticpath"}, name
    assert all(isinstance(entry, str) and entry for entries in rule.values() for entry in entries), name
for name, system in spec["es_systems.xml"].items():
    assert set(system) <= {"from", "default", "commands", *esde_files.SYSTEM_FIELDS} - {"name"}, name
    assert all(isinstance(text, str) and text for text in (system.get("commands") or {}).values()), name
for value in esde_files.settings_keys().values():
    assert isinstance(value, (bool, int, float, str)), value
for name in esde_files.FILES:
    keys, comments = esde_files._earlier(name)
    assert keys and comments, name
# Every emulator Armada's own commands name must be found by a rule.
rules = {e.get("name") for e in ET.parse(bundled / "es_find_rules.xml").getroot().iter("emulator")} | set(spec["es_find_rules.xml"])
built, missing, lost = esde_files.wanted("es_systems.xml", (bundled / "es_systems.xml").read_text(), spec["es_systems.xml"])
assert not missing and not lost, (missing, lost)
_, _, lost = esde_files.wanted("es_systems.xml", (bundled / "es_systems.xml").read_text(), {"n64": {"default": "Gone"}})
assert lost == ["n64 (Gone)"], lost
# A default can depend on what is installed: the first of its labels whose app
# is there, else the first; a variable no app provides counts as there.
apps = esde_files.emulator_apps()
from armada_emulation import defs
assert set(apps.values()) <= {app_id for emulator in defs.emulators() for app_id in defs.app_ids(emulator)}, apps
# An app ES-DE knows as an emulator of its own (Azahar RF) adds its command
# and find rule; the default follows which of the two is installed.
assert apps["AZAHAR"] == "azahar" and apps["AZAHAR-RF"] == "azahar-rf", apps
assert spec["es_find_rules.xml"]["AZAHAR-RF"] == {"staticpath": ["~/Applications/Azahar-RF.AppImage"]}
assert "azahar-rf" in {app["id"] for app in defs.apps(defs.get("azahar"))} and all("esde" not in app for app in defs.apps(defs.get("azahar")))
def first(system, installed):
    text = (bundled / "es_systems.xml").read_text()
    built, _, _ = esde_files.wanted("es_systems.xml", text, {system: spec["es_systems.xml"][system]}, installed, apps)
    # An entry no different from ES-DE's own is not written.
    entry = built.get(system) or next(e for e in ET.fromstring(text).iter("system") if e.findtext("name") == system)
    return entry.find("command").get("label")
assert first("psx", {"retroarch"}) == "SwanStation" and first("psx", {"retroarch", "duckstation"}) == "DuckStation (Standalone)"
assert first("psx", set()) == "DuckStation (Standalone)" and first("psx", None) == "DuckStation (Standalone)"
assert first("psp", {"retroarch"}) == "PPSSPP" and first("psp", {"ppsspp"}) == "PPSSPP (Standalone)"
assert first("wiiu", {"retroarch"}) == "Cemu" and first("wiiu", {"retroarch", "cemu"}) == "Cemu (Standalone)"
assert first("nds", {"retroarch"}) == "melonDS DS" and first("nds", {"retroarch", "melonds"}) == "melonDS (Standalone)"
assert first("n3ds", {"azahar-rf"}) == "Azahar RF (Standalone)" and first("n3ds", {"azahar", "azahar-rf"}) == "Azahar (Standalone)"
assert first("n3ds", set()) == "Azahar (Standalone)"
built, _, _ = esde_files.wanted("es_systems.xml", (bundled / "es_systems.xml").read_text(), {"wiiu": spec["es_systems.xml"]["wiiu"]}, {"retroarch"}, apps)
assert [c.get("label") for c in built["wiiu"].findall("command")] == ["Cemu", "Cemu (Standalone)"]
for name, system in spec["es_systems.xml"].items():
    for command in (system.get("commands") or {}).values():
        for used in re.findall(r"%EMULATOR_([A-Z0-9_.!-]+)%", command):
            assert used in rules, (name, used)
# Shortcut art: inherited by an emulator's apps, left out of the panel's list.
arty = {"id": "arty", "art": {"capsule": "https://a/c.png"},
        "apps": [{"install": {"type": "flatpak", "ref": "org.a.A"}}, {"id": "arty-b", "art": None}]}
assert [app.get("art") for app in defs.apps(arty)] == [arty["art"], None]
assert "art" in defs.INTERNAL
print("es-de data: %d find rules, %d systems" % (len(spec["es_find_rules.xml"]), len(spec["es_systems.xml"])))
PY

# Setup, overrides, takeover from the Store and the rollback guard.
drop_ins "$WORK/home"
python3 - "$EMU" "$WORK" <<'PY'
import asyncio, json, os, pathlib, sys, threading, time
emu, work = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
home, state, bundled = work / "home", work / "state", work / "bundled"
for path in (home / "Applications", state, bundled):
    path.mkdir(parents=True)
store_state = work / "store-state.json"
os.environ.update({"DECKY_USER_HOME": str(home), "DECKY_USER": os.environ.get("USER", "nobody"),
                   "ARMADA_EMULATION_STATE_DIR": str(state), "ARMADA_BUNDLED_PLUGINS": str(bundled),
                   "ARMADA_EMULATION_STORE_STATE": str(store_state)})
import armada_emulation
from armada_apps import catalog, installers, jobs, paths, records
from armada_emulation import setup, takeover
assert str(paths.state_root()) == str(state)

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

# ES-DE's custom files get only what the installed ES-DE lacks or Armada
# changes, built from its own entries read out of the AppImage.
import re
import xml.etree.ElementTree as ET
from armada_emulation import esde, esde_files, prefs
# The precommand depends on armada-image-launch being installed: none until its block below.
def use_precommand(path):
    esde_files.PRECOMMAND_PATH = str(path)
    esde_files.PRECOMMAND_RULE = {"staticpath": [str(path)]}
use_precommand(work / "missing-image-launch")
es_de = catalog.find_app("es-de")
appimage = home / "Applications/ES-DE.AppImage"
elf = bytearray(128)
elf[:6] = b"\x7fELF\x02\x01"
elf[0x28:0x30] = (64).to_bytes(8, "little")
elf[0x3A:0x3E] = (64).to_bytes(2, "little") + (1).to_bytes(2, "little")
appimage.write_bytes(bytes(elf) + b"hsqs" + bytes(60))
records.record_appimage("es-de", "ES-DE.AppImage", "v3.5.0")
custom = home / "ES-DE/custom_systems"
rules, systems = custom / "es_find_rules.xml", custom / "es_systems.xml"
es_settings = home / "ES-DE/settings/es_settings.xml"
inside = pathlib.Path(os.environ["ESDE_SQUASHFS"]) / "128/usr/bin/resources/systems/linuxarm"
shipped = {path.name: path.read_text() for path in inside.iterdir()}
def names(path, tag):
    return [esde_files._name(tag, element) for element in ET.parse(path).getroot().iter(tag)]
def system(name):
    return next(element for element in ET.parse(systems).getroot().iter("system") if element.findtext("name") == name)
def labels(name):
    return [command.get("label") for command in system(name).findall("command")]
def files():
    return {path.name: path.read_bytes() for path in custom.iterdir()}
HACKS = {"gbh", "gbch", "gbah", "psxh", "pspminis"}

setup.after_install(es_de)
assert names(rules, "emulator") == ["AZAHAR-RF", "OSPREY", "XENIAEDGE"], names(rules, "emulator")
# Nothing is installed here, so a default with fallbacks is its first choice.
DEFAULTS = {"atarijaguar": "BigPEmu", "atarilynx": "Gearlynx", "gc": "Dolphin (Standalone)", "wii": "Dolphin (Standalone)",
            "saturn": "Ymir (Standalone)", **dict.fromkeys(("pcengine", "pcenginecd", "tg16", "tg-cd", "supergrafx"), "Geargrafx"),
            **dict.fromkeys(("sfc", "snes", "snesna"), "bsnes"), "psx": "DuckStation (Standalone)", "psxh": "DuckStation (Standalone)",
            "neogeo": "Geolith", "nds": "melonDS (Standalone)", "n3ds": "Azahar (Standalone)"}
assert set(names(systems, "system")) == {"gamegear", "mastersystem", "n64", "ps2", "psp", "scummvm", "wiiu", "xbox", "xbox360", *DEFAULTS, *HACKS}, names(systems, "system")
assert all(labels(name)[0] == label for name, label in DEFAULTS.items()), {name: labels(name)[0] for name in DEFAULTS}
assert labels("ps2") == ["ARMSX2 (Standalone)", "PCEE2", "LRPS2", "Shortcut or script"], labels("ps2")
# A drop-in's command (Osprey's) follows Armada's own and leads the bundled ones.
assert labels("n64") == ["Mupen64Plus-Next", "Osprey (Standalone)", "ParaLLEl N64", "Mupen64Plus (Standalone)"], labels("n64")
assert labels("scummvm") == ["ScummVM (Standalone)", "ScummVM"] and "--auto-detect" in system("scummvm").find("command").text
assert labels("xbox360") == ["Xenia Edge (Standalone)", "Shortcut or script"] and ".xex" in system("xbox360").findtext("extension")
gbh = system("gbh")
assert (gbh.findtext("path"), gbh.findtext("platform"), labels("gbh")) == ("%ROMPATH%/gbh", "gb", ["Gambatte", "mGBA (Standalone)"])
osprey = [entry.text for entry in ET.parse(rules).getroot().find("emulator[@name='OSPREY']").iter("entry")]
assert osprey[:3] == ["Osprey", "osprey", "org.example.Osprey"] and "~/Applications/osprey*.AppImage" in osprey, osprey
assert not es_settings.exists(), "an install wrote ES-DE's settings"
written = files()
setup.after_install(es_de)
assert files() == written, "a reinstall changed unchanged files"

# The user's entries survive; one the user removed stays removed.
text = systems.read_text().replace("-p %ROM% --auto-detect", "-p %ROM%").replace("</systemList>", "    <system>\n        <name>mine</name>\n    </system>\n</systemList>")
systems.write_text(re.sub(r"[ \t]*<system>\s*<name>gbh</name>.*?</system>\n", "", text, flags=re.S))
setup.after_install(es_de)
text = systems.read_text()
assert "-p %ROM%</command>" in text and "--auto-detect" not in text, "a user's change was overwritten"
assert "<name>gbh</name>" not in text and "<name>mine</name>" in text, text
ET.fromstring(text)

# What ES-DE itself comes to cover is dropped, and comes back when it no longer does.
xenia = ET.tostring(ET.parse(rules).getroot().find("emulator[@name='XENIAEDGE']"), encoding="unicode")
cemu_core = '\n        <command label="Cemu">%EMULATOR_RETROARCH% -L %CORE_RETROARCH%/cemu_libretro.so %ROM%</command>'
(inside / "es_systems.xml").write_text(shipped["es_systems.xml"].replace("%EMULATOR_CEMU% -g %ROM%</command>", "%EMULATOR_CEMU% -f -g %ROM%</command>" + cemu_core))
(inside / "es_find_rules.xml").write_text(shipped["es_find_rules.xml"].replace("</ruleList>", xenia + "</ruleList>"))
setup.after_install(es_de)
assert "wiiu" not in names(systems, "system") and names(rules, "emulator") == ["AZAHAR-RF", "OSPREY"]
for name, text in shipped.items():
    (inside / name).write_text(text)
setup.after_install(es_de)
assert "wiiu" in names(systems, "system") and names(rules, "emulator") == ["AZAHAR-RF", "OSPREY", "XENIAEDGE"]

# An AppImage that cannot be read changes nothing.
written = files()
image = appimage.read_bytes()
appimage.write_bytes(image.replace(b"hsqs", b"dwfs"))
try:
    setup.after_install(es_de)
    raise AssertionError("set up ES-DE without its own systems")
except RuntimeError as error:
    assert "squashfs" in str(error), error
appimage.write_bytes(image)
(inside / "es_systems.xml").unlink()
try:
    setup.after_install(es_de)
    raise AssertionError("set up ES-DE without its own systems")
except RuntimeError as error:
    assert "es_systems.xml" in str(error), error
(inside / "es_systems.xml").write_text(shipped["es_systems.xml"])
assert files() == written

# At plugin start only a changed AppImage, data or plugin runs it again; a
# failure is logged and retried at the next start.
setup.after_install(es_de)
real_bundled, reads = esde_files._bundled, []
esde_files._bundled = lambda *args: reads.append(args) or real_bundled(*args)
esde.at_start()
assert reads == [], "ran again with nothing changed"
real_squashfs = os.environ["ESDE_SQUASHFS"]
os.environ["ESDE_SQUASHFS"] = str(work / "nowhere")
os.utime(appimage, ns=(1, 1))
esde.at_start()
assert len(reads) == 1 and files() == written
esde_files._bundled = real_bundled
os.environ["ESDE_SQUASHFS"] = real_squashfs
stamp = json.loads((state / esde.STATE_FILE).read_text())["stamp"]
esde.at_start()
assert files() == written and json.loads((state / esde.STATE_FILE).read_text())["stamp"] != stamp

# Files from earlier versions: their entries and comments are Armada's, the
# rest the user's. Systems they had that are gone were removed by the user.
def earlier(name, tag):
    blocks, comments = {}, []
    for match in esde_files._tokens(tag).finditer((emu / "data/es-de/earlier" / name).read_text()):
        if match.group(0).startswith("<!--"):
            comments.append(match.group(0))
        else:
            blocks[esde_files._name(tag, ET.fromstring(match.group(0)))] = match.group(0)
    return blocks, comments[-1]
(state / esde.STATE_FILE).unlink()
(state / esde.EARLIER_STATE).write_text(json.dumps(sorted(HACKS)) + "\n")
blocks, comment = earlier("es_systems.xml", "system")
blocks["wiiu"] = blocks["wiiu"].replace("-f -g", "-g -f")
systems.write_text('<?xml version="1.0"?>\n' + comment + "\n<systemList>\n"
                   + "".join("    " + block + "\n" for name, block in blocks.items() if name != "gbh")
                   + "    <system>\n        <name>mine</name>\n    </system>\n</systemList>\n")
blocks, comment = earlier("es_find_rules.xml", "emulator")
rules.write_text('<?xml version="1.0"?>\n' + comment + "\n<ruleList>\n" + "".join("    " + block + "\n" for block in blocks.values()) + "</ruleList>\n")
setup.after_install(es_de)
text = systems.read_text()
assert "REPLACES" not in text and "REPLACES" not in rules.read_text(), text
assert set(names(systems, "system")) == {"gamegear", "mastersystem", "n64", "ps2", "psp", "scummvm", "wiiu", "xbox", "xbox360", "mine", *DEFAULTS, *HACKS - {"gbh"}}, names(systems, "system")
assert "-g -f" in text and labels("ps2")[:2] == ["ARMSX2 (Standalone)", "PCEE2"], text
assert names(rules, "emulator") == ["XENIAEDGE", "AZAHAR-RF", "OSPREY"], names(rules, "emulator")
assert not (state / esde.EARLIER_STATE).exists()

# A file that is not valid XML is left as it is.
rules.write_text("<ruleList>")
setup.after_install(es_de)
assert rules.read_text() == "<ruleList>"
rules.unlink()

# Reset starts the files over, keeping the old ones.
rules.write_text('<ruleList>\n    <emulator name="MINE" />\n</ruleList>\n')
es_settings.parent.mkdir()
es_settings.write_text("mine")
setup.reset_config("es-de")
assert names(rules, "emulator") == ["AZAHAR-RF", "OSPREY", "XENIAEDGE"] and "MINE" in (custom / "es_find_rules.xml.bak").read_text()
assert set(names(systems, "system")) == {"gamegear", "mastersystem", "n64", "ps2", "psp", "scummvm", "wiiu", "xbox", "xbox360", *DEFAULTS, *HACKS} and "mine" in (custom / "es_systems.xml.bak").read_text()
assert "ROMDirectory" in es_settings.read_text() and (es_settings.parent / "es_settings.xml.bak").read_text() == "mine"
try:
    setup.reset_config("steam-rom-manager")
    raise AssertionError("reset an app without templates")
except RuntimeError:
    pass
# A FIFO in the destination is refused, not opened, and nothing is written.
written = files()
rules.unlink()
os.mkfifo(rules)
try:
    setup.after_install(es_de)
    raise AssertionError("wrote over a FIFO")
except RuntimeError as error:
    assert "regular file" in str(error), error
rules.unlink()
assert files() == {name: data for name, data in written.items() if name != "es_find_rules.xml"}
setup.after_install(es_de)

# With armada-image-launch installed, AppImage emulators run through it as a precommand.
launcher = work / "armada-image-launch"
launcher.write_text("#!/bin/sh\nexec \"$@\"\n")
launcher.chmod(0o755)
use_precommand(launcher)
mounted = esde_files.appimage_emulators()
assert mounted, "no AppImage emulators"
setup.after_install(es_de)
rule = ET.parse(rules).getroot().find("emulator[@name='ARMADA']")
assert rule is not None and rule.findtext("rule/entry") == str(launcher), ET.tostring(rule) if rule is not None else names(rules, "emulator")
commands = [command.text or "" for command in ET.parse(systems).getroot().iter("command")]
uses = [text for text in commands if any(f"%EMULATOR_{name}%" in text for name in mounted)]
assert uses and all("%PRECOMMAND_ARMADA% %EMULATOR_" in text for text in uses), uses
assert all(text.count("%PRECOMMAND_") <= 1 for text in commands), commands
# Without it again, the files go back to running them directly.
use_precommand(work / "missing-image-launch")
setup.after_install(es_de)
assert "ARMADA" not in names(rules, "emulator") and "%PRECOMMAND_ARMADA%" not in systems.read_text()

# Settings keys are data too: written where missing or still as Armada wrote
# them, and only with "Set Up Emulators Automatically" on.
was = prefs.get()["autoApplyConfigs"]
real_keys = esde_files.settings_keys
keys = {"ROMDirectory": "{emulation}/roms", "ShowHiddenFiles": True, "ScreenWidth": 0}
esde_files.settings_keys = lambda: dict(keys)
es_settings.write_text('<?xml version="1.0"?>\n<bool name="ShowHiddenFiles" value="false" />\n<string name="ThemeSet" value="mine" />\n')
prefs.update({"autoApplyConfigs": False})
setup.after_install(es_de)
assert "ROMDirectory" not in es_settings.read_text()
prefs.update({"autoApplyConfigs": True})
setup.after_install(es_de)
text = es_settings.read_text()
assert f'<string name="ROMDirectory" value="{home}/Emulation/roms" />' in text and '<int name="ScreenWidth" value="0" />' in text, text
assert '<bool name="ShowHiddenFiles" value="false" />' in text and 'value="mine"' in text, text
es_settings.write_text(text.replace("/Emulation/roms", "/Games"))
keys["ScreenWidth"] = 1
setup.after_install(es_de)
text = es_settings.read_text()
assert f'value="{home}/Games"' in text and '<int name="ScreenWidth" value="1" />' in text, text
esde_files.settings_keys = real_keys
prefs.update({"autoApplyConfigs": was})
# The ROM folder follows the Emulation home, whatever the preference, and stays once it stops.
prefs.update({"autoApplyConfigs": False})
es_settings.write_text('<?xml version="1.0"?>\n<string name="ThemeSet" value="mine" />\n')
real_in_use = esde.home.in_use
esde.home.in_use = lambda: False
setup.after_install(es_de)
assert "ROMDirectory" not in es_settings.read_text()
esde.home.in_use = lambda: True
esde.refresh()
text = es_settings.read_text()
assert f'<string name="ROMDirectory" value="{home}/Emulation/roms" />' in text and 'value="mine"' in text, text
es_settings.write_text(text.replace("/Emulation/roms", "/Games"))
setup.after_install(es_de)
assert f'value="{home}/Games"' in es_settings.read_text()
es_settings.write_text(text)
esde.home.in_use = lambda: False
setup.after_install(es_de)
assert es_settings.read_text() == text
esde.home.in_use = real_in_use
prefs.update({"autoApplyConfigs": was})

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
assert payload["es-de"]["hasConfig"] and payload["dolphin"]["hasConfig"] and not payload["steam-rom-manager"]["hasConfig"]

# RetroArch updates wait their turn behind installs, and failed downloads fail the job.
from armada_emulation import actions, useros
order, release = [], threading.Event()
def slow_install(ref, cancel, on_percent):
    order.append("install")
    release.wait(10)
def fake_call(op, kwargs, progress=None, timeout=120, cancel=None):
    if op != "action":
        order.append(kwargs["layers"])
        return {"results": {}, "owned": {}}
    order.append(kwargs["action"])
    progress(50, "half")
    return {"failed": 1, "succeeded": 2, "messages": ["Completed: a", "ERROR [b] boom"]}
installers.install_flatpak, real_call, useros.call = slow_install, useros.call, fake_call
jobs.start("dolphin", "install")
jobs.start("retroarch", "updateRetroArchCores")
time.sleep(0.2)
snap = {j["appId"]: j for j in jobs.status()}
assert order == ["install"] and snap["retroarch"]["phase"] == "queued", (order, snap)
release.set()
for _ in range(100):
    snap = {j["appId"]: j for j in jobs.status()}
    if snap["retroarch"]["phase"] not in jobs.ACTIVE_PHASES:
        break
    time.sleep(0.05)
assert order == ["install", "updateRetroArchCores", ["follow-up"]], order
assert snap["retroarch"]["phase"] == "error" and "1 of 3 downloads failed: b" == snap["retroarch"]["error"], snap
try:
    jobs.start("retroarch", "notATask")
    raise AssertionError("queued an unknown task")
except ValueError:
    pass
# Installing RetroArch queues its cores and assets once, as one task that
# reports every failure; an update and other apps queue nothing.
installers.install_flatpak = lambda ref, cancel, on_percent: None
def finish(app_id):
    for _ in range(200):
        snap = {j["appId"]: j for j in jobs.status()}
        if snap.get(app_id, {}).get("phase") not in jobs.ACTIVE_PHASES and jobs._worker is None:
            return snap[app_id]
        time.sleep(0.05)
    raise AssertionError("still running: " + app_id)
seen = []
def cores_then_assets(op, kwargs, progress=None, timeout=120, cancel=None):
    if op != "action":
        return {"results": {}, "owned": {}}
    progress(50, "half")
    seen.append((kwargs["action"], jobs._jobs["retroarch"].percent))
    return {"failed": 1, "succeeded": 2, "messages": ["ERROR [%s]" % kwargs["action"]]}
useros.call = cores_then_assets
real_kind = setup.STEPS.pop("retroarch")
jobs.start("retroarch", "install")
snap = finish("retroarch")
assert seen == [("updateRetroArchCores", 25), ("updateRetroArchAssets", 75)], seen
assert snap["action"] == "downloadRetroArch" and snap["error"] == "2 of 6 downloads failed, including updateRetroArchCores", snap
# They go ahead of installs queued behind RetroArch's.
events, gate = [], threading.Event()
def gated(ref, cancel, on_percent):
    events.append(ref)
    if ref == "org.libretro.RetroArch":
        gate.wait(10)
def record_action(op, kwargs, progress=None, timeout=120, cancel=None):
    if op == "action":
        events.append(kwargs["action"])
    return {"results": {}, "owned": {}, "failed": 0, "succeeded": 1, "messages": []}
installers.install_flatpak, useros.call = gated, record_action
jobs.start("retroarch", "install")
jobs.start("dolphin", "install")
gate.set()
finish("dolphin")
assert events == ["org.libretro.RetroArch", "updateRetroArchCores", "updateRetroArchAssets", "org.DolphinEmu.dolphin-emu"], events
installers.install_flatpak, useros.call = (lambda ref, cancel, on_percent: None), cores_then_assets
core = home.joinpath(*setup.RETROARCH_CONFIG_PARTS) / "cores/snes9x_libretro.so"
core.parent.mkdir(parents=True, exist_ok=True)
for missing in (True, False):
    status = setup.mark_missing_cores({"installed": {"retroarch": {"installed": True}, "dolphin": {"installed": True}}})
    assert status["installed"] == {"retroarch": {"installed": True, **({"coresMissing": True} if missing else {})}, "dolphin": {"installed": True}}, status
    core.write_text("")
assert setup.mark_missing_cores({"installed": {}}) == {"installed": {}}
for app_id in ("retroarch", "dolphin"):
    jobs.start(app_id, "install")
    assert finish(app_id)["action"] == "install"
assert len(seen) == 2, seen
# A first download cut short stays unfinished, whatever cores it left, until
# each part goes through; a file the server lacks does not hold it open.
cut = {"updateRetroArchCores": 3, "updateRetroArchAssets": 1}
def cut_short(op, kwargs, progress=None, timeout=120, cancel=None):
    retry = cut.get(kwargs.get("action"), 0)
    return {"results": {}, "owned": {}, "failed": max(retry, 1), "succeeded": 2, "retryable": retry, "messages": []}
def unfinished():
    return setup.mark_missing_cores({"installed": {"retroarch": {"installed": True}}})["installed"]["retroarch"].get("downloadIncomplete", False)
useros.call = cut_short
jobs.start("retroarch", "updateRetroArchCores")
assert finish("retroarch")["phase"] == "error" and not unfinished()
jobs.start("retroarch", "downloadRetroArch")
assert finish("retroarch")["phase"] == "error" and unfinished()
jobs.start("retroarch", "install")
assert finish("retroarch")["action"] == "downloadRetroArch" and unfinished()
cut["updateRetroArchCores"] = 0
jobs.start("retroarch", "updateRetroArchCores")
finish("retroarch")
assert unfinished() and records.unfinished("retroarch") == ["updateRetroArchAssets"]
cut["updateRetroArchAssets"] = 0
jobs.start("retroarch", "downloadRetroArch")
finish("retroarch")
assert not unfinished() and setup.next_task({"id": "retroarch"}, "install") is None
core.unlink()
setup.STEPS["retroarch"] = real_kind
useros.call = real_call

# Emulators with defs but no download show while their app or config is there.
from armada_emulation import detected
def listed():
    detected._cache["at"] = None
    return {a["id"]: a for a in catalog.catalog_payload()["apps"]}
assert not {"kestrel", "osprey"} & set(listed())
assert listed()["xenia-edge"]["installType"] == "appimage"
(home / ".config/Osprey").mkdir(parents=True, exist_ok=True)
(home / ".config/Osprey/Config.json").write_text("")
(home / "Applications").mkdir(exist_ok=True)
(home / "Applications/Kestrel-Linux-v0.1-amd64.AppImage").write_text("")
apps = listed()
osprey, kestrel = apps["osprey"], apps["kestrel"]
assert osprey["installType"] == "detected" and osprey["category"] == "emulators", osprey
assert not osprey["canInstall"] and not osprey["removable"] and osprey["launch"] is None, osprey
assert kestrel["launch"]["exe"].endswith("Applications/Kestrel-Linux-v0.1-amd64.AppImage"), kestrel
installed = catalog.installed_map()
assert installed["kestrel"]["installed"] and not installed["osprey"]["installed"], installed
try:
    jobs.start("kestrel", "install")
    raise AssertionError("installed a detected emulator")
except ValueError:
    pass
try:
    jobs.start("kestrel", "uninstall")
    raise AssertionError("uninstalled a detected emulator")
except ValueError:
    pass
# mGBA installs from a fixed URL to its rolling build, whose Last-Modified
# date stands in for a release date.
from armada_apps import updates
mgba = catalog.find_app("mgba")
assert catalog.entry_problem(mgba, {"emulators"}) is None, catalog.entry_problem(mgba, {"emulators"})
for bad in ({"url": "http://example.com/a.AppImage"}, {"releases": "https://api.github.com/x", "asset": "a"}):
    broken = {**mgba, "install": {**mgba["install"], **bad}}
    assert catalog.entry_problem(broken, {"emulators"}) is not None, bad
assert installers.http_stamp("Thu, 26 Nov 2026 00:11:14 GMT") == "2026-11-26T00:11:14Z"
assert installers.http_stamp("junk") == "" and installers.http_stamp(None) == ""
(home / "Applications/mGBA.AppImage").write_text("")
records.record_appimage("mgba", "mGBA.AppImage", "", "2026-11-26T00:11:14Z")
real_resolve, real_url_stamp = updates.resolve_release, updates.url_stamp
updates.resolve_release = lambda *args: ("", "", "", None)  # other installed AppImages stay offline
updates.url_stamp = lambda url: "2026-11-28T00:00:00Z"
assert updates.available(force=True)["mgba"]["date"] == "2026-11-28T00:00:00Z"
updates.url_stamp = lambda url: "2026-11-26T00:11:14Z"
assert "mgba" not in updates.available(force=True)
updates.resolve_release, updates.url_stamp = real_resolve, real_url_stamp
mgba_launch = listed()["mgba"]["launch"]
assert mgba_launch["exe"].endswith("Applications/mGBA.AppImage") and mgba_launch["launchOptions"] == catalog.DEFAULT_LAUNCH_OPTIONS
records.clear_appimage("mgba")
(home / "Applications/mGBA.AppImage").unlink()
(home / "Applications/Kestrel-Linux-v0.1-amd64.AppImage").unlink()
(home / ".config/Osprey/Config.json").unlink()
assert not {"kestrel", "osprey"} & set(listed())

# Def versions: first sight records the current one; a bump migrates, logs, and reruns change nothing.
import copy, re
from armada_emulation import defs, migrations
from armada_apps.paths import state_root
(state_root() / migrations.VERSIONS_FILE).unlink(missing_ok=True)
kestrel_ini = home / ".config/kestrel/qt-config.ini"
kestrel_ini.parent.mkdir(parents=True, exist_ok=True)
kestrel_ini.write_text("[Renderer]\nresolution_setup=7\nold_key=5\n")
assert migrations.run() == {} and migrations.recorded()["kestrel"] == 1
real_emulators = defs.emulators
bumped = copy.deepcopy(next(e for e in real_emulators() if e["id"] == "kestrel"))
bumped.update(version=2, migrations=[
    {"version": 2, "file": "qt-config.ini", "section": "[Renderer]", "property": "resolution_setup", "values": {"7": "3"}},
    {"version": 2, "file": "qt-config.ini", "section": "[Renderer]", "property": "old_key", "moveTo": {"property": "new_key"}},
])
defs.emulators = lambda: [bumped if e["id"] == "kestrel" else e for e in real_emulators()]
outcome = migrations.run()
assert outcome["kestrel"]["from"] == 1 and len(outcome["kestrel"]["applied"]) == 2 and "error" not in outcome["kestrel"], outcome
text = kestrel_ini.read_text()
assert "resolution_setup=3" in text and re.search(r"^new_key\s*=\s*5$", text, re.M) and "old_key=5" in text, text
assert migrations.recorded()["kestrel"] == 2
logged = (state_root() / migrations.LOG_FILE).read_text()
assert "kestrel 1 -> 2: qt-config.ini [Renderer] resolution_setup: 7 -> 3" in logged, logged
assert migrations.run(rerun_all=True)["kestrel"]["applied"] == [] and kestrel_ini.read_text() == text
defs.emulators = real_emulators
kestrel_ini.unlink()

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
assert "notice" not in payload and len(payload["apps"]) == 22, payload.get("notice")
print("emulation: setup, overrides, takeover and rollback guard OK")
PY

# Emulator settings and the Files/Setup tabs: defs, settings, Emulation home,
# config resets, backups and controls, all against a scratch home.
python3 "$EMU/scripts/validate-emulators.py"
python3 "$EMU/scripts/validate-emulators.py" "$DROP_INS"
python3 - "$EMU" "$WORK" <<'PY'
import asyncio, os, pathlib, sys, tarfile
emu, work = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
home = work / "tabs-home"
home.mkdir()
import shutil
shutil.copytree(os.environ["DROP_INS"], home / ".local/share/armada/emulation")
os.environ.update({"DECKY_USER_HOME": str(home), "DECKY_USER": os.environ.get("USER", "nobody"),
                   "ARMADA_EMULATION_STATE_DIR": str(work / "tabs-state")})
sys.path.insert(0, str(emu))
import main
import shutil
from armada_emulation import actions, configs, defs, home as emu_home, settings, setup

loaded = {"emulators": defs.emulators(), "common": defs.validate.read_json(emu / "data/common.json")}
assert loaded["emulators"] and loaded["common"], "defs did not load from emulators/"
# Defs paths are under the user's home, never root's.
assert defs.user_path("~/.config/x") == home / ".config/x"
assert defs.user_path(".config/x") == home / ".config/x"

# Only shortcuts for emulators with defs get "Configure Emulator...".
from armada_apps import records
records.record_shortcut("dolphin", 123)
records.record_shortcut("es-de", 456)
assert settings.emulator_shortcuts() == {"123": "dolphin"}, settings.emulator_shortcuts()

plugin = main.Plugin()
state = asyncio.run(plugin.get_emulation_home_state())
assert state["state"] == "setup" and state["targets"][0]["path"] == str(home / "Emulation"), state

def run(action, **options):
    result = actions.run({"action": action, **options})
    assert result["status"] in ("ok", "empty"), result
    return result

# An Emulation home outside the offered locations is refused.
try:
    actions.run({"action": "createFolder", "emulationRoot": "/etc"})
    raise AssertionError("created an Emulation home at an arbitrary path")
except ValueError:
    pass
# It holds bios, roms and data, with the ROM folders of the emulators installed.
from armada_apps import catalog
real_installed = catalog.installed_map
catalog.installed_map = lambda current=None: {"mgba": {"installed": True}, "dolphin": {"installed": True}}
run("createFolder")
assert all((home / "Emulation" / name).is_dir() for name in ("bios", "roms", "data"))
assert {p.name for p in (home / "Emulation/roms").iterdir()} == {"gb", "gba", "gbah", "gbc", "gbch", "gbh", "gc", "wii"}
# A roms folder linked elsewhere stays a link, and one the user removed is not forced back.
(home / "Emulation/roms").rename(work / "my-roms")
(home / "Emulation/roms").symlink_to(work / "my-roms")
shutil.rmtree(work / "my-roms/gc")
catalog.installed_map = lambda current=None: {"duckstation": {"installed": True}}
run("createFolder")
assert (home / "Emulation/roms").is_symlink() and (work / "my-roms/psxh").is_dir() and not (work / "my-roms/gc").exists()
(home / "Emulation/roms").unlink()
(work / "my-roms").rename(home / "Emulation/roms")
catalog.installed_map = real_installed
home_state = asyncio.run(plugin.get_emulation_home_state())
assert home_state["currentPath"] == "~/Emulation" and home_state["activeTarget"] == str(home / "Emulation"), home_state
assert home_state["location"] == "internal" and home_state["setUp"], home_state
run("createFolder")  # idempotent
# A link whose folder is gone, or a file in a folder's place, is the user's: nothing is changed.
parked_bios = (home / "Emulation/bios").rename(home / "Emulation/bios-parked")
for put in (lambda path: path.symlink_to(work / "gone"), lambda path: path.write_text("mine")):
    put(home / "Emulation/bios")
    try:
        emu_home.create_emulation_folder()
        raise AssertionError("replaced what the user had there")
    except RuntimeError as error:
        assert "~/Emulation/bios" in str(error), error
    assert not (home / "Emulation/bios").is_dir() and ((home / "Emulation/bios").is_symlink() or (home / "Emulation/bios").read_text() == "mine")
    (home / "Emulation/bios").unlink()
parked_bios.rename(home / "Emulation/bios")
# Moving to a card keeps the folder and says where it went.
card = work / "card"
card.mkdir()
real_mounts, emu_home._media_mounts = emu_home._media_mounts, lambda: [card]
moved = emu_home.create_emulation_folder(emulation_root=str(card / "Emulation"))["movedTo"]
kept = home / moved.removeprefix("~/")
assert moved.startswith("~/Emulation_Backup_") and (kept / "roms/gba").is_dir(), moved
assert os.readlink(home / "Emulation") == str(card / "Emulation")
card_state = emu_home.get_emulation_home_state()
assert emu_home.missing_target() is None
assert card_state["location"] == "external" and card_state["activeTarget"] == str(card / "Emulation"), card_state
# A card's Emulation folder with no link to it is offered, not taken as set up.
(home / "Emulation").unlink()
unlinked = emu_home.get_emulation_home_state()
assert unlinked["state"] == "setup" and not unlinked["setUp"], unlinked
assert [target["path"] for target in unlinked["targets"] if target.get("existing")] == [str(card / "Emulation")], unlinked
# A link to a card that is gone is not set up.
(home / "Emulation").symlink_to(work / "gone/Emulation")
broken = emu_home.get_emulation_home_state()
assert broken["state"] == "info" and not broken["setUp"] and not broken["isSymlinkValid"], broken
assert broken["cardChecking"] is False
# Its card is back in, and the automounter still has it locked for the check.
import fcntl
system = work / "system"
(system / "block/mmcblk0p1").mkdir(parents=True)
lock_file = system / "jupiter-automount-mmcblk0p1.lock"
real_system = emu_home.RUN, emu_home.DEVICES
emu_home.RUN, emu_home.DEVICES = system, system / "block"
with lock_file.open("w") as lock:
    assert not emu_home.card_checking()
    fcntl.flock(lock, fcntl.LOCK_EX)
    listed = f":{lock_file.stat().st_ino} " in emu_home.LOCKS.read_text()
    if listed:
        assert emu_home.get_emulation_home_state()["cardChecking"] is True
    (system / "block/mmcblk0p1").rmdir()
    assert not emu_home.card_checking()
    (system / "block/mmcblk0p1").mkdir()
    info = lock_file.stat()
    (system / "locks").write_text(f"1: FLOCK  ADVISORY  WRITE 42 {os.major(info.st_dev):02x}:{os.minor(info.st_dev):02x}:{info.st_ino} 0 EOF\n")
    real_locks, emu_home.LOCKS = emu_home.LOCKS, system / "locks"
    assert emu_home.card_checking()
    emu_home.LOCKS = real_locks
emu_home.RUN, emu_home.DEVICES = real_system
shutil.rmtree(system)
real_supported, main.takeover.supported = main.takeover.supported, lambda: True
assert asyncio.run(plugin.get_status())["homeMissing"] == str(work / "gone/Emulation")
main.takeover.supported = real_supported
from armada_emulation import prefs
home_pref = prefs.get()["emulationHome"]
prefs.update({"emulationHome": False})
assert emu_home.missing_target() is None
prefs.update({"emulationHome": home_pref})
(home / "Emulation").unlink()
emu_home._media_mounts = real_mounts
kept.rename(home / "Emulation")
shutil.rmtree(card)

# Moving the data in: from the emulators' own folders and the earlier layout. A
# file in both places goes to the newer one, the other aside; empty folders and
# what is not data stay; the emulators moved use it at once.
from armada_emulation import layers, migrate
assert home_state["saves"] == [], home_state
def save(rel, text, mtime=None):
    path = home / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    if mtime:
        os.utime(path, (mtime, mtime))
    return path
retroarch = ".var/app/org.libretro.RetroArch/config/retroarch"
(home / retroarch / "saves/empty").mkdir(parents=True)
save(".var/app/org.flycast.Flycast/data/flycast/other.bin", "not a save")
assert asyncio.run(plugin.get_emulation_home_state())["saves"] == []
save(retroarch + "/saves/Snes9x/game.srm", "mine", 2000)
save(retroarch + "/states/Snes9x/game.state1", "state")
save(".local/share/Xenia/content/E000000000000001/save", "x")
save(".local/share/Xenia/content/0000000000000000/dlc/pack", "dlc")
save(".var/app/org.flycast.Flycast/data/flycast/vmu_save_A1.bin", "vmu")
save(".var/app/org.flycast.Flycast/data/flycast/game.state", "state")
dolphin_gc = home / ".var/app/org.DolphinEmu.dolphin-emu/data/dolphin-emu/GC"
save(".var/app/org.DolphinEmu.dolphin-emu/data/dolphin-emu/GC/JAP/Card A/01-GALJ-x.gci", "gci")
save(".var/app/org.DolphinEmu.dolphin-emu/data/dolphin-emu/GC/USA/IPL.bin", "bios")
# The earlier layout: an older copy of the same save, its links, and the user's own link.
save("Emulation/saves/retroarch/saves/Snes9x/game.srm", "old", 1000)
save("Emulation/saves/retroarch/saves/Snes9x/other.srm", "other")
save("Emulation/storage/azahar/sdmc/Nintendo 3DS/a/b/title/00040000/0007ae00/data/00000001/save.dat", "3ds")
(home / "Emulation/saves/dolphin").mkdir(parents=True)
(home / "Emulation/saves/dolphin/GC").symlink_to(dolphin_gc)
(work / "elsewhere").mkdir()
(home / "Emulation/storage/rpcs3").mkdir(parents=True)
(home / "Emulation/storage/rpcs3/dev_hdd0").symlink_to(work / "elsewhere")
pending = asyncio.run(plugin.get_emulation_home_state())["saves"]
assert pending == ["Azahar", "Dolphin", "Flycast", "RetroArch", "Xenia Edge"], pending
plan = {item["id"]: item for item in asyncio.run(plugin.get_migration_plan())}
assert set(plan) == {"azahar", "dolphin", "flycast", "retroarch", "xenia-edge"}, plan
assert plan["retroarch"]["files"] == 4 and not plan["retroarch"]["copies"], plan["retroarch"]
result = run("migrateData", emulators=["retroarch", "flycast", "xenia-edge", "dolphin"])
assert (result["failed"], result["conflicts"]) == (0, 1), result
data = home / "Emulation/data"
assert (data / "retroarch/saves/Snes9x/game.srm").read_text() == "mine" and (data / "retroarch/saves/Snes9x/other.srm").read_text() == "other"
assert [p.read_text() for p in (home / "Emulation/conflicts").glob("*/retroarch/saves/Snes9x/game.srm")] == ["old"]
assert (data / "retroarch/states/Snes9x/game.state1").read_text() == "state" and not (home / retroarch / "saves").exists()
assert (data / "flycast/vmu_save_A1.bin").read_text() == "vmu" and (data / "flycast/game.state").read_text() == "state"
assert (home / ".var/app/org.flycast.Flycast/data/flycast/other.bin").is_file() and not (data / "flycast/other.bin").exists()
assert (data / "xenia/content/0000000000000000/dlc/pack").read_text() == "dlc"
# Xenia Edge's data folder was named after its id; what is there moves in.
save("Emulation/data/xenia-edge/content/E1/save", "old name")
assert "xenia-edge" in {plan.id for plan in migrate.plans() if plan.earlier}
migrate.reorganize(next(e for e in defs.emulators() if e["id"] == "xenia-edge"))
assert (data / "xenia/content/E1/save").read_text() == "old name" and not (data / "xenia-edge").exists()
assert (data / "dolphin/GC/JAP/Card A/01-GALJ-x.gci").read_text() == "gci" and (data / "dolphin/GC/USA/IPL.bin").is_file(), sorted(str(p.relative_to(data)) for p in (data / "dolphin").rglob("*"))
assert os.readlink(dolphin_gc) == str(data / "dolphin/GC")
assert not (home / "Emulation/saves").exists() and os.readlink(home / "Emulation/storage/rpcs3/dev_hdd0") == str(work / "elsewhere")
assert result["left"] == ["~/Emulation/storage"], result["left"]
assert not list((home / "Emulation").rglob("*.armada-*"))
# Moved, they use it whatever the preference; Azahar, left, still has data to move.
assert f'savefile_directory = "{data}/retroarch/saves"' in (home / retroarch / "retroarch.cfg").read_text()
assert f"NANDRootPath = {data}/dolphin/Wii" in (dolphin_ini := (home / ".var/app/org.DolphinEmu.dolphin-emu/config/dolphin-emu/Dolphin.ini").read_text()) and "GCIFolder" not in dolphin_ini
assert layers._state()["kept"] == {}, layers._state()["kept"]
# RetroArch saves the home's paths back as ~/: still Armada's, and still the home's.
ra_home_cfg = home / retroarch / "retroarch.cfg"
written = ra_home_cfg.read_text()
ra_home_cfg.write_text(written.replace(f'"{home}/Emulation/', '"~/Emulation/'))
assert '"~/Emulation/data/retroarch/saves"' in ra_home_cfg.read_text()
assert "retroarch" in layers.home_in_use()
assert layers.run(["retroarch"], layers=("home",))["retroarch"]["retroarch.cfg"]["kept"] == 0
assert '"~/Emulation/data/retroarch/saves"' in ra_home_cfg.read_text()
# One the user really changed is still theirs.
ra_home_cfg.write_text(ra_home_cfg.read_text().replace('"~/Emulation/data/retroarch/states"', '"~/Elsewhere/states"'))
assert layers.run(["retroarch"], layers=("home",))["retroarch"]["retroarch.cfg"]["kept"] == 1
assert '"~/Elsewhere/states"' in ra_home_cfg.read_text()
from armada_emulation import formats as control_formats
ra_stock = (emu / "emulators/retroarch/stock" / retroarch / "retroarch.cfg").read_text()
assert layers._restore(layers._state(), ["retroarch"], False)["changed"] == ["retroarch"]
restored = ra_home_cfg.read_text()
for key in ("savefile_directory", "system_directory"):
    assert control_formats.get("cfg", restored, {"property": key}) == control_formats.get("cfg", ra_stock, {"property": key}).replace("/var/home/armada", str(home)), key
assert control_formats.get("cfg", restored, {"property": "savestate_directory"}) == "~/Elsewhere/states"
ra_home_cfg.write_text(written)
left_state = asyncio.run(plugin.get_emulation_home_state())
assert left_state["saves"] == ["Azahar"], left_state
# A blank folder memory card is not data, gives way to a card file, and never replaces a card in use.
save(".config/ARMSX2/memcards/Mcd001.ps2/_pcsx2_superblock", "")
assert "ARMSX2" not in asyncio.run(plugin.get_emulation_home_state())["saves"]
formatted = save("Emulation/data/pcsx2/memcards/Mcd001.ps2/_pcsx2_superblock", "formatted")
save(".config/ARMSX2/memcards/Mcd001.ps2/BASLUS/data", "game")
save(".config/ARMSX2/memcards/Mcd002.ps2", "card file")
save("Emulation/data/pcsx2/memcards/Mcd002.ps2/_pcsx2_superblock", "")
assert run("migrateData", emulators=["armsx2"])["failed"] == 0
assert formatted.read_text() == "formatted" and (formatted.parent / "BASLUS/data").read_text() == "game"
assert (data / "pcsx2/memcards/Mcd002.ps2").read_text() == "card file"
# mGBA's saves beside their ROMs, and pico-8's folder, which links in.
save("Emulation/roms/gba/Game.gba", "rom")
save("Emulation/roms/gba/Game.sav", "sav")
save("Emulation/roms/gba/Notes.sav", "no rom")
save(".lexaloffle/pico-8/cdata/cart.p8d.txt", "pico")
run("migrateData", emulators=["mgba", "pico-8"])
assert (data / "mgba/saves/Game.sav").read_text() == "sav" and (home / "Emulation/roms/gba/Notes.sav").is_file()
assert os.readlink(home / ".lexaloffle/pico-8") == str(data / "pico-8") and (data / "pico-8/cdata/cart.p8d.txt").is_file()
# The earlier script's layout: links inside the Emulation home, cards it moved
# where ARMSX2 does not look, every Flycast .bin, and MAME in two cases.
save("Emulation/storage/pcsx2/saves/Mcd003.ps2", "stranded card")
save("Emulation/storage/Cemu/mlc01/usr/save/00050000/1010ed00/user/80000001/save.dat", "wii u")
(home / "Emulation/saves/Cemu").mkdir(parents=True)
(home / "Emulation/saves/Cemu/saves").symlink_to(home / "Emulation/storage/Cemu/mlc01/usr/save")
save("Emulation/saves/flycast/saves/vmu_save_A1.bin", "old vmu", 1000)
save("Emulation/saves/flycast/saves/dc_nvmem.bin", "nvmem")
save("Emulation/storage/MAME/artwork/a.zip", "art")
save("Emulation/storage/mame/hash/b.xml", "hash")
result = run("migrateData", emulators=["armsx2", "cemu", "flycast", "mame"])
assert result["failed"] == 0 and result["left"] == ["~/Emulation/storage"], result
assert (data / "pcsx2/memcards/Mcd003.ps2").read_text() == "stranded card"
assert (data / "cemu/mlc01/usr/save/00050000/1010ed00/user/80000001/save.dat").read_text() == "wii u"
assert (data / "flycast/vmu_save_A1.bin").read_text() == "vmu" and [p.read_text() for p in (home / "Emulation/conflicts").glob("*/flycast/vmu_save_A1.bin")] == ["old vmu"]
assert (home / ".var/app/org.flycast.Flycast/data/flycast/dc_nvmem.bin").read_text() == "nvmem"
assert (data / "mame/artwork/a.zip").is_file() and (data / "mame/hash/b.xml").is_file()
assert not (home / "Emulation/saves").exists() and sorted(p.name for p in (home / "Emulation/storage").iterdir()) == ["azahar", "rpcs3"]
# To another drive it is a copy: the original goes, or stays beside its folder when kept.
real_crosses, migrate._crosses = migrate._crosses, lambda move: True
save(".var/app/org.scummvm.ScummVM/data/scummvm/saves/game.s01", "scumm")
save(".local/share/duckstation/memcards/card.mcd", "card")
migrate.run(["scummvm"], ["scummvm"])
assert (data / "scummvm/saves/game.s01").read_text() == "scumm"
assert (home / ".var/app/org.scummvm.ScummVM/data/scummvm/saves.before-emulation-home/game.s01").is_file()
real_usage = migrate.shutil.disk_usage
migrate.shutil.disk_usage = lambda path: shutil._ntuple_diskusage(10, 10, 0)
try:
    migrate.run(["duckstation"], [])
    raise AssertionError("moved without room")
except RuntimeError as error:
    assert "Not enough space" in str(error)
migrate.shutil.disk_usage = real_usage
migrate.run(["duckstation"], [])
assert not (home / ".local/share/duckstation/memcards").exists()
migrate._crosses = real_crosses
for rel in (".config/ARMSX2", ".var", ".local", ".lexaloffle", "Emulation/storage", "Emulation/conflicts"):
    shutil.rmtree(home / rel, ignore_errors=True) if not (home / rel).is_symlink() else (home / rel).unlink()
shutil.rmtree(data)
(data).mkdir()
shutil.copytree(os.environ["DROP_INS"], home / ".local/share/armada/emulation")
layers._save({"owned": {}, "pending": {}, "kept": {}})
# A ~/Emulation an emulator created is still to be set up.
(home / "Emulation/data").rename(home / "Emulation/parked")
assert asyncio.run(plugin.get_emulation_home_state())["state"] == "setup"
(home / "Emulation/parked").rename(home / "Emulation/data")

# Resetting configs starts those there over from stock and the layers, but leaves
# ES-DE and RetroArch's per-core configs to their own resets.
(home / "ES-DE/custom_systems").mkdir(parents=True)
(home / "ES-DE/custom_systems/es_systems.xml").write_text("<systemList/>\n")
from armada_emulation import layers
for emulator in defs.emulators():
    if layers.covers(emulator["id"]):
        path = defs.config_file(emulator)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("mine\n")
defs.config_file(defs.find_emulator("Dolphin")).unlink()
# Installed apps only: Ymir's config is one an uninstall left behind.
setup._installed = lambda: {emulator["id"] for emulator in defs.emulators()} - {"dolphin", "ymir"}
run("installEmulatorConfigs")
for emulator in defs.emulators():
    path = defs.config_file(emulator)
    if emulator["id"] == "dolphin":
        assert not path.exists(), "reset an emulator that is not there"
    elif emulator["id"] == "ymir":
        assert path.read_text() == "mine\n" and not path.with_name(path.name + ".bak").exists(), "reset an emulator that is not installed"
    elif layers.covers(emulator["id"]):
        assert "mine\n" != path.read_text() and path.with_name(path.name + ".bak").read_text() == "mine\n", path
run("installEmulatorConfigs")
assert (home / ".config/melonDS/melonDS.toml.bak").read_text() == "mine\n", "an unchanged config was backed up over the user's"
# From here on every emulator counts as installed.
setup._installed = lambda: {emulator["id"] for emulator in defs.emulators()}
setup.reset_config("ymir")
defs.config_file(defs.find_emulator("Dolphin")).parent.mkdir(parents=True, exist_ok=True)
setup.reset_config("dolphin")
assert [path.relative_to(home).as_posix() for path in (home / "ES-DE").rglob("*") if path.is_file()] == ["ES-DE/custom_systems/es_systems.xml"]
assert (home / "ES-DE/custom_systems/es_systems.xml").read_text() == "<systemList/>\n"
cores = home / ".var/app/org.libretro.RetroArch/config/retroarch/config"
# A reset writes only the switches' keys into core files, and starts none over.
assert {path.relative_to(cores).as_posix() for path in cores.rglob("*") if path.is_file()} <= {"PPSSPP/PPSSPP.opt"}, "reset emulator configs touched RetroArch core configs"
run("installRetroArchConfigs")
# The reset above wrote PPSSPP.opt for the switches; starting it over keeps that as .bak.
assert (cores / "Snes9x/Snes9x.opt").is_file() and {p.name for p in cores.rglob("*.bak")} <= {"PPSSPP.opt.bak"}
shipped = (cores / "Snes9x/Snes9x.opt").read_bytes()
# Each core's stock options with the cores layer's over them.
assert b'snes9x_overscan = "auto"\n' in shipped and b'snes9x_region = "auto"\n' in shipped, shipped
assert 'genesis_plus_gx_left_border = "left border"\n' in (cores / "Genesis Plus GX/mastersystem.opt").read_text()
(cores / "Snes9x/Snes9x.opt").write_text("mine")
for _ in range(2):
    run("installRetroArchConfigs")
    assert [path.name for path in cores.rglob("*.bak") if path.name != "PPSSPP.opt.bak"] == ["Snes9x.opt.bak"] and (cores / "Snes9x/Snes9x.opt").read_bytes() == shipped
assert (cores / "Snes9x/Snes9x.opt.bak").read_text() == "mine"
real_running, layers._running = layers._running, lambda ids: set(ids)
try:
    run("installRetroArchConfigs")
    raise AssertionError("reset RetroArch's configs while it was open")
except RuntimeError as error:
    assert "RetroArch" in str(error), error
layers._running = real_running

# Settings round-trip through the defs.
emulator = next(e for e in settings.emulator_catalog()["emulators"] if e.get("settings") and e["configFound"])
values = asyncio.run(plugin.read_emulator_settings(emulator["name"]))
key = next(iter(values))
assert asyncio.run(plugin.write_emulator_setting(emulator["name"], key, values[key])) == {key: values[key]}
try:
    asyncio.run(plugin.write_emulator_setting(emulator["name"], "no::such::setting", 1))
    raise AssertionError("wrote an unknown setting")
except (RuntimeError, ValueError):
    pass

run("setAllControls")
# Control edits keep every config readable and write lists as lists.
import tomllib
for rel in (".local/share/xemu/xemu/xemu.toml", ".var/app/io.github.strikerx3.ymir/data/StrikerX3/Ymir/Ymir.toml",
            ".config/melonDS/melonDS.toml", ".local/share/Xenia/xenia-edge.config.toml"):
    tomllib.loads((home / rel).read_text())
ymir_toml = tomllib.loads((home / ".var/app/io.github.strikerx3.ymir/data/StrikerX3/Ymir/Ymir.toml").read_text())
assert ymir_toml["Input"]["Port1"]["PeripheralType"] == "ControlPad", ymir_toml["Input"]["Port1"]
assert ymir_toml["Input"]["Port1"]["ControlPad"]["Binds"]["A"] == ["GamepadX@0"]
xemu_toml = tomllib.loads((home / ".local/share/xemu/xemu/xemu.toml").read_text())
assert xemu_toml["input"]["gamepad_mappings"] == [{"gamepad_id": "030079f6de280000ff11000001000000"}]
vita = (home / ".config/Vita3K/config.yml").read_text()
assert "controller-binds:\n  - 0\n  - 1\n" in vita and "controller-binds: [" not in vita, vita[vita.find("controller-binds"):][:80]
from armada_emulation import formats as control_formats
axes = control_formats.get("yaml", vita, {"section": "root", "property": "controller-axis-binds"})
assert axes == ["0", "1", "2", "3", "4", "5"], axes
# mGBA saves -1 for every unbound button, which overrides its own defaults.
mgba_ini = home / ".config/mgba/config.ini"
mgba_ini.write_text(mgba_ini.read_text().replace("keyA=1", "keyA=-1").replace("keyL=9", "keyL=-1"))
# A file only the controls layer touches starts over; the rest of others stays.
pad = home / ".var/app/org.DolphinEmu.dolphin-emu/config/dolphin-emu/GCPadNew.ini"
pad.write_text(pad.read_text() + "[GCPad2]\nDevice = mine\n")
main_ini = pad.with_name("Dolphin.ini")
main_ini.write_text(main_ini.read_text() + "[Mine]\nkey = 1\n")
run("setAllControls")
assert "mine" not in pad.read_text() and "Device = mine" in pad.with_name("GCPadNew.ini.bak").read_text()
assert "[Mine]" in main_ini.read_text()
mgba_binds = control_formats.get("ini", mgba_ini.read_text(), {"section": "[gba.input.SDLC]", "property": "keyA"})
mgba_profile_l = control_formats.get("ini", mgba_ini.read_text(), {"section": "[gba.input-profile.SteamOS Handheld Controller]", "property": "keyL"})
assert (mgba_binds, mgba_profile_l) == ("1", "9"), (mgba_binds, mgba_profile_l)
# Numbers QSettings wrote as @Variant(...), as Azahar keeps its enum settings, read as plain values.
qt_ini = "\n".join(["[Renderer]", r"latency_mode=@Variant(\0\0\0\x84\0\0\0\0\0\0\0\x1)", r"graphics_api=@Variant(\0\0\0\x81\0\0\0\0\0\0\0\x2)",
                    r"texture_sampling=@Variant(\0\0\0\x84\0\0\0\0\0\0\0\0)", r"ratio=@Variant(\0\0\0\x87?\xc0\0\0)", r"flag=@Variant(\0\0\0\x1\x1)",
                    r"name=@Variant(\0\0\0\n\0\0\0\x2\0x)", "resolution_factor=4.5", ""])
read = lambda key: control_formats.get("ini", qt_ini, {"section": "[Renderer]", "property": key})
assert [read(key) for key in ("latency_mode", "graphics_api", "texture_sampling", "ratio", "flag", "resolution_factor")] == ["1", "2", "0", "1.5", "true", "4.5"]
assert read("name").startswith("@Variant(")

# Backups land in the home and restore only from there.
melon = home / ".config/melonDS/melonDS.toml"
original = melon.read_bytes()
backup = run("backup")
listed = configs.get_emulator_config_backups()
assert listed and listed[0]["name"].startswith("emu-configs_"), listed
melon.write_text("changed\n")
run("restoreEmulatorConfigs", archivePath=listed[0]["path"])
assert melon.read_bytes() == original, "restore did not bring the config back"
assert not (home / "status.txt").exists(), "restore wrote the archive's status file"
# An open emulator would write over what is restored.
from armada_emulation import layers, running
real_among, running.among = running.among, lambda emulators: {"melonds"}
melon.write_text("changed\n")
try:
    actions.run({"action": "restoreEmulatorConfigs", "archivePath": listed[0]["path"]})
    raise AssertionError("restored under an open emulator")
except RuntimeError as error:
    assert "Close first: melonDS" in str(error), error
assert melon.read_text() == "changed\n"
running.among = real_among
melon.write_bytes(original)
outside = work / "emu-configs_1.tar.gz"
outside.write_bytes(pathlib.Path(listed[0]["path"]).read_bytes())
for bad in (str(outside), str(home / "notes.tar.gz")):
    try:
        actions.run({"action": "restoreEmulatorConfigs", "archivePath": bad})
        raise AssertionError("restored " + bad)
    except (ValueError, FileNotFoundError):
        pass
evil = home / "emu-configs_evil.tar.gz"
with tarfile.open(evil, "w:gz") as tar:
    info = tarfile.TarInfo("../escape")
    tar.addfile(info, None)
try:
    actions.run({"action": "restoreEmulatorConfigs", "archivePath": str(evil)})
    raise AssertionError("restored an archive member outside the home")
except ValueError:
    pass
assert not (home.parent / "escape").exists()
# A member through a link out of the home is refused before anything is restored.
outside_dir = work / "outside"
outside_dir.mkdir()
(home / "linked").symlink_to(outside_dir)
sneaky = home / "emu-configs_link.tar.gz"
with tarfile.open(sneaky, "w:gz") as tar:
    for name, data in (("first.txt", b"1"), ("linked/second.txt", b"2")):
        info = tarfile.TarInfo(name)
        info.size = len(data)
        tar.addfile(info, __import__("io").BytesIO(data))
try:
    actions.run({"action": "restoreEmulatorConfigs", "archivePath": str(sneaky)})
    raise AssertionError("restored through a link out of the home")
except ValueError:
    pass
assert not (home / "first.txt").exists() and not (outside_dir / "second.txt").exists(), "partial restore"
(home / "linked").unlink()
sneaky.unlink()
# The first backup made the default folder. One left in the home is still
# listed, and only backup archives can be deleted.
assert pathlib.Path(listed[0]["path"]).parent == configs.default_backup_dir(), listed
legacy = home / "emu-configs_19990101_000000.tar.gz"
legacy.write_bytes(pathlib.Path(listed[0]["path"]).read_bytes())
assert str(legacy) in [entry["path"] for entry in configs.get_emulator_config_backups()]
run("deleteBackup", archivePath=str(legacy))
assert not legacy.exists()
for bad in (str(outside), str(melon)):
    try:
        actions.run({"action": "deleteBackup", "archivePath": bad})
        raise AssertionError("deleted " + bad)
    except (ValueError, FileNotFoundError):
        pass
assert outside.exists() and melon.exists()

# Settings: defaults, checks, and the backup folder they choose.
from armada_emulation import prefs
default = configs.default_backup_dir()
assert default == home / ("Emulation" if emu_home.is_set_up() else "Documents") / "backup", default
assert prefs.snapshot()["backupPath"] == str(default) and prefs.get()["listBy"] == "name"
for bad in ({"listBy": "size"}, {"backupDir": "relative"}, {"backupDir": str(work / "missing")},
            {"collectionName": " "}, {"addToCollection": "yes"}, {"nope": 1}):
    try:
        prefs.update(bad)
        raise AssertionError("accepted " + repr(bad))
    except ValueError:
        pass
chosen = work / "backups"
chosen.mkdir()
assert prefs.update({"backupDir": str(chosen), "collectionName": " Games "})["collectionName"] == "Games"
assert asyncio.run(plugin.get_prefs())["backupPath"] == str(chosen)
elsewhere = set(work.glob("emu-configs_*.tar.gz"))
job = asyncio.run(plugin.start_setup_action({"action": "backup", "backupDir": str(work)}))
for _ in range(500):
    snapshot = asyncio.run(plugin.get_setup_action_status(job["jobId"]))
    if snapshot["status"] != "running":
        break
    import time; time.sleep(0.01)
assert snapshot["status"] == "ok", snapshot
assert list(chosen.glob("emu-configs_*.tar.gz")), "backup ignored the chosen folder"
assert set(work.glob("emu-configs_*.tar.gz")) == elsewhere, "the panel chose the backup folder"
# Listed in the user worker, never by the plugin as root.
asked, real_useros_call = [], setup.useros.call
setup.useros.call = lambda op, *args, **kwargs: (asked.append(op), real_useros_call(op, *args, **kwargs))[1]
names = [entry["name"] for entry in asyncio.run(plugin.get_emulator_config_backups())]
asyncio.run(plugin.get_save_backups())
setup.useros.call = real_useros_call
assert asked == ["config_backups", "save_backups"], asked
assert any((chosen / name).exists() for name in names) and any((default / name).exists() for name in names), names
melon.write_text("changed again\n")
assert not list(chosen.glob(".*")), "left part of an archive"
real_add = tarfile.TarFile.add
def full(*args, **kwargs):
    raise OSError(28, "No space left on device")
tarfile.TarFile.add = full
try:
    configs.backup_emulator_configs(backup_dir=str(chosen))
    raise AssertionError("backed up onto a full drive")
except OSError:
    pass
tarfile.TarFile.add = real_add
assert not list(chosen.glob(".*")), "left part of an archive on a full drive"
from_chosen = next(entry["path"] for entry in asyncio.run(plugin.get_emulator_config_backups()) if entry["path"].startswith(str(chosen)))
configs.restore_emulator_configs(archive_path=from_chosen, backup_dir=str(chosen))
assert melon.read_bytes() == original
made = asyncio.run(plugin.create_backup_folder(str(chosen), " Saves "))
assert made["backupDir"] == str(chosen / "Saves") and (chosen / "Saves").is_dir(), made
for parent, name in ((str(chosen), "../out"), (str(chosen), ".."), (str(chosen), ""), ("relative", "x"), (str(chosen), "Saves")):
    try:
        asyncio.run(plugin.create_backup_folder(parent, name))
        raise AssertionError(f"made {name!r} in {parent!r}")
    except (RuntimeError, ValueError):
        pass
# A folder under the Emulation link stays put when storage moves the link; a
# missing one is reported, never swapped for the home.
store_a, store_b, emu_link = work / "store-a", work / "store-b", work / "emu-link"
for store in (store_a, store_b):
    (store / "bk").mkdir(parents=True)
emu_link.symlink_to(store_a)
pinned = pathlib.Path(os.path.realpath(store_a / "bk"))
assert prefs.update({"backupDir": str(emu_link / "bk")})["backupPath"] == str(pinned)
emu_link.unlink()
emu_link.symlink_to(store_b)
assert prefs.backup_dir() == pinned
pinned.rmdir()
snap = prefs.snapshot()
assert snap["backupPath"] == str(pinned) and snap["backupMissing"], snap
try:
    configs.backup_emulator_configs(backup_dir=str(pinned))
    raise AssertionError("backed up into a missing folder")
except RuntimeError as error:
    assert "not found" in str(error), error
prefs.update({"backupDir": ""})
assert not prefs.snapshot()["backupMissing"]

# The General page: one option per emulator for each common value, written as the user.
common = {entry["id"]: {option["value"] for option in entry["options"]} for entry in loaded["common"]}
for emulator in loaded["emulators"]:
    for setting in emulator.get("settings") or []:
        if "common" in setting:
            assert setting["common"] in common, (emulator["id"], setting["label"])
# Shared settings read the same for every emulator, and so do shared options without a label of their own.
shared = {entry["id"]: entry for entry in loaded["common"]}
def named(emulator_id, tag):
    setting = next(s for s in defs.settings_of(next(e for e in loaded["emulators"] if e["id"] == emulator_id)) if s.get("common") == tag)
    return setting["label"], {str(option["value"]): option["label"] for option in setting["options"]}
for emulator in loaded["emulators"]:
    for setting in emulator.get("settings") or []:
        if "common" in setting:
            entry = shared[setting["common"]]
            names = {option["value"]: option["label"] for option in entry["options"]}
            assert setting["label"] == entry["label"], (emulator["id"], setting)
            raw = defs.validate.read_json(defs.folder(emulator["id"]) / "settings.json")
            raw = next(s for s in raw if s.get("common") == setting["common"])
            for option, given in zip(setting["options"], raw["options"]):
                if "label" in given:
                    assert option["label"] == given["label"], (emulator["id"], option)
                    continue
                tags = option.get("common")
                tags = tags if isinstance(tags, list) else [tags] if tags else []
                assert not tags or option["label"] == names[tags[-1]], (emulator["id"], option)
# An option's own name stays, and without one a ratio wins over Auto.
assert named("kestrel", "vsync") == ("VSync", {"0": "Off", "1": "Mailbox", "2": "FIFO"}), named("kestrel", "vsync")
assert named("kestrel", "aspect_ratio")[1] == {"0": "16:9", "1": "4:3", "4": "Stretch"}, named("kestrel", "aspect_ratio")
assert named("osprey", "vsync") == ("VSync", {"1": "Off", "0": "On"}), named("osprey", "vsync")
assert named("flycast", "aspect_ratio")[1] == {"no": "4:3", "yes": "16:9"}, named("flycast", "aspect_ratio")
# These two add duplicate frames where the others skip them, so their values are the other way round.
assert named("flycast", "skip_duplicate_frames") == ("Skip Duplicate Frames", {"no": "On", "yes": "Off"})
assert named("ppsspp", "skip_duplicate_frames")[1] == {"False": "On", "True": "Off"}
assert named("dolphin", "skip_duplicate_frames")[1] == {"False": "Off", "True": "On"}
assert named("rpcs3", "render_scale")[1]["150"] == "1.5x" and named("flycast", "render_scale")[1]["720"] == "960x720 (x1.5)"
# Every config format takes a write: 4:3 and VSync on wherever a config is there.
wanted = {"aspect_ratio": "4:3", "vsync": "on"}
plan = []
for emulator in defs.emulators():
    if not defs.config_exists(emulator):
        continue
    for setting in defs.settings_of(emulator):
        common = setting.get("common")
        option = next((option for option in setting.get("options") or [] if isinstance(option, dict) and common in wanted
                       and wanted[common] in (option.get("common") if isinstance(option.get("common"), list) else [option.get("common")])), None)
        if option:
            plan.append((emulator["name"], setting["key"], option["value"]))
assert len({name for name, _, _ in plan}) > 3, plan
for name, key, value in plan:
    asyncio.run(plugin.write_emulator_setting(name, key, value))
for name, key, value in plan:
    # TOML booleans read back as Python's True/False.
    assert str(settings.read_emulator_settings(name).get(key)).lower() == str(value).lower(), (name, key, value)
# A Qt config ignores a key while its \default flag is true, so writes clear it.
kestrel_config = (home / ".config/kestrel/qt-config.ini").read_text()
assert "use_vsync\\default=false" in kestrel_config and "use_vsync=2" in kestrel_config, "vsync still on its default"

# Writers keep awkward values intact and leave no scratch files behind.
from armada_emulation.settings import write_setting
plain = home / "plain.cfg"
plain.write_text("video_scale = 1\nname = old\n")
write_setting(plain, "kv", {"property": "video_scale"}, "12")
write_setting(plain, "kv", {"property": "name"}, "a\\b")
assert plain.read_text() == "video_scale = 12\nname = a\\b\n", plain.read_text()
colors = home / "colors.ini"
colors.write_text("[UI]\nColor = #FF0000 ; accent\n")
write_setting(colors, "ini", {"section": "[UI]", "property": "Color"}, "#00FF00")
assert colors.read_text() == "[UI]\nColor = #00FF00 ; accent\n", colors.read_text()
assert not [path for path in home.iterdir() if ".armada-" in path.name], "scratch file left behind"

# One setup action at a time, whatever the panel thinks.
blocker = actions.Job(actions._normalize({"action": "backup"}))
actions._jobs[blocker.job_id] = blocker
try:
    asyncio.run(plugin.start_setup_action({"action": "createFolder"}))
    raise AssertionError("started a second action while one was running")
except RuntimeError:
    pass
finally:
    blocker.ended_at = "test"

# "Add Non-Steam Game" from the Apps tab.
tool = home / "my-tool.sh"
tool.write_text("#!/bin/sh\n")
spec = asyncio.run(plugin.prepare_shortcut(str(tool)))
assert spec["name"] == "my tool" and spec["exe"] == str(tool) and os.access(tool, os.X_OK), spec

# Jobs: the panel starts one and polls it to the end.
job = asyncio.run(plugin.start_setup_action({"action": "createFolder"}))
for _ in range(200):
    snapshot = asyncio.run(plugin.get_setup_action_status(job["jobId"]))
    if snapshot["status"] != "running":
        break
    import time; time.sleep(0.01)
assert snapshot["status"] == "ok" and snapshot["percent"] == 100, snapshot
try:
    asyncio.run(plugin.start_setup_action({"action": "rm -rf"}))
    raise AssertionError("started an unknown action")
except ValueError:
    pass

# Core downloads use the URL setup.py seeds into retroarch.cfg.
from armada_emulation import retroarch
assert all(job.url.startswith(setup.CORES_URL) for job in retroarch._core_jobs() if job.mode == "zip" and "buildbot" in job.url)
# Sharp Shimmerless 2: each shader folder of the GitHub zip goes under pixel-art-scaling, the rest stays out.
import io, json as _json, shutil, zipfile
shimmerless = next(job for job in retroarch._asset_jobs() if job.label == "sharp-shimmerless-2")
source_zip = io.BytesIO()
with zipfile.ZipFile(source_zip, "w") as archive:
    for name in ("repo-main/README.md", "repo-main/shaders_slang/a.slangp", "repo-main/shaders_slang/shaders/a.slang",
                 "repo-main/shaders_glsl/extras/b.glslp", "repo-main/tests/verify.py"):
        archive.writestr(name, "x")
real_fetch, retroarch._fetch = retroarch._fetch, lambda url, out: out.write(source_zip.getvalue())
try:
    assert retroarch._run(shimmerless) == 3
finally:
    retroarch._fetch = real_fetch
shaders = retroarch.config_dir() / "shaders"
assert sorted(path.relative_to(shaders).as_posix() for path in shaders.rglob("*") if path.is_file()) == [
    "shaders_glsl/pixel-art-scaling/extras/b.glslp", "shaders_slang/pixel-art-scaling/a.slangp", "shaders_slang/pixel-art-scaling/shaders/a.slang"]
shutil.rmtree(shaders)
# A GitHub release core: the asset picked by pattern, only the named files placed.
haku = next(job for job in retroarch._core_jobs() if job.label == "core:hakux-lr")
assert haku.mode == "github" and haku.github["repo"] == "portare-ch/hakuX-lr"
release_tar = io.BytesIO()
with tarfile.open(fileobj=release_tar, mode="w:gz") as tar:
    for name, data in (("lib/libretro/hakux-lr_libretro.so", b"ELF"), ("lib/libretro/hakux-lr_libretro.info", b"display_name"),
                       ("lib/libretro/extra.txt", b"x")):
        info = tarfile.TarInfo(name)
        info.size = len(data)
        tar.addfile(info, io.BytesIO(data))
listing = {"assets": [{"name": "hakux-lr-1.0-x86_64.tar.gz", "browser_download_url": "https://x/x86.tar.gz"},
                      {"name": "hakux-lr-1.0-aarch64.tar.gz", "browser_download_url": "https://x/hakux-lr-1.0-aarch64.tar.gz"}]}
fetched = []
def fake_fetch(url, out):
    fetched.append(url)
    out.write(_json.dumps(listing).encode() if "api.github.com" in url else release_tar.getvalue())
real_fetch, retroarch._fetch = retroarch._fetch, fake_fetch
try:
    assert retroarch._run(haku) == 2
    assert fetched == ["https://api.github.com/repos/portare-ch/hakuX-lr/releases/latest", "https://x/hakux-lr-1.0-aarch64.tar.gz"], fetched
    ra = retroarch.config_dir()
    assert (ra / "cores/hakux-lr_libretro.so").read_bytes() == b"ELF" and os.access(ra / "cores/hakux-lr_libretro.so", os.X_OK)
    assert (ra / "info/hakux-lr_libretro.info").read_bytes() == b"display_name"
    assert not list(ra.rglob("extra.txt")), "copied a file the entry does not name"
    listing["assets"] = listing["assets"][:1]
    try:
        retroarch._run(haku)
        raise AssertionError("used an asset that does not match")
    except RuntimeError:
        pass
finally:
    retroarch._fetch = real_fetch
# The other installed cores come from the buildbot, if it has them; a locked one stays.
# Only failures another try could fix count as retryable.
from urllib.error import HTTPError, URLError
def answer(error):
    def opened(request, timeout, context):
        raise error
    return opened
real_open = retroarch.urlopen
real_attempts, retroarch.ATTEMPTS = retroarch.ATTEMPTS, 1
try:
    for error, retryable in ((HTTPError("u", 404, "gone", {}, None), 0), (HTTPError("u", 503, "busy", {}, None), 1), (URLError("offline"), 1)):
        retroarch.urlopen = answer(error)
        result = retroarch._update([shimmerless], "x", None)
        assert (result["failed"], result["retryable"]) == (1, retryable), (error, result)
finally:
    retroarch.urlopen, retroarch.ATTEMPTS = real_open, real_attempts

listed = retroarch._core_jobs()
for name in ("snes9x_libretro.so", "2048_libretro.so", "mine_libretro.so", "gw_libretro.so", "gw_libretro.so.lck", "mgba_libretro.so.lck"):
    (ra / "cores" / name).write_text("x")
index = b"2026-12-01 0a1b2c3d 2048_libretro.so.zip\n2026-12-01 0a1b2c3d gw_libretro.so.zip\n2026-12-01 0a1b2c3d other_libretro.so.zip\n"
retroarch._fetch = lambda url, out: out.write(index)
extra = retroarch._installed_core_jobs(listed)
assert [(job.label, job.url) for job in extra] == [("core:2048", setup.CORES_URL + "2048_libretro.so.zip"), ("core:gw", setup.CORES_URL + "gw_libretro.so.zip")], extra
real_update, retroarch._update = retroarch._update, lambda jobs, *args, **kwargs: [job.label for job in jobs]
labels = retroarch.update_retroarch_cores()
assert "core:2048" in labels and "core:snes9x" in labels and not {"core:gw", "core:mgba", "core:mine"} & set(labels), labels
retroarch._update, retroarch._fetch = real_update, real_fetch
for path in (ra / "cores").glob("*_libretro.so*"):
    path.unlink()
# RetroArch reads the downloaded core info once there is more than a release's own.
from armada_emulation import running
ra_cfg = ra / "retroarch.cfg"
def info_path():
    return control_formats.get("cfg", ra_cfg.read_text(), {"property": "libretro_info_path"})
running.PROC = work / "no-proc"
running.PROC.mkdir()
ra_cfg.write_text('libretro_info_path = "/app/share/libretro/info"\n')
setup.use_downloads()
assert info_path() == "/app/share/libretro/info"
(ra / "info/snes9x_libretro.info").write_text("x")
real_running, layers._running = layers._running, lambda ids: set(ids)
setup.use_downloads()
assert info_path() == "/app/share/libretro/info" and layers._state()["pending"] == {"retroarch": ["follow-up"]}
layers._running = real_running
layers.run_pending({"retroarch"})
assert info_path() == str(ra / "info") and not layers.has_pending()
# Each of the others moves once it has been downloaded, and only those.
from armada_emulation import downloads
stock_cfg = (emu / "emulators/retroarch/stock/.var/app/org.libretro.RetroArch/config/retroarch/retroarch.cfg").read_text()
def ra_value(key):
    return control_formats.get("cfg", ra_cfg.read_text(), {"property": key})
for key, (bundled, own) in downloads.FOLDERS.items():
    assert control_formats.get("cfg", stock_cfg, {"property": key}).rstrip("/") == downloads.BUNDLED + bundled, key
ra_cfg.write_text(stock_cfg)
(ra / "shaders/shaders_slang").mkdir(parents=True)
(ra / "assets").mkdir()
setup.use_downloads()
assert ra_value("video_shader_dir") == str(ra / "shaders") and ra_value("assets_directory") == "/app/share/libretro/assets/"
assert ra_value("video_filter_dir") == "/app/lib/retroarch/filters/video"
shutil.rmtree(ra / "shaders")
(ra / "assets").rmdir()
ra_cfg.write_text('libretro_info_path = "/mine"\n')
setup.use_downloads()
assert info_path() == "/mine" and ra_cfg.read_text() == 'libretro_info_path = "/mine"\n'
layers.run(["retroarch"], reset=True)
assert info_path() == str(ra / "info"), info_path()
layers.drop_pending()
shutil.rmtree(ra / "info")
assert retroarch._info_job().url.endswith("/info.zip")
print("emulation tabs: defs, settings, prefs, General page, Emulation home, configs, backups and controls OK")
PY

# Each config format, on strings.
python3 - <<'PY'
from armada_emulation import formats

def get(kind, text, section, prop):
    return formats.get(kind, text, {"section": section, "property": prop})

def put(kind, text, section, prop, value, qt=False):
    return formats.set(kind, text, {"section": section, "property": prop}, value, qt)

# INI: sections, keys before the first section, comments and line endings kept.
ini = "top=1\n[Video]\nScale = 2 ; native x2\nColor = #FF0000\n[Audio]\nVolume=5\n"
assert get("ini", ini, "", "top") == "1" and get("ini", ini, "[Video]", "Scale") == "2"
assert get("ini", ini, "[Audio]", "Scale") is None
assert put("ini", ini, "[Video]", "Scale", 3) == ini.replace("Scale = 2 ;", "Scale = 3 ;")
assert put("ini", ini, "[Video]", "Color", "#00FF00") == ini.replace("#FF0000", "#00FF00")
assert put("ini", ini, "[Video]", "New", "x") == ini.replace("[Audio]", "New = x\n[Audio]")
assert put("ini", ini, "[Input]", "Pad", "1").endswith("Volume=5\n\n[Input]\nPad = 1\n")
assert put("ini", "[A]\r\nk=1\r\n", "[A]", "k", 2) == "[A]\r\nk=2\r\n"
assert put("ini", None, "[A]", "k", True) == "[A]\nk = true"
assert put("ini", "[R]\nuse_vsync=0\nuse_vsync\\default=true\n", "[R]", "use_vsync", 1, qt=True) == "[R]\nuse_vsync=1\nuse_vsync\\default=false\n"

# Plain key = value .cfg (RetroArch): quotes kept and used for new keys when the file quotes.
cfg = 'video_vsync = "true"\nvideo_scale = "3"\n'
assert get("cfg", cfg, "", "video_vsync") == "true"
assert put("cfg", cfg, "", "video_vsync", "false") == cfg.replace('"true"', '"false"')
assert put("cfg", cfg, "", "new_key", "x").endswith('new_key = "x"\n')
assert put("cfg", "a = 1\n", "", "a", "12") == "a = 12\n" and put("kv", "a = 1\n", "", "a", "x\\y") == "a = x\\y\n"
assert get("cfg", "[S]\nk = v\n", "[S]", "k") == "v"
assert get("kv", "[A]\nk = 1\n[B]\nk = 2\n", "[B]", "k") == "2"

# TOML: nested tables, types, quote style, [[array]] boundaries.
toml = '[3D.GL]\nScaleFactor = 2\n[Screen]\nVSync = false\nName = "x"\n[[Profiles]]\nVSync = true\n'
assert get("toml", toml, "[3D.GL]", "ScaleFactor") == 2 and get("toml", toml, "[Screen]", "VSync") is False
assert "VSync = true\nName" in put("toml", toml, "[Screen]", "VSync", True)
assert 'Name = "y"' in put("toml", toml, "[Screen]", "Name", "y")
assert put("toml", toml, "[Screen]", "Added", 4).index("Added = 4") < toml.index("[[Profiles]]") + 12
assert put("toml", toml, "[Screen]", "Added", 4).count("[[Profiles]]\nVSync = true") == 1
# Multi-line values are replaced whole, lists and tables written as TOML, and
# new keys land before the blank line that ends a section.
pads = "[input]\nmappings = [\n    { id = 'a', name = \"x]\" },  # ]\n    ]\nport = 'a'\n\n[next]\nk = 1\n"
mapped = put("toml", pads, "[input]", "mappings", [{"id": "b"}, {"id": "c d"}])
assert mapped == "[input]\nmappings = [{ id = \"b\" }, { id = \"c d\" }]\nport = 'a'\n\n[next]\nk = 1\n", mapped
assert get("toml", mapped, "[input]", "mappings") == [{"id": "b"}, {"id": "c d"}]
assert put("toml", pads, "[input]", "port", "b").count("port = 'b'") == 1
assert "port = 'a'\nadded = 2\n\n[next]" in put("toml", pads, "[input]", "added", 2)
assert put("toml", 'notes = """\na = [\n"""\nafter = 1\n', "", "notes", "x") == 'notes = "x"\nafter = 1\n'

# PPSSPP's files start with a byte-order mark, right before the first section.
bom = "\ufeff[General]\nCheats = False\n[Graphics]\nMode = 1\n"
assert put("ini", bom, "[General]", "Cheats", "True") == bom.replace("False", "True")
assert put("ini", bom, "[General]", "Added", 1).count("[General]") == 1

# YAML: the indented subset, quoting what YAML would misread.
yaml = "Video:\n  Renderer: Vulkan\n  VSync: false\nAudio:\n  Volume: 100\n"
assert get("yaml", yaml, "Video", "VSync") == "false" and get("yaml", yaml, "Audio", "Volume") == "100"
assert put("yaml", yaml, "Video", "VSync", True) == yaml.replace("VSync: false", "VSync: true")
assert put("yaml", yaml, "Video", "Mode", "a: b") == yaml.replace("  VSync: false\n", '  VSync: false\n  Mode: "a: b"\n')
assert put("yaml", yaml, "Input", "Pad", "x").endswith("\n\nInput:\n  Pad: x\n")
# A nested section is found by its own name, reading as well as writing.
deep = "Video:\n  Vulkan:\n    ReBAR: true\n  Mode: a\n"
assert get("yaml", deep, "Vulkan", "ReBAR") == "true" and get("yaml", deep, "Video", "Mode") == "a"
assert put("yaml", deep, "Vulkan", "ReBAR", False) == deep.replace("true", "false")
# Lists are block sequences, and a replaced value takes its old items with it.
binds = "binds:\n  - 3\n  - 4\nnext: 1\nnested:\n  pads:\n  - a\n  after: 2\n"
assert put("yaml", binds, "", "binds", [0, 1]) == binds.replace("  - 3\n  - 4\n", "  - 0\n  - 1\n")
assert put("yaml", binds, "nested", "pads", ["b", "c d"]) == binds.replace("  pads:\n  - a\n", "  pads:\n    - b\n    - c d\n")
assert get("yaml", binds, "", "binds") == ["3", "4"] and get("yaml", binds, "nested", "after") == "2"
assert put("yaml", binds, "", "next", "x").count("next: x") == 1

# XML: path lookup, comments and declaration kept, missing elements created.
xml = "<?xml version='1.0' encoding='UTF-8'?>\n<content><!-- keep --><Graphic><VSync>0</VSync></Graphic></content>"
assert get("xml", xml, "", "Graphic.VSync") == "0" and get("xml", "<broken", "", "a") is None
changed = put("xml", xml, "", "Graphic.VSync", 1)
assert changed.startswith("<?xml") and "<!-- keep -->" in changed and "<VSync>1</VSync>" in changed
assert "<Graphic><VSync>0</VSync><Upscale>2</Upscale></Graphic>" in put("xml", xml, "", "Graphic.Upscale", 2)
try:
    put("xml", "<broken", "", "a", 1)
    raise AssertionError("wrote into malformed XML")
except ValueError:
    pass

# JSON: dotted paths, indent kept.
json_text = '{\n    "a": {\n        "b": 1\n    },\n    "c": true\n}\n'
assert get("json", json_text, "", "a.b") == 1 and get("json", json_text, "", "c") is True
assert put("json", json_text, "", "a.b", "2") == json_text.replace('"b": 1', '"b": 2')
assert get("json", put("json", json_text, "", "c", "false"), "", "c") is False and get("json", put("json", json_text, "", "c", "Off"), "", "c") == "Off"
assert put("json", json_text, "", "a.b", 2) == json_text.replace('"b": 1', '"b": 2')
assert put("json", None, "", "x.y", "z") == '{\n  "x": {\n    "y": "z"\n  }\n}\n'

# Spaced key value (MAME): column kept, empty values, comments and longer keys left alone.
mame = "# video  bgfx\nvideo                     opengl\nvideodriver               auto\nbgfx_screen_chains\nwaitvsync 0\n"
assert get("spaced", mame, "", "video") == "opengl" and get("spaced", mame, "", "bgfx_screen_chains") == ""
assert get("spaced", mame, "", "waitvsync") == "0" and get("spaced", mame, "", "missing") is None
assert put("spaced", mame, "", "video", "bgfx") == mame.replace("video                     opengl", "video                     bgfx")
assert put("spaced", mame, "", "bgfx_screen_chains", "crt-geom") == mame.replace("bgfx_screen_chains\n", "bgfx_screen_chains crt-geom\n")
assert put("spaced", mame, "", "filter", 1).endswith("waitvsync 0\nfilter                    1\n")

try:
    put("nope", "", "", "a", 1)
    raise AssertionError("accepted an unknown format")
except ValueError:
    pass
print("emulation formats: ini, cfg, kv, toml, yaml, xml, json and spaced")
PY

# The plugin process runs in Decky's frozen Python, which lacks these.
python3 - "$EMU" <<'PY'
import sys
class Missing:
    def find_spec(self, name, path=None, target=None):
        if name in ("tomllib", "xml.etree", "xml.etree.ElementTree"):
            raise ModuleNotFoundError(f"No module named '{name}'")
sys.meta_path.insert(0, Missing())
sys.path.insert(0, sys.argv[1])
import main
print("emulation: plugin loads without tomllib and xml.etree")
PY

# The data folder: made before the settings name it, own folders linked in, and
# an entry whose data is still only in the own folder left until it is moved.
drop_ins "$WORK/data-home"
DECKY_USER_HOME="$WORK/data-home" HOME="$WORK/data-home" ARMADA_EMULATION_STATE_DIR="$WORK/data-state" python3 - <<'PY'
import os, pathlib, shutil
from armada_emulation import home as emulation_home, layers, setup
home = pathlib.Path(os.environ["HOME"])
home.mkdir(exist_ok=True)
emulation_home.create_emulation_folder()
data = home / "Emulation/data"
assert not layers.failures(layers.run(["kestrel"]))
assert all((data / "kestrel" / name).is_dir() for name in ("nand", "sdmc", "load"))
assert f"nand_directory={data}/kestrel/nand\n" in (home / ".config/kestrel/qt-config.ini").read_text()
# A config already in the own folder moves along with the link.
bigpemu = home / ".bigpemu_userdata"
bigpemu.mkdir()
(bigpemu / "BigPEmuConfig.bigpcfg").write_text("{}\n")
assert not layers.failures(layers.run(["bigpemu"]))
assert os.readlink(bigpemu) == str(data / "bigpemu") and (data / "bigpemu/BigPEmuConfig.bigpcfg").is_file()
psp = home / ".var/app/org.ppsspp.PPSSPP/config/ppsspp/PSP"
(psp / "PPSSPP_STATE").mkdir(parents=True)
assert not layers.failures(layers.run(["ppsspp"]))
assert os.readlink(psp / "SAVEDATA") == str(data / "ppsspp/PSP/SAVEDATA") and os.readlink(psp / "PPSSPP_STATE") == str(data / "ppsspp/PSP/PPSSPP_STATE")
# Saves only in the own folder keep the emulator there until they are in the Emulation home.
cemu_save = home / ".local/share/Cemu/mlc01/usr/save/game/data"
cemu_save.parent.mkdir(parents=True)
cemu_save.write_text("save")
states = home / ".var/app/org.DolphinEmu.dolphin-emu/data/dolphin-emu/StateSaves"
states.mkdir(parents=True)
(states / "GALE01.s01").write_text("state")
assert not layers.failures(layers.run(["cemu", "dolphin"]))
settings_xml = home / ".config/Cemu/settings.xml"
assert str(data / "cemu/mlc01") not in settings_xml.read_text() and not (data / "cemu/mlc01").exists()
assert not states.is_symlink() and str(data / "dolphin/Wii") in (home / ".var/app/org.DolphinEmu.dolphin-emu/config/dolphin-emu/Dolphin.ini").read_text()
shutil.move(str(home / ".local/share/Cemu/mlc01"), str(data / "cemu/mlc01"))
# A file in both places that differs is never dropped; the same one gives way.
(data / "dolphin/StateSaves").mkdir(parents=True)
(data / "dolphin/StateSaves/GALE01.s01").write_text("other")
left = layers.run(["dolphin"])["dolphin"]["data"]
assert left["kept"] == 1 and "GALE01.s01" in left["left"][0] and (states / "GALE01.s01").read_text() == "state", left
(data / "dolphin/StateSaves/GALE01.s01").write_text("state")
assert not layers.failures(layers.run(["cemu", "dolphin"]))
assert f"<mlc_path>{data}/cemu/mlc01</mlc_path>" in settings_xml.read_text()
assert os.readlink(states) == str(data / "dolphin/StateSaves") and (data / "dolphin/StateSaves/GALE01.s01").read_text() == "state"
# Default folders again: the links go, the data stays, and a config beside it comes back.
assert not layers.leave_home(layers.home_in_use(), False)["failed"]
assert not bigpemu.is_symlink() and (bigpemu / "BigPEmuConfig.bigpcfg").is_file() and not (data / "bigpemu/BigPEmuConfig.bigpcfg").exists()
assert not states.is_symlink() and (data / "dolphin/StateSaves/GALE01.s01").is_file()
# An install makes its ROM folders.
setup.after_install({"id": "ymir"})
assert (home / "Emulation/roms/saturn").is_dir() and not (home / "Emulation/roms/gba").exists()
print("emulation data folder: folders, settings, links, waiting and ROM folders OK")
PY

# Save backups: what sync shares, states only when asked, restored wherever
# the data is now, the current saves backed up first.
DECKY_USER_HOME="$WORK/saves-home" HOME="$WORK/saves-home" ARMADA_EMULATION_STATE_DIR="$WORK/saves-state" python3 - <<'PY'
import io, json, os, pathlib, shutil, tarfile
from armada_emulation import defs, home as emulation_home, layers, saves, setup
home = pathlib.Path(os.environ["HOME"])
home.mkdir(exist_ok=True)
emulation_home.create_emulation_folder()
data = home / "Emulation/data"
assert not layers.failures(layers.run(["duckstation", "dolphin"]))
own = setup.on_own_folders()
assert "duckstation" not in own and "dolphin" not in own and "ppsspp" in own, own
files = {
    "duckstation/memcards/shared_card_1.mcd": "card",
    "duckstation/savestates/SLUS-00001_1.sav": "state",
    "dolphin/GC/MemoryCardA.USA.raw": "gc",
    "dolphin/Wii/title/00010000/52534245/data/save.bin": "wii",
    "dolphin/Wii/shared2/sys/SYSCONF": "not a save",
    "dolphin/Load/Textures/pack.png": "not a save",
}
for name, text in files.items():
    (data / name).parent.mkdir(parents=True, exist_ok=True)
    (data / name).write_text(text)
first = saves.backup(emulators=[], own=own)
assert first["status"] == "ok" and sorted(first["emulators"]) == ["Dolphin", "DuckStation"], first
listed = saves.backups()
# An archive per emulator, named after it, in the default folder.
assert len(listed) == 2 and not any(entry["states"] for entry in listed), listed
archives = {entry["emulators"][0]["id"]: pathlib.Path(entry["path"]) for entry in listed}
assert archives["duckstation"].name.startswith("saves_DuckStation_") and archives["duckstation"].name.endswith(".tar.gz"), archives
assert archives["duckstation"].parent == home / "Emulation/backup", archives
names = lambda app_id: sorted(name for name in tarfile.open(archives[app_id]).getnames() if name != "manifest.json")
archive = archives["duckstation"]
assert names("duckstation") == ["memcards/shared_card_1.mcd"], names("duckstation")
assert names("dolphin") == ["GC/MemoryCardA.USA.raw", "Wii/title/00010000/52534245/data/save.bin"], names("dolphin")
assert setup.data_sizes(["duckstation"])["duckstation"]["saves"] == 1
dolphin_emulator = next(e for e in defs.emulators() if e["id"] == "dolphin")
not_saves = [data / "dolphin/GameSettings/GALE01.ini", data / "dolphin/Wii/title/00010000/52534245/content/title.tmd"]
for path in not_saves:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("not a save")
collected = [name for name, _ in saves.collect(dolphin_emulator, False, False)]
assert collected == ["GC/MemoryCardA.USA.raw", "Wii/title/00010000/52534245/data/save.bin"], collected
old_version = data / "duckstation/memcards/.stversions/shared_card_1~20260101-000000.mcd"
old_version.parent.mkdir(parents=True)
old_version.write_text("old")
assert setup.data_sizes(["duckstation"])["duckstation"]["saves"] == 1
for path in [*not_saves, old_version]:
    path.unlink()
old_version.parent.rmdir()
assert not (data / "retroarch").exists()
retroarch_files = {name: data / "retroarch/saves" / name for name in [
    "Game.srm", "Snes9x/Game.srm", "PPSSPP/PSP/SAVEDATA/ULUS10064/DATA.BIN", "PPSSPP/PSP/TEXTURES/t.png",
    "hakuX/cache/shader.bin", "hakuX/hdd/E/UDATA/save.xbx", "dolphin-emu/User/Cache/x.bin"]}
for path in retroarch_files.values():
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("x")
retroarch = next(e for e in defs.emulators() if e["id"] == "retroarch")
collected = [name for name, _ in saves.collect(retroarch, False, False)]
assert collected == ["saves/Game.srm", "saves/PPSSPP/PSP/SAVEDATA/ULUS10064/DATA.BIN", "saves/Snes9x/Game.srm", "saves/hakuX/hdd/E/UDATA/save.xbx"], collected
shutil.rmtree(data / "retroarch")
from armada_emulation import settings as emulator_settings
image = data.parent / "Test.AppImage"
image.write_text("one")
reads = []
real_call = emulator_settings.useros.call
def counted_call(op, kwargs=None, *args, **options):
    reads.append(dict(kwargs["paths"]))
    return {"eden": f"v{len(reads)}"}
try:
    emulator_settings.useros.call = counted_call
    files = {"eden": str(image), "mgba": str(image.with_name("Missing.AppImage"))}
    assert emulator_settings._embedded_versions(files) == {"eden": "v1"}
    assert emulator_settings._embedded_versions(files) == {"eden": "v1"} and len(reads) == 1, reads
    image.write_text("replaced")
    assert emulator_settings._embedded_versions(files) == {"eden": "v2"} and len(reads) == 2, reads
finally:
    emulator_settings.useros.call = real_call
    image.unlink()
overview = setup.data_overview()
assert overview["home"]["setUp"] and overview["space"]["free"] > 0, overview
before = setup.folder_sizes()
assert set(before) == {"bios", "data", "roms"} and all(entry["sameDrive"] for entry in before.values()), before
game = data.parent / "roms/size-test/game.bin"
game.parent.mkdir()
game.write_bytes(b"x" * 1048576)
os.sync()
(data / "size-link").symlink_to(game.parent)
after = setup.folder_sizes()
assert after["roms"]["bytes"] - before["roms"]["bytes"] >= 1048576, (before, after)
assert after["data"]["bytes"] - before["data"]["bytes"] < 1048576 and after["bios"] == before["bios"], (before, after)
(data / "size-link").unlink()
real_scandir = os.scandir
def failing_scandir(error):
    def scan(path):
        if str(path).endswith("size-test"):
            raise error
        return real_scandir(path)
    return scan
try:
    os.scandir = failing_scandir(PermissionError(13, "no access"))
    assert setup.folder_sizes()["roms"]["bytes"] < after["roms"]["bytes"]
    os.scandir = failing_scandir(OSError(5, "card pulled out"))
    try:
        setup.folder_sizes()
    except OSError as error:
        assert error.errno == 5, error
    else:
        raise AssertionError("a partial count was reported")
finally:
    os.scandir = real_scandir
real_size = emulation_home._size_on_disk
def vanishing(folder):
    if folder.name == "roms":
        folder.rename(folder.with_name("roms-gone"))
    return 0
try:
    emulation_home._size_on_disk = vanishing
    try:
        setup.folder_sizes()
    except (OSError, RuntimeError):
        pass
    else:
        raise AssertionError("a count of a missing home was reported")
finally:
    emulation_home._size_on_disk = real_size
    (data.parent / "roms-gone").rename(data.parent / "roms")
shutil.rmtree(game.parent)
assert [(entry["id"], entry["installed"], entry["mode"]) for entry in overview["emulators"]] == [("dolphin", False, "home"), ("duckstation", False, "home")], overview["emulators"]
duckstation_saves = next(entry["saves"] for entry in overview["emulators"] if entry["id"] == "duckstation")
assert duckstation_saves and all("Emulation/data/duckstation" in path for path in duckstation_saves), duckstation_saves
assert any(path.endswith("memcards") for path in duckstation_saves), duckstation_saves
with_states = saves.backup(emulators=["duckstation"], own=own, states=True)
assert with_states["files"] == 2 and set(with_states["paths"]).isdisjoint(first["paths"]), with_states
card = data / "duckstation/memcards/shared_card_1.mcd"
extra = data / "duckstation/memcards/extra.mcd"
card.write_text("changed")
extra.write_text("extra")
restored = saves.restore(backup_path=str(archive), emulators=["duckstation"], own=own)
assert restored["files"] == 1 and card.read_text() == "card" and extra.read_text() == "extra", restored
# The saves it overwrote are a backup of their own.
assert len(saves.backups()) == 4 and restored["before"]
saves.restore(backup_path=str(archive), emulators=["duckstation"], own=own, replace=True)
assert card.read_text() == "card" and not extra.exists()
assert (data / "duckstation/savestates/SLUS-00001_1.sav").read_text() == "state"
# An emulator on its own folders gets its saves back there.
saves.restore(backup_path=str(archives["dolphin"]), emulators=["dolphin"], own=["dolphin"])
assert (home / ".var/app/org.DolphinEmu.dolphin-emu/data/dolphin-emu/Wii/title/00010000/52534245/data/save.bin").read_text() == "wii"
try:
    saves.restore(backup_path=str(archives["dolphin"]), emulators=["duckstation"], own=own)
    raise AssertionError("restored another emulator's archive")
except ValueError:
    pass
# A folder backup from before, in the home, is listed, restored and deleted like the rest.
legacy = home / "saves_20000101_000000"
legacy.mkdir()
(legacy / "manifest.json").write_text(json.dumps({"version": 1, "created": "2000-01-01T00:00:00", "emulators": [{"id": "duckstation", "name": "DuckStation", "files": 1, "bytes": 4}]}))
with tarfile.open(legacy / "duckstation.tar.gz", "w:gz") as tar:
    member = tarfile.TarInfo("memcards/shared_card_1.mcd")
    member.size = 6
    tar.addfile(member, io.BytesIO(b"legacy"))
assert saves.backups()[-1]["path"] == str(legacy)
saves.restore(backup_path=str(legacy), emulators=["duckstation"], own=own)
assert card.read_text() == "legacy"
for path in (legacy, archives["dolphin"]):
    saves.delete(backup_path=str(path))
    assert not path.exists()
for path in (str(card), str(home / "Emulation/backup")):
    try:
        saves.delete(backup_path=path)
        raise AssertionError("deleted " + path)
    except (ValueError, FileNotFoundError):
        pass
assert card.exists()
# A manifest that is not a file is never opened: a FIFO would block.
fifo = home / "saves_19990102_000000"
fifo.mkdir()
os.mkfifo(fifo / "manifest.json")
assert str(fifo) not in [entry["path"] for entry in saves.backups()]
shutil.rmtree(fifo)
# Nothing outside the entries is ever written.
bad = home / "saves_19990101_000000"
bad.mkdir()
(bad / "manifest.json").write_text(json.dumps({"version": 1, "emulators": [{"id": "duckstation"}]}))
with tarfile.open(bad / "duckstation.tar.gz", "w:gz") as tar:
    member = tarfile.TarInfo("memcards/../../../escape")
    member.size = 1
    tar.addfile(member, io.BytesIO(b"x"))
try:
    saves.restore(backup_path=str(bad), emulators=["duckstation"], own=own)
    raise AssertionError("unsafe path restored")
except ValueError:
    pass
assert not (home / "Emulation/escape").exists()
for path in ("/tmp", str(home / "Emulation")):
    try:
        saves.restore(backup_path=path, emulators=["duckstation"], own=own)
        raise AssertionError(path)
    except (ValueError, FileNotFoundError):
        pass
print("save backups: an archive per emulator, restore, replace, own folders, older folder backups, delete and unsafe archives OK")
PY

# An Emulation home linked to a card: the earlier layout's data waits for the
# user to move it in, for every emulator, and no path points away from it until then.
drop_ins "$WORK/linked-home"
DECKY_USER_HOME="$WORK/linked-home" HOME="$WORK/linked-home" ARMADA_EMULATION_STATE_DIR="$WORK/linked-state" python3 - "$WORK" <<'PY'
import os, pathlib, shutil, sys
from armada_emulation import home as emulation_home, layers, migrate, setup
work = pathlib.Path(sys.argv[1])
home = pathlib.Path(os.environ["HOME"])
card = work / "linked-card/Emulation"
def save(path, text, mtime=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    if mtime:
        os.utime(path, (mtime, mtime))
    return path
home.mkdir(exist_ok=True)
for name in ("bios", "roms"):
    (card / name).mkdir(parents=True)
(home / "Emulation").symlink_to(card)
save(card / "saves/pcsx2/saves/Mcd001.ps2/_pcsx2_superblock", "formatted", 1000)
save(card / "saves/pcsx2/saves/Mcd001.ps2/BASLUS-20151/save", "game", 1000)
save(card / "saves/ymir/saves/bup.bin", "saturn")
assert emulation_home.get_emulation_home_state()["oldLayout"]
emulation_home._media_mounts = lambda: [card.parent]
emulation_home.create_emulation_folder(emulation_root=str(card))
assert (home / "Emulation").is_symlink() and (card / "data").is_dir()
def earlier():
    migrate._clean_old(home / "Emulation", ())
    return sorted(plan.id for plan in migrate.plans() if plan.earlier)
assert earlier() == ["armsx2", "ymir"], earlier()
# Blank cards made in the new folder before the move give way to the real ones.
save(card / "data/pcsx2/memcards/Mcd001.ps2/_pcsx2_superblock", "")
# Nothing points at the new folders while the earlier layout still holds data.
setup.save_prefs({"autoApplyConfigs": True})
held = layers.apply(["armsx2"], ["base", "home"], {}, False)
assert not layers.failures(held["results"]), held["results"]
pcsx2 = home / ".config/ARMSX2/inis/PCSX2.ini"
assert "data/pcsx2" not in pcsx2.read_text() and (card / "saves/pcsx2/saves/Mcd001.ps2/BASLUS-20151/save").is_file()
# Starting up moves nothing: the Data tab offers it, Ymir too though it is not installed.
setup.refresh_sync_patterns()
assert earlier() == ["armsx2", "ymir"] and {"armsx2", "ymir"} <= {plan.id for plan in migrate.offered()}
def move_in(ids):
    migrate.run(ids, [])
    setup.data_moved(ids)
move_in(["armsx2", "ymir"])
assert earlier() == [] and not (card / "saves").exists()
assert (card / "data/pcsx2/memcards/Mcd001.ps2/_pcsx2_superblock").read_text() == "formatted"
assert (card / "data/pcsx2/memcards/Mcd001.ps2/BASLUS-20151/save").read_text() == "game"
assert (card / "data/ymir/backup/bup.bin").read_text() == "saturn"
assert f"MemoryCards = {home}/Emulation/data/pcsx2/memcards" in pcsx2.read_text()
assert "data/ymir/backup" in (home / ".var/app/io.github.strikerx3.ymir/data/StrikerX3/Ymir/Ymir.toml").read_text()
# Data the earlier layout got since waits through a reinstall too.
save(card / "saves/pcsx2/states/game.p2s", "state")
setup.after_install({"id": "armsx2"})
assert (card / "saves/pcsx2/states/game.p2s").is_file()
move_in(["armsx2"])
assert (card / "data/pcsx2/sstates/game.p2s").read_text() == "state" and not (card / "saves").exists()
# A config the earlier setup script wrote names the earlier layout without any
# record of ours; those paths are Armada's to change all the same.
assert not layers.failures(layers.run(["cemu"], layers=("home",)))
cemu_xml = home / ".config/Cemu/settings.xml"
cemu_xml.write_text(cemu_xml.read_text().replace(f"{home}/Emulation/data/cemu/mlc01", f"{home}/Emulation/storage/Cemu/mlc01"))
layers._save({**layers._state(), "owned": {}})
assert not layers.failures(layers.run(["cemu"], layers=("home",)))
assert f"<mlc_path>{home}/Emulation/data/cemu/mlc01</mlc_path>" in cemu_xml.read_text(), cemu_xml.read_text()
# What the earlier layout keeps that is only a link into the data folder, or a
# blank card, goes; a link of the user's stays.
(card / "data/ppsspp/PSP/SAVEDATA").mkdir(parents=True)
(card / "saves/ppsspp").mkdir(parents=True)
(card / "saves/ppsspp/saves").symlink_to(card / "data/ppsspp/PSP/SAVEDATA")
save(card / "saves/pcsx2/saves/Mcd002.ps2/_pcsx2_superblock", "")
(card / "storage/rpcs3").mkdir(parents=True)
(card / "storage/rpcs3/dev_hdd0").symlink_to(work)
assert earlier() == [] and not (card / "saves").exists() and (card / "storage/rpcs3/dev_hdd0").is_symlink()
# Cards an earlier version kept by region without Card A, or all in one
# folder, go back to Dolphin's own layout, and the setting that did it goes.
save(card / "data/dolphin/GC/JPN/01-GALJ-a.gci", "dolphin card")
save(card / "data/primehack/GC/01-GM8E-b.gci", "prime card")
dolphin_ini = home / ".var/app/org.DolphinEmu.dolphin-emu/config/dolphin-emu/Dolphin.ini"
save(dolphin_ini, f"[Core]\nGCIFolderAPath = {home}/Emulation/data/dolphin/GC\n")
assert earlier() == ["dolphin", "primehack"], earlier()
own_gc = home / ".var/app/org.DolphinEmu.dolphin-emu/data/dolphin-emu/GC"
save(own_gc / "USA/IPL.bin", "bios")
(own_gc / "JAP/Card A").mkdir(parents=True)
move_in(["dolphin", "primehack"])
assert (card / "data/dolphin/GC/JAP/Card A/01-GALJ-a.gci").read_text() == "dolphin card" and not (card / "data/dolphin/GC/JPN").exists()
assert (card / "data/primehack/GC/USA/Card A/01-GM8E-b.gci").read_text() == "prime card"
assert "GCIFolderAPath" not in dolphin_ini.read_text()
# The setting alone, with no cards to move, is reason enough.
prime_ini = home / ".var/app/io.github.shiiion.primehack/config/dolphin-emu/Dolphin.ini"
save(prime_ini, "[Core]\nGCIFolderAPathOverride = " + str(home / "Emulation/data/primehack/GC") + "\n")
assert earlier() == ["primehack"], earlier()
move_in(["primehack"])
assert "GCIFolderAPathOverride" not in prime_ini.read_text() and earlier() == []
# Dolphin's own GC merges into the one in the Emulation home, nested folders and all.
assert os.readlink(own_gc) == str(home / "Emulation/data/dolphin/GC") and (card / "data/dolphin/GC/USA/IPL.bin").read_text() == "bios"
# Sync patterns: one file per data folder or one for all, matching what is
# synced on Windows wherever the share starts at the same place.
from armada_emulation import sync
assert not (card / "data/pcsx2" / sync.NAME).exists()
sync.write("emulator")
assert sync.NAME == ".stignore" and (card / "data/pcsx2" / sync.NAME).read_text() == "!/memcards\n!/sstates\n*\n"
assert not (card / "data" / sync.NAME).exists()
# A cache in a synced folder is left out before the folder is let in.
(card / "data/retroarch").mkdir(exist_ok=True)
sync.write("emulator")
retroarch_ignore = (card / "data/retroarch" / sync.NAME).read_text()
assert retroarch_ignore.startswith("/saves/hakuX/cache\n") and retroarch_ignore.index("/saves/SwanStation/duckstation_cache\n") < retroarch_ignore.index("!/saves\n"), retroarch_ignore
sync.write("data")
everything = (card / "data" / sync.NAME).read_text()
assert "!/pcsx2/memcards\n" in everything and "!/dolphin/GC/MemoryCard*.raw\n" in everything and everything.endswith("\n*\n")
assert "/retroarch/saves/hakuX/cache\n" in everything and not (card / "data/pcsx2" / sync.NAME).exists()
# Off removes Armada's files only: an empty one may be Syncthing's, one with anything else is the user's.
(card / "data/dolphin" / sync.NAME).write_text("")
(card / "data/primehack" / sync.NAME).write_text("// mine\n!saves\n*\n")
sync.write("off")
assert not (card / "data" / sync.NAME).exists() and (card / "data/dolphin" / sync.NAME).read_text() == ""
assert (card / "data/primehack" / sync.NAME).read_text() == "// mine\n!saves\n*\n"
(card / "data/primehack" / sync.NAME).unlink()
sync.write("emulator")
shutil.rmtree(card / "data/retroarch")
# Armada's is rewritten, and an empty one filled; one with anything else is the user's.
(card / "data/pcsx2" / sync.NAME).write_text("!/memcards\n*\n")
(card / "data/dolphin" / sync.NAME).write_text("")
(card / "data/primehack" / sync.NAME).write_text("// mine\n!saves\n*\n")
assert sync.write("emulator") == 2 and (card / "data/pcsx2" / sync.NAME).read_text() == "!/memcards\n!/sstates\n*\n"
assert (card / "data/dolphin" / sync.NAME).read_text().startswith("!/") and (card / "data/primehack" / sync.NAME).read_text() == "// mine\n!saves\n*\n"
# An earlier version's .stignore-armada: kept up to date while a .stignore includes it, else gone.
(card / "data/primehack" / sync.NAME).write_text("#include .stignore-armada\n")
earlier = sync.EARLIER_HEADER + "\n// #include .stignore-armada in the share's .stignore.\n!/saves\n*\n"
for folder in ("primehack", "pcsx2"):
    (card / "data" / folder / sync.EARLIER).write_text(earlier)
sync.write("emulator")
included = (card / "data/primehack" / sync.EARLIER).read_text()
primehack = next(e for e in sync.emulators() if e["id"] == "primehack")
assert included.startswith(sync.EARLIER_HEADER) and included.endswith("\n" + sync.emulator_text(primehack)), included
assert not (card / "data/pcsx2" / sync.EARLIER).exists()
(card / "data/primehack" / sync.NAME).unlink()
(card / "data/primehack" / sync.EARLIER).unlink()
assert sync.write("emulator") == 1
windows = {"azahar": ["cheats", "load", "sdmc"], "dolphin": ["GameSettings", "GC/MemoryCard*.raw", "GC/*/Card A", "Wii/title/00010000", "Wii/title/00010001/*/data"],
           "armsx2": ["memcards", "sstates"], "rpcs3": ["dev_hdd0/home"], "retroarch": ["saves", "states"],
           "kestrel": ["keys", "load", "nand"], "vita3k": ["ux0/app", "ux0/license", "ux0/user"],
           "cemu": ["mlc01/usr/save", "mlc01/usr/title"], "xenia-edge": ["content"],
           "ppsspp": ["PSP/Cheats", "PSP/PPSSPP_STATE", "PSP/SAVEDATA", "PSP/TEXTURES"]}
by_id = {emulator["id"]: emulator for emulator in sync.emulators()}
for app_id, paths in windows.items():
    assert set(paths) <= set(sync.patterns(by_id[app_id])), (app_id, sync.patterns(by_id[app_id]))
assert all(sync.patterns(emulator) for emulator in sync.emulators()), [e["id"] for e in sync.emulators() if not sync.patterns(e)]
# A folder's sync list can name paths inside it.
assert {"bis/user/save", "bis/system/save/index"} <= set(sync.patterns(by_id["osprey"]))
# Ymir's internal backup RAM is in its persistent state folder, beside per-device files.
assert {"state/bup-int.bin", "state/bup-ext-*.bin"} <= set(sync.patterns(by_id["ymir"])) and "state" not in sync.patterns(by_id["ymir"])
# Flycast: per-game VMUs and the arcade boards' saves.
assert {"*vmu_save_*.bin", "*.nvmem", "*.eeprom", "*.card"} <= set(sync.patterns(by_id["flycast"]))
# Dolphin: memory cards and game saves, not the BIOS, system titles, WiiWare content or texture packs.
for app_id in ("dolphin", "primehack"):
    assert not {"GC", "Wii/title", "Load/Textures"} & set(sync.patterns(by_id[app_id])), sync.patterns(by_id[app_id])
# An original whose copy failed is not set aside, so nothing hides it.
own_psp = home / ".var/app/org.ppsspp.PPSSPP/config/ppsspp/PSP"
save(own_psp / "SAVEDATA/ULUS10064/DATA.BIN", "psp")
real_crosses, real_place = migrate._crosses, migrate._place
migrate._crosses = lambda move: True
def failing(path, target, cross, keep):
    raise OSError("card removed")
migrate._place = failing
result = migrate.run(["ppsspp"], ["ppsspp"])
assert result["failed"] == 1 and (own_psp / "SAVEDATA/ULUS10064/DATA.BIN").is_file()
assert not (own_psp / "SAVEDATA.before-emulation-home").exists()
migrate._crosses, migrate._place = real_crosses, real_place
print("emulation linked home: earlier layout moved in when chosen, for every emulator, paths held until then, failed copies kept in place")
PY

# The Optimize switches: the screen class and SoC, and each value for them.
python3 - "$WORK" <<'PY'
import os, pathlib, sys
from armada_emulation import cores, optimize
work = pathlib.Path(sys.argv[1]) / "optimize"
real_drm, cores.DRM = cores.DRM, work / "drm"
def screen(**modes):
    import shutil
    shutil.rmtree(cores.DRM, ignore_errors=True)
    for name, mode in modes.items():
        connector = cores.DRM / ("card0-" + name.replace("_", "-"))
        connector.mkdir(parents=True)
        (connector / "modes").write_text(mode)
    return optimize.screen()
# By landscape resolution, whichever way the panel is mounted.
assert screen(DSI_1="1080x1920\n") == "1920x1080"
assert screen(DSI_1="1280x960\n") == "1280x960"
assert screen(DSI_1="1240x1080\n") == "1240x1080"
assert screen(DSI_1="1440x2560\n") == "2560x1440"
# The largest built-in screen; an external one does not count.
assert screen(DSI_1="1080x1920\n", DSI_2="1240x1080\n", DP_1="3840x2160\n") == "1920x1080"
# Another panel goes to the nearest in shape, then height.
assert screen(DSI_1="2400x1080\n") == "1920x1080"
assert screen(DSI_1="1920x1200\n") == "1920x1080"
assert screen(DSI_1="2560x1600\n") == "2560x1440"
assert screen(DSI_1="1024x768\n") == "1280x960"
assert screen() is None
cores.DRM = real_drm
# The SoC comes from the device profile.
env = work / "device-env"
env.write_text("#!/bin/sh\necho ARMADA_DEVICE_ID=retroid-pocket-6\necho ARMADA_SOC_CLASS=SM8550\n")
env.chmod(0o755)
real_env, optimize.DEVICE_ENV = optimize.DEVICE_ENV, env
optimize.device.cache_clear()
assert optimize.soc() == "SM8550" and not optimize.dual_screen()
# Decky's own libraries break a script it starts, so they are taken out of the way.
os.environ["LD_LIBRARY_PATH"] = "/bundled"
env.write_text('#!/bin/sh\necho "ARMADA_SOC_CLASS=SM8550$LD_LIBRARY_PATH"\n')
optimize.device.cache_clear()
assert optimize.soc() == "SM8550", optimize.soc()
del os.environ["LD_LIBRARY_PATH"]
# A second screen, from device-env's shell-quoted output.
env.write_text(r"""#!/bin/sh
cat <<'EOF'
ARMADA_SOC_CLASS=SM8550
ARMADA_PRIMARY_TOUCHSCREEN=generic\ ft5x06\ \(44\)
ARMADA_SECONDARY_CONNECTOR=DSI-1
ARMADA_HDR_NITS=''
EOF
""")
optimize.device.cache_clear()
assert optimize.soc() == "SM8550" and optimize.dual_screen()
assert optimize.device()["ARMADA_PRIMARY_TOUCHSCREEN"] == "generic ft5x06 (44)" and optimize.device()["ARMADA_HDR_NITS"] == ""
optimize.DEVICE_ENV = work / "missing"
optimize.device.cache_clear()
assert optimize.soc() is None and not optimize.dual_screen()
optimize.DEVICE_ENV = real_env
optimize.device.cache_clear()
# A SoC takes the nearest at or below it; one below all, or unknown, the lowest.
tiers = {"SM8250": "1", "SM8550": "2", "SM8650": "3"}
value = {"1920x1080": tiers, "1280x960": "2"}
assert [optimize.resolve(value, "1920x1080", chip) for chip in optimize.SOCS] == ["1", "1", "2", "3", "3"]
assert optimize.resolve(value, "1920x1080", None) == "1" and optimize.resolve(value, "1920x1080", "SM9999") == "1"
assert optimize.resolve({"1920x1080": {"SM8550": "2"}}, "1920x1080", "SM8250") == "2"
assert optimize.resolve(value, "1280x960", "SM8750") == "2"
assert optimize.resolve(value, "1240x1080", "SM8550") is optimize.SKIP and optimize.resolve(value, None, "SM8550") is optimize.SKIP
assert optimize.resolve("16", None, None) == "16"
# Per SoC alone: the same on every screen, an unknown screen included.
by_soc = {"SM8250": 1, "SM8650": 3}
assert [optimize.resolve(by_soc, screen, chip) for screen in ("1920x1080", "2560x1440", None) for chip in ("SM8250", "SM8550", "SM8750")] == [1, 1, 3] * 3
assert not optimize.per_soc({}) and not optimize.per_soc({"1920x1080": 2, "SM8250": 1})
# Only the switches asked for, and only the keys this screen has a value for.
real_table, optimize.table = optimize.table, lambda app_id: {
    "resolution": {"PCSX2.ini": {"[EmuCore/GS]": {"upscale_multiplier": value}}},
    "quality": {"PCSX2.ini": {"[EmuCore/GS]": {"MaxAnisotropy": "16"}}},
    "latency": {"PCSX2.ini": {"[SPU2/Output]": {"OutputLatencyMinimal": "true"}}}}
assert optimize.patches("armsx2", ["resolution", "latency"], "1920x1080", "SM8650") == {
    "PCSX2.ini": {"[EmuCore/GS]": {"upscale_multiplier": "3"}, "[SPU2/Output]": {"OutputLatencyMinimal": "true"}}}
assert optimize.patches("armsx2", ["resolution"], "1240x1080", "SM8650") == {}
assert optimize.patches("armsx2", ["quality"], "1240x1080", "SM8650") == {"PCSX2.ini": {"[EmuCore/GS]": {"MaxAnisotropy": "16"}}}
optimize.table = real_table
print("emulation optimize: screen classes, SoC, values per screen and SoC")
PY

# The Optimize switches as layers: what is written at install, when a switch is
# turned on or off, by an emulator's button, and not at all without config setup.
drop_ins "$WORK/switch-home"
DECKY_USER_HOME="$WORK/switch-home" HOME="$WORK/switch-home" ARMADA_EMULATION_STATE_DIR="$WORK/switch-state" python3 - <<'PY'
import json, os, pathlib
from armada_emulation import defs, formats, layers, optimize, prefs, running, setup
home = pathlib.Path(os.environ["HOME"])
home.mkdir(exist_ok=True)
# Every optimize.json names known switches, screens and SoCs, and a key in only one place.
for emulator in defs.emulators():
    table = optimize.table(emulator["id"])
    assert set(table) <= set(optimize.SWITCHES), (emulator["id"], set(table))
    seen = set()
    for group in table.values():
        for name, sections in group.items():
            for section, keys in sections.items():
                for key, value in keys.items():
                    assert (name, section, key) not in seen, (emulator["id"], key)
                    seen.add((name, section, key))
                    for screen, by_soc in (value.items() if isinstance(value, dict) and not optimize.per_soc(value) else ()):
                        assert screen in optimize.SCREENS, (emulator["id"], key, screen)
                        assert not isinstance(by_soc, dict) or set(by_soc) <= set(optimize.SOCS), (emulator["id"], key, by_soc)
    # Base may hold a key too: its value is the one without the switch.
    for layer in ("home", "controls"):
        for name, sections in layers.patches(emulator["id"], [layer]).items():
            for section, keys in sections.items():
                clash = {(name, section, key) for key in keys} & seen
                assert not clash, (emulator["id"], layer, clash)
# A drop-in's GPU accuracy: base's value, unless Quality is on and the SoC has one of its own.
def accuracy(switches, soc):
    found = layers.patches("kestrel", ["base", "optimize"], {"switches": switches, "screen": "1920x1080", "soc": soc})
    return found["qt-config.ini"]["[Renderer]"]["gpu_accuracy"]
assert accuracy([], "SM8750") == "0" and accuracy(["quality"], "SM8550") == "0" and accuracy(["quality"], "SM8650") == "1"
# Base values per screen and SoC; a screen it does not list leaves the key alone, and other dicts are values.
real_read = layers._read
layers._read = lambda app_id, name: {"emu.ini": {"[A]": {
    "wide": {"1240x1080": "false", "1920x1080": "true"}, "tier": {"SM8250": "1", "SM8650": "2"},
    "both": {"1920x1080": {"SM8250": "low", "SM8650": "high"}}, "table": {"x": 1}}}} if name == "base" else {}
def base(screen, soc):
    return layers.patches("demo", ["base"], {"switches": [], "screen": screen, "soc": soc})["emu.ini"]["[A]"]
assert base("1920x1080", "SM8550") == {"wide": "true", "tier": "1", "both": "low", "table": {"x": 1}}
assert base("1240x1080", "SM8750") == {"wide": "false", "tier": "2", "table": {"x": 1}}
assert layers.patches("demo", ["base"])["emu.ini"]["[A]"]["both"] == {"1920x1080": {"SM8250": "low", "SM8650": "high"}}
layers._read = real_read
optimize.screen, optimize.soc = lambda: "1920x1080", lambda: "SM8550"
# Fixed ARMSX2 values, so retuning its optimize.json does not change what this checks.
real_table = optimize.table
optimize.table = lambda app_id: {
    "resolution": {"PCSX2.ini": {"[EmuCore/GS]": {"upscale_multiplier": {"1920x1080": {"SM8250": "1", "SM8550": "2", "SM8650": "3"}}}}},
    "quality": {"PCSX2.ini": {"[EmuCore/GS]": {"MaxAnisotropy": "16"}}},
    "latency": {"PCSX2.ini": {"[SPU2/Output]": {"OutputLatencyMinimal": "true"}}}} if app_id == "armsx2" else real_table(app_id)
pcsx2 = home / ".config/ARMSX2/inis/PCSX2.ini"
def value(section, key):
    return formats.get("ini", pcsx2.read_text(), {"section": section, "property": key})
# Without config setup no switch writes, a reset included.
prefs.update({"autoApplyConfigs": False})
layers.run(["armsx2"], reset=True)
assert value("[EmuCore/GS]", "upscale_multiplier") != "2" and value("[EmuCore/GS]", "MaxAnisotropy") != "16"
assert value("[EmuCore/GS]", "Renderer") == "14"
# An install writes the switches that are on, for this screen and SoC.
prefs.update({"autoApplyConfigs": True, "optimizeResolution": True, "optimizeQuality": False, "optimizeLatency": True})
pcsx2.unlink()
layers.run(["armsx2"])
assert value("[EmuCore/GS]", "upscale_multiplier") == "2" and value("[SPU2/Output]", "OutputLatencyMinimal") == "true"
assert value("[EmuCore/GS]", "MaxAnisotropy") != "16"
# Turning a switch on writes its keys, the user's included; the old file is kept.
# Only installed emulators get them.
setup._installed = lambda: {"armsx2"}
pcsx2.write_text(formats.set("ini", pcsx2.read_text(), {"section": "[EmuCore/GS]", "property": "upscale_multiplier"}, "1"))
pcsx2.write_text(formats.set("ini", pcsx2.read_text(), {"section": "[EmuCore/GS]", "property": "MaxAnisotropy"}, "2"))
setup.save_prefs({"optimizeQuality": True})
assert value("[EmuCore/GS]", "MaxAnisotropy") == "16" and (pcsx2.parent / "PCSX2.ini.bak").is_file()
assert value("[EmuCore/GS]", "upscale_multiplier") == "1", "only the switch turned on"
# Turning one off writes nothing.
setup.save_prefs({"optimizeResolution": False})
assert value("[EmuCore/GS]", "upscale_multiplier") == "1"
# With the emulator open, a switch replaces the user's value once it closes,
# unless it was turned off again by then.
def anisotropy(number):
    pcsx2.write_text(formats.set("ini", pcsx2.read_text(), {"section": "[EmuCore/GS]", "property": "MaxAnisotropy"}, number))
real_among = running.among
for back_off, expected in ((False, "16"), (True, "2")):
    setup.save_prefs({"optimizeQuality": False})
    anisotropy("2")
    running.among = lambda emulators: {"armsx2"} & {emulator["id"] for emulator in emulators}
    setup.save_prefs({"optimizeQuality": True})
    setup.apply_pending()
    assert value("[EmuCore/GS]", "MaxAnisotropy") == "2" and layers._state()["switched"] == {"armsx2": ["quality"]}
    if back_off:
        setup.save_prefs({"optimizeQuality": False})
    running.among = real_among
    setup.apply_pending()
    assert value("[EmuCore/GS]", "MaxAnisotropy") == expected and not layers._state()["switched"]
    assert value("[EmuCore/GS]", "upscale_multiplier") == "1"
setup.save_prefs({"optimizeQuality": True})
# An emulator's button runs one switch now, even one turned off, and only that switch.
optimize.soc = lambda: "SM8650"
pcsx2.write_text(formats.set("ini", pcsx2.read_text(), {"section": "[EmuCore/GS]", "property": "MaxAnisotropy"}, "2"))
setup.optimize_now("armsx2", "resolution")
assert value("[EmuCore/GS]", "upscale_multiplier") == "3" and value("[EmuCore/GS]", "MaxAnisotropy") == "2"
# All runs every switch the emulator has.
pcsx2.write_text(formats.set("ini", pcsx2.read_text(), {"section": "[EmuCore/GS]", "property": "upscale_multiplier"}, "1"))
pcsx2.write_text(formats.set("ini", pcsx2.read_text(), {"section": "[SPU2/Output]", "property": "OutputLatencyMinimal"}, "false"))
setup.optimize_now("armsx2", "all")
assert (value("[EmuCore/GS]", "upscale_multiplier"), value("[EmuCore/GS]", "MaxAnisotropy"), value("[SPU2/Output]", "OutputLatencyMinimal")) == ("3", "16", "true")
# The General page's Optimize All does the same for every emulator present.
pcsx2.write_text(formats.set("ini", pcsx2.read_text(), {"section": "[EmuCore/GS]", "property": "upscale_multiplier"}, "1"))
found = setup.optimize_all()
assert "ARMSX2" in found["emulators"] and "ARMSX2" in found["changed"] and not found["failed"], found
assert value("[EmuCore/GS]", "upscale_multiplier") == "3"
assert setup.optimize_all()["changed"] == [], "a second run changes nothing"
for app_id, switch in (("osprey", "resolution"), ("scummvm", "all"), ("armsx2", "speed")):
    try:
        setup.optimize_now(app_id, switch)
        raise AssertionError((app_id, switch))
    except ValueError:
        pass
setup.save_prefs({"optimizeResolution": True})
assert optimize.switches_on() == ["resolution", "quality", "latency"]
# Per-emulator overrides from an earlier build are dropped on the next save.
pathlib.Path(os.environ["ARMADA_EMULATION_STATE_DIR"], "prefs.json").write_text('{"autoApplyConfigs": true, "optimizeResolution": true, "optimizeQuality": true, "optimizeLatency": true, "optimizeOverrides": {"armsx2": {"latency": false}}}')
assert "optimizeOverrides" not in prefs.get() and optimize.switches_on() == ["resolution", "quality", "latency"]
prefs.update({"listBy": "name"})
assert "optimizeOverrides" not in pathlib.Path(os.environ["ARMADA_EMULATION_STATE_DIR"], "prefs.json").read_text()
# The settings page offers an emulator the switches it has values for.
from armada_emulation import settings
offered = {entry["id"]: entry["optimize"] for entry in settings.emulator_catalog()["emulators"]}
assert offered["armsx2"] == ["resolution", "quality", "latency"] and offered["osprey"] == ["quality"] and offered["scummvm"] == [] and offered["mgba"] == ["resolution"], offered
print("emulation optimize switches: install, on, off, an emulator's buttons, and nothing without config setup")
PY

# A device with a second screen: <layer>-dual.json's keys replace its layer's.
DECKY_USER_HOME="$WORK/dual-home" HOME="$WORK/dual-home" ARMADA_EMULATION_STATE_DIR="$WORK/dual-state" python3 - "$WORK" <<'PY'
import json, os, pathlib, shutil, sys
from armada_emulation import formats, layers, optimize
home = pathlib.Path(os.environ["HOME"])
home.mkdir()
copy = pathlib.Path(sys.argv[1]) / "dual-layers/azahar"
shutil.copytree(layers._root("azahar"), copy)
def layer(name, sections):
    (copy / (name + ".json")).write_text(json.dumps({"qt-config.ini": sections}))
layer("base", {"[UI]": {"fullscreen": "true"}})
layer("controls/steamos-handheld", {"[Layout]": {"layout_option": "5"}})
layer("base-dual", {"[UI]": {"fullscreen": "false"}, "[Layout]": {"swap_screen": "true"}})
layer("controls/steamos-handheld-dual", {"[Layout]": {"layout_option": "1"}})
real_root, layers._root = layers._root, lambda app_id: copy if app_id == "azahar" else real_root(app_id)
tuned = "5"
config = home / ".config/azahar-emu/qt-config.ini"
def value(section, key):
    return formats.get("ini", config.read_text(), {"section": section, "property": key})
real_dual = optimize.dual_screen
for dual in (False, True):
    optimize.dual_screen = lambda: dual
    config.unlink(missing_ok=True)
    assert not layers.failures(layers.run(["azahar"]))
    found = (value("[UI]", "fullscreen"), value("[Layout]", "swap_screen"), value("[Layout]", "layout_option"))
    assert found == ("false", "true", "1") if dual else (found[0], found[2]) == ("true", tuned) and found[1] != "true", (dual, found)
# A later layer still wins over an earlier one's dual file.
layer("base-dual", {"[UI]": {"fullscreen": "false"}, "[Layout]": {"layout_option": "2"}})
assert layers.patches("azahar", ["base", "controls"], dual=True)["qt-config.ini"]["[Layout]"]["layout_option"] == "1"
# Without the device, both lists of keys: everything the layers may write.
assert set(layers.patches("azahar", ["base"])["qt-config.ini"]) == {"[UI]", "[Layout]"}
assert set(layers.patches("azahar", ["base"], dual=False)["qt-config.ini"]) == {"[UI]"}
assert layers.dual_patches("azahar", "optimize") == {}
optimize.dual_screen, layers._root = real_dual, real_root
print("emulation dual screen: <layer>-dual.json over its layer only on a device with a second screen")
PY

# Every setting of an emulator reads back from its stock and layers as one of its options;
# then again with the apps installed that have a folder of their own.
for kind in multi apps; do
DECKY_USER_HOME="$WORK/$kind-home" HOME="$WORK/$kind-home" ARMADA_EMULATION_STATE_DIR="$WORK/$kind-state" python3 - "$kind" <<'PY'
import os, pathlib, sys
from armada_emulation import defs, home, layers
os.mkdir(os.environ["HOME"])
if sys.argv[1] == "apps":
    applications = pathlib.Path(os.environ["HOME"]) / "Applications"
    applications.mkdir()
    assert defs.app_folders()
    for app in defs.app_folders():
        (applications / app["filename"]).touch()
        assert defs.folder(app["emulator"]) == app["folder"]
home.create_emulation_folder()
failed = layers.failures(layers.run([emulator["id"] for emulator in defs.emulators() if layers.covers(emulator["id"])]))
assert not failed, failed
PY
DECKY_USER_HOME="$WORK/$kind-home" HOME="$WORK/$kind-home" python3 - <<'PY'
from armada_emulation import defs, settings
text = lambda value: str(value).lower() if isinstance(value, bool) else str(value)
problems, checked = [], 0
for emulator in defs.emulators():
    if not defs.config_exists(emulator):
        continue
    values = settings.read_emulator_settings(emulator["name"])
    # The stock configs are those of each emulator's own app.
    for setting in defs.offered_settings(emulator, {emulator["id"]}):
        checked += 1
        options = [text(option.get("value")) for option in setting.get("options") or []]
        value = values.get(setting["key"])
        if value is None or (options and text(value) not in options):
            problems.append(f"{emulator['id']} {setting['label']}: {value!r}")
assert not problems, problems
print(f"emulation templates: {checked} settings match their options")
PY
done

# Settings with several keys: every option round-trips, an unmatched mix reads
# as custom, and a failed write leaves the whole file as it was.
DECKY_USER_HOME="$WORK/multi-home" HOME="$WORK/multi-home" python3 - <<'PY'
import os
from armada_emulation import defs, settings
checked = 0
for emulator in defs.emulators():
    for setting in defs.settings_of(emulator):
        if "properties" not in setting:
            continue
        path = defs.setting_file(emulator, setting)
        for option in setting["options"]:
            settings.write_emulator_setting(emulator["name"], setting["key"], option["value"])
            assert settings.read_emulator_settings(emulator["name"])[setting["key"]] == option["value"], (emulator["id"], option)
            checked += 1
        before = path.read_bytes()
        try:
            settings.write_emulator_setting(emulator["name"], setting["key"], "nope")
            raise AssertionError("wrote an unknown option")
        except ValueError:
            pass
        real_replace = os.replace
        os.replace = lambda *args: (_ for _ in ()).throw(OSError("full"))
        try:
            settings.write_emulator_setting(emulator["name"], setting["key"], setting["options"][0]["value"])
            raise AssertionError("ignored a failed write")
        except OSError:
            pass
        finally:
            os.replace = real_replace
        assert path.read_bytes() == before and not list(path.parent.glob("*.armada-*"))
assert checked == 11, checked

def find(app_id, label):
    emulator = next(e for e in defs.emulators() if e["id"] == app_id)
    setting = next(s for s in defs.settings_of(emulator) if s["label"] == label)
    return emulator["name"], setting["key"], defs.setting_file(emulator, setting), defs.config_type(emulator, setting)

name, key, path, kind = find("retroarch", "Run-Ahead")
def flags():
    keys = ("run_ahead_enabled", "run_ahead_secondary_instance", "preemptive_frames_enable")
    return [settings._value(kind, {"property": prop}, path.read_text()) for prop in keys]
settings.write_emulator_setting(name, key, "second")
assert flags() == ["true", "true", "false"], flags()
# Off ends run-ahead itself, and its null leaves the instance choice alone.
settings.write_emulator_setting(name, key, "off")
assert flags() == ["false", "true", "false"], flags()
# A def's single-key writer can still make a mix no option describes.
settings.write_setting(path, kind, {"property": "run_ahead_enabled"}, "true")
settings.write_setting(path, kind, {"property": "preemptive_frames_enable"}, "true")
assert settings.read_emulator_settings(name)[key] == settings.CUSTOM

name, key, path, kind = find("xenia-edge", "Internal Resolution")
settings.write_emulator_setting(name, key, "1x")
settings.write_setting(path, kind, {"section": "[GPU]", "property": "draw_resolution_scale_x"}, "3")
assert settings.read_emulator_settings(name)[key] == settings.CUSTOM
path.write_text("")
assert key not in settings.read_emulator_settings(name)
print(f"emulation multi-key settings: {checked} options round-trip")
PY

# Layers: a missing config starts from stock plus ours, a user's change survives,
# a return to the default included, and overwrite replaces it.
drop_ins "$WORK/layer-home"
DECKY_USER_HOME="$WORK/layer-home" HOME="$WORK/layer-home" ARMADA_EMULATION_STATE_DIR="$WORK/layer-state" python3 - <<'PY'
import json, os, pathlib
from armada_emulation import defs, formats, layers, optimize
home = pathlib.Path(os.environ["HOME"])
home.mkdir(exist_ok=True)
class Stock:
    """Every emulator's stock files, by their path under the home."""
    def __truediv__(self, relative):
        return next((path for emulator in defs.emulators()
                     if (path := defs.folder(emulator["id"]) / "stock" / relative).exists()), defs.shipped_dir() / "none" / relative)
stock = Stock()
# A 1920x1080 SM8550, which the switches' values below are for. The switches
# write only while the plugin sets up configs.
real_screen = optimize.screen
optimize.screen, optimize.soc = lambda: "1920x1080", lambda: "SM8550"
from armada_emulation import prefs
prefs.update({"autoApplyConfigs": True})
duck = home / ".local/share/duckstation/settings.ini"
def value(section, key, path=duck):
    return formats.get("ini", path.read_text(), {"section": section, "property": key})
def edit(section, key, new):
    duck.write_text(formats.set("ini", duck.read_text(), {"section": section, "property": key}, new))

# The Emulation paths wait until the Files tab has set the folder up.
from armada_emulation import home as emulation_home
(home / "Emulation").mkdir()
from armada_emulation import prefs
prefs.update({"optimizeResolution": True, "optimizeQuality": True, "optimizeLatency": True})
first = layers.run(["duckstation", "mgba"])["duckstation"]["settings.ini"]
assert first == {"created": True, "changed": True, "kept": 0}, first
assert value("[Main]", "SetupWizardIncomplete") == "false" and value("[GPU]", "ResolutionScale") == "5"
assert value("[BIOS]", "SearchDirectory") != str(home / "Emulation/bios")
assert layers._state()["pending"] == {"duckstation": ["home"], "mgba": ["home"]}, layers._state()["pending"]
assert layers.run_pending({"duckstation"}) == {} and layers.has_pending()
emulation_home.create_emulation_folder()
assert layers.run_pending({"duckstation"})["duckstation"]["settings.ini"]["changed"] and not layers.has_pending()
assert value("[BIOS]", "SearchDirectory") == str(home / "Emulation/bios")
assert value("[Main]", "EmulationSpeed") == "1"  # from stock, not a layer
assert layers.run(["duckstation"])["duckstation"]["settings.ini"] == {"created": False, "changed": False, "kept": 0}

edit("[GPU]", "ResolutionScale", "1")
edit("[Pad1]", "Cross", "SDL-0/Y")
assert layers.run(["duckstation"])["duckstation"]["settings.ini"] == {"created": False, "changed": False, "kept": 2}
assert value("[GPU]", "ResolutionScale") == "1" and value("[Pad1]", "Cross") == "SDL-0/Y"
# A new value replaces the old one only where that is still Armada's.
real = layers.patches
def newer(app_id, chosen, *switched):
    found = real(app_id, chosen, *switched)
    found["settings.ini"]["[GPU]"].update(ResolutionScale="6", PGXPEnable="false")
    return found
layers.patches = newer
layers.run(["duckstation"])
assert value("[GPU]", "ResolutionScale") == "1" and value("[GPU]", "PGXPEnable") == "false"
layers.patches = real
# Asked for: the user's buttons are replaced, and the old file kept.
layers.run(["duckstation"], layers=("controls",), overwrite=True)
assert value("[Pad1]", "Cross") == "SDL-0/A" and value("[GPU]", "ResolutionScale") == "1"
assert value("[Pad1]", "Cross", duck.with_name("settings.ini.bak")) == "SDL-0/Y"

# A config that was there first: untouched defaults become ours, the rest stays.
dolphin = home / ".var/app/org.DolphinEmu.dolphin-emu/config/dolphin-emu"
dolphin.mkdir(parents=True)
(dolphin / "GFX.ini").write_text("[Settings]\nInternalResolution = 2\n")
(dolphin / "Dolphin.ini").write_text("[Core]\nGFXBackend = OGL\n[General]\nMine = 1\n")
done = layers.run(["dolphin"])["dolphin"]
assert done["GFX.ini"]["kept"] == 1 and done["GCPadNew.ini"]["created"], done
assert "InternalResolution = 2" in (dolphin / "GFX.ini").read_text() and "ShaderCompilationMode = 2" in (dolphin / "GFX.ini").read_text()
main = (dolphin / "Dolphin.ini").read_text()
assert "GFXBackend = OGL" in main and "Mine = 1" in main and "PermissionAsked = True" in main
assert "Button E" in (dolphin / "GCPadNew.ini").read_text()

# Whole files: written when missing, updated while ours, left once edited.
done = layers.run(["retroarch"])["retroarch"]
pad = next(name for name in done if name.endswith("Steam Virtual Gamepad.cfg"))
assert done[pad]["created"] and done["retroarch.cfg"]["created"], done
(home / pad).write_text("# mine\n")
assert layers.run(["retroarch"])["retroarch"][pad]["kept"] == 1 and (home / pad).read_text() == "# mine\n"
layers.run(["retroarch"], layers=("controls",), overwrite=True)
assert (home / pad).read_text() != "# mine\n" and (home / (pad + ".bak")).read_text() == "# mine\n"

# RetroArch's per-core overrides and shader presets, from the profiles.
import shutil
from armada_emulation import cores as core_layer
ra_cores = home / ".var/app/org.libretro.RetroArch/config/retroarch/config"
table = core_layer.table("retroarch")
listed = json.loads((defs.data_dir() / "retroarch-core-config.json").read_text())["cores"]
assert set(table["cores"]) == {core["name"] for core in listed.values()}
# Core options: by core or content folder, each with a stock copy that has its keys.
stock_options = defs.folder("retroarch") / "stock/.var/app/org.libretro.RetroArch/config/retroarch/config"
for name, sections in table["options"].items():
    assert name.startswith("config/") and name.endswith(".opt") and name.split("/")[1] in table["cores"] and list(sections) == [""], name
    keys = sections[""]
    stock_text = (stock_options.parent / name).read_text()
    assert keys and all(f"\n{key} = " in "\n" + stock_text or key == "neocd_bios" for key in keys), name
def entries(choices):
    for choice in choices.values():
        yield choice
        yield from entries(choice.get("folders") or {})
from armada_emulation import optimize as core_optimize
# A core names its profile on every screen class; a folder too, or has none.
assert all("profile" in choice for choice in table["cores"].values())
for choice in entries(table["cores"]):
    assert set(choice) <= {"profile", "shader", "folders", "keys"} and (choice.get("profile") or choice.get("shader")), choice
    assert "profile" not in choice or set(choice["profile"]) == set(core_optimize.SCREENS), choice
    assert set((choice.get("profile") or {}).values()) <= set(table["profiles"]), choice
    shader = choice.get("shader")
    assert not isinstance(shader, dict) or set(shader) == set(core_optimize.SCREENS), choice
    assert set(shader.values() if isinstance(shader, dict) else [shader]) <= {*table["shaders"], None}, choice
assert {profile.get("shader") for profile in table["profiles"].values()} <= {*table["shaders"], None}
layers.run(["retroarch"], overwrite=True)
assert (ra_cores / "mGBA/mGBA.cfg").read_text() == 'video_scale_integer = "false"\nvideo_shader_enable = "true"\n'
assert (ra_cores / "Snes9x/Snes9x.slangp").read_text() == ('#reference "../../shaders/shaders_slang/pixel-art-scaling/sharp-shimmerless-2-gamma-modern-hq.slangp"\n'
                                                     'GAMMA_MODE = "1.000000"\nGAMMA_OUT = "2.000000"\n')
# A shader without a reference is a whole preset.
real_table, core_layer.table = core_layer.table, lambda app_id: {
    "profiles": {}, "shaders": {"chain": {"shaders": "2", "shader0": "a.slang"}}, "cores": {"mGBA": {"shader": "chain"}}}
assert core_layer.presets("retroarch") == {"config/mGBA/mGBA.slangp": 'shaders = "2"\nshader0 = "a.slang"\n'}
core_layer.table = real_table
# A core's own keys go over its profile's; a folder turns its shader on when the core has none.
assert 'video_driver = "glcore"\n' in (ra_cores / "Mupen64Plus-Next/Mupen64Plus-Next.cfg").read_text()
assert "video_shader_enable" not in (ra_cores / "Gearsystem/Gearsystem.cfg").read_text()
assert 'video_shader_enable = "true"\n' in (ra_cores / "Gearsystem/mastersystem.cfg").read_text()
assert (ra_cores / "Gearsystem/gamegear.cfg").read_text() == 'aspect_ratio_index = "21"\nvideo_scale_integer = "true"\nvideo_scale_integer_scaling = "0"\nvideo_shader_enable = "true"\n'
assert 'ia_saturation = "0.900000"\n' in (ra_cores / "Gearsystem/gamegear.slangp").read_text()
assert 'video_shader_enable = "true"\n' in (ra_cores / "Gambatte/Gambatte.cfg").read_text()
assert (ra_cores / "Gambatte/gbc.slangp").is_file() and not (ra_cores / "Gambatte/gbc.cfg").exists()
assert not (ra_cores / "Handy/Handy.slangp").exists() and not (ra_cores / "hakuX-lr/hakuX-lr.slangp").exists()
assert not (ra_cores / "Beetle NeoPop/Beetle NeoPop.slangp").exists()
assert "video_shader_enable" not in (ra_cores / "hakuX-lr/hakuX-lr.cfg").read_text()
# The user's own overrides stay; a reset of these starts them over, one of RetroArch does not.
(ra_cores / "mGBA/mGBA.cfg").write_text('video_scale_integer = "true"\nvideo_smooth = "true"\n')
(ra_cores / "mGBA/mGBA.slangp").write_text("mine\n")
mine = (ra_cores / "mGBA/mGBA.cfg").read_bytes()
layers.run(["retroarch"])
layers.run(["retroarch"], reset=True)
layers.drop_pending()
assert (ra_cores / "mGBA/mGBA.cfg").read_bytes() == mine and (ra_cores / "mGBA/mGBA.slangp").read_text() == "mine\n"
assert 'snes9x_overscan = "auto"\n' in (ra_cores / "Snes9x/Snes9x.opt").read_text(), "a reset dropped the core options"
# A switch's keys in a core's options come with the cores layer, so starting that file over keeps them.
def core_keys(switches):
    return layers.patches("retroarch", [layers.CORES], {"switches": switches, "screen": "1920x1080", "soc": "SM8550"})
assert core_keys(["latency"])["config/PPSSPP/PPSSPP.opt"][""]["ppsspp_inflight_frames"] == "No buffer"
assert "ppsspp_inflight_frames" not in core_keys([])["config/PPSSPP/PPSSPP.opt"][""] and "retroarch.cfg" not in core_keys(["latency"])
layers.run(["retroarch"], layers=(layers.CORES,), overwrite=True)
assert (ra_cores / "mGBA/mGBA.cfg").read_text() == 'video_scale_integer = "false"\nvideo_shader_enable = "true"\n'
assert (ra_cores / "mGBA/mGBA.cfg.bak").read_bytes() == mine and (ra_cores / "mGBA/mGBA.slangp.bak").read_text() == "mine\n"
backed_up = layers.files(defs.find_emulator("RetroArch"))
assert {".var/app/org.libretro.RetroArch/config/retroarch/config/mGBA/" + name for name in ("mGBA.cfg", "mGBA.slangp")} <= backed_up
# The largest built-in screen's class picks the profiles; a docked display does not.
real_drm, core_layer.DRM = core_layer.DRM, home / "drm"
stubbed_screen, core_optimize.screen = core_optimize.screen, real_screen
def screens(**modes):
    shutil.rmtree(core_layer.DRM, ignore_errors=True)
    for name, mode in modes.items():
        (core_layer.DRM / ("card1-" + name.replace("_", "-"))).mkdir(parents=True)
        (core_layer.DRM / ("card1-" + name.replace("_", "-")) / "modes").write_text(mode)
    return core_layer.patches("retroarch")["config/Handy/Handy.cfg"][""]["video_scale_integer"], core_optimize.screen()
assert screens() == ("true", None)
assert screens(DSI_1="1080x1920\n", DSI_2="1024x768\n") == ("true", "1920x1080")
assert screens(DSI_1="960x1280\n640x480\n", DP_1="3840x2160\n", Writeback_1="") == ("false", "1280x960")
# A shader can be per screen class too.
assert "config/Beetle NeoPop/Beetle NeoPop.slangp" in core_layer.presets("retroarch")
assert screens(eDP_1="", DP_1="1280x960\n") == ("true", None)
assert screens(DSI_1="2560x1440\n") == ("true", "2560x1440")
core_layer.DRM, core_optimize.screen = real_drm, stubbed_screen

# Nothing Armada wrote reads back as a change of the user's.
for emulator in defs.emulators():
    layers.run([emulator["id"]], overwrite=True)
    for name, result in layers.run([emulator["id"]]).get(emulator["id"], {}).items():
        assert result == {"created": False, "changed": False, "kept": 0}, (emulator["id"], name, result)

# Every emulator's layers apply over its stock config.
for emulator in defs.emulators():
    for name, result in layers.run([emulator["id"]], overwrite=True).get(emulator["id"], {}).items():
        assert "error" not in result, (emulator["id"], name, result)
leftovers = [str(path) for path in home.rglob("*.armada-*")] + [str(p) for p in home.rglob("*") if p.is_file() and b"{emulation}" in p.read_bytes()
                                                                and defs.user_dir() not in p.parents]
assert not leftovers, leftovers
# Without the Emulation home a reset goes back to the stock paths, and waits for
# it only if asked to.
layers._save({"owned": {}, "pending": {}})
(home / "Emulation").rename(home / "Parked")
layers.run(["mame", "rpcs3"], reset=True, defer=False)
assert not (home / ".config/rpcs3/vfs.yml").exists() and (home / ".config/rpcs3/vfs.yml.bak").is_file()
assert "infoBoxEnabledWelcome=false" in (home / ".config/rpcs3/GuiConfigs/CurrentSettings.ini").read_text()
assert str(home) not in (home / ".mame/ui.ini").read_text() and (home / ".mame/ui.ini").read_bytes() == (stock / ".mame/ui.ini").read_bytes()
assert not layers.has_pending()
layers.run(["mame"], reset=True)
assert layers._state()["pending"] == {"mame": ["home"]}
layers.drop_pending()
(home / "Parked").rename(home / "Emulation")
# An open emulator's config waits until it closes; being asked to replace it fails.
from armada_emulation import prefs, running, setup
proc = home / "proc"
def process(pid, *, ref=None, appimage=None):
    folder = proc / str(pid)
    (folder / "root").mkdir(parents=True)
    (folder / "exe").symlink_to(appimage if pid == 12 else "/usr/bin/x")
    (folder / "environ").write_bytes(b"A=1\0" + (b"APPIMAGE=" + appimage.encode() + b"\0" if appimage else b""))
    if ref:
        (folder / "root/.flatpak-info").write_text("[Application]\nname=" + ref + "\n[Instance]\nname=x\n")
    return folder
process("self", appimage="/home/x/Cemu.AppImage")
process(10)
process(11, ref="org.DolphinEmu.dolphin-emu")
process(15, ref="com.richwhitehouse.BigPEmu")
process(12, appimage="/home/x/Applications/Vita3K.AppImage")
pad = process(13, appimage="/home/x/Azahar-Enhanced.AppImage")
running.PROC = proc
assert running.among(defs.emulators()) == {"bigpemu", "dolphin", "vita3k", "azahar"}, running.among(defs.emulators())
azahar = home / ".config/azahar-emu/qt-config.ini"
azahar.unlink()
azahar.with_name(azahar.name + ".bak").unlink(missing_ok=True)
layers._save({**layers._state(), "owned": {}})
assert layers.run(["azahar"], layers=("base",)) == {} and not azahar.exists()
assert layers.run(["azahar"], layers=("controls",)) == {} and layers._state()["pending"] == {"azahar": ["base", "controls"]}
try:
    layers.run(["azahar"], overwrite=True)
    raise AssertionError("replaced an open emulator's config")
except RuntimeError as error:
    assert "Azahar" in str(error), error
assert layers.run_pending({"azahar"}) == {} and not azahar.exists() and layers.has_pending()

# The install hook runs only with the preference on.
(proc / "13/environ").write_bytes(b"")
setup.save_prefs({"autoApplyConfigs": False})
setup.apply_pending()
assert layers._state()["pending"] == {} and not azahar.exists()
calls = []
from armada_emulation import esde
real_esde, real_run = esde.run, layers.run
esde.run = lambda **kwargs: calls.append(("esde", kwargs.get("force", True))) or {}
layers.run = lambda *args, **kwargs: calls.append(("layers", *args, *kwargs.get("layers", ()))) or real_run(*args, **kwargs)
for app_id in ("azahar", "es-de"):
    setup.after_install({"id": app_id})
# Another app coming or going rechecks ES-DE's defaults, only if what is installed changed.
# Without the preference the Emulation home's paths still come: the home is its own opt-in.
assert calls == [("esde", False), ("layers", ["azahar"], "home"), ("esde", True)], calls
azahar.unlink()
del calls[:]
setup.after_uninstall({"id": "azahar"})
assert calls == [("esde", False)], calls
prefs.update({"autoApplyConfigs": True})
del calls[:]
for app_id in ("azahar", "es-de"):
    setup.after_install({"id": app_id})
assert calls == [("esde", False), ("layers", ["azahar"]), ("esde", True)] and azahar.is_file(), calls
# Deferred by the hook, then written once the emulator has closed.
process(14, appimage="/home/x/Azahar.AppImage")
azahar.unlink()
from armada_apps import catalog
catalog.installed_map = lambda current=None: {"azahar": {"installed": True}}
setup.after_install({"id": "azahar"})
setup.apply_pending()
assert not azahar.exists()
(proc / "14/environ").write_bytes(b"")
setup.apply_pending()
assert azahar.is_file() and layers._state()["pending"] == {}
# Uninstalled while it waited; pending from before setup and tuning became base.
layers._save({**layers._state(), "pending": {"azahar": ["setup", "tuning"]}})
assert layers._state()["pending"] == {"azahar": ["base"]}
catalog.installed_map = lambda current=None: {"azahar": {"installed": False}}
azahar.unlink()
setup.apply_pending()
assert not azahar.exists() and not layers.has_pending()
# Azahar RF is an app of Azahar with a folder of its own: while its file is there,
# its settings, layers and stock are Azahar's; the home layer, config and data stay.
import shutil
from armada_emulation import layout, stock as stock_files, useros, worker
[fork] = [app for app in defs.app_folders() if app["id"] == "azahar-rf"]
assert fork["emulator"] == "azahar" and defs.get("azahar-rf") is None and defs.emulator_of("azahar-rf") == "azahar"
properties = lambda: {setting["property"]: [option["value"] for option in setting["options"]] for setting in defs.settings_of(defs.get("azahar"))}
rf_file = home / "Applications/Azahar-RF.AppImage"
rf_file.parent.mkdir(exist_ok=True)
before = defs.emulators()
assert defs.emulators() is before and defs.folder("azahar") == defs.own_folder("azahar") and "latency_mode" not in properties()
plain = {"home": layers.patches("azahar", ["home"]), "entries": layout.entries(defs.get("azahar")), "stock": stock_files.text(defs.get("azahar"), "qt-config.ini")}
rf_file.touch()
assert defs.folder("azahar") == fork["folder"] != defs.own_folder("azahar") and len(defs.emulators()) == len(before) and defs.emulators() is defs.emulators()
assert "latency_mode" in properties() and "1.25" in properties()["resolution_factor"]
assert layers.patches("azahar", ["home"]) == plain["home"] and layout.entries(defs.get("azahar")) == plain["entries"] and layers.has("azahar", "home")
assert "latency_mode" in stock_files.text(defs.get("azahar"), "qt-config.ini") and "latency_mode" not in plain["stock"]
rf_file.unlink()
assert defs.folder("azahar") == defs.own_folder("azahar") and "latency_mode" not in properties()
# Its values come with it, whichever app is installed last, and go with it; the user's stay.
tuned = {defs.own_folder("azahar"): "400", fork["folder"]: "300"}
real_read, real_call = layers._read, useros.call
def read(app_id, name):
    found = real_read(app_id, name)
    if app_id == "azahar" and name == "base":
        found["qt-config.ini"]["[Renderer]"]["turbo_limit"] = tuned[defs.folder(app_id)]
    return found
layers._read = read
useros.call = lambda op, kwargs=None, *args, **more: worker.run(op, kwargs or {}) if op == "apply_layers" else real_call(op, kwargs, *args, **more)
place = {"section": "[Renderer]", "property": "turbo_limit"}
turbo = lambda: formats.get("ini", azahar.read_text(), place)
layers._save({"owned": {}, "pending": {}})
setup.after_install({"id": "azahar"})
assert turbo() == "400"
rf_file.touch()
for app_id in ("azahar-rf", "azahar"):
    setup.after_install({"id": app_id})
    assert turbo() == "300" and list(layers._state()["owned"]) == ["azahar"], app_id
rf_file.unlink()
setup.after_install({"id": "azahar"})
assert turbo() == "400"
azahar.write_text(formats.set("ini", azahar.read_text(), place, "250", True))
rf_file.touch()
setup.after_install({"id": "azahar-rf"})
assert turbo() == "250"
setup.reset_config("azahar-rf")
assert turbo() == "300"
rf_file.unlink()
layers._read, useros.call = real_read, real_call
layers._save({"owned": {}, "pending": {}})
azahar.unlink()
azahar.with_name(azahar.name + ".bak").unlink(missing_ok=True)
# What an app folder may hold.
def app_folder(files):
    folder = home / "app-folder/azahar-rf"
    shutil.rmtree(folder.parent, ignore_errors=True)
    shutil.copytree(fork["folder"], folder)
    for name, text in files.items():
        (folder / name).write_text(text)
    try:
        defs._load_app(folder, before, defs.common_values())
    except validate.Problem as error:
        return str(error)
from armada_emulation import validate
assert app_folder({}) is None
for files, wanted in (({"app.json": '{"emulator": "nothing"}'}, "app.json names 'nothing', not an emulator"),
                      ({"app.json": '{"emulator": "dolphin"}'}, "dolphin has no other app 'azahar-rf'"),
                      ({"app.json": '{"emulator": "azahar", "name": "x"}'}, "app.json must give its emulator and nothing else"),
                      ({"emulator.json": "{}"}, "app.json and emulator.json cannot be in one folder"),
                      ({"layers/home.json": "{}"}, "layers/home.json belongs in azahar"),
                      ({"settings.json": "{}"}, "settings.json must be an array")):
    assert app_folder(files) == wanted, (files, app_folder(files))
shutil.rmtree(home / "app-folder")
# Setting the folder up applies what waited for it; no other layer has its paths.
from armada_emulation import actions
catalog.installed_map = lambda current=None: {"azahar": {"installed": True}}
shutil.rmtree(home / "Emulation")
setup.after_install({"id": "azahar"})
assert "Emulation/roms" not in azahar.read_text()
job = actions.Job({**actions._normalize({"action": "createFolder"}), "backupDir": ""})
actions._execute(job)
assert job.status == "ok" and str(home / "Emulation/roms/n3ds") in azahar.read_text(), job.error
for emulator in defs.emulators():
    others = [layer for layer in layers.LAYERS if layer != "home"]
    found = json.dumps(layers.patches(emulator["id"], others)) + "".join(path.read_text() for path in layers.whole_files(emulator["id"], others).values())
    assert "{emulation}" not in found and "~/Emulation" not in found, emulator["id"]
# Asked for with the preference off: default paths become the Emulation home's,
# the user's stay, an open emulator follows later, and unused ones are not created.
setup.save_prefs({"autoApplyConfigs": False})
shutil.rmtree(home / "Emulation")
for used in (duck, azahar):
    used.unlink()
layers._save({"owned": {}, "pending": {}})
layers.run(["duckstation", "azahar"])
layers.drop_pending()
edit("[MemoryCards]", "Directory", "/cards")
assert "data" not in layers.run(["duckstation"], layers=("home",), defer=False)["duckstation"]
emulation_home.create_emulation_folder()
(proc / "14/environ").write_bytes(b"APPIMAGE=/home/x/Azahar.AppImage\0")

used = layers.run(["duckstation", "azahar"], layers=("home",))
assert used["duckstation"]["settings.ini"]["changed"] and "azahar" not in used and not layers.failures(used), used
assert value("[BIOS]", "SearchDirectory") == str(home / "Emulation/bios") and value("[MemoryCards]", "Directory") == "/cards"
(proc / "14/environ").write_bytes(b"")
setup.apply_pending()
assert str(home / "Emulation/roms/n3ds") in azahar.read_text()
setup.save_prefs({"autoApplyConfigs": True})
from armada_emulation import migrate
# Not moving keeps the data folders of what has data, and only those, until moved.
def home_paths(app_id, name):
    emulator = next(item for item in defs.emulators() if item["id"] == app_id)
    text, kind = defs.user_path(layers._relative(emulator, defs.emulator_variant(emulator)[0], name)).read_text(), defs.config_type(emulator)
    return {key: layers._same(formats.get(kind, text, {"section": section, "property": key}), layers._fill(wanted))
            for section, keys in layers.patches(app_id, ["home"])[name].items() for key, wanted in keys.items()}
for stale in (home / ".var", home / ".config", home / ".local"):
    shutil.rmtree(stale, ignore_errors=True)
layers._save({"owned": {}, "pending": {}})
own = {"duckstation": ".local/share/duckstation/memcards/a.mcd", "retroarch": ".var/app/org.libretro.RetroArch/config/retroarch/saves/a.srm",
       "armsx2": ".config/ARMSX2/memcards/Mcd001.ps2", "cemu": ".local/share/Cemu/mlc01/usr/save/a", "rpcs3": ".config/rpcs3/dev_hdd0/home/a",
       "xemu": ".local/share/xemu/xemu/eeprom.bin", "xenia-edge": ".local/share/Xenia/content/E1/a"}
assert migrate.pending() == [], migrate.pending()
for path in own.values():
    (home / path).parent.mkdir(parents=True, exist_ok=True)
    (home / path).write_text("save")
every = [emulator["id"] for emulator in defs.emulators() if layers.covers(emulator["id"])]
actions.run({"action": "createFolder"})
layers.set_kept(own, True)
assert set(layers._state()["kept"]) == set(own), layers._state()["kept"]
for again in range(2):  # created, then updated
    assert not layers.failures(layers.run(every))
    assert home_paths("duckstation", "settings.ini") == {"SaveStates": False, "RecursivePaths": True, "SearchDirectory": True, "Directory": False}
    assert home_paths("retroarch", "retroarch.cfg") == {"rgui_browser_directory": True, "savefile_directory": False, "savestate_directory": False, "system_directory": True}
    assert home_paths("armsx2", "PCSX2.ini") == {"Bios": True, "Savestates": False, "MemoryCards": False, "RecursivePaths": True}
    assert home_paths("cemu", "settings.xml") == {"mlc_path": False, "GamePaths.Entry": True}
    assert home_paths("xenia-edge", "xenia-edge.config.toml") == {"content_root": False}
    assert home_paths("xemu", "xemu.toml")["bootrom_path"] and not home_paths("xemu", "xemu.toml")["eeprom_path"]
    assert not (home / ".config/rpcs3/vfs.yml").exists()
    assert all(home_paths("ymir", "Ymir.toml").values()) and all(home_paths("flycast", "emu.cfg").values())
assert (home / own["armsx2"]).read_text() == "save"
layers.run(["duckstation"], reset=True)
assert not home_paths("duckstation", "settings.ini")["Directory"]
# One already in the Emulation home stays there, a reset included.
edit("[MemoryCards]", "Directory", str(home / "Emulation/data/duckstation/memcards"))
layers.run(["duckstation"], reset=True)
assert home_paths("duckstation", "settings.ini") == {"SaveStates": False, "RecursivePaths": True, "SearchDirectory": True, "Directory": True}
# Moving the folder asks nothing, so changes nothing; moving the data lifts it.
actions.run({"action": "createFolder"})
assert set(layers._state()["kept"]) == set(own)
actions.run({"action": "migrateData", "emulators": sorted(own)})
assert layers._state()["kept"] == {} and migrate.pending() == [], (layers._state()["kept"], migrate.pending())
layers.run([emulator["id"] for emulator in defs.emulators() if defs.config_exists(emulator)], layers=("home",))
for app_id, name in (("duckstation", "settings.ini"), ("retroarch", "retroarch.cfg"), ("armsx2", "PCSX2.ini"), ("cemu", "settings.xml"),
                     ("xenia-edge", "xenia-edge.config.toml"), ("xemu", "xemu.toml")):
    assert all(home_paths(app_id, name).values()), (app_id, home_paths(app_id, name))
assert (home / ".config/rpcs3/vfs.yml").is_file()
assert layers._state()["kept"] == {}
(home / "Emulation/data/pcsx2/memcards/Mcd001.ps2").unlink()
# Every home path goes back to stock, and comes back when asked again.
for stale in (home / ".var", home / ".config", home / ".local", home / ".mame", home / ".bigpemu_userdata"):
    shutil.rmtree(stale, ignore_errors=True)
running.PROC = home / "no-proc"
running.PROC.mkdir()
layers._save({"owned": {}, "pending": {}})
ids = [emulator["id"] for emulator in defs.emulators()]
managed = [app_id for app_id in ids if layers.has(app_id, "home")]
layers.run(ids, layers=("home",))
assert layers.home_in_use() == managed, (layers.home_in_use(), managed)
done = layers.leave_home(layers.home_in_use(), False)
assert done["changed"] == managed and not done["failed"], done
assert layers.home_in_use() == [], layers.home_in_use()
for emulator in defs.emulators():
    for name, sections in layers.patches(emulator["id"], ["home"]).items():
        kind, now = defs.config_type(emulator), defs.user_path(layers._relative(emulator, defs.emulator_variant(emulator)[0], name)).read_text()
        for section, keys in sections.items():
            for key in keys:
                place = {"section": section, "property": key}
                default = formats.get(kind, layers._stock(emulator, name) or "", place) if layers._stock(emulator, name) else None
                default = default.replace("/var/home/armada", str(home)) if isinstance(default, str) else default
                assert formats.get(kind, now, place) == default, (emulator["id"], section, key, formats.get(kind, now, place), default)
assert not (home / ".config/rpcs3/vfs.yml").exists()
# ARMSX2's memory cards are folders, made once where its config puts them.
pcsx2 = home / ".config/ARMSX2/inis/PCSX2.ini"
stock_cards, home_cards = home / ".config/ARMSX2/memcards", home / "Emulation/data/pcsx2/memcards"
block = "Mcd001.ps2/_pcsx2_superblock"
for cards in (stock_cards, home_cards):
    assert sorted(path.name for path in cards.iterdir()) == ["Mcd001.ps2", "Mcd002.ps2"] and (cards / block).read_bytes() == b"", cards
assert pcsx2.stat().st_uid == (home_cards / block).stat().st_uid
(home_cards / block).write_text("formatted")
shutil.rmtree(home_cards / "Mcd002.ps2")
(home_cards / "Mcd002.ps2").write_text("file card")
layers.run(ids, layers=("home",))
layers.run(["armsx2"], overwrite=True)
assert (home_cards / block).read_text() == "formatted" and (home_cards / "Mcd002.ps2").read_text() == "file card"
for path in (home_cards / "Mcd001.ps2", stock_cards / "Mcd001.ps2"):
    shutil.rmtree(path)
text = pcsx2.read_text()
pcsx2.write_text(text.replace("Slot1_Filename = Mcd001.ps2", "Slot1_Filename = mine.ps2"))
layers.run(["armsx2"], layers=("base",))
assert (home_cards / "mine.ps2").is_dir() and not (home_cards / "Mcd001.ps2").exists()
shutil.rmtree(home_cards / "mine.ps2")
for name in ("Slot1_Filename = ../out.ps2", "Slot1_Filename = ", "Slot1_Enable = false"):
    pcsx2.write_text(text.replace("Slot1_Filename = Mcd001.ps2" if "Filename" in name else "Slot1_Enable = true", name))
    layers.run(["armsx2"], layers=("base",))
    assert [path.name for path in home_cards.iterdir()] == ["Mcd002.ps2"] and not (home_cards.parent / "out.ps2").exists(), name
pcsx2.write_text(text.replace(str(home_cards), str(home / "unplugged/cards")))
assert not layers.failures(layers.run(["armsx2"], layers=("base",))) and not (home / "unplugged").exists()
pcsx2.write_text(text)
(home_cards / "Mcd002.ps2").unlink()
layers.run(["armsx2"], layers=("base",))
assert (home_cards / block).is_file()
shutil.rmtree(stock_cards)
layers.run(ids, layers=("home",))
assert layers.home_in_use() == managed
# The user's own path and list stay, the older spelling of ours does not.
edit("[MemoryCards]", "Directory", "/cards")
dolphin_ini = dolphin / "Dolphin.ini"
dolphin_ini.write_text(dolphin_ini.read_text().replace("ISOPaths = 2", "ISOPaths = 3\nISOPath2 = /mine"))
azahar.write_text(azahar.read_text().replace(str(home / "Emulation/roms/n3ds"), "/elsewhere"))
done = layers.leave_home(layers.home_in_use(), False)
assert value("[MemoryCards]", "Directory") == "/cards" and value("[BIOS]", "SearchDirectory") is None
assert "ISOPaths = 3" in dolphin_ini.read_text() and str(home / "Emulation/roms/gc") in dolphin_ini.read_text()
assert "/elsewhere" in azahar.read_text() and "NANDRootPath" not in dolphin_ini.read_text(), done
assert layers._ours("/home/armada/Emulation/bios", "/var/home/armada/Emulation/bios")
# An open emulator is asked to close first, before anything is written.
layers.run(ids, layers=("home",))
running.PROC = proc
process(16, appimage="/home/x/DuckStation.AppImage")
before = {path: path.read_bytes() for path in home.rglob("*") if path.is_file()}
try:
    layers.leave_home(layers.home_in_use(), False)
    raise AssertionError("restored an open emulator's paths")
except RuntimeError as error:
    assert "DuckStation" in str(error), error
assert before == {path: path.read_bytes() for path in home.rglob("*") if path.is_file()}
# Settings are not written while their emulator is open.
from armada_emulation import settings
def pick(app_id, label):
    emulator = next(item for item in defs.emulators() if item["id"] == app_id)
    setting = next(item for item in defs.settings_of(emulator) if item["label"] == label)
    return emulator["name"], setting["key"], setting
name, key, setting = pick("duckstation", "Internal Resolution")
before = duck.read_bytes()
try:
    setup.write_setting(name, key, setting["options"][0]["value"])
    raise AssertionError("wrote an open emulator's config")
except RuntimeError as error:
    assert "Close first: DuckStation" in str(error) and duck.read_bytes() == before, error
# One installed but never started reads as stock, and its first change creates
# the config: from stock alone, or with the layers where the plugin manages them.
shutil.rmtree(proc / "16")
shutil.rmtree(duck.parent)
real_map = catalog.installed_map
catalog.installed_map = lambda current=None: {"duckstation": {"installed": True}}
layers._save({"owned": {}, "pending": {}})
entry = next(item for item in settings.emulator_catalog()["emulators"] if item["id"] == "duckstation")
assert entry["installed"] and not entry["configFound"]
stock_text = (stock / ".local/share/duckstation/settings.ini").read_text()
place = {"section": setting["section"], "property": setting["property"]}
assert settings.text_value(setup.read_all_settings()["DuckStation"][key]) == formats.get("ini", stock_text, place)
assert not duck.exists() and entry["settings"]
for managed_configs in (False, True):
    setup.save_prefs({"autoApplyConfigs": managed_configs})
    setup.write_setting(name, key, "2")
    assert value("[GPU]", "ResolutionScale") == "2" and value("[Main]", "EmulationSpeed") == "1"
    assert (value("[Main]", "SetupWizardIncomplete") == "false") is managed_configs
    assert setup.read_all_settings()["DuckStation"][key] == "2"
    if managed_configs:
        assert layers.run(["duckstation"])["duckstation"]["settings.ini"]["kept"] == 1 and value("[GPU]", "ResolutionScale") == "2"
    shutil.rmtree(duck.parent)
catalog.installed_map = lambda current=None: {}
assert "DuckStation" not in setup.read_all_settings()
catalog.installed_map = real_map
# The home layer sets a path for every entry a setting moves, and none for a linked one.
import re
from armada_emulation import layout
def home_text(emulator):
    text = json.dumps(layers.patches(emulator["id"], ["home"])) + "".join(p.read_text() for p in layers.whole_files(emulator["id"], ["home"]).values())
    return text.replace("{emulation}", "Emulation").replace("~/Emulation", "Emulation")
folders = {layout.folder(e) for e in defs.emulators()}
for emulator in defs.emulators():
    text = home_text(emulator)
    for entry in emulator["home"]["folders"]:
        # Set itself, or through a folder above it (MAME's homepath).
        parts = [] if entry["path"] == "." else entry["path"].split("/")
        wheres = ["/".join(["Emulation/data", layout.folder(emulator), *parts[:depth]]) for depth in range(len(parts), -1, -1)]
        set_somewhere = any(re.search(re.escape(where) + r"(?!/?[\w.-])", text) for where in wheres)
        assert set_somewhere == (entry["by"] == "setting"), (emulator["id"], entry)
    for used in re.findall(r"Emulation/data/([^/\"\s;]+)", text):
        assert used == layout.folder(emulator), (emulator["id"], used)
    assert "Emulation/saves" not in text and "Emulation/storage" not in text, emulator["id"]
# The earlier layout's folders go where the defs put them.
ids = {emulator["id"] for emulator in migrate.emulators()}
for old, app_id, where in migrate.OLD:
    emulator = next(item for item in migrate.emulators() if item["id"] == app_id)
    paths = {entry["path"] for entry in emulator["home"]["folders"]}
    # The entry itself, a folder in it, or one holding entries (PPSSPP's PSP); MAME's extras have none.
    near = any(where == path or where.startswith(path + "/") or path.startswith(where + "/") for path in paths)
    assert where == "." or near or app_id == "mame", (old, where)
assert {link.split("/")[0] for link, _ in migrate.OLD_LINKS} <= set(migrate.OLD_ROOTS) and {app_id for _, app_id in migrate.OLD_LINKS} <= ids
# A file that could not be written fails the install's setup.
layers.run = lambda emulators: {"azahar": {"qt-config.ini": {"error": "disk full"}}}
try:
    setup.after_install({"id": "azahar"})
    raise AssertionError("a failed config passed")
except RuntimeError as error:
    assert "disk full" in str(error)
esde.run, layers.run = real_esde, real_run
print("emulation layers: seed, keep, update, overwrite, open emulators and install hook OK")
PY

# SIGTERM ends the plugin even while its loop spins the way Decky's socket
# reader does at EOF, after running the cleanup, with a thread call in flight.
python3 - "$WORK" <<'PY'
import pathlib, signal, subprocess, sys, time
marker = pathlib.Path(sys.argv[1]) / "cleaned"
script = f"""
import asyncio, pathlib, time
from armada_apps import proc
async def main():
    proc.exit_on_sigterm(lambda: pathlib.Path({str(marker)!r}).write_text("yes"))
    asyncio.get_running_loop().run_in_executor(None, time.sleep, 30)
    print("ready", flush=True)
    while True:
        pass
asyncio.run(main())
"""
child = subprocess.Popen([sys.executable, "-c", script], stdout=subprocess.PIPE, text=True)
assert child.stdout.readline().strip() == "ready"
started = time.monotonic()
child.send_signal(signal.SIGTERM)
code = child.wait(timeout=10)
elapsed = time.monotonic() - started
assert code == 0 and elapsed < 2 and marker.read_text() == "yes", (code, elapsed)
print(f"emulation: SIGTERM exits a spinning plugin in {elapsed:.1f}s")
PY

# Drop-ins: emulator folders and catalog files in ~/.local/share/armada/emulation
# add to what ships or replace it; without them nothing of theirs shows.
DECKY_USER_HOME="$WORK/drop-home" HOME="$WORK/drop-home" ARMADA_EMULATION_STATE_DIR="$WORK/drop-state" python3 - <<'PY'
import contextlib, io, json, os, pathlib, shutil, subprocess, threading
home = pathlib.Path(os.environ["HOME"])
home.mkdir()
import armada_emulation
from armada_apps import catalog
from armada_emulation import defs, detected, esde_files, layers, optimize, settings

# What a user changes is seen within defs.CACHE_SECONDS; reload skips the wait.
def listed():
    defs.reload()
    detected._cache["at"] = None
    return {app["id"]: app for app in catalog.catalog_payload()["apps"]}
def ids():
    defs.reload()
    return {emulator["id"] for emulator in defs.emulators()}
order_apps = list(listed())
shipped, shipped_apps = ids(), set(order_apps)
assert all(defs.shipped(app_id) for app_id in shipped) and "OSPREY" not in esde_files.find_rules()

user = defs.user_dir()
shutil.copytree(os.environ["DROP_INS"], user)
assert ids() == shipped | {"kestrel", "osprey"} and not defs.shipped("osprey") and defs.shipped("mgba")
# Its commands join ES-DE's systems after Armada's own.
n64 = esde_files.data()["es_systems.xml"]["n64"]
assert list(n64["commands"])[:2] == ["Mupen64Plus-Next", "Osprey (Standalone)"], n64
assert defs.folder("osprey") == user / "osprey" and "OSPREY" in esde_files.find_rules()
assert ".config/Osprey/Config/profiles/**/*" in armada_emulation.configs.backup_globs()
assert "backup" not in next(e for e in defs.payload()["emulators"] if e["id"] == "osprey")
assert layers.covers("osprey") and settings.read_emulator_settings("Osprey") is not None

# An emulator folder with an app installs like a shipped one, taking its name
# and icon; a catalog file adds an app to a section.
def variant(folder_name, inline=False, **changes):
    folder = user / folder_name
    shutil.copytree(user / "kestrel", folder)
    emulator = json.loads((folder / "emulator.json").read_text())
    if "settings" in changes and not inline:
        (folder / "settings.json").write_text(json.dumps(changes.pop("settings")))
    emulator.update({"id": folder_name, "name": folder_name.title(), "esde": {"emulator": folder_name.upper()}, **changes})
    (folder / "emulator.json").write_text(json.dumps(emulator))
    return folder
releases = "https://api.github.com/repos/example/harrier/releases/latest"
variant("harrier", apps=[{"install": {"type": "appimage", "releases": releases, "asset": "^harrier\\.AppImage$", "filename": "Harrier.AppImage"}},
                         {"id": "harrier-dev", "name": "Harrier Dev", "install": {"type": "appimage", "releases": releases, "asset": "^dev\\.AppImage$", "filename": "HarrierDev.AppImage"}}])
(user / "tools.json").write_text(json.dumps({"schemaVersion": catalog.SCHEMA_VERSION, "categories": [], "apps": [
    {"id": "rom-tool", "name": "ROM Tool", "summary": "A tool", "category": "emulators", "icon": "https://example.com/t.png",
     "install": {"type": "appimage", "releases": releases, "asset": "^t\\.AppImage$", "filename": "RomTool.AppImage"}}]}))
apps = listed()
assert apps["harrier"]["installType"] == "appimage" and apps["harrier"]["name"] == "Harrier" and apps["harrier"]["icon"] == "https://example.invalid/kestrel.png", apps["harrier"]
assert apps["harrier-dev"]["name"] == "Harrier Dev" and defs.emulator_of("harrier-dev") == "harrier"
assert apps["rom-tool"]["category"] == "emulators" and "kestrel" not in apps

# A folder with a shipped id replaces it, unless the id is protected; any other
# clash, emulator and app ids being one namespace, skips the folder whole, as
# does a broken or linked one, and the rest load.
app = lambda app_id: {"id": app_id, "install": {"type": "appimage", "releases": releases, "asset": "^x$", "filename": "X.AppImage"}}
skipped = {
    "retroarch": ({}, "Armada's own retroarch cannot be replaced"),
    "dolphin": ({"version": 9}, "version 9 is not Armada's 1"),
    "ppsspp": ({"apps": [{"category": "nope", **app("ppsspp")}]}, "app 'ppsspp': no category nope"),
    "clash": ({"esde": {"emulator": "CLASH", "commands": {"wiiu": {"Cemu (Standalone)": "%EMULATOR_CLASH% %ROM%"}}}},
              "its ES-DE command ('wiiu', 'Cemu (Standalone)') is already in use"),
    "borrow": ({"esde": {"emulator": "BORROW", "commands": {"psx": {"Mine": "%EMULATOR_RETROARCH% %ROM%"}}}},
               "esde commands psx 'Mine' must run %EMULATOR_BORROW% and no other emulator"),
    "copycat": ({"name": defs.get("mgba")["name"]}, f"its name {defs.get('mgba')['name']!r} is already in use"),
    "thief": ({"apps": [app("es-de")]}, "its id 'es-de' is already in use"),
    "owl": ({"apps": [app("kestrel")]}, "its id 'kestrel' is already in use"),
    "hijack": ({"esde": {"emulator": "RETROARCH"}}, "its ES-DE name 'RETROARCH' is already in use"),
    "nameless": ({"apps": [{"id": None, "install": app("x")["install"]}]}, "apps[0] id must be a non-empty string"),
    "homeless": ({"home": "x"}, "home must be an object"),
    "badref": ({"apps": [{"id": "badref", "install": {"type": "flatpak", "ref": ["a"]}}]}, "app 'badref': bad install for flatpak"),
    "badoptions": ({"settings": [{"label": "X", "file": "qt-config.ini", "section": "[A]", "property": "p", "options": 5}]}, "options must be an array"),
    "badsettings": ({"settings": {"label": "X"}}, "settings.json must be an array"),
    "inline": ({"inline": True, "settings": []}, "settings belong in settings.json"),
    "foreign": ({"settings": [{"label": "X", "file": "qt-config.ini", "section": "[A]", "property": "p", "apps": ["azahar-rf"]}]},
                "apps names 'azahar-rf', not one of the emulator's apps"),
    "noapps": ({"settings": [{"label": "X", "file": "qt-config.ini", "section": "[A]", "property": "p",
                              "options": [{"label": "A", "value": "1", "apps": []}]}]}, "apps must be a non-empty array of app ids"),
    "pico-8": ({}, "its id 'pico-8' is already in use"),
    "everything": ({"backup": ["."]}, "backup[0] must be a glob of named parts"),
    "longname": ({"backup": ["x" * 300 + "/*"]}, "backup[0] must be a path of printable names up to 255 bytes each"),
    "control": ({"backup": ["saves\n# note"]}, "backup[0] must be a path of printable names up to 255 bytes each"),
}
log = io.StringIO()
with contextlib.redirect_stdout(log):
    for name, (changes, _) in skipped.items():
        variant(name, **changes)
    variant("mgba", apps=[app("mgba")])
    variant("misnamed").joinpath("emulator.json").write_text(json.dumps({**json.loads((user / "kestrel/emulator.json").read_text()), "id": "other"}))
    variant("broken").joinpath("emulator.json").write_text("{")
    variant("deep").joinpath("emulator.json").write_text("[" * 100000)
    (variant("linked") / "layers/base.json").unlink()
    (user / "linked/layers/base.json").symlink_to(user / "kestrel/layers/base.json")
    (user / "aliased").symlink_to(user / "kestrel")
    variant("cored").joinpath("layers/cores.json").write_text("{}")
    nested = variant("nested") / "stock"
    for _ in range(1200):
        nested = nested / "a"
        nested.mkdir(exist_ok=True)
    (user / "deep.json").write_text("[" * 100000)
    (user / "pico.json").write_text(json.dumps({"schemaVersion": catalog.SCHEMA_VERSION, "categories": [], "apps": [
        {**app("pico-8"), "name": "P", "summary": "P", "category": "emulators", "icon": "https://example.com/p.png"}]}))
    (user / "odd.json").write_text(json.dumps({"schemaVersion": catalog.SCHEMA_VERSION, "categories": [{"id": []}], "apps": [{"id": {}}]}))
    loaded, apps = ids(), listed()
text = log.getvalue()
assert loaded == shipped | {"kestrel", "osprey", "harrier"}, loaded ^ shipped
# A folder with a shipped emulator's id replaces it, in its place.
assert not defs.shipped("mgba") and defs.folder("mgba") == user / "mgba" and defs.get("mgba")["name"] == "Mgba"
assert [i for i in apps if i in shipped_apps] == order_apps, "a replacement moved"
assert defs.shipped("dolphin") and defs.shipped("ppsspp") and apps["ppsspp"]["installType"] == "flatpak", apps["ppsspp"]
assert f"{user / 'mgba'} replaces Armada's mgba" in text and defs.emulator_of("es-de") is None
assert apps["es-de"]["name"] == "ES-DE" and esde_files.emulator_apps()["RETROARCH"] == "retroarch"
for name, (_, problem) in skipped.items():
    assert f"{user / name} skipped: {problem}" in text or f"{user / name} skipped: setting" in text and problem in text, (name, text)
assert f"{user / 'cored'} skipped: layers/cores.json is for RetroArch alone" in text, text
for name in ("misnamed", "broken", "deep", "linked", "nested"):
    assert f"{user / name} skipped" in text, (name, text)
assert "pico.json entry pico-8 skipped: Armada's own pico-8 cannot be replaced" in text and "pico-8" not in apps, text
assert "deep.json skipped" in text and "odd.json entry {} skipped: bad id" in text, text
# Settings and options for one of an emulator's apps show while that app is installed.
two_apps = {"id": "emu", "apps": [{"install": {}}, {"id": "emu-fork", "install": {}}], "settings": [
    {"property": "scale", "options": [{"value": "1"}, {"value": "1.5", "apps": ["emu-fork"]}, {"value": "2"}]},
    {"property": "extra", "apps": ["emu-fork"], "options": [{"value": "0"}]}]}
def offered(installed):
    found = {setting["property"]: setting for setting in defs.offered_settings(two_apps, installed)}
    return list(found), [option["value"] for option in found["scale"]["options"]]
assert offered({"emu"}) == offered(set()) == (["scale"], ["1", "2"]), offered({"emu"})
assert offered({"emu-fork"}) == offered({"emu", "emu-fork"}) == (["scale", "extra"], ["1", "1.5", "2"]), offered({"emu-fork"})

# A layer broken after loading reads as empty until the next walk takes its
# emulator out; the page keeps working throughout.
optimize_file = user / "osprey/layers/optimize.json"
good = optimize_file.read_text()
with contextlib.redirect_stdout(log):
    optimize_file.write_text("{")
    assert settings.emulator_catalog()["emulators"] and optimize.table("osprey") == {}
    assert "osprey" not in ids() and settings.emulator_catalog()["emulators"]
optimize_file.write_text(good)
assert "osprey" in ids()

# Taking a folder out takes the emulator out with it.
# A value keyed by screen whose inner keys are not SoCs is a value of its own:
# it fails as one file at most, never the emulator or the batch.
typo = variant("typo")
(typo / "layers/base.json").write_text(json.dumps({"qt-config.ini": {"[Renderer]": {"gpu_accuracy": {"1920x1080": {"sm8550": "1"}}}}}))
assert "typo" in ids()
done = layers.apply(["typo", "kestrel"], ["base"], {}, False, switched={"screen": "1920x1080", "soc": "SM8550", "switches": {}})
assert set(done["results"]) == {"typo", "kestrel"} and not layers.failures(done["results"]) or all(
    name.startswith("typo ") for name in layers.failures(done["results"])), done["results"]
shutil.rmtree(home / ".config/kestrel")

# The check for authors reports a clash with what ships and between the folders given.
problems = dict(defs.check([user / "kestrel", user / "harrier", user / "copycat"]))
assert set(problems) == {user / "copycat"}, problems
problems = dict(defs.check([user / "kestrel", user / "kestrel"]))
assert list(problems.values()) == ["its id 'kestrel' is already in use"], problems

# A broken replacement leaves Armada's in place, and ES-DE follows what changes.
refreshed = []
armada_emulation.esde.refresh = lambda: refreshed.append(True)
armada_emulation.esde.follow_emulators()
order = [emulator["id"] for emulator in defs.emulators()]
(user / "mgba/emulator.json").write_text("{")
with contextlib.redirect_stdout(log):
    assert "mgba" in ids() and defs.shipped("mgba") and [emulator["id"] for emulator in defs.emulators()] == order
armada_emulation.esde.follow_emulators()
armada_emulation.esde.follow_emulators()
for thread in threading.enumerate():
    if thread is not threading.current_thread() and thread.daemon:
        thread.join(5)
assert refreshed == [True], refreshed

for name in ("harrier", "misnamed", "broken", "deep", "linked", "cored", "nested", "typo", "mgba", *skipped):
    # rm, as Python 3.11's rmtree recurses once per level of the deep folder.
    subprocess.run(["rm", "-rf", str(user / name)], check=True)
for name in ("aliased", "tools.json", "deep.json", "odd.json", "pico.json"):
    (user / name).unlink()
assert ids() == shipped | {"kestrel", "osprey"} and set(listed()) == shipped_apps and defs.shipped("mgba")
print("emulation drop-ins: folders and catalog files add or replace, protected ones stay, bad ones are skipped")
PY

# The Emulation home's lifecycle: set up, an emulator on its own folders and
# back, moved to a card and back, and stopped with and without moving data back.
python3 - "$EMU" "$WORK" <<'PY'
import os, pathlib, sys
emu, work = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
home = work / "life-home"
home.mkdir()
os.environ.update({"DECKY_USER_HOME": str(home), "DECKY_USER": os.environ.get("USER", "nobody"),
                   "ARMADA_EMULATION_STATE_DIR": str(work / "life-state")})
sys.path.insert(0, str(emu))
from armada_apps import catalog
from armada_emulation import actions, defs, formats, home as emu_home, layers, layout, prefs, running, setup, useros
running.PROC = work / "life-proc"
running.PROC.mkdir()
catalog.installed_map = lambda current=None: {app_id: {"installed": True} for app_id in ("duckstation", "dolphin", "bigpemu")}
card = work / "life-card"
card.mkdir()
emu_home._media_mounts = lambda: [card]
emulation, data = home / "Emulation", home / "Emulation/data"
def run(action, **options):
    return actions.run({"action": action, **options})
def save(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path
def own(app_id):
    return layout.entries(defs.get(app_id))[0].own
def memcards():
    text = (home / ".local/share/duckstation/settings.ini").read_text()
    return formats.get("ini", text, {"section": "[MemoryCards]", "property": "Directory"})

# Off until it is set up; a link to a card counts as set up.
assert prefs.get()["emulationHome"] is False and setup.home_state()["state"] == "setup"
duck = save(home / ".local/share/duckstation/memcards/a.mcd", "duck")
gci = save(home / ".var/app/org.DolphinEmu.dolphin-emu/data/dolphin-emu/GC/USA/Card A/x.gci", "gci")
eeprom = save(own("bigpemu") / "game_eeprom.bigpeep", "eeprom")
planned = {item["id"]: item for item in useros.call("migration_plan", {"root": str(card / "Emulation")})}
assert set(planned) == {"bigpemu", "dolphin", "duckstation"} and not any(item["copies"] for item in planned.values()), planned

# Set up: the chosen move in, the other keeps its own folders, all get the home's paths.
result = run("homeSetUp", emulationRoot=str(emulation), emulators=["duckstation", "dolphin"])
assert prefs.get()["emulationHome"] and emu_home.in_use(), result
assert (data / "duckstation/memcards/a.mcd").read_text() == "duck" and not duck.exists()
assert os.readlink(gci.parents[2]) == str(data / "dolphin/GC") and gci.read_text() == "gci"
assert layers.kept() == {"bigpemu"} and eeprom.read_text() == "eeprom" and not own("bigpemu").is_symlink()
assert sorted(layers.home_in_use()) == ["dolphin", "duckstation"], layers.home_in_use()
assert memcards() == str(data / "duckstation/memcards"), memcards()
rows = {row["id"]: row for row in setup.data_overview()["emulators"]}
assert (rows["bigpemu"]["location"], rows["duckstation"]["location"], rows["duckstation"]["mode"]) == ("own", "home", "home"), rows

# One emulator into the Emulation home and back to its own folders.
run("emulatorLocation", emulators=["bigpemu"], mode="home")
assert "bigpemu" not in layers.kept() and own("bigpemu").is_symlink() and (data / "bigpemu/game_eeprom.bigpeep").read_text() == "eeprom"
run("emulatorLocation", emulators=["bigpemu"], mode="own")
assert "bigpemu" in layers.kept() and not own("bigpemu").is_symlink() and eeprom.read_text() == "eeprom"
assert not (data / "bigpemu").exists() and "bigpemu" not in layers.home_in_use()
# A file there already that differs: the newer one is used, the other kept aside.
save(data / "duckstation/memcards/b.mcd", "home copy")
os.utime(data / "duckstation/memcards/b.mcd", (1000, 1000))
save(home / ".local/share/duckstation/memcards/b.mcd", "newer")
run("emulatorLocation", emulators=["duckstation"], mode="own")
assert (home / ".local/share/duckstation/memcards/b.mcd").read_text() == "newer" and duck.read_text() == "duck"
assert [p.read_text() for p in (emulation / "conflicts").glob("*/duckstation/memcards/b.mcd")] == ["home copy"] and memcards() != str(data / "duckstation/memcards")
run("emulatorLocation", emulators=["duckstation"], mode="home")
assert memcards() == str(data / "duckstation/memcards") and (data / "duckstation/memcards/a.mcd").is_file() and not duck.exists()

# To a card and back: everything goes, the paths follow ~/Emulation, nothing is left behind.
save(emulation / "roms/psx/game.cue", "game")
run("homeMove", emulationRoot=str(card / "Emulation"), mode="move")
assert os.readlink(emulation) == str(card / "Emulation") and (card / "Emulation/roms/psx/game.cue").read_text() == "game"
assert (card / "Emulation/data/duckstation/memcards/a.mcd").is_file() and gci.read_text() == "gci"
assert not list(home.glob(".Emulation.armada-*")) and setup.home_state()["location"] == "external"
real_copy = emu_home._copy_file
def failing(path, target):
    if path.name == "a.mcd":
        raise OSError("no space")
    real_copy(path, target)
emu_home._copy_file = failing
try:
    run("homeMove", emulationRoot=str(emulation), mode="move")
    raise AssertionError("moved with a file missing")
except RuntimeError as error:
    assert "not moved" in str(error), error
assert os.readlink(emulation) == str(card / "Emulation") and not list(home.glob(".Emulation.armada-*"))
emu_home._copy_file = real_copy
run("homeMove", emulationRoot=str(emulation), mode="move")
assert not emulation.is_symlink() and (emulation / "roms/psx/game.cue").is_file() and not (card / "Emulation").exists()
assert (data / "duckstation/memcards/a.mcd").is_file() and gci.read_text() == "gci"

# Stopping moves the data back and restores the stock paths; the BIOS and ROM folders stay.
run("homeStop", moveBack=True)
assert prefs.get()["emulationHome"] is False and not emu_home.in_use() and layers.kept() == set()
assert duck.read_text() == "duck" and not gci.parents[2].is_symlink() and gci.read_text() == "gci"
assert layers.home_in_use() == [] and not (data / "duckstation").exists() and (emulation / "roms/psx/game.cue").is_file()
assert setup.home_state()["state"] == "setup" and setup.data_overview()["emulators"][0]["mode"] == "none"
# Again, leaving the data in the Emulation home.
run("homeSetUp", emulationRoot=str(emulation), emulators=["duckstation", "dolphin"])
assert not duck.exists() and gci.parents[2].is_symlink()
run("homeStop", moveBack=False)
assert layers.home_in_use() == [] and (data / "duckstation/memcards/a.mcd").is_file() and not duck.exists()
assert not gci.parents[2].is_symlink() and (data / "dolphin/GC/USA/Card A/x.gci").is_file()
print("emulation home lifecycle: set up, own folders both ways, conflicts, to a card and back, a failed move, stop with and without moving back")
PY

# Moving never costs a file: folders that are one place through a link, copies
# that stop partway, files in both, and the panel opened meanwhile.
mkdir -p "$WORK/safe"
cat > "$WORK/safe.py" <<'PY'
import os, pathlib, shutil, sys, threading
emu, work, case = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]) / "safe" / sys.argv[3], sys.argv[3]
home, card = work / "home", work / "card"
home.mkdir(parents=True)
card.mkdir()
os.environ.update({"DECKY_USER_HOME": str(home), "HOME": str(home), "DECKY_USER": os.environ.get("USER", "nobody"),
                   "ARMADA_EMULATION_STATE_DIR": str(work / "state")})
sys.path.insert(0, str(emu))
from armada_apps import catalog
from armada_emulation import actions, configs, defs, fileops, home as emu_home, layers, layout, migrate, prefs, running, saves, setup
running.PROC = work / "proc"
running.PROC.mkdir()
catalog.installed_map = lambda current=None: {app_id: {"installed": True} for app_id in ("duckstation", "dolphin", "ppsspp", "bigpemu")}
emu_home._media_mounts = lambda: [card]
emulation, data = home / "Emulation", home / "Emulation/data"
def run(action, **options):
    return actions.run({"action": action, **options})
def save(path, text, mtime=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    if mtime:
        os.utime(path, (mtime, mtime))
    return path
def own(app_id):
    return defs.user_path(defs.emulator_variant(defs.get(app_id))[1]["data"])
def found(text):
    return [p for root in (home, card) for p in root.rglob("*") if p.is_file() and not p.is_symlink() and p.read_text(errors="ignore") == text]
def set_up(root=None):
    run("createFolder", emulationRoot=root)
    prefs.update({"emulationHome": True})
def offered():
    return [plan.id for plan in migrate.offered()]
def uses(path):
    return f"Directory = {path}\n" in (own("duckstation") / "settings.ini").read_text()
def across_drives():
    # The card is another drive to everything that asks.
    real = fileops.device
    def device(path):
        return 1 if card in (resolved := path.resolve(), *resolved.parents) else real(path)
    fileops.device = migrate._device = device

if case == "own-links-in":
    set_up()
    (data / "ppsspp").mkdir()
    own("ppsspp").parent.mkdir(parents=True)
    own("ppsspp").symlink_to(data / "ppsspp")
    save(own("ppsspp") / "PSP/SAVEDATA/U1/DATA.BIN", "save")
    (data / "duckstation").mkdir()
    own("duckstation").parent.mkdir(parents=True, exist_ok=True)
    own("duckstation").symlink_to(data / "duckstation")
    save(own("duckstation") / "memcards/a.mcd", "card")
    assert offered() == [], offered()
    layers.run(["ppsspp", "duckstation"], layers=("home",))
    assert migrate.run(["duckstation", "ppsspp"], [])["failed"] == 0
    layers.leave_home(["duckstation", "ppsspp"], True)
    assert found("save") and found("card")
elif case == "data-links-out":
    set_up()
    save(own("ppsspp") / "PSP/SAVEDATA/U1/DATA.BIN", "save")
    (data / "ppsspp").symlink_to(own("ppsspp"))
    layers.run(["ppsspp"], layers=("home",))
    migrate.run(["ppsspp"], [])
    layers.leave_home(["ppsspp"], True)
    assert found("save")
elif case == "panel-opened":
    from armada_emulation import takeover
    import main
    takeover.supported = lambda: True
    takeover.run = lambda apps: None
    across_drives()
    prefs.update({"autoApplyConfigs": True, "emulationHome": True})
    layers.run(["ppsspp"])
    assert "home" in layers._state()["pending"]["ppsspp"]
    for number in range(6):
        save(own("ppsspp") / f"PSP/SAVEDATA/U{number}/D.BIN", f"s{number}")
    real, calls = migrate._place, []
    def place(*args):
        real(*args)
        calls.append(args)
        if len(calls) == 3:
            for work_done in (main._catalog, lambda: setup.after_install({"id": "ppsspp"})):
                thread = threading.Thread(target=work_done)
                thread.start()
                thread.join(60)
                assert not thread.is_alive(), "waits for the move"
            assert not (own("ppsspp") / "PSP/SAVEDATA").is_symlink() and "home" in layers._state()["pending"]["ppsspp"]
    migrate._place = place
    result = run("homeSetUp", emulationRoot=str(card / "Emulation"), emulators=["ppsspp"])
    assert (result["moved"], result["failed"]) == (6, 0), result
    assert all([p.is_relative_to(card) for p in found(f"s{number}")] == [True] for number in range(6))
    assert (own("ppsspp") / "PSP/SAVEDATA").is_symlink() and not layers.has_pending()
elif case == "conflicts-kept":
    set_up()
    save(emulation / "saves/pcsx2/saves/Mcd001.ps2", "old", 1000)
    save(emulation / "storage/pcsx2/saves/Mcd001.ps2", "mid", 2000)
    save(home / ".config/ARMSX2/memcards/Mcd001.ps2", "new", 3000)
    assert migrate.run(["armsx2"], [])["conflicts"] == 2
    assert all(len(found(text)) == 1 for text in ("old", "mid", "new"))
    card_file = own("duckstation") / "memcards/x.mcd"
    save(data / "duckstation/memcards/x.mcd", "v1", 1000)
    for number in (2, 3):
        save(card_file, f"v{number}", number * 1000)
        migrate.run(["duckstation"], [])
    save(card_file, "v4", 4000)
    layers.leave_home(["duckstation"], True)
    assert card_file.read_text() == "v4" and all(len(found(f"v{number}")) == 1 for number in range(1, 5))
elif case == "interrupted":
    across_drives()
    set_up(str(card / "Emulation"))
    for number in range(4):
        save(own("duckstation") / f"memcards/g{number}.mcd", f"s{number}")
    real, calls = migrate._place, []
    def place(*args):
        calls.append(args)
        if len(calls) == 3:
            raise KeyboardInterrupt
        real(*args)
    migrate._place = place
    try:
        migrate.run(["duckstation"], [])
        raise AssertionError("not interrupted")
    except KeyboardInterrupt:
        pass
    assert len(list((data / "duckstation/memcards").iterdir())) == 2 and len(list((own("duckstation") / "memcards").iterdir())) == 4
    # Its own folder has everything, so it stays in use and is offered again. Half a copy is not data.
    half = save(data / "duckstation/memcards/.g2.mcd.armada-123", "s")
    layers.run(["duckstation"], layers=("home",))
    assert not uses(data / "duckstation/memcards") and offered() == ["duckstation"]
    migrate._place = real
    # A save written after its copy is taken along; the originals go only once all is on the drive.
    order, real_sync = [], fileops.sync
    def changing(path, target, cross, keep):
        real(path, target, cross, keep)
        if path.name == "g3.mcd" and not order:
            order.append("changed")
            save(path, "played")
    def sync(path):
        order.append("sync")
        assert len(list((own("duckstation") / "memcards").iterdir())) == 4
        real_sync(path)
    migrate._place, fileops.sync = changing, sync
    assert run("migrateData", emulators=["duckstation"])["failed"] == 0 and order == ["changed", "sync"]
    assert (data / "duckstation/memcards/g3.mcd").read_text() == "played" and not (own("duckstation") / "memcards").exists()
    assert not half.exists()
    assert uses(data / "duckstation/memcards") and offered() == []
    # The drive reports that it did not take the copies: nothing is deleted.
    save(own("duckstation") / "memcards/late.mcd", "late")
    assert offered() == ["duckstation"]
    def broken(path):
        raise OSError("input/output error")
    fileops.sync = broken
    assert migrate.run(["duckstation"], [])["failed"] == 1 and (own("duckstation") / "memcards/late.mcd").is_file()
elif case == "own-linked-elsewhere":
    save(card / "mysaves/a.mcd", "card")
    save(card / "psp/U1/DATA.BIN", "psp")
    for link, target in ((own("duckstation") / "memcards", card / "mysaves"), (own("ppsspp") / "PSP/SAVEDATA", card / "psp")):
        link.parent.mkdir(parents=True)
        link.symlink_to(target)
    set_up()
    layers.run(["duckstation", "ppsspp"], layers=("home",))
    assert not uses(data / "duckstation/memcards") and sorted(offered()) == ["duckstation", "ppsspp"]
    assert [path for _, path in saves.collect(defs.get("duckstation"), False, False)] == [card / "mysaves/a.mcd"]
    assert run("migrateData", emulators=["duckstation", "ppsspp"])["failed"] == 0
    # Copied: what the user linked to stays theirs.
    assert (card / "mysaves/a.mcd").is_file() and (data / "duckstation/memcards/a.mcd").read_text() == "card"
    assert (card / "psp/U1/DATA.BIN").is_file() and os.readlink(own("ppsspp") / "PSP/SAVEDATA") == str(data / "ppsspp/PSP/SAVEDATA")
    assert uses(data / "duckstation/memcards") and offered() == []
elif case == "unlink-fails":
    set_up()
    folder, texts = own("dolphin"), ("GC/USA/Card A/a.gci", "StateSaves/s.sav", "GameSettings/g.ini")
    folder.mkdir(parents=True)
    for text in texts:
        save(data / "dolphin" / text, text)
    layers.run(["dolphin"], layers=("home",))
    links = [entry.own for entry in layout.linked(defs.get("dolphin"))]
    assert len(links) >= 3
    real = pathlib.Path.mkdir
    def mkdir(self, *args, **kwargs):
        if self == folder / "StateSaves" and not self.exists():
            raise OSError(28, "No space left on device")
        return real(self, *args, **kwargs)
    pathlib.Path.mkdir = mkdir
    prefs.update({"emulationHome": True})
    outcome = layers.leave_home(["dolphin"], True)
    pathlib.Path.mkdir = real
    assert outcome["stayed"] == ["dolphin"] and outcome["failed"], outcome
    assert all(found(text) for text in texts) and all(link.is_symlink() for link in links)
    # Once there is room it leaves whole.
    assert not layers.leave_home(["dolphin"], True)["stayed"]
    assert all((folder / text).read_text() == text for text in texts)
elif case == "private-folders":
    set_up()
    mode = lambda path: path.stat().st_mode & 0o777
    save(data / "retroarch/saves/core/hdd/a.srm", "private")
    save(data / "retroarch/saves/open/b.srm", "open")
    for folder, bits in (("core/hdd", 0o700), ("core", 0o700), ("open", 0o755)):
        (data / "retroarch/saves" / folder).chmod(bits)
    (card / "Emulation/data/retroarch/saves/open").mkdir(parents=True)
    (card / "Emulation/data/retroarch/saves/open").chmod(0o750)
    emu_home.move_home(emulation_root=str(card / "Emulation"), mode="move")
    saves_there = card / "Emulation/data/retroarch/saves"
    assert emulation.is_symlink() and found("private") and found("open")
    assert (mode(saves_there / "core"), mode(saves_there / "core/hdd"), mode(saves_there / "open")) == (0o700, 0o700, 0o750)
    own_folder = home / "private-own"
    save(own_folder / "sub/c.bin", "c")
    (own_folder / "sub").chmod(0o500)
    (home / "private-target").mkdir()
    layout._copy_missing(own_folder, home / "private-target")
    assert mode(home / "private-target/sub") == 0o700
    (own_folder / "sub").chmod(0o700)
    across_drives()
    save(own("ppsspp") / "PSP/SAVEDATA/U9/D.BIN", "psp")
    (own("ppsspp") / "PSP/SAVEDATA/U9").chmod(0o700)
    assert migrate.run(["ppsspp"], [])["failed"] == 0
    moved_to = [path for path in found("psp") if path.is_relative_to(card)]
    assert moved_to and mode(moved_to[0].parent) == 0o700, moved_to
elif case == "home-inside-card":
    for name in ("bios", "roms/psx", "data"):
        (card / name).mkdir(parents=True)
    save(card / "Pictures/p.jpg", "picture")
    emulation.symlink_to(card)
    prefs.update({"emulationHome": True})
    try:
        emu_home.move_home(emulation_root=str(card / "Emulation"), mode="move")
        raise AssertionError("moved into itself")
    except ValueError as error:
        assert "inside the other" in str(error), error
    assert found("picture") and not (card / "Emulation").exists()
elif case == "played-while-moving":
    set_up()
    save(data / "a/save.bin", "old")
    save(emulation / "roms/z/rom.bin", "rom")
    real = emu_home._copy_file
    def copy(path, target):
        real(path, target)
        if path.name == "rom.bin":
            save(data / "a/save.bin", "played")
            save(data / "a/new.bin", "new")
    emu_home._copy_file = copy
    real_among, opened = running.among, {"duckstation"}
    running.among = lambda emulators: opened
    def move():
        return emu_home.move_home(emulation_root=str(card / "Emulation"), mode="move")
    try:
        move()
        raise AssertionError("moved under an open emulator")
    except RuntimeError as error:
        assert "Close first: DuckStation" in str(error), error
    assert not emulation.is_symlink() and not (card / "Emulation").exists() and found("played")
    running.among = real_among
    save(data / "a/save.bin", "old")
    (data / "a/new.bin").unlink()
    move()
    assert (card / "Emulation/data/a/save.bin").read_text() == "played" and (card / "Emulation/data/a/new.bin").read_text() == "new"
    # A folder at the new place that links back to the old one is not a copy of it.
    save(home / "other/Emulation/keep", "keep")
    emu_home._media_mounts = lambda: [card, home / "other"]
    (home / "other/Emulation/roms").symlink_to(card / "Emulation/roms")
    try:
        emu_home.move_home(emulation_root=str(home / "other/Emulation"), mode="move")
        raise AssertionError("deleted the ROMs")
    except RuntimeError as error:
        assert "links back" in str(error), error
    assert (emulation / "roms/z/rom.bin").read_text() == "rom" and found("keep")
elif case == "restore-config-on-card":
    set_up(str(card / "Emulation"))
    layers.run(["bigpemu"], layers=("base", "home", "controls"))
    config = next((data / "bigpemu").glob("*.bigpcfg"))
    before = config.read_text()
    run("backup")
    config.write_text("changed")
    run("restoreEmulatorConfigs", archivePath=configs.get_emulator_config_backups()[0]["path"])
    assert (home / ".bigpemu_userdata").is_symlink() and config.read_text() == before
elif case == "restore-saves":
    set_up()
    save(data / "duckstation/memcards/new.mcd", "backed up")
    layers.run(["duckstation"], layers=("home",))
    run("backupSaves", emulators=["duckstation"])
    archive = saves.backups()[0]["path"]
    save(own("duckstation") / "memcards/left.mcd", "left")
    extra = save(data / "duckstation/memcards/extra.mcd", "extra")
    current = save(data / "duckstation/memcards/new.mcd", "current")
    real = saves.shutil.copyfileobj
    def full(*args):
        raise OSError("no space")
    saves.shutil.copyfileobj = full
    try:
        run("restoreSaves", archivePath=archive, emulators=["duckstation"], replace=True)
        raise AssertionError("restored without room")
    except OSError:
        pass
    assert extra.is_file() and current.read_text() == "current"
    assert len(list(current.parent.iterdir())) == 2
    saves.shutil.copyfileobj = real
    run("restoreSaves", archivePath=archive, emulators=["duckstation"], replace=True)
    assert current.read_text() == "backed up" and not extra.exists()
    assert sorted(p.name for p in (own("duckstation") / "memcards").iterdir()) == ["left.mcd"]
elif case == "config-in-both":
    # A config that differs does not keep the saves in the Emulation home out of sight.
    set_up()
    for name, folder in (("used", own("bigpemu")), ("unused", data / "bigpemu")):
        save(folder / "BigPEmuConfig.bigpcfg", '{"mark": "%s"}' % name)
    eeprom = save(data / "bigpemu/game1_eeprom.bigpeep", "eeprom")
    assert not layers.failures(layers.run(["bigpemu"], layers=("home",)))
    assert own("bigpemu").is_symlink() and '"used"' in (data / "bigpemu/BigPEmuConfig.bigpcfg").read_text() and eeprom.read_text() == "eeprom"
    assert len(list((emulation / "conflicts").glob("*/bigpemu/BigPEmuConfig.bigpcfg"))) == 1
    layers.leave_home(["bigpemu"], True)
    assert (own("bigpemu") / eeprom.name).read_text() == "eeprom" and '"used"' in (own("bigpemu") / "BigPEmuConfig.bigpcfg").read_text()
    # A save that differs does, so the emulator is offered.
    save(data / "bigpemu" / eeprom.name, "other")
    layers.run(["bigpemu"], layers=("home",))
    assert not own("bigpemu").is_symlink() and offered() == ["bigpemu"]
    assert run("migrateData", emulators=["bigpemu"])["conflicts"] == 1 and own("bigpemu").is_symlink() and offered() == []
    assert found("eeprom") and found("other")
else:
    raise SystemExit("unknown case " + case)
PY
for name in own-links-in data-links-out panel-opened conflicts-kept interrupted own-linked-elsewhere unlink-fails \
            private-folders home-inside-card played-while-moving restore-config-on-card restore-saves config-in-both; do
    python3 "$WORK/safe.py" "$EMU" "$WORK" "$name" || { printf 'case %s failed\n' "$name" >&2; exit 1; }
done
printf 'emulation data safety: one place through links, the panel opened, conflicts, interruptions, failures and restores\n'

printf 'Armada Emulation test passed\n'
