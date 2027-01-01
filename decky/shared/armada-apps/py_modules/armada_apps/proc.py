import os
import signal
import sys


# Decky's loader is a PyInstaller bundle that exports its unpack dir as
# LD_LIBRARY_PATH, so a spawned script loads bundled libs and /usr/bin/bash dies.
def clean_env(extra=None):
    env = dict(os.environ)
    original = env.pop("LD_LIBRARY_PATH_ORIG", None)
    if original:
        env["LD_LIBRARY_PATH"] = original
    else:
        env.pop("LD_LIBRARY_PATH", None)
    if extra:
        env.update(extra)
    return env


# Decky's plugin socket loop spins without yielding once the loader closes the
# socket, which it does while sending SIGTERM, so asyncio's handler may never run
# and Decky kills the plugin 5 s later (localsocket.py read loop at EOF).
# Remove once Decky stops reading after EOF.
def exit_on_sigterm(cleanup):
    """Call from _main: only the main thread can set a signal handler."""
    def handler(signum, frame):
        try:
            cleanup()
        finally:
            for stream in (sys.stdout, sys.stderr):
                try:
                    stream.flush()
                except (OSError, ValueError):
                    pass
            os._exit(0)
    signal.signal(signal.SIGTERM, handler)
