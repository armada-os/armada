"""Makes Steam's Fossilize layer record a game's pipelines when Steam does not, so the
compile has data for games whose shaders cannot be read from their files."""
import pathlib

import armada_steam_library as library

# with Steam's engine filter the layer writes a bucket folder ".<hash>" next to the dump
# path, the layout SCSKiller reads; without it the files land at the top level, unread
DUMP_NAME = "steamapprun_pipeline_cache"
RECORDED_GLOBS = (f"{DUMP_NAME}.*/*.foz",)
LAYER_ENABLE = "ENABLE_VK_LAYER_VALVE_steam_fossilize_1"
DUMP_PATH = "STEAM_FOSSILIZE_DUMP_PATH"
FILTER_PATH = "FOSSILIZE_APPLICATION_INFO_FILTER_PATH"
FILTER_FILE = "fossilize_engine_filters.json"


def enable(appid, env, home):
    """Sets the layer's variables unless Steam already records. Returns whether it did."""
    filters = library.steam_root(home) / FILTER_FILE
    if not appid or env.get(DUMP_PATH) or not filters.is_file():
        return False
    shader = env.get("STEAM_COMPAT_SHADER_PATH")
    base = pathlib.Path(shader) if shader else library.steam_root(home) / "steamapps/shadercache" / appid
    archives = base / "fozpipelinesv6"
    archives.mkdir(parents=True, exist_ok=True)
    env[LAYER_ENABLE] = "1"
    env[DUMP_PATH] = str(archives / DUMP_NAME)
    env.setdefault(FILTER_PATH, str(filters))
    return True
