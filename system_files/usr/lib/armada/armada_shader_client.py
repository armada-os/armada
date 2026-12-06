"""Asks armada-shaderd to compile a game and follows it to the end."""
import socket
import time

import armada_shaderd_protocol as protocol

POLL_SECONDS = 0.2


def compile(appid, mode, env=None, cache=None, on_event=None, should_abort=None, path=None):
    """Streams a compile. Returns its final "done" event, or None when the daemon cannot
    be reached, goes silent or hangs up first. should_abort() is checked about every
    0.2 s; once it returns True the connection is closed, which stops the compile."""
    try:
        channel = protocol.connect(path)
    except OSError:
        return None
    heard = time.monotonic()
    try:
        channel.send({"op": "compile", "appid": str(appid), "mode": mode,
                      "env": env or {}, "cache": cache})
        while True:
            if should_abort and should_abort():
                return None
            try:
                message = channel.receive(POLL_SECONDS)
            except socket.timeout:
                if time.monotonic() - heard > protocol.SILENCE_SECONDS:
                    return None
                continue
            if message is None:
                return None
            heard = time.monotonic()
            if message.get("event") == "done":
                return message
            if on_event:
                on_event(message)
    except (OSError, ValueError):
        return None
    finally:
        channel.close()
