"""Makes Steam's Fossilize layer record a game's pipelines when Steam does not, so the
compile has data for games whose shaders cannot be read from their files."""
import pathlib

import armada_steam_library as library

# the layer adds ".<hash>" to the dump path: files for most engines, a bucket folder of
# files for the engines Steam has filters for; SCSKiller reads both
DUMP_NAME = "steamapprun_pipeline_cache"
RECORDED_GLOBS = (f"{DUMP_NAME}.*.foz", f"{DUMP_NAME}.*/*.foz")
LAYER_ENABLE = "ENABLE_VK_LAYER_VALVE_steam_fossilize_1"
DUMP_PATH = "STEAM_FOSSILIZE_DUMP_PATH"


def enable(appid, env, home):
    """Sets the layer's variables unless Steam already records. Returns whether it did."""
    if not appid or env.get(DUMP_PATH):
        return False
    shader = env.get("STEAM_COMPAT_SHADER_PATH")
    base = pathlib.Path(shader) if shader else library.steam_root(home) / "steamapps/shadercache" / appid
    archives = base / "fozpipelinesv6"
    archives.mkdir(parents=True, exist_ok=True)
    env[LAYER_ENABLE] = "1"
    env[DUMP_PATH] = str(archives / DUMP_NAME)
    return True
