"""armada-shaderd's wire format: one JSON object per line over a unix socket.

Requests:  {"op": "compile", "appid": "123", "mode": "launch", "env": {...}, "cache": "/dir"}
           {"op": "status"} {"op": "skip", "appid": "123"} {"op": "stop", "appid": "123"}
           {"op": "watch"}  the status, again each time it changes, until the client hangs up
           {"op": "expect", "appid": "123"}  waits, then {"compile": "compiling" or "none"}:
                            whether the game's launch compiles
           {"op": "erase", "appid": "123" or absent for every game}
           {"op": "size", "appid": "123" or absent for every game}  the bytes erase would free
Replies:   one object per request, except compile, which streams
           {"event": "started"}, {"event": "progress", "done": n, "total": n}, {"event": "tick"}
           and ends with {"event": "done", "outcome": one of OUTCOMES, "code": n, "started": bool,
           "gave_up": bool}.
Closing the connection during a compile stops it.
"""
import json
import os
import socket

MAX_MESSAGE = 1 << 20
MODES = ("launch",)
OUTCOMES = (
    "compiled", "current", "cannot", "failed", "stalled", "space",  # the compile ran or was not needed
    "skipped", "stopped", "client gone", "shutting down", "leave",  # it was asked to stop
    "disabled", "unavailable", "unfinished", "busy", "error",      # it never started
)
SILENCE_SECONDS = 30


def socket_path(uid=None):
    path = os.environ.get("ARMADA_SHADERD_SOCKET")
    if path:
        return path
    runtime = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid() if uid is None else uid}"
    return f"{runtime}/armada-shaderd.sock"


class Channel:
    def __init__(self, sock):
        self.sock = sock
        self.buffer = b""

    def send(self, message):
        self.sock.sendall(json.dumps(message).encode() + b"\n")

    def receive(self, timeout=None):
        """The next message, None once the other side closed. Raises socket.timeout."""
        while b"\n" not in self.buffer:
            if len(self.buffer) > MAX_MESSAGE:
                raise ValueError("message too long")
            self.sock.settimeout(timeout)
            data = self.sock.recv(65536)
            if not data:
                return None
            self.buffer += data
        line, _, self.buffer = self.buffer.partition(b"\n")
        message = json.loads(line)
        if not isinstance(message, dict):
            raise ValueError("not an object")
        return message

    def close(self):
        self.sock.close()


def connect(path=None, timeout=5):
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    try:
        sock.connect(path or socket_path())
    except OSError:
        sock.close()
        raise
    return Channel(sock)


def request(message, path=None, timeout=10):
    """The reply to a one-shot request, or None if the daemon cannot be reached."""
    try:
        channel = connect(path, timeout)
    except OSError:
        return None
    try:
        channel.send(message)
        return channel.receive(timeout)
    except (OSError, ValueError):
        return None
    finally:
        channel.close()
