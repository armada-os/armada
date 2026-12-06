"""What the user's session is doing, read from /proc."""
import armada_shader_config as config


def _scan():
    for entry in config.proc().glob("[0-9]*"):
        try:
            name = (entry / "comm").read_bytes().strip()
        except OSError:
            continue
        try:
            argv = (entry / "cmdline").read_bytes().split(b"\0")
        except OSError:
            argv = []
        yield name, argv


def state():
    """(Steam is running, a game is running or starting, Game Mode is on)."""
    steam = game = game_mode = False
    for name, argv in _scan():
        steam = steam or name == b"steam"
        game = game or (name == b"reaper" and argv[1:2] == [b"SteamLaunch"]) or any(
            arg.endswith(b"/armada-game-launch") for arg in argv[:3])
        game_mode = game_mode or name.startswith(b"gamescope")
    return steam, game, game_mode


def game_running():
    return state()[1]
