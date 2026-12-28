#!/usr/bin/env bash
# Covers the performance-settings pipeline: armada_perf semantics (cpulist
# grammar, explicit-all vs unset, sanitize clamps, state layering), the
# armada-game-launch FEX path staying byte-identical when perf keys are
# present, the wrapper's explicit affinity reset, armada-powerd config
# parsing (old configs without [system] must still parse) and IRQ mask
# derivation, armada-control's PerfManager lifecycle, and the plugin's
# power-config render with cpu_governor editable.

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

TWEAKS_FIXTURE="$WORK/game-tweaks.json"
TWEAKS_DEFAULTS_FIXTURE="$ROOT/system_files/usr/share/armada/game-tweaks.json"
TWEAKS_HELPER="$ROOT/system_files/usr/libexec/armada/armada-game-tweaks"
SESSION_FILE="$ROOT/system_files/usr/share/gamescope-session-plus/sessions.d/steam"
SESSION_REALTIME_BLOCK="$(sed -n '/^_armada_game_tweaks=/,/^unset _armada_game_tweaks/p' "$SESSION_FILE")"

session_realtime_value() {
    env -u GAMESCOPE_FORCE_VULKAN_REALTIME ARMADA_TWEAKS_CONFIG="$TWEAKS_FIXTURE" \
        ARMADA_TWEAKS_DEFAULTS_CONFIG="$TWEAKS_DEFAULTS_FIXTURE" \
        ARMADA_GAME_TWEAKS_HELPER="$TWEAKS_HELPER" \
        ARMADA_GAME_TWEAKS_LIB="$ROOT/system_files/usr/lib/armada" \
        bash -c "$SESSION_REALTIME_BLOCK"$'\n''printf "%s" "${GAMESCOPE_FORCE_VULKAN_REALTIME:-}"'
}

printf '{"global":{"gamescopeVulkanRealtime":true}}\n' > "$TWEAKS_FIXTURE"
[[ "$(session_realtime_value)" == 1 ]] || {
    printf 'FAIL: enabled session setting did not export realtime queue request\n' >&2
    exit 1
}
printf '{"global":{"gamescopeVulkanRealtime":false}}\n' > "$TWEAKS_FIXTURE"
[[ -z "$(session_realtime_value)" ]] || {
    printf 'FAIL: disabled session setting exported realtime queue request\n' >&2
    exit 1
}
printf '{"global":{}}\n' > "$TWEAKS_FIXTURE"
[[ "$(session_realtime_value)" == 1 ]] || {
    printf 'FAIL: absent session setting did not inherit factory realtime policy\n' >&2
    exit 1
}

PRIV_WRITE="$WORK/steamos-priv-write"
PRIV_WRITE_CALLS="$WORK/armada-power-calls"
cat > "$WORK/armada-power" <<'EOF'
#!/usr/bin/bash
if [[ "$1" == status ]]; then
    printf 'manual_gpu_clock_min=305\nmanual_gpu_clock_max=441\n'
else
    printf '%s\n' "$*" >> "$ARMADA_POWER_CALLS"
fi
EOF
chmod +x "$WORK/armada-power"
sed -e "s|/usr/bin/armada-power|$WORK/armada-power|g" -e 's|\$EUID -ne 0|1 -eq 0|' \
    -e 's|systemd-cat -t armada-steamos-priv-write -p info|cat >/dev/null|' \
    "$ROOT/system_files/usr/bin/steamos-polkit-helpers/steamos-priv-write" > "$PRIV_WRITE"
for level in high manual low; do
    ARMADA_POWER_CALLS="$PRIV_WRITE_CALLS" bash "$PRIV_WRITE" \
        /sys/class/drm/card0/device/power_dpm_force_performance_level "$level"
done
[[ "$(cat "$PRIV_WRITE_CALLS")" == $'gpu-manual 0\ngpu-manual 0\ngpu-manual 305' ]] || {
    printf 'FAIL: steamos-priv-write high/manual must request the profile cap, low the floor\n' >&2
    exit 1
}

python3 - "$ROOT" "$WORK" <<'PYEOF'
import configparser
import contextlib
import ctypes
import importlib.machinery
import importlib.util
import io
import json
import os
import pathlib
import selectors
import shutil
import struct
import subprocess
import sys
import tempfile
import time
from unittest.mock import Mock, patch

ROOT, WORK = sys.argv[1], sys.argv[2]
LIB = os.path.join(ROOT, "system_files/usr/lib/armada")
LIBEXEC = os.path.join(ROOT, "system_files/usr/libexec/armada")
TWEAKS_DEFAULTS = os.path.join(ROOT, "system_files/usr/share/armada/game-tweaks.json")
sys.path.insert(0, LIB)

import armada_perf as ap
import armada_game_tweaks as gt
import armada_turnip as at

gt.DEFAULTS_CONFIG = pathlib.Path(TWEAKS_DEFAULTS)
gt.OVERRIDES_CONFIG = pathlib.Path(WORK) / "missing-game-tweaks.json"

failures = []


def check(name, condition):
    if not condition:
        failures.append(name)
        print(f"FAIL: {name}", file=sys.stderr)


def load_script(name):
    spec = importlib.util.spec_from_loader(
        name.replace("-", "_"),
        importlib.machinery.SourceFileLoader(
            name.replace("-", "_"), os.path.join(LIBEXEC, name)),
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ENV = {"ARMADA_BIG_CORES": "3-7", "ARMADA_PRIME_CORES": "7", "ARMADA_LITTLE_CORES": "0-2"}
AUTO_HDR_ENV = {"ARMADA_HDR_NITS": "1", "ARMADA_SOC_CLASS": "SM8550"}
ALL = ap.online_cpus()

# --- armada_perf: cpulist grammar -------------------------------------------
check("parse order preserved", ap.parse_cpulist("7,3-5") == [7, 3, 4, 5])
check("format roundtrip", ap.format_cpulist([3, 4, 5, 7]) == "3-5,7")
for bad in ("3,3", "a", "5-3", "1-x"):
    try:
        ap.parse_cpulist(bad)
        check(f"parse rejects {bad!r}", False)
    except ValueError:
        pass

# --- armada_perf: explicit-all vs unset -------------------------------------
check("unset is None", ap.resolve_cores(None, ENV) is None and ap.resolve_cores("", ENV) is None)
check("all is explicit full set", ap.resolve_cores("all", ENV) == ALL)
check("empty preset is explicit full set",
      ap.resolve_cores("little", {"ARMADA_LITTLE_CORES": ""}) == ALL)
check("preset resolves", ap.resolve_cores("big", ENV) == [3, 4, 5, 6, 7])
try:
    ap.resolve_cores(f"{max(ALL) + 1}", ENV)
    check("unknown cpu rejected", False)
except ValueError:
    pass

# --- armada_perf: sanitize + layering ---------------------------------------
clean = ap.sanitize_perf(
    {"nice": -99, "gamescopeNice": 99, "scheduler": "lavd",
     "cores": "bogus list", "wineTopology": False}, ENV)
check("nice clamped", clean["nice"] == ap.NICE_MIN)
check("gamescope nice clamped", clean["gamescopeNice"] == ap.GAMESCOPE_NICE_MAX)
check("bad cores dropped", "cores" not in clean)
check("wineTopology false kept", clean["wineTopology"] is False)
check("wineTopology true kept", ap.sanitize_perf({"wineTopology": True})["wineTopology"] is True)
check("unset keys stay absent", ap.sanitize_perf({}, ENV) == {})

state = {"global": {"gamescopeNice": -5, "gamescopeCores": [3, 4, 5, 6, 7]},
         "override": {"gamescopeCores": ALL, "pid": 1}}
eff = ap.effective_state(state)
check("override all clears restrictive global", eff["gamescopeCores"] == ALL)
check("global survives where override silent", eff["gamescopeNice"] == -5)
factory_tweaks = gt.load()
factory_global = factory_tweaks["global"]
check("factory declares every displayed default", set(factory_global) == {
    "hdr", "cores", "fexProfile", "gamescopeCores", "gamescopeNice",
    "gamescopeRedZoneUs", "gamescopeVulkanRealtime", "hardwareFlipQueue",
    "sameCoreDisplayCommit", "kernelWorkerCores", "nice", "scheduler", "thunks", "wineTopology",
})
check("factory HDR is set by game", factory_global["hdr"] == "game")
check("factory FEX profile loaded", factory_global["fexProfile"] == "default")
check("factory core masks are unset",
      factory_global["cores"] is None and factory_global["gamescopeCores"] is None)
check("factory game policy loaded",
      factory_global["nice"] == 0 and factory_global["wineTopology"] is True)
check("automatic cores are not a fixed list", ap.sanitize_perf({"cores": "auto"}, ENV) == {})
check("factory gamescope policy loaded",
      factory_global["gamescopeNice"] == -20 and
      factory_global["gamescopeVulkanRealtime"] is True)
check("factory scheduler loaded", factory_global["scheduler"] is None)
check("factory thunk defaults loaded",
      set(factory_global["thunks"]) == {"Vulkan", "GL", "drm"} and
      all(factory_global["thunks"].values()))
factory_perf = ap.sanitize_perf(factory_tweaks["global"], ENV)
check("gamescope nice defaults to -20",
      factory_perf["gamescopeNice"] == -20)
helper_env = {
    **os.environ,
    "ARMADA_GAME_TWEAKS_LIB": LIB,
    "ARMADA_TWEAKS_DEFAULTS_CONFIG": TWEAKS_DEFAULTS,
    "ARMADA_TWEAKS_CONFIG": os.path.join(WORK, "game-tweaks.json"),
}
helper_dump = json.loads(subprocess.check_output(
    [os.path.join(LIBEXEC, "armada-game-tweaks"), "dump"],
    env=helper_env, text=True))
check("game-tweaks helper uses shared merge", helper_dump == factory_tweaks)

gt.OVERRIDES_CONFIG.write_text(json.dumps({
    "global": {
        "fexProfile": "fast",
        "gamescopeNice": 0,
        "gamescopeVulkanRealtime": False,
    },
}), encoding="utf-8")
overlaid_global = gt.load()["global"]
check("user values override factory defaults",
      overlaid_global["fexProfile"] == "fast" and
      overlaid_global["gamescopeNice"] == 0 and
      overlaid_global["gamescopeVulkanRealtime"] is False)
check("absent user values inherit factory defaults",
      overlaid_global["scheduler"] is None and
      overlaid_global["wineTopology"] is True)
gt.OVERRIDES_CONFIG.unlink()

tweaks = {"global": {"hdr": "auto", "fexProfile": "default", "nice": -3},
          "games": {"620": {"hdr": "game", "nice": 0, "cores": "big"},
                    "999": {"hdr": "off", "enabled": False, "nice": -9}}}
merged = gt.merged_settings(tweaks, "620")
check("per-game overrides global", merged["nice"] == 0 and merged["cores"] == "big")
check("global key survives merge", merged["fexProfile"] == "default")
check("per-game HDR overrides global", merged["hdr"] == "game")
check("enabled:false game skipped",
      gt.merged_settings(tweaks, "999")["nice"] == -3 and
      gt.merged_settings(tweaks, "999")["hdr"] == "auto")
for value, mode in (("game", "game"), ("auto", "auto"), ("off", "off"),
                    (None, "game"), (True, "game"), ("bogus", "game"), ("native", "game"), ([], "game")):
    check(f"hdr value {value!r} reads as {mode}", gt.hdr_mode({"hdr": value}) == mode)
check("missing hdr value reads as game", gt.hdr_mode({}) == "game")

# env is additive per-entry with null tombstones (lib AND wrapper copies)
env_tweaks = {"global": {"env": {"A": "1", "B": "2"}},
              "games": {"620": {"env": {"B": "override", "C": "3", "A": None}}}}
merged_env = gt.merged_settings(env_tweaks, "620")["env"]
check("env additive: game adds", merged_env.get("C") == "3")
check("env additive: game overrides entry", merged_env.get("B") == "override")
check("env tombstone removes global var", "A" not in merged_env)
check("env global-only view intact", gt.merged_settings(env_tweaks, None)["env"] == {"A": "1", "B": "2"})

# --- armada-game-launch: FEX path unchanged by perf keys --------------------
os.environ["XDG_CACHE_HOME"] = WORK
launch = load_script("armada-game-launch")
with open(os.path.join(LIBEXEC, "armada-game-launch"), "rb") as f:
    check("wrapper interpreter is PATH-independent", f.readline() == b"#!/usr/bin/python3\n")

id_keys = ("STEAM_COMPAT_APP_ID", "SteamAppId", "SteamGameId")
saved_ids = {key: os.environ.pop(key) for key in id_keys if key in os.environ}
try:
    os.environ.update({"STEAM_COMPAT_APP_ID": "0", "SteamAppId": "3715325483"})
    check("shortcut compat app id 0 falls through to SteamAppId",
          launch.appid() == "3715325483")
    os.environ.update({"STEAM_COMPAT_APP_ID": "620", "SteamAppId": "620"})
    check("Steam game uses its compat app id", launch.appid() == "620")
finally:
    for key in id_keys:
        os.environ.pop(key, None)
    os.environ.update(saved_ids)

base_fex = os.path.join(WORK, "base-fex.json")
with open(base_fex, "w") as f:
    json.dump({"Config": {"TSOEnabled": "1"}, "ThunksDB": {"Vulkan": 1, "GL": 1}}, f)
launch.BASE_FEX_CONFIG = __import__("pathlib").Path(base_fex)
profiles = {
    "default": {"config": {"Multiblock": "0"}},
    "fast": {"config": {"Multiblock": "1"}},
}


def fex_result(settings):
    env = {}
    launch.apply_fex(settings, "620", profiles, env)
    with open(env["FEX_APP_CONFIG"]) as f:
        return env["FEX_APP_CONFIG"], json.load(f)


config_path, plain = fex_result({"fexProfile": "default"})
check("config lands in test cache dir", config_path.startswith(WORK + "/armada-fex/"))
_, with_perf = fex_result({"fexProfile": "default", "cores": "big", "nice": -5,
                           "scheduler": "lavd",
                           "env": {"X": "1"}, "wineTopology": False})
check("FEX config unaffected by perf keys", plain == with_perf)
check("FEX config content sane", plain["Config"]["Multiblock"] == "0")
check("missing profile uses safety fallback",
      launch.resolve_fex_config({}, profiles)["Multiblock"] == "0")
check("thunk settings override base FEX config defaults",
      launch.thunk_settings({"thunks": {"Vulkan": True}}, {"Vulkan": 0, "GL": 1}) == {"Vulkan": 1, "GL": 1})
check("thunks missing from the base FEX config stay off",
      launch.thunk_settings({"thunks": {"asound": True}}, {"GL": 1}) == {"GL": 1})

launch.armada_fex_thunks.OVERLAYS = pathlib.Path(ROOT) / "system_files/usr/share/armada/fex-thunk-overlays.json"
fex_tool = pathlib.Path(WORK) / "FEX-Emu"
steam_db = fex_tool / "usr/share/fex-emu/ThunksDB.json"
steam_db.parent.mkdir(parents=True)
(fex_tool / "fex-compat-tool").touch()
steam_db.write_text(json.dumps({"DB": {
    "Vulkan": {"Library": "libvulkan-guest.so", "Overlay": ["@PREFIX_LIB@/libvulkan.so.1", "@HOME@/pinned"]},
    "cuda": {"Library": "libcuda-guest.so", "Overlay": ["@PREFIX_LIB@/libcuda.so"]}}}))
compat = pathlib.Path(WORK) / "compatdata" / "620"
game_db = compat / "fex-emu" / "ThunksDB.json"
def install_db(tools):
    launch.install_steam_thunk_db({"STEAM_COMPAT_DATA_PATH": str(compat), "STEAM_COMPAT_TOOL_PATHS": tools})
    return json.loads(game_db.read_text())["DB"] if game_db.exists() else None
check("no thunk DB for games not on Steam's FEX", install_db(f"{WORK}/Proton") is None)
db = install_db(f"{WORK}/Proton:{fex_tool}")
check("game thunk DB holds only Armada's thunks plus extra library dirs",
      list(db) == ["Vulkan"] and "@HOME@/pinned" in db["Vulkan"]["Overlay"] and
      "/usr/lib/libvulkan.so.1" in db["Vulkan"]["Overlay"])
text, missing = launch.armada_fex_thunks.merged_text(steam_db)
check("full merge keeps other thunks and reports missing ones",
      "cuda" in json.loads(text)["DB"] and missing == ["GL", "drm"])
steam_db.write_text("{")
with contextlib.suppress(ValueError):
    install_db(str(fex_tool))
check("unreadable Steam DB removes the game's copy", not game_db.exists())

# --- armada-game-launch: Turnip driver selection -----------------------------
turnip_root = pathlib.Path(WORK) / "turnip"
good = turnip_root / "devel"
(good / "aarch64").mkdir(parents=True)
(good / "aarch64" / at.LIBRARY).write_bytes(b"")
(good / "icd.aarch64.json").write_text("{}")
(turnip_root / "no-lib").mkdir()
(turnip_root / "no-lib" / "icd.aarch64.json").write_text("{}")
at.SYSTEM_DIR = turnip_root
vk_keys = ("VK_DRIVER_FILES", "VK_ICD_FILENAMES")
cache_keys = ("STEAM_COMPAT_SHADER_PATH", "VKD3D_SHADER_CACHE_PATH")
saved_vk = {key: os.environ.pop(key) for key in vk_keys + cache_keys if key in os.environ}
saved_home = os.environ["HOME"]


def turnip_env(settings, preset=None):
    for key in vk_keys:
        os.environ.pop(key, None)
    os.environ.update(preset or {})
    launch.apply_turnip(settings)
    return {key: os.environ.get(key) for key in vk_keys}


try:
    expected = ":".join(str(good / f"icd.{arch}.json") for arch in ("aarch64", "x86_64", "i686"))
    check("turnip variant sets both loader variables",
          turnip_env({"turnipDriver": "devel"}) == dict.fromkeys(vk_keys, expected))
    shader_path = pathlib.Path(WORK) / "shadercache" / "620"
    os.environ["STEAM_COMPAT_SHADER_PATH"] = str(shader_path)
    turnip_env({"turnipDriver": "devel"})
    devel_cache = os.environ.pop("VKD3D_SHADER_CACHE_PATH", "")
    check("a turnip variant gets its own vkd3d cache directory",
          pathlib.Path(devel_cache).parent == shader_path and pathlib.Path(devel_cache).is_dir())
    turnip_env({"turnipDriver": "stable"})
    check("the stable driver keeps vkd3d's own cache location",
          "VKD3D_SHADER_CACHE_PATH" not in os.environ)
    os.environ["VKD3D_SHADER_CACHE_PATH"] = "/custom"
    turnip_env({"turnipDriver": "devel"})
    check("an existing vkd3d cache path wins",
          os.environ.pop("VKD3D_SHADER_CACHE_PATH") == "/custom")
    os.environ["STEAM_COMPAT_SHADER_PATH"] = "relative/shadercache"
    turnip_env({"turnipDriver": "devel"})
    check("a relative shader path gets no vkd3d cache override",
          "VKD3D_SHADER_CACHE_PATH" not in os.environ)
    (pathlib.Path(WORK) / "not-a-dir").write_text("")
    os.environ["STEAM_COMPAT_SHADER_PATH"] = WORK + "/not-a-dir"
    check("a failed vkd3d cache directory keeps the driver selection",
          turnip_env({"turnipDriver": "devel"})["VK_DRIVER_FILES"] is not None
          and "VKD3D_SHADER_CACHE_PATH" not in os.environ)
    del os.environ["STEAM_COMPAT_SHADER_PATH"]
    for value in (None, "", "stable", 7):
        check(f"turnip {value!r} keeps the system driver",
              turnip_env({"turnipDriver": value}) == dict.fromkeys(vk_keys))
    for value in ("missing", "no-lib", "../turnip/devel", "default"):
        check(f"turnip {value!r} falls back to the system driver",
              turnip_env({"turnipDriver": value}) == dict.fromkeys(vk_keys))
    for key in vk_keys:
        result = turnip_env({"turnipDriver": "devel"}, {key: "/custom.json"})
        check(f"existing {key} wins over the turnip setting",
              result == {**dict.fromkeys(vk_keys), key: "/custom.json"})
    home = pathlib.Path(WORK) / "home"
    user_root = at.user_dir(home)
    arm64_glibc = (b"\x7fELF\x02\x01\x01".ljust(18, b"\0") + b"\xb7\x00").ljust(64, b"\0") \
        + b"libc.so.6\0"
    user_libs = {
        "Banners.Turnip-1": arm64_glibc,
        "empty": b"",
        "android": arm64_glibc.replace(b"libc.so.6", b"libc.so\0\0"),
        "x86": arm64_glibc.replace(b"\xb7\x00", b"\x3e\x00"),
        "has space (1)": arm64_glibc,
        "a:b": arm64_glibc,
        ".hidden": arm64_glibc,
    }
    for folder, content in user_libs.items():
        (user_root / folder).mkdir(parents=True)
        (user_root / folder / at.LIBRARY).write_bytes(content)
    (user_root / "Banners.Turnip-1" / "meta.json").write_text('{"name": "Banners Linux", "mesaVersion": "27.0.0-devel"}')
    for special in ("fifo-lib", "link-lib", "fifo-meta", "huge-meta", "n" * 101):
        (user_root / special).mkdir()
    os.mkfifo(user_root / "fifo-lib" / at.LIBRARY)
    os.symlink(user_root / "Banners.Turnip-1" / at.LIBRARY, user_root / "link-lib" / at.LIBRARY)
    for folder in ("fifo-meta", "huge-meta", "n" * 101):
        (user_root / folder / at.LIBRARY).write_bytes(arm64_glibc)
    os.mkfifo(user_root / "fifo-meta" / "meta.json")
    (user_root / "huge-meta" / "meta.json").write_text('{"name": "' + "x" * 70000 + '"}')
    os.environ["HOME"] = str(home)
    user_env = turnip_env({"turnipDriver": "user:Banners.Turnip-1"})
    user_manifest = pathlib.Path(WORK) / "armada-turnip" / "Banners.Turnip-1.json"
    check("user turnip lists its manifest then the guest defaults",
          user_env == dict.fromkeys(vk_keys, ":".join(
              [str(user_manifest), *launch.GUEST_TURNIP_MANIFESTS])))
    with open(user_manifest) as f:
        check("user turnip manifest points at the user library",
              json.load(f)["ICD"]["library_path"]
              == str(user_root / "Banners.Turnip-1" / at.LIBRARY))
    for value in ("user:empty", "user:android", "user:x86", "user:a:b", "user:.hidden", "user:missing",
                  "user:fifo-lib", "user:link-lib", "user:" + "n" * 101,
                  "user:../turnip/Banners.Turnip-1", "user:"):
        check(f"turnip {value!r} falls back to the system driver",
              turnip_env({"turnipDriver": value}) == dict.fromkeys(vk_keys))
    # --- Flatpak launches: the driver goes in as `flatpak run` options
    check("flatpak run options go after flatpak's own options and run",
          [launch.flatpak_run_at(cmd) for cmd in (
              ["/usr/bin/flatpak", "run", "org.App"], ["flatpak", "--verbose", "run", "org.App"],
              ["/usr/bin/flatpak", "info", "run"], ["/usr/bin/game", "run"], [])]
          == [(0, 2), (0, 3), None, None, None])
    steam_wrappers = ["/steam/pw-audio-namespace", "--", "/steam/reaper", "SteamLaunch",
                      "AppId=1", "--"]
    check("flatpak run options are found behind Steam's wrappers",
          [launch.flatpak_run_at(steam_wrappers + cmd) for cmd in (
              ["/usr/bin/flatpak", "run", "org.App"], ["/usr/bin/game", "flatpak", "run"])]
          == [(len(steam_wrappers), len(steam_wrappers) + 2), None])
    # A fake flatpak answers the launcher's ldd probe from markers in the library.
    flatpak = pathlib.Path(WORK) / "bin" / "flatpak"
    flatpak_calls = pathlib.Path(WORK) / "flatpak-calls"
    flatpak.parent.mkdir()
    flatpak.write_text(f"""#!/usr/bin/bash
printf '%s\\n' "$*" >>{flatpak_calls}
lib="${{@: -1}}"
grep -q libdisplay-info "$lib" && printf '\\tlibdisplay-info.so.3 => not found\\n'
grep -q GLIBC_2.43 "$lib" && echo "$lib: libc.so.6: version \\`GLIBC_2.43' not found (required by $lib)"
grep -q wl_fixes "$lib" && printf 'undefined symbol: wl_fixes_interface\\t(%s)\\n' "$lib"
grep -q not-dynamic "$lib" && {{ printf '\\tnot a dynamic executable\\n' >&2; exit 1; }}
exit 0
""")
    flatpak.chmod(0o755)
    app = [str(flatpak), "run", "org.App", "--fullscreen"]

    def flatpak_env(settings, preset={}):
        # flatpak_turnip's command for app with only preset's VK keys set, or None if it
        # changed the launcher's own environment
        for key in vk_keys:
            os.environ.pop(key, None)
        os.environ.update(preset)
        try:
            result = launch.flatpak_turnip(settings, app, 0, 2)
            return result if all(os.environ.get(key) == preset.get(key) for key in vk_keys) else None
        finally:
            for key in vk_keys:
                os.environ.pop(key, None)

    def last_flatpak_call():
        return flatpak_calls.read_text().splitlines()[-1]

    # the fake flatpak's sandbox sees the host's files
    at.FLATPAK_SYSTEM_DIR = turnip_root
    (good / at.FLATPAK_MANIFEST).write_text("{}")
    sandbox_manifest = str(at.FLATPAK_SYSTEM_DIR / "devel" / at.FLATPAK_MANIFEST)
    check("a flatpak gets a system variant from the GL.host extension",
          flatpak_env({"turnipDriver": "devel"})
          == [str(flatpak), "run",
              *(f"--env={key}={sandbox_manifest}" for key in vk_keys), "org.App", "--fullscreen"])
    sandbox_library = at.FLATPAK_SYSTEM_DIR / "devel" / "aarch64" / at.LIBRARY
    check("a system variant is checked with ldd in the app's own sandbox",
          last_flatpak_call() == f"run --command=ldd org.App -r {sandbox_library}")
    sandbox_library.write_bytes(b"libdisplay-info.so.3\0")
    check("a system variant that can't load in the app's runtime keeps the Flatpak default",
          flatpak_env({"turnipDriver": "devel"}) == app)
    sandbox_library.write_bytes(b"")
    for value in (None, "", "stable", "no-lib", "missing", "user:missing"):
        check(f"flatpak turnip {value!r} keeps the Flatpak default",
              flatpak_env({"turnipDriver": value}) == app)
    check("a flatpak gets a user driver with its folders exposed read-only",
          flatpak_env({"turnipDriver": "user:Banners.Turnip-1"})
          == [str(flatpak), "run",
              f"--filesystem={user_manifest.parent}:ro",
              f"--filesystem={user_root / 'Banners.Turnip-1'}:ro",
              *(f"--env={key}={user_manifest}" for key in vk_keys),
              "org.App", "--fullscreen"])
    library = user_root / "Banners.Turnip-1" / at.LIBRARY
    check("a user driver is checked with ldd in the app's own sandbox",
          last_flatpak_call() == f"run --filesystem={user_manifest.parent}:ro "
          f"--filesystem={library.parent}:ro --command=ldd org.App -r {library}")
    check("the ldd probe keeps the app's run options",
          flatpak_env({"turnipDriver": "user:Banners.Turnip-1"}) is not None
          and launch.flatpak_turnip({"turnipDriver": "user:Banners.Turnip-1"},
                                    [str(flatpak), "run", "--branch=beta", "org.App"], 0, 2)
          and last_flatpak_call().startswith("run --branch=beta --filesystem="))
    host_only = {
        "display-info": (b"libdisplay-info.so.3\0", "libdisplay-info.so.3 => not found"),
        "new-glibc": (b"GLIBC_2.43\0", "version `GLIBC_2.43' not found"),
        "new-wayland": (b"wl_fixes\0", "undefined symbol: wl_fixes_interface"),
        "not-dynamic": (b"not-dynamic\0", "not a dynamic executable"),
    }
    for folder, (content, problem) in host_only.items():
        (user_root / folder).mkdir()
        (user_root / folder / at.LIBRARY).write_bytes(arm64_glibc + content)
        check(f"user driver {folder!r} reports why it can't load in Flatpaks",
              problem in (at.flatpak_problem(app[:2], "org.App", [user_root / folder / at.LIBRARY],
                                             []) or ""))
        check(f"user driver {folder!r} still works for native games",
              turnip_env({"turnipDriver": "user:" + folder}) != dict.fromkeys(vk_keys))
        check(f"user driver {folder!r} keeps the Flatpak default",
              flatpak_env({"turnipDriver": "user:" + folder}) == app)
        shutil.rmtree(user_root / folder)
    check("a driver override in the env settings is passed into the flatpak",
          flatpak_env({"turnipDriver": "devel"}, {"VK_DRIVER_FILES": "/from-settings.json"})
          == [str(flatpak), "run", "--env=VK_DRIVER_FILES=/from-settings.json",
              "org.App", "--fullscreen"])
    check("a driver override naming host /usr files isn't passed into the flatpak",
          flatpak_env({}, {"VK_DRIVER_FILES": "/usr/share/vulkan/icd.d/x.json"}) == app)
    (good / at.FLATPAK_MANIFEST).unlink()
    check("a variant without a Flatpak build keeps the Flatpak default",
          flatpak_env({"turnipDriver": "devel"}) == app)
    os.environ["STEAM_COMPAT_SHADER_PATH"] = str(shader_path)
    vkd3d_dirs = set()
    for folder in ("has space (1)", "Banners.Turnip-1"):
        turnip_env({"turnipDriver": "user:" + folder})
        vkd3d_dirs.add(os.environ.pop("VKD3D_SHADER_CACHE_PATH", None))
    check("distinct user drivers get distinct vkd3d caches",
          len(vkd3d_dirs) == 2 and devel_cache not in vkd3d_dirs)
    del os.environ["STEAM_COMPAT_SHADER_PATH"]
    for key in vk_keys:
        os.environ.pop(key, None)
    launch.apply_perf({"env": {"VK_DRIVER_FILES": "/from-settings.json"}}, None)
    launch.apply_turnip({"turnipDriver": "devel"})
    check("a driver override in the env settings wins over the turnip setting",
          os.environ.get("VK_DRIVER_FILES") == "/from-settings.json"
          and "VK_ICD_FILENAMES" not in os.environ)
    os.environ["XDG_CACHE_HOME"] = WORK + "/a:b"
    check("a cache path that would split the manifest list falls back",
          turnip_env({"turnipDriver": "user:Banners.Turnip-1"}) == dict.fromkeys(vk_keys))
    os.environ["XDG_CACHE_HOME"] = WORK
    check("a user driver name does not resolve as a system variant",
          turnip_env({"turnipDriver": "Banners.Turnip-1"}) == dict.fromkeys(vk_keys))
    (good / "variant.json").write_text('{"label": "Devel", "version": "26.3.0-devel"}')
    (turnip_root / "no-lib" / "variant.json").write_text('{"label": "Broken"}')
    (turnip_root / "stable").mkdir()
    (turnip_root / "stable" / "variant.json").write_text('{"label": "Stable", "version": "26.2.3"}')
    listed = at.list_drivers(home)
    check("the picker lists exactly the drivers the launcher accepts",
          listed == [{"id": "stable", "label": "Stable", "version": "26.2.3"},
                     {"id": "devel", "label": "Devel", "version": "26.3.0-devel"},
                     {"id": "user:Banners.Turnip-1", "label": "Banners Linux", "version": "27.0.0-devel"},
                     {"id": "user:fifo-meta", "label": "fifo-meta", "version": ""},
                     {"id": "user:has space (1)", "label": "has space (1)", "version": ""},
                     {"id": "user:huge-meta", "label": "huge-meta", "version": ""}]
          and all(launch.turnip_manifests(driver["id"]) for driver in listed[1:]))
    (turnip_root / "stable" / "variant.json").unlink()
    check("stable is listed even without its version file",
          at.list_drivers(home)[0] == {"id": "stable", "label": "Stable", "version": ""})
    turnip_tweaks = {"global": {"turnipDriver": "devel"},
                     "games": {"620": {"turnipDriver": "stable"}, "730": {"nice": 1},
                               "840": {"enabled": False, "turnipDriver": "stable"}}}
    check("game stable overrides a global turnip variant",
          turnip_env(gt.merged_settings(turnip_tweaks, "620")) == dict.fromkeys(vk_keys))
    check("game without a turnip key inherits global",
          turnip_env(gt.merged_settings(turnip_tweaks, "730"))["VK_DRIVER_FILES"] == expected)
    check("disabled game override inherits global",
          turnip_env(gt.merged_settings(turnip_tweaks, "840"))["VK_DRIVER_FILES"] == expected)
finally:
    for key in vk_keys + cache_keys:
        os.environ.pop(key, None)
    os.environ.update(saved_vk)
    os.environ["HOME"] = saved_home

# --- armada-game-launch: HDR off --------------------------------------------
with patch.dict(os.environ, {"DXVK_HDR": "1"}):
    os.environ.pop("GAMESCOPE_WSI_DISABLE_HDR", None)
    for mode in ("game", "auto", "bogus"):
        launch.apply_hdr({"hdr": mode})
        check(f"hdr {mode} leaves the environment alone",
              os.environ["DXVK_HDR"] == "1" and "GAMESCOPE_WSI_DISABLE_HDR" not in os.environ)
    launch.apply_hdr({"hdr": "off"})
    check("hdr off replaces Steam's DXVK_HDR", os.environ["DXVK_HDR"] == "0")
    check("hdr off disables HDR in the WSI layer", os.environ["GAMESCOPE_WSI_DISABLE_HDR"] == "1")

# --- armada-game-launch: Firefox fills the screen in Game Mode ----------------
size = ["--width", "1280", "--height", "720"]
wrapped = ["/steam/reaper", "SteamLaunch", "AppId=1", "--"]
with patch.dict(os.environ, {"GAMESCOPE_WAYLAND_DISPLAY": "gamescope-0", "GDK_CORE_DEVICE_EVENTS": "1"}), \
        patch.object(launch, "screen_size", return_value=(1920, 1080)):
    os.environ.pop("MOZ_GTK_TITLEBAR_DECORATION", None)
    os.environ.pop("GDK_DPI_SCALE", None)
    for other in (["/usr/bin/game", "firefox"], ["/usr/bin/flatpak", "run", "org.App"], []):
        check(f"no size is added to {other}", launch.apply_app_fixup(other) == other
              and "MOZ_GTK_TITLEBAR_DECORATION" not in os.environ
              and "GDK_CORE_DEVICE_EVENTS" in os.environ)
    check("firefox opens at the screen's size",
          launch.apply_app_fixup(["/usr/bin/firefox", "https://a"])
          == ["/usr/bin/firefox", *size, "https://a"])
    check("firefox is found behind Steam's wrappers",
          launch.apply_app_fixup([*wrapped, "/usr/bin/firefox"])
          == [*wrapped, "/usr/bin/firefox", *size])
    check("firefox draws no frame around that",
          os.environ.pop("MOZ_GTK_TITLEBAR_DECORATION") == "system")
    check("firefox gets touch input", "GDK_CORE_DEVICE_EVENTS" not in os.environ)
    check("firefox is scaled up on a 1080p screen", os.environ.pop("GDK_DPI_SCALE") == "1.5")
    with patch.object(launch, "screen_size", return_value=(1024, 600)):
        check("firefox is never scaled down", launch.apply_app_fixup(["/usr/bin/firefox"])
              == ["/usr/bin/firefox", "--width", "1024", "--height", "600"]
              and os.environ.pop("GDK_DPI_SCALE") == "1")
    os.environ.pop("MOZ_GTK_TITLEBAR_DECORATION")
    os.environ.pop("GAMESCOPE_WAYLAND_DISPLAY")
    check("firefox keeps its own size outside gamescope",
          launch.apply_app_fixup(["/usr/bin/firefox"]) == ["/usr/bin/firefox"]
          and "MOZ_GTK_TITLEBAR_DECORATION" not in os.environ)

# --- armada-game-launch: %scale% in launch options ----------------------------
scaled = [*wrapped, "/x/App.AppImage", "--no-sandbox", "--scale=%scale%"]
unscaled = [*wrapped, "/x/App.AppImage", "--no-sandbox"]
with patch.dict(os.environ, {"GAMESCOPE_WAYLAND_DISPLAY": "gamescope-0"}), \
        patch.object(launch, "screen_size", return_value=(1080, 1920)) as measured:
    check("a command without %scale% is unchanged",
          launch.apply_scale(unscaled) == unscaled and not measured.called)
    os.environ["QT_SCALE_FACTOR"] = "%scale%"
    check("%scale% becomes the screen's scale in Game Mode",
          launch.apply_scale(scaled) == [*unscaled, "--scale=1.5"]
          and os.environ["QT_SCALE_FACTOR"] == "1.5")
    os.environ["QT_SCALE_FACTOR"] = "%scale%"
    measured.side_effect = OSError("no X display")
    check("an unknown screen size leaves the scale out",
          launch.apply_scale(scaled) == unscaled and "QT_SCALE_FACTOR" not in os.environ)
    measured.side_effect = None
    os.environ["QT_SCALE_FACTOR"] = "%scale%"
    os.environ.pop("GAMESCOPE_WAYLAND_DISPLAY")
    check("Desktop Mode leaves the scale out",
          launch.apply_scale(scaled) == unscaled and "QT_SCALE_FACTOR" not in os.environ)

# --- armada-game-launch: Firefox uses the system's libraries ------------------
steam_libs = "/steam/ubuntu12_64:/steam/linuxarm64"
with patch.dict(os.environ, {"STEAM_ROOT": "/steam", "LD_LIBRARY_PATH": steam_libs}):
    os.environ.pop("GAMESCOPE_WAYLAND_DISPLAY", None)
    for other in (["/usr/bin/game", "firefox"], ["/usr/bin/flatpak", "run", "org.App"], []):
        launch.drop_steam_libraries({}, other)
        check(f"Steam's libraries are kept for {other}", os.environ["LD_LIBRARY_PATH"] == steam_libs)
    launch.drop_steam_libraries({"env": {"LD_LIBRARY_PATH": steam_libs}}, ["/usr/bin/firefox"])
    check("a library path from the game's settings wins for firefox",
          os.environ["LD_LIBRARY_PATH"] == steam_libs)
    for command in (["/usr/bin/firefox"], [*wrapped, "/usr/bin/firefox"]):
        os.environ["LD_LIBRARY_PATH"] = f"/opt/mylibs:{steam_libs}"
        launch.drop_steam_libraries({"env": {"A": "1"}}, command)
        check(f"only Steam's libraries are dropped for {command}",
              os.environ["LD_LIBRARY_PATH"] == "/opt/mylibs")

# --- armada-game-launch: prefix links into other compat tools ---------------
links_root = pathlib.Path(WORK) / "foreign-links"
current = links_root / "current"
other = links_root / "other"
for tool in (current, other):
    (tool / "files/lib/wine/aarch64-windows").mkdir(parents=True)
    (tool / "files/share/default_pfx_arm64/drive_c/windows/system32").mkdir(parents=True)
    (tool / "proton").write_text("")
(current / "files/share/default_pfx_arm64/drive_c/windows/system32/kernel32.dll").write_text("")
compatdata = links_root / "compatdata"
sys32 = compatdata / "pfx/drive_c/windows/system32"
(sys32 / "drivers").mkdir(parents=True)
os.symlink(current, links_root / "current-link")
links = {
    # only the other tool ships it: dropped, even when the other tool is gone
    "wpcap.dll": f"{other}/files/lib/wine/aarch64-windows/wpcap.dll",
    "drivers/wdfldr.sys": f"{links_root}/removed/files/lib/wine/aarch64-windows/wdfldr.sys",
    "umu.exe": f"{links_root}/old/files/lib64/wine/umu.exe",
    # the current tool's own link, through a symlinked path
    "winepulse.drv": f"{links_root}/current-link/files/lib/wine/aarch64-windows/winepulse.drv",
    # in the current template: Proton relinks it
    "kernel32.dll": f"{other}/files/lib/wine/aarch64-windows/kernel32.dll",
    # the current tool's own link
    "icuuc68.dll": f"{current}/files/lib/wine/icu/aarch64-windows/icuuc68.dll",
    # not a Wine builtin
    "game.dll": "/opt/somewhere/game.dll",
}
for rel, target in links.items():
    os.symlink(target, sys32 / rel)
(sys32 / "native.dll").write_text("")
launch.drop_foreign_builtin_links({
    "STEAM_COMPAT_DATA_PATH": str(compatdata),
    "STEAM_COMPAT_TOOL_PATHS": f"{current}:{links_root}/runtime",
})
check("foreign builtin links dropped",
      not any(os.path.lexists(sys32 / rel) for rel in ("wpcap.dll", "drivers/wdfldr.sys", "umu.exe")))
check("other prefix files kept",
      all(os.path.lexists(sys32 / rel) for rel in ("kernel32.dll", "icuuc68.dll", "winepulse.drv", "game.dll", "native.dll")))
os.symlink(links["wpcap.dll"], sys32 / "wpcap.dll")
launch.drop_foreign_builtin_links({
    "STEAM_COMPAT_DATA_PATH": str(compatdata),
    "STEAM_COMPAT_TOOL_PATHS": f"{links_root}/runtime",
})
check("no Proton in the tool paths leaves the prefix alone", os.path.lexists(sys32 / "wpcap.dll"))
shutil.rmtree(current / "files/share/default_pfx_arm64")
launch.drop_foreign_builtin_links({
    "STEAM_COMPAT_DATA_PATH": str(compatdata),
    "STEAM_COMPAT_TOOL_PATHS": str(current),
})
check("a Proton without a prefix template leaves the prefix alone", os.path.lexists(sys32 / "wpcap.dll"))

# --- armada-game-launch: Decky plugin wrappers -------------------------------
import armada_launch_plugins

plugin_home = pathlib.Path(WORK) / "plugin-home"
(plugin_home / "homebrew/settings").mkdir(parents=True)


def plugin(folder, manifest, script=None, mode=0o755):
    d = plugin_home / "homebrew/plugins" / folder
    d.mkdir(parents=True)
    (d / "plugin.json").write_text(manifest if isinstance(manifest, str) else json.dumps(manifest))
    if script:
        target = plugin_home / script[2:] if script.startswith("~/") else d / script
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("#!/bin/sh\nexec \"$@\"\n")
        target.chmod(mode)


def wrapper(path, **extra):
    return {**extra, "armada": {"launch": {"wrapper": path}}}


plugin("b-lsfg", wrapper("~/.lsfg", name="LSFG"), "~/.lsfg")
plugin("a-vela", wrapper("bin/wrap", name="Vela"), "bin/wrap")
plugin("c-plain", {"name": "no armada block"})
plugin("d-broken", "{not json")
plugin("e-noexec", wrapper("wrap"), "wrap", mode=0o644)
plugin("f-missing", wrapper("/nonexistent/wrap"))
plugin("g-badtype", wrapper(["x"]))
plugin("h-badblock", {"armada": {"launch": "x"}})
vela = str(plugin_home / "homebrew/plugins/a-vela/bin/wrap")
lsfg = str(plugin_home / ".lsfg")
check("plugin wrappers: sorted, ~ and relative paths resolved, bad ones skipped",
      launch.plugin_wrappers(plugin_home) == [vela, lsfg])
check("a plugin without a name uses its folder",
      [p["name"] for p in armada_launch_plugins.declared(plugin_home)] == ["Vela", "LSFG", "e-noexec", "f-missing"])
check("no plugins dir means no wrappers", launch.plugin_wrappers(pathlib.Path(WORK) / "absent") == [])
loader = plugin_home / "homebrew/settings/loader.json"
loader.write_text(json.dumps({"disabled_plugins": ["LSFG"]}))
check("a plugin disabled in Decky is skipped", launch.plugin_wrappers(plugin_home) == [vela])
loader.write_text(json.dumps({"disabled_plugins": None}))
check("a bad disabled list skips nothing", launch.plugin_wrappers(plugin_home) == [vela, lsfg])

check("LSFG cleanup covers both wrapper names under ~, /home and /var/home",
      armada_launch_plugins.launch_option_tokens({"wrapper": "~/.lsfg", "path": "/var/home/armada/.lsfg"})
      == ["/home/armada/.lsfg", "/home/armada/lsfg", "/var/home/armada/.lsfg",
          "/var/home/armada/lsfg", "~/.lsfg", "~/lsfg"])
check("a relative wrapper has no bare token",
      armada_launch_plugins.launch_option_tokens({"wrapper": "wrap", "path": "/home/armada/homebrew/plugins/x/wrap"})
      == ["/home/armada/homebrew/plugins/x/wrap", "/var/home/armada/homebrew/plugins/x/wrap"])

with open(os.path.join(os.path.dirname(LIB), "../share/armada/plugin-features")) as f:
    check("the image lists launch.wrapper", "launch.wrapper" in f.read().split())

calls = []
with patch.object(launch, "plugin_wrappers", lambda: [vela, lsfg]), \
        patch.dict(os.environ):
    os.environ.pop(launch.WRAPPED_ENV, None)
    with patch.object(os, "execv", lambda path, argv: calls.append((path, argv, os.environ.get(launch.WRAPPED_ENV)))):
        launch.exec_plugin_wrappers(["/game", "-x"])
    check("wrappers exec in front of this script with the marker set",
          calls[0] == (vela, [vela, lsfg, os.path.abspath(sys.argv[0]), "/game", "-x"], "1"))
    os.environ.pop(launch.WRAPPED_ENV, None)
    tried = []

    def refuse(path, argv):
        tried.append(argv[:-1])
        raise OSError("exec format error")

    with patch.object(os, "execv", refuse):
        launch.exec_plugin_wrappers(["/game"])
    script = os.path.abspath(sys.argv[0])
    check("a wrapper that cannot start does not drop the next one", tried == [[vela, lsfg, script], [lsfg, script]])
    check("failed wrapper execs clear the marker", launch.WRAPPED_ENV not in os.environ)

# --- armada-game-launch: explicit affinity reset ----------------------------
saved = os.sched_getaffinity(0)
topology_keys = ("WINE_CPU_TOPOLOGY", "PROTON_CPU_TOPOLOGY")
saved_topology = {key: os.environ[key] for key in topology_keys if key in os.environ}
try:
    restricted = set(list(saved)[:2]) if len(saved) > 2 else saved
    os.sched_setaffinity(0, restricted)
    for key in topology_keys:
        os.environ.pop(key, None)
    launch.apply_perf({}, None)  # session socket warning on stderr is fine
    check("wrapper resets inherited mask", os.sched_getaffinity(0) == set(ap.online_cpus()))
    check("no topology without cores", all(key not in os.environ for key in topology_keys))
    launch.apply_perf({"cores": "7,3-6"}, None)
    check("ordered topology derived", os.environ.get("WINE_CPU_TOPOLOGY") == "5:7,3,4,5,6")
    check("Proton override matches Wine topology",
          os.environ.get("PROTON_CPU_TOPOLOGY") == "5:7,3,4,5,6")
    check("cores mask applied", os.sched_getaffinity(0) == {3, 4, 5, 6, 7})
    for key in topology_keys:
        os.environ.pop(key, None)
    launch.apply_perf({"cores": "big", "scheduler": "cosmos"}, None)
    check("cosmos skips hard mask", os.sched_getaffinity(0) == set(ap.online_cpus()))
    # a malformed env name must not abort the rest of the launch path
    os.sched_setaffinity(0, restricted)
    os.environ.pop("GOODVAR", None)
    launch.apply_perf({"env": {"BAD=NAME": "x", "GOODVAR": "1"}, "cores": "7,3-6"}, None)
    check("bad env entry contained", os.environ.get("GOODVAR") == "1")
    check("launch path survives bad env", os.sched_getaffinity(0) == {3, 4, 5, 6, 7})
    os.environ.pop("GOODVAR", None)
    for explicit in (
            {"WINE_CPU_TOPOLOGY": "2:6,7"},
            {"PROTON_CPU_TOPOLOGY": "2:7,6"},
            {"WINE_CPU_TOPOLOGY": "1:6", "PROTON_CPU_TOPOLOGY": "1:7"}):
        for source in ("inherited", "settings"):
            for key in topology_keys:
                os.environ.pop(key, None)
            settings = {"cores": "7,3-6"}
            if source == "inherited":
                os.environ.update(explicit)
            else:
                settings["env"] = explicit
            launch.apply_perf(settings, None)
            expected = explicit.get("PROTON_CPU_TOPOLOGY", explicit.get("WINE_CPU_TOPOLOGY"))
            check(f"{source} topology overrides preserved: {explicit}",
                  all(os.environ.get(key) == explicit.get(key, expected) for key in topology_keys))
    for key in topology_keys:
        os.environ.pop(key, None)
    launch.apply_perf({"cores": "6-7", "wineTopology": False}, None)
    check("disabled topology exports neither variable",
          all(key not in os.environ for key in topology_keys))
    check("disabled topology still pins cores", os.sched_getaffinity(0) == {6, 7})
finally:
    os.sched_setaffinity(0, saved)
    for key in topology_keys:
        os.environ.pop(key, None)
    os.environ.update(saved_topology)

# --- device-env: topology emission + empty-override semantics ---------------
device_env_script = os.path.join(ROOT, "system_files/usr/libexec/armada/device-env")
devices_dir = os.path.join(ROOT, "system_files/usr/lib/armada/devices")

def run_device_env(model, extra_env=None):
    env = dict(os.environ, ARMADA_DEVICE_DIR=devices_dir, ARMADA_MODEL=model)
    env.update(extra_env or {})
    out = subprocess.check_output(["bash", device_env_script], env=env, text=True)
    return dict(line.split("=", 1) for line in out.splitlines() if "=" in line)

odin3 = run_device_env("AYN Odin 3")
check("device-env SM8750 big", odin3.get("ARMADA_BIG_CORES") == "0-7")
check("device-env SM8750 prime", odin3.get("ARMADA_PRIME_CORES") == "6-7")
check("device-env SM8750 irq unrestricted", odin3.get("ARMADA_IRQ_CORES") == "''")
check("device-env Proton defaults",
      odin3.get("ARMADA_PROTON_DEFAULTS") ==
      "proton_11-arm64:proton-experimental-arm64")
thor = run_device_env("AYN Thor")
check("device-env SM8550 irq littles", thor.get("ARMADA_IRQ_CORES") == "0-2")
duo = run_device_env("Retroid Pocket Duo")
duo_lite_plus = run_device_env("Retroid Pocket Duo Lite Plus")
check("device-env Duo OLED backlights",
      duo.get("ARMADA_PRIMARY_BACKLIGHT") == "ae94000.dsi.0" and
      duo.get("ARMADA_SECONDARY_BACKLIGHT") == "ae96000.dsi.0")
check("device-env Duo Lite Plus LCD backlights",
      duo_lite_plus.get("ARMADA_DEVICE_ID") == "retroid-pocket-duo-lite-plus" and
      duo_lite_plus.get("ARMADA_PRIMARY_BACKLIGHT") == "backlight-top" and
      duo_lite_plus.get("ARMADA_SECONDARY_BACKLIGHT") == "backlight-bottom")
for profile in (duo, duo_lite_plus):
    check(f"device-env {profile['ARMADA_DEVICE_ID']} SM7750",
          profile.get("ARMADA_SOC_CLASS") == "SM7750" and
          profile.get("ARMADA_BIG_CORES") == "3-7" and
          profile.get("ARMADA_PRIME_CORES") == "7" and
          profile.get("ARMADA_IRQ_CORES") == "0-2")
    check(f"device-env {profile['ARMADA_DEVICE_ID']} display routing",
          profile.get("ARMADA_PRIMARY_CONNECTOR") == "DSI-1" and
          profile.get("ARMADA_SECONDARY_CONNECTOR") == "DSI-2" and
          profile.get("ARMADA_PRIMARY_TOUCHSCREEN") == "top_touchscreen" and
          profile.get("ARMADA_SECONDARY_TOUCHSCREEN") == "bottom_touchscreen" and
          profile.get("ARMADA_PANEL_ORIENTATION") == "left" and
          profile.get("ARMADA_SECONDARY_PANEL_ORIENTATION") == "normal")
thor_override = run_device_env("AYN Thor", {"ARMADA_IRQ_CORES": ""})
check("device-env explicit-empty override honored",
      thor_override.get("ARMADA_IRQ_CORES") == "''")
pocket_ds = run_device_env("AYANEO Pocket DS")
check("device-env Pocket DS enables sync suspend",
      pocket_ds.get("ARMADA_SYNC_SUSPEND") == "1")
pocket5 = run_device_env("Retroid Pocket 5")
check("device-env SM8250 Proton defaults",
      pocket5.get("ARMADA_PROTON_DEFAULTS") ==
      "proton_11-arm64:proton-experimental-arm64")
mangmi = run_device_env("MANGMI Air Y Pro")
check("device-env MANGMI profile",
      mangmi.get("ARMADA_DEVICE_ID") == "mangmi-air-y-pro" and
      mangmi.get("ARMADA_SOC_CLASS") == "SM8250" and
      mangmi.get("ARMADA_GAMESCOPE_FAKE_OUTPUT_MM") == "120x90" and
      mangmi.get("ARMADA_IP_TARGETS") == "deck-uhid\\,ds5")
pocket_max = run_device_env("MANGMI Pocket Max")
check("device-env MANGMI Pocket Max profile",
      pocket_max.get("ARMADA_DEVICE_ID") == "mangmi-pocket-max" and
      pocket_max.get("ARMADA_SOC_CLASS") == "SM8250" and
      pocket_max.get("ARMADA_PANEL_ORIENTATION") == "left" and
      pocket_max.get("ARMADA_IP_TARGETS") == "ds5")
pocket_micro2 = run_device_env("AYANEO Pocket MICRO 2")
check("device-env AYANEO Pocket MICRO 2 profile",
      pocket_micro2.get("ARMADA_DEVICE_ID") == "ayaneo-pocket-micro2" and
      pocket_micro2.get("ARMADA_SOC_CLASS") == "SM8250" and
      pocket_micro2.get("ARMADA_PANEL_ORIENTATION") == "right" and
      pocket_micro2.get("ARMADA_GAMESCOPE_FAKE_OUTPUT_MM") == "177x118")
check("device-env PM2 stock GPU max", pocket_micro2.get("ARMADA_GPU_STOCK_MAX_MHZ") == "587")
check("device-env RP5 stock GPU max", pocket5.get("ARMADA_GPU_STOCK_MAX_MHZ") == "587")
check("device-env SM8750 stock GPU max empty", odin3.get("ARMADA_GPU_STOCK_MAX_MHZ") == "''")
override_devices = os.path.join(WORK, "devices")
shutil.copytree(devices_dir, override_devices)
with open(os.path.join(override_devices, "ayaneo-pocket-micro2.conf"), "a") as f:
    f.write("ARMADA_GPU_STOCK_MAX_MHZ=670\n")
pocket_micro2_override = run_device_env("AYANEO Pocket MICRO 2", {"ARMADA_DEVICE_DIR": override_devices})
check("device-env device conf overrides stock GPU max",
      pocket_micro2_override.get("ARMADA_GPU_STOCK_MAX_MHZ") == "670")

# --- armada-powerd: config parsing ------------------------------------------
powerd = load_script("armada-powerd")
factory = os.path.join(ROOT, "system_files/usr/share/armada/power-profiles.conf")
powerd.FACTORY_CONFIG_FILE = powerd.Path(factory)
powerd.CONFIG_FILE = powerd.Path(os.path.join(WORK, "no-such-etc.conf"))
power = powerd.ArmadaPower.__new__(powerd.ArmadaPower)
parsed = power.parse_config()
(default_profile, underclocks, fan_curves, profile_config, fan_config,
 suspend_config, system_config) = parsed
check("factory default profile", default_profile == "balanced")
check("factory has 3 fan curves", len(fan_curves) == 3)
check("profiles keep governor", profile_config["performance"]["cpu_governor"] == "performance")
check("no [system] -> irq auto", system_config["irq_cores"] == "auto")
check("underclock tables parsed", "SM8550" in underclocks and "SM8750" in underclocks)

etc = os.path.join(WORK, "etc-power.conf")
with open(etc, "w") as f:
    f.write("[system]\nirq_cores=0-2\n")
powerd.CONFIG_FILE = powerd.Path(etc)
check("[system] override parsed", power.parse_config()[6]["irq_cores"] == "0-2")

# --- armada-powerd: governor tunables ---------------------------------------
tunables = system_config["governor_tunables"]
check("factory conservative tunables",
      tunables.get("conservative") == {"freq_step": "10", "sampling_down_factor": "10",
                                       "up_threshold": "80"})
check("factory ondemand tunables",
      tunables.get("ondemand") == {"up_threshold": "60", "sampling_down_factor": "10"})
gov_etc = os.path.join(WORK, "etc-governor.conf")
with open(gov_etc, "w") as f:
    f.write("[governor.conservative]\nfreq_step=25\nup_threshold=../x\n"
            "[governor.../evil]\nfoo=1\n[governor.ondemand]\nbad-key=5\n")
powerd.CONFIG_FILE = powerd.Path(gov_etc)
gov_override = power.parse_config()[6]["governor_tunables"]
powerd.CONFIG_FILE = powerd.Path(etc)
# a bad /etc value replaces the factory one in the merge, so it's skipped
# and the kernel keeps its own default for that tunable
check("/etc governor tunables merge over factory",
      gov_override["conservative"] == {"freq_step": "25", "sampling_down_factor": "10"})
check("unsafe governor names dropped", not any("/" in g or "." in g for g in gov_override))
check("unsafe tunable names dropped", "bad-key" not in gov_override["ondemand"])

gov_tree = os.path.join(WORK, "gov-sys")
gov_policy = powerd.Path(gov_tree, "policy3")
os.makedirs(gov_policy / "conservative")
(gov_policy / "scaling_available_governors").write_text("conservative ondemand performance\n")
(gov_policy / "scaling_governor").write_text("performance\n")
for name, value in (("freq_step", "5"), ("sampling_down_factor", "1"), ("up_threshold", "80"),
                    ("down_threshold", "20")):
    (gov_policy / "conservative" / name).write_text(value + "\n")
gov_power = powerd.ArmadaPower.__new__(powerd.ArmadaPower)
gov_power.system_config = {"governor_tunables": tunables}
gov_power.write_governor(gov_policy, "conservative")
check("conservative tunables written after governor switch",
      [(gov_policy / "conservative" / n).read_text().strip()
       for n in ("freq_step", "sampling_down_factor", "up_threshold", "down_threshold")]
      == ["10", "10", "80", "20"])
# no per-policy dir: tunables live in the shared cpufreq/<governor> dir
os.makedirs(os.path.join(gov_tree, "ondemand"))
for name in ("up_threshold", "sampling_down_factor"):
    powerd.Path(gov_tree, "ondemand", name).write_text("95\n")
gov_power.write_governor(gov_policy, "ondemand")
check("ondemand tunables written to the global dir",
      powerd.Path(gov_tree, "ondemand", "up_threshold").read_text().strip() == "60"
      and powerd.Path(gov_tree, "ondemand", "sampling_down_factor").read_text().strip() == "10")
gov_power.write_governor(gov_policy, "performance")
check("governors without tunables are left alone",
      (gov_policy / "scaling_governor").read_text().strip() == "performance")
no_config = powerd.ArmadaPower.__new__(powerd.ArmadaPower)
no_config.write_governor(gov_policy, "conservative")
check("write_governor works before config is loaded",
      (gov_policy / "scaling_governor").read_text().strip() == "conservative")

power.system_config = {"irq_cores": "auto"}
power.env = {"ARMADA_IRQ_CORES": "0-2"}
check("irq auto mask", power.irq_mask() == 0b111)
power.env = {"ARMADA_IRQ_CORES": ""}
full_mask = sum(1 << c for c in ALL)
check("irq auto empty = all", power.irq_mask() == full_mask)
power.system_config = {"irq_cores": "garbage!"}
check("irq bad falls back to all", power.irq_mask() == full_mask)
power.system_config = {}
power.kernel_settings = {}
kernel_files = [pathlib.Path(WORK, name) for name in ("cpumask", "posted-start", "commit-on-cpu")]
powerd.WORKQUEUE_CPUMASK = kernel_files[0]
ap.DISPLAY_SWITCHES.update(zip(ap.DISPLAY_SWITCHES, kernel_files[1:]))
pacing_on = {"workerCores": [3, 4, 5, 6, 7], "hardwareFlipQueue": True, "sameCoreDisplayCommit": True}
power.apply_frame_pacing(pacing_on)
check("frame pacing skipped without kernel support", not any(f.exists() for f in kernel_files))
for f in kernel_files:
    f.write_text("old")
power.apply_frame_pacing({})
check("kernel settings stay untouched until turned on", all(f.read_text() == "old" for f in kernel_files))
with patch.object(powerd.Path, "write_text", side_effect=OSError):
    power.apply_frame_pacing(pacing_on)
# The first row also shows that a failed write is tried again.
for state, expected in ((pacing_on, ["f8", "1", "1"]), (pacing_on, ["old"] * 3), ({}, [f"{full_mask:x}", "0", "0"])):
    for f in kernel_files:
        f.write_text("old")
    power.apply_frame_pacing(state)
    check(f"kernel settings for {state}", [f.read_text().strip() for f in kernel_files] == expected)

factory_parser = configparser.ConfigParser()
factory_parser.read(factory)
check("factory profiles carry no _mhz keys",
      not any(factory_parser.has_option(section, key)
              for section in factory_parser.sections()
              for key in ("gpu_max_mhz", "gpu_min_mhz", "cpu_max_mhz")))
check("factory profiles carry no cpu_max_policy keys",
      not any(key.startswith("cpu_max_policy")
              for section in factory_parser.sections() if section.startswith("profile.")
              for key in factory_parser.options(section)))

sysfs = os.path.join(WORK, "sys")
fake_gpu = os.path.join(sysfs, "class/devfreq/3d00000.gpu")
os.makedirs(fake_gpu)
with open(os.path.join(fake_gpu, "available_frequencies"), "w") as f:
    f.write("305000000 400000000 441600000 490000000 525000000 587000000 650000000 670000000 "
            "700000000 725000000 750000000 800000000 855000000 905000000 925000000\n")
with open(os.path.join(fake_gpu, "governor"), "w") as f:
    f.write("simple_ondemand\n")
fake_cpufreq = os.path.join(sysfs, "devices/system/cpu/cpufreq")
ladder0 = "300000 1075200 1171200 1420800 1612800 1804800"
ladder4 = "710400 1497600 1612800 1804800 2419200"
ladder7 = "844800 1670400 1785600 2841600"


def write_policies(cpufreq, policies):
    for policy, freqs, related in policies:
        os.makedirs(os.path.join(cpufreq, policy))
        with open(os.path.join(cpufreq, policy, "scaling_available_frequencies"), "w") as f:
            f.write(freqs + "\n")
        if related is not None:
            with open(os.path.join(cpufreq, policy, "related_cpus"), "w") as f:
                f.write(related + "\n")


write_policies(fake_cpufreq, (("policy0", ladder0, "0 1 2 3"),
                              ("policy4", ladder4, "4 5 6"),
                              ("policy7", ladder7, "7")))
sys8550 = os.path.join(WORK, "sys8550")
fake_cpufreq8550 = os.path.join(sys8550, "devices/system/cpu/cpufreq")
write_policies(fake_cpufreq8550, (("policy0", ladder0, "0 1 2"),
                                  ("policy3", ladder4, "3 4 5 6"),
                                  ("policy7", ladder7, None)))
sys8250 = os.path.join(WORK, "sys8250")
write_policies(os.path.join(sys8250, "devices/system/cpu/cpufreq"),
               (("policy0", "300000 1075200 1708800 1804800", "0 1 2 3"),
                ("policy4", "710400 1478400 1862400 2246400 2419200", "4 5 6"),
                ("policy7", "844800 1862400 2073600 3091200", "7")))


def use_tree(path):
    power.cpu_policies = sorted(powerd.Path(path, "devices/system/cpu/cpufreq").glob("policy*"))


power.gpu = powerd.Path(fake_gpu)
use_tree(sysfs)
limits_etc = os.path.join(WORK, "etc-limits.conf")


def load_limits(etc_text="", env=None):
    with open(limits_etc, "w") as f:
        f.write(etc_text)
    powerd.CONFIG_FILE = powerd.Path(limits_etc)
    parsed_limits = power.parse_config()
    power.underclock_config = parsed_limits[1]
    power.profile_config = parsed_limits[3]
    power.env = env or {"ARMADA_SOC_CLASS": "SM8250", "ARMADA_GPU_STOCK_MAX_MHZ": "587"}
    power.profile = "balanced"
    power.apply_underclock_refs()
    return power.profile_config


def gpu_limits(profile):
    power.profile = profile
    return power.resolved_gpu_auto_limits()


def cpu_caps(profile):
    power.profile = profile
    return power.resolved_cpu_caps()


mhz_profiles = load_limits("[profile.eco]\ngpu_max_mhz=490\n")
check("gpu_max_mhz parsed", mhz_profiles["eco"].get("gpu_max_mhz") == 490)
check("absent _mhz parses as None",
      "gpu_max_mhz" in mhz_profiles["balanced"] and mhz_profiles["balanced"]["gpu_max_mhz"] is None)
ratio_half = load_limits("[profile.eco]\ngpu_max=0.5\n")
ratio_half_target = gpu_limits("eco")
for bad in ("abc", "0", "-5", "nan", "inf"):
    bad_log = io.StringIO()
    try:
        with contextlib.redirect_stderr(bad_log):
            bad_profiles = load_limits(f"[profile.eco]\ngpu_max_mhz={bad}\ngpu_max=0.5\n")
        check(f"gpu_max_mhz={bad} parses as None", bad_profiles["eco"]["gpu_max_mhz"] is None)
        check(f"gpu_max_mhz={bad} falls back to gpu_max ratio", gpu_limits("eco") == ratio_half_target)
        check(f"gpu_max_mhz={bad} logs a warning", f"gpu_max_mhz={bad}" in bad_log.getvalue())
    except ValueError as exc:
        check(f"gpu_max_mhz={bad} falls back to gpu_max ratio ({exc})", False)

fallback_etc = os.path.join(WORK, "etc-fallback.conf")
with open(fallback_etc, "w") as f:
    f.write("[profile.eco]\ngpu_max_mhz=abc\ngpu_max=0.5\n")
powerd.CONFIG_FILE = powerd.Path(fallback_etc)
with contextlib.redirect_stderr(io.StringIO()):
    power.load_config()
check("powerd invalid gpu_max_mhz keeps /etc", os.path.exists(fallback_etc))
check("powerd invalid gpu_max_mhz keeps gpu_max ratio", power.profile_config["eco"]["gpu_max"] == 0.5)

with open(fallback_etc, "w") as f:
    f.write("[profile.eco]\ngpu_max=nan\n")
with contextlib.redirect_stderr(io.StringIO()):
    power.load_config()
factory_gpu_max = power.parse_config(include_user=False)[3]["eco"]["gpu_max"]
check("powerd non finite ratio restores factory", power.profile_config["eco"]["gpu_max"] == factory_gpu_max)
check("powerd non finite ratio removes /etc", not os.path.exists(fallback_etc))
check("powerd non finite ratio keeps a backup",
      any(powerd.Path(WORK).glob("etc-fallback.conf.invalid-*")))

load_limits()
check("SM8250 balanced GPU max is stock", gpu_limits("balanced")[1] == 587000000)
check("SM8250 eco GPU max is ratio of stock", gpu_limits("eco")[1] == 441600000)
check("SM8250 performance GPU min clamped to stock", gpu_limits("performance") == (587000000, 587000000))
load_limits("[profile.eco]\ngpu_max_mhz=700\n")
check("gpu_max_mhz above stock", gpu_limits("eco")[1] == 700000000)
load_limits("[profile.eco]\ngpu_max_mhz=441\n")
check("gpu_max_mhz floor semantics", gpu_limits("eco")[1] == 441600000)
load_limits(env={"ARMADA_SOC_CLASS": "SM8250", "ARMADA_GPU_STOCK_MAX_MHZ": ""})
check("empty stock GPU max uses ladder top", gpu_limits("balanced")[1] == 925000000)
check("empty stock GPU max eco ratio of top", gpu_limits("eco")[1] == 725000000)
check("empty stock GPU max performance uses ladder top", gpu_limits("performance") == (925000000, 925000000))

load_limits("[profile.eco]\ngpu_min_mhz=490\ngpu_max_mhz=587\n")
check("gpu_min_mhz parsed", power.profile_config["eco"].get("gpu_min_mhz") == 490)
check("gpu_min_mhz sets the GPU floor", gpu_limits("eco") == (490000000, 587000000))
load_limits("[profile.eco]\ngpu_min_mhz=490\n")
check("gpu_min_mhz clamped to GPU max", gpu_limits("eco") == (441600000, 441600000))
load_limits("[profile.eco]\ngpu_min=0.5\n")
check("gpu_min ratio of stock GPU max", gpu_limits("eco")[0] == 305000000)
load_limits("[profile.balanced]\ngpu_min=0.8\n")
check("gpu_min ratio floor semantics", gpu_limits("balanced")[0] == 441600000)
check("absent gpu_min_mhz parses as None",
      "gpu_min_mhz" in power.profile_config["balanced"] and power.profile_config["balanced"]["gpu_min_mhz"] is None)
try:
    with contextlib.redirect_stderr(io.StringIO()):
        load_limits("[profile.eco]\ngpu_min_mhz=0\n")
    check("gpu_min_mhz=0 parses as None", power.profile_config["eco"]["gpu_min_mhz"] is None)
    check("gpu_min_mhz=0 falls back to gpu_min ratio", gpu_limits("eco")[0] == 305000000)
except ValueError as exc:
    check(f"gpu_min_mhz=0 parses as None ({exc})", False)

generic_env = {"ARMADA_SOC_CLASS": "", "ARMADA_GPU_STOCK_MAX_MHZ": "587"}
load_limits(env=generic_env)
check("unknown class eco cpu_max ratio caps",
      cpu_caps("eco") == {"policy0": 1171200, "policy4": 1497600, "policy7": 1785600})
load_limits("[profile.eco]\ncpu_max=0.64\n", env=generic_env)
check("unknown class eco cpu_max 0.64 differs on silver only",
      cpu_caps("eco") == {"policy0": 1075200, "policy4": 1497600, "policy7": 1785600})
load_limits("[profile.eco]\ncpu_max_policy7=1670400\n", env=generic_env)
check("unknown class explicit cpu_max_policy7 applies",
      cpu_caps("eco") == {"policy0": 1171200, "policy4": 1497600, "policy7": 1670400})
load_limits(env=generic_env)
check("unknown class performance caps are tops",
      cpu_caps("performance") == {"policy0": 1804800, "policy4": 2419200, "policy7": 2841600})

use_tree(sys8250)
sm8250_env = {"ARMADA_SOC_CLASS": "SM8250", "ARMADA_GPU_STOCK_MAX_MHZ": "587"}
load_limits(env=sm8250_env)
check("SM8250 eco large caps",
      cpu_caps("eco") == {"policy0": 1708800, "policy4": 1478400, "policy7": 1862400})
check("SM8250 balanced medium caps",
      cpu_caps("balanced") == {"policy0": 1804800, "policy4": 1862400, "policy7": 2073600})
check("SM8250 performance caps are tops",
      cpu_caps("performance") == {"policy0": 1804800, "policy4": 2419200, "policy7": 3091200})
load_limits("[profile.eco]\ncpu_max=0.65\n", env=sm8250_env)
check("SM8250 eco ignores cpu_max ratio",
      cpu_caps("eco") == {"policy0": 1708800, "policy4": 1478400, "policy7": 1862400})
load_limits("[profile.eco]\ncpu_underclock=none\ncpu_max=0.65\n", env=sm8250_env)
check("SM8250 eco none ignores cpu_max ratio",
      cpu_caps("eco") == {"policy0": 1804800, "policy4": 2419200, "policy7": 3091200})
load_limits("[profile.eco]\ncpu_max_policy7=2073600\n", env=sm8250_env)
check("SM8250 explicit cpu_max_policy7 wins over the table",
      cpu_caps("eco") == {"policy0": 1708800, "policy4": 1478400, "policy7": 2073600})
use_tree(sysfs)

use_tree(sys8550)
sm8550_env = {"ARMADA_SOC_CLASS": "SM8550"}
load_limits(env=sm8550_env)
check("SM8550 eco large caps",
      cpu_caps("eco") == {"policy0": 1420800, "policy3": 1612800, "policy7": 1785600})
check("SM8550 balanced medium caps",
      cpu_caps("balanced") == {"policy0": 1420800, "policy3": 1804800, "policy7": 1785600})
check("SM8550 performance caps are tops",
      cpu_caps("performance") == {"policy0": 1804800, "policy3": 2419200, "policy7": 2841600})
load_limits("[profile.eco]\ncpu_underclock=none\n", env=sm8550_env)
check("SM8550 eco none ignores cpu_max ratio",
      cpu_caps("eco") == {"policy0": 1804800, "policy3": 2419200, "policy7": 2841600})
load_limits("[profile.eco]\ncpu_underclock=custom\ncpu_max_policy0=1171200\n"
            "cpu_max_policy3=1497600\ncpu_max_policy7=1670400\n", env=sm8550_env)
check("SM8550 custom uses explicit keys",
      cpu_caps("eco") == {"policy0": 1171200, "policy3": 1497600, "policy7": 1670400})
load_limits("[profile.eco]\ncpu_underclock=custom\n", env=sm8550_env)
check("SM8550 custom without keys is tops",
      cpu_caps("eco") == {"policy0": 1804800, "policy3": 2419200, "policy7": 2841600})
load_limits("[profile.eco]\ncpu_underclock=large\ncpu_max_policy7=1670400\n", env=sm8550_env)
check("SM8550 partial keys merge with the table",
      cpu_caps("eco") == {"policy0": 1420800, "policy3": 1612800, "policy7": 1670400})
load_limits("[underclock.SM8550.custom]\ncpu_max_policy0=1171200\ncpu_max_policy3=1497600\n"
            "cpu_max_policy7=1670400\n[profile.eco]\ncpu_underclock=custom\n", env=sm8550_env)
check("SM8550 custom ignores an underclock custom table",
      cpu_caps("eco") == {"policy0": 1804800, "policy3": 2419200, "policy7": 2841600})
try:
    load_limits("[profile.eco]\ncpu_underclock=bogus\n", env=sm8550_env)
    check("SM8550 unknown underclock level is tops",
          cpu_caps("eco") == {"policy0": 1804800, "policy3": 2419200, "policy7": 2841600})
except Exception as exc:
    check(f"SM8550 unknown underclock level loads ({exc})", False)
use_tree(sysfs)
load_limits()


class FakeVariant:
    def __init__(self, signature, value):
        self.signature = signature
        self.value = value

    def unpack(self):
        return self.value

    def get_uint32(self):
        return self.value

    def get_string(self):
        return self.value


powerd.GLib = type("FakeGLib", (), {"Variant": FakeVariant})
powerd.STATE_FILE = powerd.Path(os.path.join(WORK, "powerd-state"))
power.mode_profiles = {"game": "balanced", "desktop": "balanced"}
emitted = []
power.emit_properties = lambda changed: emitted.append({k: v.unpack() for k, v in changed.items()})
power.gpu_manual_shown = {}


def gpu_prop(prop):
    return power.get_property(prop).unpack()


def gpu_file(name):
    with open(os.path.join(fake_gpu, name)) as f:
        return f.read().strip()


def gpu_pinned():
    return (gpu_file("governor"), int(gpu_file("min_freq")), int(gpu_file("max_freq")))


def manual_max(profile):
    power.profile = profile
    return gpu_prop("ManualGpuClockMax")


def switch_profile(profile):
    power.profile = profile
    power.apply_profile()


load_limits()
power.gpu_level = "auto"
power.manual_gpu_clock = 0
power.connection = None
check("manual GPU max is ladder top on balanced", manual_max("balanced") == 925)
check("manual GPU max ignores eco cap", manual_max("eco") == 925)
check("manual GPU min is ladder floor", gpu_prop("ManualGpuClockMin") == 305)

load_limits()
power.set_property("GpuPerformanceLevel", FakeVariant("s", "manual"))
power.set_property("ManualGpuClock", FakeVariant("u", 900))
check("manual 900 overrides balanced cap", gpu_pinned() == ("userspace", 905000000, 905000000))
check("manual 900 reads back as OPP", gpu_prop("ManualGpuClock") == 905)

power.connection = object()
emitted.clear()
switch_profile("eco")
check("manual 900 kept on eco switch", gpu_pinned() == ("userspace", 905000000, 905000000))
check("eco switch keeps explicit manual clock",
      all(e.get("ManualGpuClock", 905) == 905 and e.get("ManualGpuClockMax", 925) == 925 for e in emitted))
load_limits("[profile.eco]\ngpu_max_mhz=490\n")
switch_profile("eco")
check("manual 900 kept under gpu_max_mhz", gpu_pinned() == ("userspace", 905000000, 905000000))

load_limits()
power.manual_gpu_clock = 0
emitted.clear()
switch_profile("eco")
check("unset manual follows eco cap", gpu_pinned() == ("userspace", 441600000, 441600000))
check("eco switch emits unset manual clock", emitted and emitted[-1].get("ManualGpuClock") == 441)
power.set_property("ManualGpuClock", FakeVariant("u", 442))
check("manual 442 pinned to eco OPP", gpu_pinned() == ("userspace", 441600000, 441600000))

load_limits()
power.connection = None
power.set_property("ManualGpuClock", FakeVariant("u", 490))
check("manual 490 pinned", gpu_pinned() == ("userspace", 490000000, 490000000))
check("manual 490 reads back", gpu_prop("ManualGpuClock") == 490)
switch_profile("performance")
check("manual 490 kept on performance", gpu_pinned() == ("userspace", 490000000, 490000000))
switch_profile("balanced")
check("manual 490 kept on balanced", gpu_pinned() == ("userspace", 490000000, 490000000))

load_limits(env={"ARMADA_SOC_CLASS": "SM8250", "ARMADA_GPU_STOCK_MAX_MHZ": ""})
check("manual GPU max without stock is ladder top", gpu_prop("ManualGpuClockMax") == 925)
power.set_property("ManualGpuClock", FakeVariant("u", 900))
check("manual 900 without stock picks closest", gpu_pinned() == ("userspace", 905000000, 905000000))

load_limits()
switch_profile("balanced")
power.manual_gpu_clock = 0
power.set_property("GpuPerformanceLevel", FakeVariant("s", "auto"))
power.set_property("GpuPerformanceLevel", FakeVariant("s", "manual"))
check("manual without request applies cap", gpu_pinned() == ("userspace", 587000000, 587000000))
check("manual without request reads back cap", gpu_prop("ManualGpuClock") == 587)
power.set_property("ManualGpuClock", FakeVariant("u", 640))
check("manual 640 goes above cap", gpu_pinned() == ("userspace", 650000000, 650000000))
power.set_property("GpuPerformanceLevel", FakeVariant("s", "auto"))
check("auto restores ondemand", gpu_pinned() == ("simple_ondemand", 305000000, 587000000))

# --- armada-control: PerfManager lifecycle ----------------------------------
control = load_script("armada-control")
gt.OVERRIDES_CONFIG = pathlib.Path(os.path.join(WORK, "game-tweaks.json"))
ap.STATE_FILE = ap.pathlib.Path(os.path.join(WORK, "perf-state.json"))
ap.device_env = lambda: dict(ENV)
AUTO_HDR_CONTROL = control.armada_auto_hdr.CONTROL
AUTO_HDR_ENABLE = (AUTO_HDR_CONTROL, "1")
AUTO_HDR_DISABLE = (AUTO_HDR_CONTROL, "0")

def auto_hdr_command(commands, supported=True):
    def command(*args, timeout=2):
        commands.append(args)
        output = f"{AUTO_HDR_CONTROL}: Armada Auto HDR\n" if supported and args == ("help",) else ""
        return subprocess.CompletedProcess(args, 0, stdout="", stderr=output)
    return command


auto_hdr_commands = []
auto_hdr = control.armada_auto_hdr.AutoHdrController(
    AUTO_HDR_ENV, auto_hdr_command(auto_hdr_commands))
auto_hdr.apply(True)
auto_hdr.clear()
check("auto hdr probes Gamescope before setting",
      auto_hdr_commands == [("help",), AUTO_HDR_ENABLE, AUTO_HDR_DISABLE])

off_commands = []
off_auto_hdr = control.armada_auto_hdr.AutoHdrController(
    AUTO_HDR_ENV, auto_hdr_command(off_commands),
)
off_auto_hdr.clear()
off_auto_hdr.apply(False)
check("disabled auto hdr is inert", not off_commands)

for nits in ("0", "not-a-number", None):
    commands = []
    controller = control.armada_auto_hdr.AutoHdrController(
        {**AUTO_HDR_ENV, "ARMADA_HDR_NITS": nits}, lambda *args: commands.append(args))
    controller.apply(True)
    check(f"auto hdr rejects unsupported nits {nits!r}", not commands)

unknown_commands = []
unknown_auto_hdr = control.armada_auto_hdr.AutoHdrController(
    AUTO_HDR_ENV, auto_hdr_command(unknown_commands, supported=False),
)
unknown_auto_hdr.apply(True)
unknown_auto_hdr.apply(True)
check("auto hdr caches an unavailable Gamescope control", unknown_commands == [("help",)])

failed_commands = []


def failing_auto_hdr_command(*args):
    failed_commands.append(args)
    raise subprocess.TimeoutExpired("gamescopectl", 2)


control.armada_auto_hdr.AutoHdrController(
    AUTO_HDR_ENV, failing_auto_hdr_command).apply(True)
check("auto hdr command failures stay best effort", failed_commands == [("help",)])

for soc in ("SM8550", "SM8650", "SM8750", "SM8250", None):
    env = {**AUTO_HDR_ENV, "ARMADA_SOC_CLASS": soc}
    check(f"hdr is offered on {soc}", control.armada_auto_hdr.hdr_supported(env))
    check(f"auto hdr support on {soc}", control.armada_auto_hdr.auto_hdr_supported(env))

restart_calls = []
real_control_run = control.run
control.run = lambda command, timeout=20: restart_calls.append(command)
try:
    check("game mode restart action succeeds", control.action_restart_game_mode({}) == {"ok": True})
    check("game mode restart requests sddm restart",
          restart_calls == [["/usr/bin/systemctl", "--no-block", "restart", "sddm.service"]])
finally:
    control.run = real_control_run

with gt.OVERRIDES_CONFIG.open("w") as f:
    json.dump({"global": {"gamescopeNice": -5, "hdr": "auto"},
               "games": {"620": {"scheduler": "cosmos",
                                 "cores": "big", "nice": -4,
                                 "hdr": "game"}}}, f)

sel = selectors.DefaultSelector()
startup_auto_hdr_commands = []
with patch.dict(os.environ, {"ARMADA_SESSION_USER": "no-such-user"}):
    check("a missing session user means no gamescope", control.gamescope_running() is False)
with patch.object(control, "session_user_command", lambda *command: ["env", *command[2:]]), \
        patch.object(control.subprocess, "run") as command_run:
    control.gamescope_control("vblank_redzone_us", "1650", timeout=3)
    check("a hung gamescopectl is stopped before runuser", command_run.call_args.args[0]
          == ["env", "3", "/usr/bin/gamescopectl", "vblank_redzone_us", "1650"] and command_run.call_args.kwargs["timeout"] > 3)

with patch.object(control, "PerfManager") as perf_manager, patch.object(control, "FrameRateWatcher") as rate_watcher, \
        patch.object(control, "secondary_backlight"), patch.object(control, "restore_bottom_screen_brightness"), \
        patch.object(control, "bind_socket"), patch.object(control, "SOCKET", pathlib.Path(WORK, "control.sock")), \
        patch.object(control.selectors, "DefaultSelector") as loop_selector:
    loop_selector.return_value.select.side_effect = [[], KeyboardInterrupt]
    try:
        control.main()
    except KeyboardInterrupt:
        pass
    check("the main loop sends the red zone and follows the frame rate",
          perf_manager.return_value.apply_red_zone.called and rate_watcher.return_value.tick.called)

control.gamescope_running = lambda: True
with patch.object(control, "gamescope_control", auto_hdr_command(startup_auto_hdr_commands)), \
        patch.object(ap, "device_env", lambda: {**ENV, **AUTO_HDR_ENV}):
    manager = control.PerfManager(sel)

check("startup leaves disabled auto hdr alone", not startup_auto_hdr_commands)


state = ap.read_state()
check("refresh writes global layer", state["global"].get("gamescopeNice") == -5)
check("no override at startup", "override" not in state)

child = subprocess.Popen(["sleep", "30"])
try:
    saved_overrides = gt.OVERRIDES_CONFIG.read_text()
    big, sent = [3, 4, 5, 6, 7], []

    def pacing():
        state = ap.read_state()
        return manager.red_zone, *(state[key] for key in ap.DISPLAY_SWITCHES), state.get("workerCores")

    def cores():
        return sorted(os.sched_getaffinity(child.pid))

    with patch.object(control, "gamescope_control", lambda _name, value: sent.append(int(value))):
        for value, expected in ((0, 0), (9000, 3000), (-5, 0), (True, 1650), ("x", 1650), (1650, 1650)):
            gt.OVERRIDES_CONFIG.write_text(json.dumps({"global": {"gamescopeRedZoneUs": value}}))
            manager.refresh()
            manager.apply_red_zone()
            check(f"red zone for {value!r}", sent[-1] == expected)
        defaults = (1650, True, True, None)
        workers = (1650, True, True, big)
        # game settings, what applies at a high and a lower frame rate, the game's cores at both
        for settings, high, low, high_cores, low_cores in (
                ({}, defaults, defaults, [0, 1], [0, 1]),
                ({"gamescopeRedZoneUs": 2500}, (2500, True, True, None), (2500, True, True, None), [0, 1], [0, 1]),
                ({"hardwareFlipQueue": False}, (1650, False, True, None), (1650, False, True, None), [0, 1], [0, 1]),
                ({"sameCoreDisplayCommit": False}, (1650, True, False, None), (1650, True, False, None), [0, 1], [0, 1]),
                ({"kernelWorkerCores": True}, workers, workers, [0, 1], [0, 1]),
                ({"kernelWorkerCores": "auto"}, workers, defaults, [0, 1], [0, 1]),
                ({"cores": "auto", "scheduler": "cosmos"}, defaults, defaults, [0, 1], [0, 1]),
                ({"cores": "auto"}, defaults, defaults, big, ALL)):
            gt.OVERRIDES_CONFIG.write_text(json.dumps({"games": {"100": settings}}))
            os.sched_setaffinity(child.pid, [0, 1])
            manager.set_high_frame_rate(True)
            sent.clear()
            manager.game_launched("100", child.pid)
            check(f"launch does not wait for gamescope: {settings}", not sent)
            manager.apply_red_zone()
            check(f"game setting applies: {settings}", (pacing(), cores()) == (high, high_cores))
            manager.set_high_frame_rate(False)
            check(f"game setting at a lower frame rate: {settings}", (pacing(), cores()) == (low, low_cores))
            manager.game_exited()
            manager.apply_red_zone()
            check(f"game setting ends with the game: {settings}", pacing() == defaults)

        manager.game_launched("100", child.pid)
        manager.set_high_frame_rate(True)
        os.sched_setaffinity(child.pid, [0])
        with patch.object(control, "PERF", manager, create=True), \
                patch.object(control, "atomic_write", lambda path, text: gt.OVERRIDES_CONFIG.write_text(text)):
            control.action_write_config({"name": "tweaks", "text": json.dumps({"games": {"100": {
                "cores": "auto", "gamescopeRedZoneUs": 2000, "kernelWorkerCores": "auto"}}})})
        manager.apply_red_zone()
        check("a saved setting applies to the running game", pacing() == (2000, True, True, big))
        manager.gamescope_stopped()
        check("a stopped gamescope frees the kernel workers", pacing() == (None, True, True, None))
        manager.set_high_frame_rate(True)
        check("cores a game picked survive saving and frame rate changes", cores() == [0])
        manager.reapply()
        check("re-apply keeps automatic cores", cores() == big)
        sent.clear()
        manager.apply_red_zone()
        check("a new gamescope gets the red zone again", sent == [2000])
        with patch.dict(manager.env, {"ARMADA_BIG_CORES": "900"}):
            check("a bad big core list means all cores", manager.big_cores() == ap.online_cpus())

        original, manager = manager, control.PerfManager(sel)
        manager.apply_red_zone()
        manager.set_high_frame_rate(False)
        check("a restarted service frees the running game", cores() == ALL)
        manager.game_exited()
        with patch.object(control, "gamescope_control", side_effect=subprocess.TimeoutExpired("gamescopectl", 2)):
            manager.apply_red_zone()
        manager.apply_red_zone()
        check("a restarted service undoes the red zone even after a failure", pacing() == defaults)
        manager = original
    gt.OVERRIDES_CONFIG.write_text(saved_overrides)

    perf = Mock()
    read_end, write_end = os.pipe()
    watcher = control.FrameRateWatcher(sel, perf)
    with patch.object(control.subprocess, "Popen") as start, \
            patch.object(control, "session_user_command", lambda *command: list(command)):
        start.return_value.stdout = os.fdopen(read_end, "rb", 0)
        watcher.tick()
        for value in (b" = 1", b" = 0", b":  not found."):
            os.write(write_end, b"GAMESCOPE_HIGH_FRAME_RATE_FEEDBACK(CARDINAL)" + value + b"\n")
            watcher.read()
        os.close(write_end)
        watcher.read()
        check("frame rate watcher follows gamescope", [c.args for c in perf.set_high_frame_rate.call_args_list]
              == [(True,), (False,), (False,)] and perf.gamescope_stopped.called)
        start.side_effect = OSError
        watcher.tick()
        check("frame rate watcher waits before a restart", start.call_count == 1)
        watcher.retry_at = 0
        watcher.tick()
        check("frame rate watcher restarts after gamescope", start.call_count == 2)

    manager.game_launched("620", child.pid)
    state = ap.read_state()
    override = state.get("override", {})
    check("override tracks pid", override.get("pid") == child.pid)
    check("cosmos domain from cores", override.get("schedulerDomain") == [3, 4, 5, 6, 7])
    check("pidfd armed", manager.pidfd is not None)
    manager.retry_auto_hdr()
    check("per-game auto hdr overrides global", not startup_auto_hdr_commands)

    # live tweaks edit rebuilds the override instead of dropping it
    with gt.OVERRIDES_CONFIG.open("w") as f:
        json.dump({"global": {"gamescopeNice": -5, "hdr": "auto"},
                   "games": {"620": {"scheduler": "lavd", "hdr": "game"}}}, f)
    manager.refresh(keep_override=True)
    override = ap.read_state().get("override", {})
    check("keep_override survives edit", override.get("pid") == child.pid)
    check("override rebuilt from new tweaks",
          override.get("scheduler") == "lavd")

    # a launch whose layer equals global still tracks the session
    child2 = subprocess.Popen(["sleep", "30"])
    try:
        manager.game_launched(None, child2.pid)
        override = ap.read_state().get("override", {})
        check("launch replies before talking to Gamescope", not startup_auto_hdr_commands)
        manager.retry_auto_hdr()
        check("plain launch still tracked", override.get("pid") == child2.pid)
        check("global auto hdr applies to games without an override",
              startup_auto_hdr_commands == [("help",), AUTO_HDR_ENABLE])
    finally:
        child2.terminate()
        child2.wait()
finally:
    child.terminate()
    child.wait()

manager.game_exited()
check("exit restores globals", "override" not in ap.read_state())
check("pidfd released", manager.pidfd is None)
check("game exit clears auto hdr", startup_auto_hdr_commands.count(AUTO_HDR_DISABLE) == 1)

# session pid resolution: a fake Steam reaper ancestor is preferred over
# the direct pid; a plain process falls back to itself
fake_reaper = subprocess.Popen(["bash", "-c", "sleep 30; :", "SteamLaunch", "AppId=620"])
try:
    time.sleep(0.3)
    kids = ap.child_pids(fake_reaper.pid)
    check("fake reaper has a child", bool(kids))
    if kids:
        check("session pid walks up to the reaper",
              manager.steam_session_pid(kids[0], "620") == fake_reaper.pid)
        check("appid mismatch falls back to direct pid",
              manager.steam_session_pid(kids[0], "999") == kids[0])
finally:
    fake_reaper.terminate()
    fake_reaper.wait()
nested_outer = subprocess.Popen([
    "bash", "-c", 'bash -c "sleep 30; :" SteamLaunch AppId=620; :',
    "SteamLaunch", "AppId=620"])
try:
    time.sleep(0.4)
    inner = ap.child_pids(nested_outer.pid)
    grand = ap.child_pids(inner[0]) if inner else []
    check("nested wrappers spawned", bool(inner and grand))
    if inner and grand:
        check("nested wrappers resolve to the OUTERMOST",
              manager.steam_session_pid(grand[0], "620") == nested_outer.pid)
finally:
    nested_outer.terminate()
    nested_outer.wait()

plain = subprocess.Popen(["sleep", "30"])
try:
    check("no reaper ancestor falls back to pid",
          manager.steam_session_pid(plain.pid, "620") == plain.pid)
finally:
    plain.terminate()
    plain.wait()

# stale pidfd event from an earlier generation must not clear a new session
childA = subprocess.Popen(["sleep", "30"])
childB = subprocess.Popen(["sleep", "30"])
try:
    manager.game_launched("620", childA.pid)
    stale_callback = sel.get_key(manager.pidfd).data
    manager.game_launched("620", childB.pid)
    stale_callback()  # old generation: must be ignored
    check("stale pidfd event ignored",
          ap.read_state().get("override", {}).get("pid") == childB.pid)
    sel.get_key(manager.pidfd).data()  # current generation: must clear
    check("current pidfd event clears", "override" not in ap.read_state())
finally:
    childA.terminate(); childA.wait()
    childB.terminate(); childB.wait()

untracked_auto_hdr = Mock(supported=True, active=False)
untracked_child = subprocess.Popen(["sleep", "30"])
real_arm_pidfd = manager.arm_pidfd
real_auto_hdr = manager.auto_hdr
try:
    manager.arm_pidfd = lambda _pid: False
    manager.auto_hdr = untracked_auto_hdr
    check("untracked launch still returns applied",
          manager.game_launched("620", untracked_child.pid) == {"applied": True})
    check("untracked launch does not enable auto hdr", not untracked_auto_hdr.apply.called)
    check("untracked launch leaves disabled auto hdr alone", not untracked_auto_hdr.clear.called)
finally:
    manager.arm_pidfd = real_arm_pidfd
    manager.auto_hdr = real_auto_hdr
    untracked_child.terminate()
    untracked_child.wait()

@contextlib.contextmanager
def auto_hdr_session(command):
    with contextlib.ExitStack() as resources:
        resources.enter_context(patch.object(control, "gamescope_control", command))
        resources.enter_context(patch.object(control, "gamescope_running", lambda: True))
        resources.enter_context(patch.object(ap, "device_env", lambda: {**ENV, **AUTO_HDR_ENV}))
        child = subprocess.Popen(["sleep", "30"])
        resources.callback(child.wait)
        resources.callback(child.terminate)

        def restart(state=None):
            if state is not None:
                ap.write_state(state)
            selector = selectors.DefaultSelector()
            resources.callback(selector.close)
            manager = control.PerfManager(selector)
            resources.callback(manager.disarm_pidfd)
            return manager

        yield child, restart


recovered_auto_hdr_commands = []
with auto_hdr_session(auto_hdr_command(recovered_auto_hdr_commands)) as (child, restart):
    recovered_manager = restart({"global": {}, "override": {"pid": child.pid, "autoHdr": True}})
    check("restart preserves an active game's auto hdr state",
           recovered_auto_hdr_commands == [("help",), AUTO_HDR_ENABLE])
    recovered_manager.game_exited()
    check("restart clears auto hdr when the active game exits",
           recovered_auto_hdr_commands == [
               ("help",), AUTO_HDR_ENABLE, AUTO_HDR_DISABLE])

untracked_recovered_auto_hdr_commands = []
with auto_hdr_session(auto_hdr_command(untracked_recovered_auto_hdr_commands)) as (child, restart), \
        patch.object(control.PerfManager, "arm_pidfd", lambda self, _pid: False):
    restart({"global": {}, "override": {"pid": child.pid, "autoHdr": True}})
    check("untracked recovered game clears auto hdr",
          untracked_recovered_auto_hdr_commands == [
              ("help",), AUTO_HDR_DISABLE])

live_commands = []
with auto_hdr_session(auto_hdr_command(live_commands)) as (child, restart):
    live_manager = restart({"global": {}})
    live_manager.game_launched("620", child.pid)
    for mode, expected in (("auto", [("help",), AUTO_HDR_ENABLE]), ("auto", []),
                           ("game", [AUTO_HDR_DISABLE]), ("auto", [AUTO_HDR_ENABLE]),
                           ("off", [AUTO_HDR_DISABLE]), ("bogus", [])):
        live_commands.clear()
        gt.OVERRIDES_CONFIG.write_text(json.dumps({"games": {"620": {"hdr": mode}}}))
        live_manager.refresh(keep_override=True)
        live_manager.retry_auto_hdr()
        check(f"live edit to hdr {mode}", live_commands == expected)
    live_manager.game_exited()

    stale_state = {"global": {}, "override": {"appid": "620", "pid": child.pid, "autoHdr": True}}
    gt.OVERRIDES_CONFIG.write_text(json.dumps({"games": {"620": {"hdr": "off"}}}))
    live_commands.clear()
    restart(stale_state)
    check("restart follows the saved hdr mode over old state",
          live_commands == [("help",), AUTO_HDR_DISABLE])

    with patch.object(ap, "device_env", lambda: {**ENV, **AUTO_HDR_ENV, "ARMADA_HDR_NITS": "0"}):
        gt.OVERRIDES_CONFIG.write_text(json.dumps({"global": {"hdr": "auto"}}))
        live_commands.clear()
        unsupported = restart({"global": {}})
        unsupported.game_launched("620", child.pid)
        unsupported.retry_auto_hdr()
        check("auto runs as game without hdr nits",
              not live_commands and "autoHdr" not in ap.read_state()["override"])
gt.OVERRIDES_CONFIG.write_text(json.dumps({"global": {"gamescopeNice": -5, "hdr": "auto"}}))

retry_commands = []
fail_control = False


def retry_auto_hdr_command(*args):
    result = auto_hdr_command(retry_commands)(*args)
    if fail_control and args != ("help",):
        raise subprocess.TimeoutExpired("gamescopectl", 2)
    return result


with auto_hdr_session(retry_auto_hdr_command) as (retry_child, restart_auto_hdr_manager):
    active_game = {"global": {}, "override": {"pid": retry_child.pid, "autoHdr": True}}
    retry_manager = restart_auto_hdr_manager(active_game)
    fail_control = True
    retry_manager.game_exited()
    check("failed disable retains cleanup intent without a game override",
          ap.read_state().get("autoHdr") is True and "override" not in ap.read_state())
    for _ in range(2):
        retry_manager = restart_auto_hdr_manager()
        check("failed cleanup survives daemon restart",
              retry_manager.auto_hdr.active is None and ap.read_state().get("autoHdr") is True)
    fail_control = False
    retry_manager.retry_auto_hdr()
    check("retry confirms disable before removing cleanup intent",
          retry_commands[-1] == AUTO_HDR_DISABLE and
          retry_manager.auto_hdr.active is False and "autoHdr" not in ap.read_state())
    command_count = len(retry_commands)
    retry_manager.retry_auto_hdr()
    check("completed cleanup stops retrying", len(retry_commands) == command_count)

    ap.write_state(active_game)
    fail_control = True
    retry_manager = restart_auto_hdr_manager()
    check("failed restore retains the running game's request",
          retry_manager.auto_hdr.active is None and
          ap.read_state().get("override", {}).get("autoHdr") is True)
    retry_manager.disarm_pidfd()
    retry_manager = restart_auto_hdr_manager()
    fail_control = False
    retry_manager.retry_auto_hdr()
    check("restore retries after another daemon restart",
          retry_manager.auto_hdr.active is True and retry_commands[-1] == AUTO_HDR_ENABLE)
    retry_manager.game_exited()
    check("restored game still clears auto hdr on exit",
          retry_commands[-1] == AUTO_HDR_DISABLE and "autoHdr" not in ap.read_state())

    retry_manager = restart_auto_hdr_manager(active_game)
    fail_control = True
    retry_manager.game_exited()
    retry_commands.clear()
    with patch.object(control, "gamescope_running", lambda: False):
        for _ in range(3):
            retry_manager.retry_auto_hdr()
    check("auto hdr stops retrying once Gamescope is gone",
          not retry_commands and retry_manager.auto_hdr.active is False
          and "autoHdr" not in ap.read_state())

# --- armada-control: socket protocol ----------------------------------------
import socket as socketlib

# absolute request deadline: a drip-feeding client gets cut off
control.CLIENT_TIMEOUT = 1
server, client = socketlib.socketpair()
client.sendall(b"partial request without newline")
start = time.monotonic()
control.serve_client(server, lambda request, conn: {"never": True})
elapsed = time.monotonic() - start
check("stalled client cut off near deadline", 0.5 < elapsed < 3)
reply = json.loads(client.recv(65536).decode().split("\n")[0])
check("stall returns an error", reply.get("ok") is False)
client.close()

# handle_session: peercred pid is the caller (socketpair peer = this process)
control.PERF = manager
server, client = socketlib.socketpair()
child3 = subprocess.Popen(["sleep", "30"])
try:
    result = control.handle_session({"action": "game_launched", "appid": "620"}, server)
    check("session launch applied", result.get("applied") is True)
    check("session override tracks caller pid",
          ap.read_state().get("override", {}).get("pid") == os.getpid())
    try:
        control.handle_session({"action": "bogus"}, server)
        check("unknown session action rejected", False)
    except ValueError:
        pass
    try:
        control.handle_session({"action": "game_launched", "appid": "not-a-number"}, server)
        check("bad appid rejected", False)
    except ValueError:
        pass
finally:
    child3.terminate()
    child3.wait()
    server.close()
    client.close()
manager.game_exited()

# --- armada-powerd: scx state machine ---------------------------------------
class FakeProc:
    def __init__(self, command, **kwargs):
        FakeProc.launched.append(command)
        self.returncode = None
    def poll(self):
        return self.returncode
    def terminate(self):
        self.returncode = 0
    def wait(self, timeout=None):
        return self.returncode
    def kill(self):
        self.returncode = -9

FakeProc.launched = []
real_popen, real_exists = powerd.subprocess.Popen, powerd.os.path.exists
powerd.subprocess.Popen = FakeProc
powerd.os.path.exists = lambda path: True
try:
    scx = powerd.ArmadaPower.__new__(powerd.ArmadaPower)
    scx.scx_child = None
    scx.scx_spec = None
    scx.scx_failed = None
    scx.scx_warned = set()

    scx.enforce_scheduler({"scheduler": "lavd"})
    lavd_command = ["/usr/bin/scx_lavd", "--pinned-slice-us", "500", "--dd-max-wait-us", "0"]
    check("lavd started", FakeProc.launched[-1] == lavd_command)
    scx.enforce_scheduler({"scheduler": "lavd"})
    check("same spec not restarted", len(FakeProc.launched) == 1)

    # crash, then a DIFFERENT spec must start immediately (no shared backoff)
    scx.scx_child.returncode = 1
    scx.enforce_scheduler({"scheduler": "cosmos", "schedulerDomain": [3, 4, 5, 6, 7]})
    check("switch after crash starts immediately",
          FakeProc.launched[-1] == ["/usr/bin/scx_cosmos", "--primary-domain", "3-7"])

    # crash cosmos, retrying the SAME spec is backed off
    scx.scx_child.returncode = 1
    scx.enforce_scheduler({"scheduler": "cosmos", "schedulerDomain": [3, 4, 5, 6, 7]})
    check("same failed spec backed off", len(FakeProc.launched) == 2)
    scx.enforce_scheduler({"scheduler": "lavd"})
    check("other spec unaffected by backoff", FakeProc.launched[-1] == lavd_command)

    scx.enforce_scheduler({"scheduler": "eevdf"})
    check("eevdf stops scx child", scx.scx_child is None and scx.scx_spec is None)

    # a running scheduler must STOP even when the newly requested spec is
    # backed off: fallback is EEVDF, never a stale different scx
    scx.scx_failed = None
    scx.enforce_scheduler({"scheduler": "lavd"})
    scx.scx_child.returncode = 1
    scx.enforce_scheduler({"scheduler": "cosmos", "schedulerDomain": [3, 4, 5, 6, 7]})
    check("cosmos running after lavd crash", scx.scx_spec is not None)
    scx.enforce_scheduler({"scheduler": "lavd"})  # lavd still backed off
    check("mismatched scheduler stopped during backoff",
          scx.scx_child is None and scx.scx_spec is None)
finally:
    powerd.subprocess.Popen = real_popen
    powerd.os.path.exists = real_exists

cut_name = pathlib.Path(WORK, "The Legend of \u00e9.exe")
cut_name.symlink_to(sys.executable)
xwayland = subprocess.Popen([str(cut_name), "-c", "import time; time.sleep(30)"])
try:
    time.sleep(0.2)
    comm = pathlib.Path(f"/proc/{xwayland.pid}/comm").read_bytes()
    check("the fixture has a name cut inside a character", comm == b"The Legend of \xc3\n")
    check("such a name does not stop the search", xwayland.pid not in ap.gamescope_pids())
    with patch.object(ap, "pids_named", return_value=[1, os.getpid()]), \
            patch("builtins.open", lambda path, **_: io.StringIO(str(path).split("/")[2])):
        check("Xwayland of another session is left alone", ap.xwayland_pids(os.getpid()) == [os.getpid()])
    with patch.object(ap, "gamescope_pids", return_value=[os.getpid()]), \
            patch.object(ap, "pids_named", return_value=[xwayland.pid]), \
            patch.object(ap, "process_tids", lambda pid: [pid] if pid == xwayland.pid else []):
        os.sched_setaffinity(xwayland.pid, [0])
        ap.apply_gamescope({})
        check("Xwayland is left alone without a setting", os.sched_getaffinity(xwayland.pid) == {0})
        ap.apply_gamescope({"gamescopeCores": [3, 4]})
        check("Xwayland uses gamescope's cores", os.sched_getaffinity(xwayland.pid) == {3, 4})
        ap.apply_gamescope({})
        check("Xwayland gets all cores back", os.sched_getaffinity(xwayland.pid) == set(ALL))

    def scheduling(tid):
        attr = ctypes.create_string_buffer(48)
        ctypes.CDLL(None).sched_getattr(tid, attr, 48, 0)
        return struct.unpack("IIQiIQQQ", attr.raw)

    usual = scheduling(xwayland.pid)
    with patch.object(ap, "gamescope_pids", return_value=[xwayland.pid]):
        ap.apply_gamescope({"gamescopeNice": 5})
    _, policy, flags, nice, _, slice_ns, _, _ = scheduling(xwayland.pid)
    check("gamescope gets a short time slice that its children do not inherit",
          (policy, flags, nice, slice_ns) == (os.SCHED_OTHER, 1, 5, 100_000) and usual[5] > slice_ns)
finally:
    xwayland.kill()
    xwayland.wait()

# --- armada-powerd: perf_tick never leaks (it runs inside the fan loop) -----
tick = powerd.ArmadaPower.__new__(powerd.ArmadaPower)
tick.scx_child = None
tick.scx_spec = None
tick.scx_failed = None
tick.scx_warned = set()
tick.kernel_settings = {}
ap.write_state(pacing_on)
tick.perf_tick()
check("perf_tick applies frame pacing", [f.read_text().strip() for f in kernel_files] == ["f8", "1", "1"])
with ap.STATE_FILE.open("w") as f:
    f.write("{ not json")
tick.perf_tick()  # corrupt state file: read_state -> {}
real_apply = ap.apply_gamescope
ap.apply_gamescope = lambda values: (_ for _ in ()).throw(RuntimeError("boom"))
try:
    tick.perf_tick()  # enforcement raising must not escape into fan_tick
finally:
    ap.apply_gamescope = real_apply
check("perf_tick contains exceptions", True)

# --- plugin: tweaks sanitize keeps the flat perf keys -----------------------
sys.path.insert(0, os.path.join(ROOT, "decky/armada-control/py_modules"))
from armada_control import tweaks as plugin_tweaks

gt.OVERRIDES_CONFIG = pathlib.Path(WORK) / "missing-plugin-tweaks.json"
plugin_defaults = plugin_tweaks.load_tweaks()
check("Auto HDR support requires positive nits",
      plugin_tweaks.auto_hdr_supported(AUTO_HDR_ENV) and
      not plugin_tweaks.auto_hdr_supported({"ARMADA_HDR_NITS": "0"}) and
      not plugin_tweaks.auto_hdr_supported({"ARMADA_HDR_NITS": "-1"}) and
      not plugin_tweaks.auto_hdr_supported({"ARMADA_HDR_NITS": "invalid"}) and
      not plugin_tweaks.auto_hdr_supported({"ARMADA_HDR_NITS": None}))
check("plugin loads factory gamescope nice", plugin_defaults["global"]["gamescopeNice"] == -20)
check("plugin loads factory Vulkan realtime",
      plugin_defaults["global"]["gamescopeVulkanRealtime"] is True)
gt.OVERRIDES_CONFIG.write_text(json.dumps({
    "games": {"620": {"enabled": False, "nice": -5}},
}), encoding="utf-8")
disabled_game = plugin_tweaks.load_tweaks()["games"]["620"]
check("plugin preserves disabled games",
      disabled_game == {"enabled": False, "nice": -5})
check("plugin saves disabled games unchanged",
      plugin_tweaks.tweak_overrides(plugin_tweaks.load_tweaks())["games"]["620"] ==
      {"enabled": False, "nice": -5})
gt.OVERRIDES_CONFIG.unlink()
overrides = plugin_tweaks.tweak_overrides({
    "global": factory_global,
    "games": {},
})
check("factory values stay out of user overrides", overrides["global"] == {})
overrides = plugin_tweaks.tweak_overrides({
    "global": {**factory_global, "hdr": "auto"},
    "games": {},
})
check("Auto HDR opt-in remains explicit", overrides["global"] == {"hdr": "auto"})
overrides = plugin_tweaks.tweak_overrides({
    "global": {**factory_global, "fexProfile": "fast", "gamescopeNice": 0,
               "gamescopeVulkanRealtime": False},
    "games": {},
})
check("factory deviations remain explicit",
      overrides["global"] == {"fexProfile": "fast", "gamescopeNice": 0,
                              "gamescopeVulkanRealtime": False})

clean = plugin_tweaks.sanitize_tweaks({
    "global": {"gamescopeNice": -5, "cores": "big"},
    "games": {"620": {"nice": 0, "scheduler": "lavd", "env": {"A": "1"}},
              "not-a-number": {"nice": 1}},
})
check("tweaks keeps global perf keys", clean["global"]["cores"] == "big")
check("tweaks keeps per-game perf keys", clean["games"]["620"]["scheduler"] == "lavd")
check("tweaks drops non-numeric appids", "not-a-number" not in clean["games"])
try:
    plugin_tweaks.sanitize_tweaks({"global": {"x": "y" * (300 * 1024)}, "games": {}})
    check("oversize tweaks rejected", False)
except ValueError:
    pass

plugin_tweaks.COMPAT_APPLIED_STATE = pathlib.Path(WORK) / "compat-applied.json"
legacy_state = plugin_tweaks.load_compat_applied()
check("missing compat state is normalized",
      legacy_state == {"appids": [], "protonDefault": ""})
plugin_tweaks.COMPAT_APPLIED_STATE.write_text(
    json.dumps({"appids": ["620"]}), encoding="utf-8")
legacy_state = plugin_tweaks.load_compat_applied()
check("legacy compat state has no recorded factory default",
      legacy_state == {"appids": ["620"], "protonDefault": ""})
plugin_tweaks.COMPAT_APPLIED_STATE.write_text(json.dumps({
    "appids": ["620", 620, "bad"],
    "protonDefault": "proton-cachyos-11.0-arm64",
}), encoding="utf-8")
loaded_state = plugin_tweaks.load_compat_applied()
check("compat state loads appids and factory default",
      loaded_state == {"appids": ["620"],
                       "protonDefault": "proton-cachyos-11.0-arm64"})
for damaged in ("{", "[]"):
    plugin_tweaks.COMPAT_APPLIED_STATE.write_text(damaged, encoding="utf-8")
    try:
        plugin_tweaks.load_compat_applied()
        check(f"damaged compat state {damaged!r} is an error, not a fresh install", False)
    except ValueError:
        pass
plugin_tweaks.COMPAT_APPLIED_STATE.write_text(json.dumps({
    "appids": ["620", 620, "bad"],
    "protonDefault": "proton-cachyos-11.0-arm64",
}), encoding="utf-8")
compat_writes = []
real_plugin_call = plugin_tweaks.call
plugin_tweaks.call = lambda action, **payload: compat_writes.append((action, payload))
try:
    saved_state = plugin_tweaks.save_compat_applied(["9", "2", "bad"])
    saved_payload = json.loads(compat_writes[-1][1]["text"])
    check("appid-only save preserves factory default",
          saved_state == saved_payload == {
              "appids": ["2", "9"],
              "protonDefault": "proton-cachyos-11.0-arm64",
          })
    saved_state = plugin_tweaks.save_compat_applied(["9"], "proton-experimental-arm64")
    saved_payload = json.loads(compat_writes[-1][1]["text"])
    check("startup save advances factory default",
          saved_state == saved_payload == {
              "appids": ["9"],
              "protonDefault": "proton-experimental-arm64",
          })
finally:
    plugin_tweaks.call = real_plugin_call

# --- plugin: power render with editable governor ----------------------------
sys.path.insert(0, os.path.join(ROOT, "decky/armada-control/py_modules"))
from armada_control import power as plugin_power
from armada_control import system as plugin_system

plugin_limits = plugin_system.freq_limits(env={"ARMADA_GPU_STOCK_MAX_MHZ": "587"},
                                          sysfs=plugin_system.Path(sysfs))
check("plugin freq_limits stock GPU max", plugin_limits["gpuStockMaxMhz"] == 587)
check("plugin freq_limits floors GPU MHz", 441 in plugin_limits["gpuMhz"])
check("plugin freq_limits CPU policies",
      plugin_limits["cpuPolicies"] == [
          {"id": 0, "cpus": "0-3", "khz": [300000, 1075200, 1171200, 1420800, 1612800, 1804800],
           "mhz": [300, 1075, 1171, 1420, 1612, 1804]},
          {"id": 4, "cpus": "4-6", "khz": [710400, 1497600, 1612800, 1804800, 2419200],
           "mhz": [710, 1497, 1612, 1804, 2419]},
          {"id": 7, "cpus": "7", "khz": [844800, 1670400, 1785600, 2841600],
           "mhz": [844, 1670, 1785, 2841]},
      ])
check("plugin freq_limits keys", set(plugin_limits) == {"gpuMhz", "gpuStockMaxMhz", "gpuStockHz", "gpuHz", "cpuPolicies", "cpuTopology"})
check("plugin freq_limits CPU topology",
      plugin_system.freq_limits(env={"ARMADA_BIG_CORES": "2-7", "ARMADA_PRIME_CORES": "7", "ARMADA_LITTLE_CORES": "0-1"},
                                sysfs=plugin_system.Path(sysfs))["cpuTopology"] == {"big": "2-7", "prime": "7", "little": "0-1"})
limits8550 = plugin_system.freq_limits(env={}, sysfs=plugin_system.Path(sys8550))
check("plugin freq_limits SM8550 topology",
      [(pol["id"], pol["cpus"]) for pol in limits8550["cpuPolicies"]] == [(0, "0-2"), (3, "3-6"), (7, "7")])
check("plugin freq_limits ladder top without stock",
      plugin_system.freq_limits(env={}, sysfs=plugin_system.Path(sysfs))["gpuStockMaxMhz"] == 925)
sys_topo = os.path.join(WORK, "sys-topo")
fake_cpufreq_topo = os.path.join(sys_topo, "devices/system/cpu/cpufreq")
write_policies(fake_cpufreq_topo, (("policy0", ladder0, "0 1 2 3"),
                                   ("policy4", ladder4, None),
                                   ("policy7", ladder7, "7"),
                                   ("policy10", ladder7, "10 12 13")))
with open(os.path.join(fake_cpufreq_topo, "policy4", "affected_cpus"), "w") as f:
    f.write("4 5 6\n")
check("plugin freq_limits topology fallbacks",
      [(pol["id"], pol["cpus"]) for pol in
       plugin_system.freq_limits(env={}, sysfs=plugin_system.Path(sys_topo))["cpuPolicies"]]
      == [(0, "0-3"), (4, "4-6"), (7, "7"), (10, "10,12,13")])

plugin_power.FACTORY_POWER_CONFIG = pathlib.Path(factory)
plugin_power.POWER_CONFIG = pathlib.Path(os.path.join(WORK, "etc-armada-power.conf"))
data = plugin_power.resolve_limits(plugin_power.parse_power(), plugin_limits, "SM8250")
factory_data = plugin_power.resolve_limits(
    plugin_power.parse_power(plugin_power.FACTORY_POWER_CONFIG), plugin_limits, "SM8250")
check("governor exposed in parse", data["profiles"]["eco"]["cpu_governor"] == "conservative")

# untouched config renders no /etc profile sections (factory keeps tracking /usr)
rendered = plugin_power.render_power(data, factory_data, plugin_limits, "SM8250")
check("unedited render stays factory-tracking", "[profile.eco]" not in rendered)

# editing only the governor writes the override
data["profiles"]["eco"]["cpu_governor"] = "performance"
rendered = plugin_power.render_power(data, factory_data, plugin_limits, "SM8250")
check("edited governor written", "cpu_governor = performance" in rendered)
check("other profiles untouched", "[profile.performance]" not in rendered)

check("plugin resolves balanced GPU max to stock", factory_data["profiles"]["balanced"]["gpu_max_mhz"] == 587)
check("plugin resolves eco GPU max from ratio", factory_data["profiles"]["eco"]["gpu_max_mhz"] == 441)
factory8550 = plugin_power.resolve_limits(
    plugin_power.parse_power(plugin_power.FACTORY_POWER_CONFIG), limits8550, "SM8550")
factory_generic = plugin_power.resolve_limits(
    plugin_power.parse_power(plugin_power.FACTORY_POWER_CONFIG), plugin_limits, "")
limits8250 = plugin_system.freq_limits(env={}, sysfs=plugin_system.Path(sys8250))
factory8250 = plugin_power.resolve_limits(
    plugin_power.parse_power(plugin_power.FACTORY_POWER_CONFIG), limits8250, "SM8250")


def policy_caps(profile, ids):
    return tuple(profile.get(f"cpu_max_policy{policy_id}") for policy_id in ids)


def section_caps(out, section, ids):
    return tuple(out.get(section, f"cpu_max_policy{policy_id}", fallback=None) for policy_id in ids)


def has_policy_keys(out, section):
    return out.has_section(section) and any(key.startswith("cpu_max_policy") for key in out.options(section))


check("plugin resolves unknown class eco CPU caps from ratio",
      policy_caps(factory_generic["profiles"]["eco"], (0, 4, 7)) == (1171200, 1497600, 1785600))
check("plugin resolves SM8250 eco CPU caps from table",
      policy_caps(factory8250["profiles"]["eco"], (0, 4, 7)) == (1708800, 1478400, 1862400))
check("plugin resolves SM8250 balanced CPU caps from table",
      policy_caps(factory8250["profiles"]["balanced"], (0, 4, 7)) == (1804800, 1862400, 2073600))
check("plugin resolves SM8250 performance CPU caps to top",
      policy_caps(factory_data["profiles"]["performance"], (0, 4, 7)) == (1804800, 2419200, 2841600))
check("plugin resolves SM8550 eco CPU caps from table",
      policy_caps(factory8550["profiles"]["eco"], (0, 3, 7)) == (1420800, 1612800, 1785600))
check("plugin resolves SM8550 balanced CPU caps from table",
      policy_caps(factory8550["profiles"]["balanced"], (0, 3, 7)) == (1420800, 1804800, 1785600))
check("plugin resolves SM8550 performance CPU caps to top",
      policy_caps(factory8550["profiles"]["performance"], (0, 3, 7)) == (1804800, 2419200, 2841600))


def plugin_render(etc_text, edits=(), soc="SM8250", lim=plugin_limits, fac=factory_data):
    plugin_power.POWER_CONFIG.write_text(etc_text)
    resolved = plugin_power.resolve_limits(plugin_power.parse_power(), lim, soc)
    for name, key, value in edits:
        resolved["profiles"][name][key] = value
    out = configparser.ConfigParser()
    out.read_string(plugin_power.render_power(resolved, fac, lim, soc))
    return out


def render8550(etc_text, edits=()):
    return plugin_render(etc_text, edits, "SM8550", limits8550, factory8550)


def render_generic(etc_text, edits=()):
    return plugin_render(etc_text, edits, "", plugin_limits, factory_generic)


def render8250(etc_text, edits=()):
    return plugin_render(etc_text, edits, "SM8250", limits8250, factory8250)


custom8550 = "[profile.eco]\ncpu_underclock=custom\ncpu_max_policy0=1171200\ncpu_max_policy3=1497600\ncpu_max_policy7=1670400\n"
out = render8550("")
check("plugin SM8550 unedited renders no profile",
      not any(section.startswith("profile.") for section in out.sections()))
out = render8550("", [("eco", "cpu_max_policy3", 1497600)])
check("plugin SM8550 moved slider switches to custom",
      out.get("profile.eco", "cpu_underclock", fallback=None) == "custom")
check("plugin SM8550 moved slider writes every policy",
      section_caps(out, "profile.eco", (0, 3, 7)) == ("1420800", "1497600", "1785600"))
out = render8550(custom8550, [("eco", "cpu_underclock", "medium")]
                 + [("eco", f"cpu_max_policy{policy_id}", None) for policy_id in (0, 3, 7)])
check("plugin SM8550 preset pick writes the level",
      out.get("profile.eco", "cpu_underclock", fallback=None) == "medium")
check("plugin SM8550 preset pick drops policy keys", not has_policy_keys(out, "profile.eco"))
reset8550 = dict(factory8550["profiles"]["eco"], gpu_max_mhz=None, gpu_min_mhz=None,
                 cpu_max_policy0=None, cpu_max_policy3=None, cpu_max_policy7=None)
out = render8550(custom8550, [("eco", key, value) for key, value in reset8550.items()])
check("plugin SM8550 reset clears custom profile", not out.has_section("profile.eco"))
out = render8550(custom8550, [("balanced", "cpu_governor", "performance")])
check("plugin SM8550 untouched custom profile kept",
      out.get("profile.eco", "cpu_underclock", fallback=None) == "custom"
      and section_caps(out, "profile.eco", (0, 3, 7)) == ("1171200", "1497600", "1670400"))

out = render8250("")
check("plugin SM8250 unedited renders no profile",
      not any(section.startswith("profile.") for section in out.sections()))
out = render8250("", [("eco", "cpu_max_policy4", 1862400)])
check("plugin SM8250 moved slider switches to custom",
      out.get("profile.eco", "cpu_underclock", fallback=None) == "custom")
check("plugin SM8250 moved slider writes every policy",
      section_caps(out, "profile.eco", (0, 4, 7)) == ("1708800", "1862400", "1862400"))
out = render8250("[profile.eco]\ncpu_max_policy7=2073600\n")
check("plugin SM8250 explicit cpu_max_policy7 renders custom",
      out.get("profile.eco", "cpu_underclock", fallback=None) == "custom")
check("plugin SM8250 explicit cpu_max_policy7 wins over the table",
      section_caps(out, "profile.eco", (0, 4, 7)) == ("1708800", "1478400", "2073600"))

out = render_generic("", [("eco", "cpu_max_policy7", 1670400)])
check("plugin unknown class moved slider writes every policy",
      section_caps(out, "profile.eco", (0, 4, 7)) == ("1171200", "1497600", "1670400"))
check("plugin unknown class moved slider drops cpu_max", not out.has_option("profile.eco", "cpu_max"))
check("plugin unknown class moved slider never forces custom",
      out.get("profile.eco", "cpu_underclock", fallback="large") == "large")
caps_generic = "[profile.eco]\ncpu_max_policy0=1171200\ncpu_max_policy4=1497600\ncpu_max_policy7=1785600\n"
out = render_generic(caps_generic)
check("plugin unknown class keeps explicit policy keys equal to derived",
      section_caps(out, "profile.eco", (0, 4, 7)) == ("1171200", "1497600", "1785600"))
reset_generic = dict(factory_generic["profiles"]["eco"], gpu_max_mhz=None, gpu_min_mhz=None,
                     cpu_max_policy0=None, cpu_max_policy4=None, cpu_max_policy7=None)
out = render_generic(caps_generic, [("eco", key, value) for key, value in reset_generic.items()])
check("plugin unknown class reset clears explicit policy keys", not out.has_section("profile.eco"))
out = render_generic("[profile.eco]\ncpu_max_policy7=1700000\n")
check("plugin off ladder policy key snaps on write",
      section_caps(out, "profile.eco", (0, 4, 7)) == ("1171200", "1497600", "1670400"))
out = plugin_render("[profile.eco]\ncpu_max_policy3=1000000\n", [("eco", "cpu_governor", "performance")])
check("plugin edited save drops keys for missing policies",
      out.get("profile.eco", "cpu_governor", fallback=None) == "performance"
      and not out.has_option("profile.eco", "cpu_max_policy3"))
out = plugin_render("[profile.eco]\ncpu_max_policy07=1670400\n")
check("plugin normalises cpu_max_policy07 to cpu_max_policy7",
      [key for key in out.options("profile.eco") if key.startswith("cpu_max_policy")]
      == ["cpu_max_policy0", "cpu_max_policy4", "cpu_max_policy7"]
      and out.get("profile.eco", "cpu_max_policy7") == "1670400")


out = plugin_render("")
check("plugin unedited limits render no profile",
      not any(section.startswith("profile.") for section in out.sections()))

out = plugin_render("", [("eco", "gpu_max_mhz", 700)])
check("plugin moved GPU max writes MHz", out.get("profile.eco", "gpu_max_mhz", fallback=None) == "700")
check("plugin moved GPU max drops ratio", not out.has_option("profile.eco", "gpu_max"))

out = render_generic("[profile.eco]\ncpu_max=0.64\n", [("balanced", "gpu_max_mhz", 441)])
check("plugin keeps unmoved legacy cpu_max", out.get("profile.eco", "cpu_max", fallback=None) == "0.64")
check("plugin legacy cpu_max gains no policy keys", not has_policy_keys(out, "profile.eco"))
check("plugin other profile GPU max written", out.get("profile.balanced", "gpu_max_mhz", fallback=None) == "441")

out = plugin_render("[profile.balanced]\ngpu_max=0.80\n")
check("plugin keeps unmoved legacy gpu_max", out.get("profile.balanced", "gpu_max", fallback=None) == "0.80")
check("plugin legacy gpu_max gains no MHz", not out.has_option("profile.balanced", "gpu_max_mhz"))
out = plugin_render("[profile.balanced]\ngpu_max=0.80\n", [("balanced", "gpu_max_mhz", 587)])
check("plugin moved legacy GPU max writes MHz",
      out.get("profile.balanced", "gpu_max_mhz", fallback=None) == "587")
check("plugin moved legacy GPU max drops ratio", not out.has_option("profile.balanced", "gpu_max"))

check("plugin resolves performance GPU min to stock", factory_data["profiles"]["performance"]["gpu_min_mhz"] == 587)
check("plugin resolves eco GPU min to ladder floor", factory_data["profiles"]["eco"]["gpu_min_mhz"] == 305)

plugin_power.POWER_CONFIG.write_text("")
resolved = plugin_power.resolve_limits(plugin_power.parse_power(), plugin_limits, "SM8250")
resolved["profiles"]["eco"]["gpu_min_mhz"] = 490
rendered = plugin_power.render_power(resolved, factory_data, plugin_limits, "SM8250")
check("plugin moved GPU min writes MHz", "gpu_min_mhz = 490" in rendered)
check("plugin moved GPU min drops ratio", "gpu_min =" not in rendered)

out = plugin_render("[profile.eco]\ngpu_min=0.50\n", [("balanced", "gpu_max_mhz", 441)])
check("plugin keeps unmoved legacy gpu_min", out.get("profile.eco", "gpu_min", fallback=None) == "0.50")
check("plugin legacy gpu_min gains no MHz", not out.has_option("profile.eco", "gpu_min_mhz"))

reset_eco = dict(factory_data["profiles"]["eco"], gpu_max_mhz=None, gpu_min_mhz=None,
                 cpu_max_policy0=None, cpu_max_policy4=None, cpu_max_policy7=None)
out = plugin_render("[profile.eco]\ngpu_min_mhz=490\n", [("eco", key, value) for key, value in reset_eco.items()])
check("plugin reset clears explicit GPU min MHz", not out.has_section("profile.eco"))

reset_eco = dict(factory_data["profiles"]["eco"], gpu_max_mhz=None, gpu_min_mhz=None,
                 cpu_max_policy0=None, cpu_max_policy4=None, cpu_max_policy7=None)
out = plugin_render("[profile.eco]\ngpu_max_mhz=700\n", [("eco", key, value) for key, value in reset_eco.items()])
check("plugin reset clears explicit MHz profile", not out.has_section("profile.eco"))
plugin_power.POWER_CONFIG.unlink()

plugin_power.POWER_CONFIG.write_text("[profile.eco]\ngpu_max=abc\n")
invalid_data = plugin_power.parse_power()
check("plugin invalid legacy ratio restores factory",
      invalid_data["profiles"]["eco"]["gpu_max"] == factory_data["profiles"]["eco"]["gpu_max"])
check("plugin invalid legacy ratio removes /etc", not plugin_power.POWER_CONFIG.exists())
check("plugin invalid legacy ratio keeps a backup",
      any(plugin_power.POWER_CONFIG.parent.glob(plugin_power.POWER_CONFIG.name + ".invalid-*")))

for backup in plugin_power.POWER_CONFIG.parent.glob(plugin_power.POWER_CONFIG.name + ".invalid-*"):
    backup.unlink()
plugin_power.POWER_CONFIG.write_text("[profile.eco]\ngpu_max=nan\n")
invalid_data = plugin_power.parse_power()
check("plugin non finite ratio restores factory",
      invalid_data["profiles"]["eco"]["gpu_max"] == factory_data["profiles"]["eco"]["gpu_max"])
check("plugin non finite ratio keeps a backup",
      any(plugin_power.POWER_CONFIG.parent.glob(plugin_power.POWER_CONFIG.name + ".invalid-*")))
check("plugin and powerd agree on non finite ratio",
      invalid_data["profiles"]["eco"]["gpu_max"] == factory_data["profiles"]["eco"]["gpu_max"]
      and float(invalid_data["profiles"]["eco"]["gpu_max"]) == factory_gpu_max)

plugin_power.POWER_CONFIG.write_text("[profile.eco]\ngpu_max=0.5\n")
half_data = plugin_power.resolve_limits(plugin_power.parse_power(), plugin_limits, "SM8250")
for bad in ("abc", "0", "-5", "nan", "inf"):
    plugin_power.POWER_CONFIG.write_text(f"[profile.eco]\ngpu_max_mhz={bad}\ngpu_max=0.5\n")
    try:
        bad_data = plugin_power.resolve_limits(plugin_power.parse_power(), plugin_limits, "SM8250")
        check(f"plugin gpu_max_mhz={bad} falls back to gpu_max ratio",
              bad_data["profiles"]["eco"]["gpu_max_mhz"] == half_data["profiles"]["eco"]["gpu_max_mhz"])
        check(f"plugin gpu_max_mhz={bad} keeps /etc", plugin_power.POWER_CONFIG.exists())
    except ValueError as exc:
        check(f"plugin gpu_max_mhz={bad} falls back to gpu_max ratio ({exc})", False)

sys_nogpu = os.path.join(WORK, "sys-nogpu")
write_policies(os.path.join(sys_nogpu, "devices/system/cpu/cpufreq"), (("policy0", ladder0, "0 1 2 3"),))
limits_nogpu = plugin_system.freq_limits(env={}, sysfs=plugin_system.Path(sys_nogpu))
factory_nogpu = plugin_power.resolve_limits(
    plugin_power.parse_power(plugin_power.FACTORY_POWER_CONFIG), limits_nogpu, "SM8250")
out = plugin_render("[profile.eco]\ngpu_max_mhz=700\ngpu_max=0.30\n", [("eco", "cpu_governor", "performance")],
                    lim=limits_nogpu, fac=factory_nogpu)
check("plugin explicit gpu_max_mhz keeps MHz", out.get("profile.eco", "gpu_max_mhz", fallback=None) == "700")
check("plugin explicit gpu_max_mhz drops shadowed ratio", not out.has_option("profile.eco", "gpu_max"))
out = plugin_render("[profile.eco]\ngpu_max_mhz=abc\ngpu_max=0.5\n", [("eco", "cpu_governor", "performance")],
                    lim=limits_nogpu, fac=factory_nogpu)
check("plugin invalid gpu_max_mhz keeps shadowed ratio", out.get("profile.eco", "gpu_max", fallback=None) == "0.5")
out = render8550("[profile.eco]\ncpu_max=0.50\n", [("eco", "cpu_max_policy7", 1670400)])
check("plugin policy keys written", has_policy_keys(out, "profile.eco"))
check("plugin policy keys drop shadowed cpu_max", not out.has_option("profile.eco", "cpu_max"))

sys_nocpu = os.path.join(WORK, "sys-nocpu")
shutil.copytree(os.path.join(sysfs, "class"), os.path.join(sys_nocpu, "class"))
limits_nocpu = plugin_system.freq_limits(env={"ARMADA_GPU_STOCK_MAX_MHZ": "587"},
                                         sysfs=plugin_system.Path(sys_nocpu))
check("plugin fake sysfs has no CPU policies", limits_nocpu["cpuPolicies"] == [])
factory_nocpu = plugin_power.resolve_limits(
    plugin_power.parse_power(plugin_power.FACTORY_POWER_CONFIG), limits_nocpu, "")
out = plugin_render("[profile.eco]\ncpu_max_policy7=1670400\n", [("eco", "cpu_governor", "performance")],
                    "", limits_nocpu, factory_nocpu)
check("plugin no CPU policies keeps existing policy keys",
      out.get("profile.eco", "cpu_max_policy7", fallback=None) == "1670400")
out = plugin_render("[profile.eco]\ncpu_max_policy7=abc\ncpu_max=0.7\n", [("eco", "cpu_governor", "performance")],
                    "", limits_nocpu, factory_nocpu)
check("plugin invalid policy key keeps shadowed cpu_max", out.get("profile.eco", "cpu_max", fallback=None) == "0.70")
plugin_power.POWER_CONFIG.unlink()

if failures:
    print(f"{len(failures)} check(s) failed", file=sys.stderr)
    sys.exit(1)
print("all perf-settings checks passed")
PYEOF

echo "PASS: perf-settings-test"
