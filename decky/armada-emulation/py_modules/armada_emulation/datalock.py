"""One change to the emulators' data at a time: a setup action, or the home
layer, which links their folders. Held in the plugin, across its threads."""

from __future__ import annotations

import threading
from contextlib import contextmanager
from typing import Iterator

_lock = threading.RLock()


@contextmanager
def hold(wait: bool = True) -> Iterator[bool]:
    """Whether it is held: without wait, False while another thread has it."""
    held = _lock.acquire(blocking=wait)
    try:
        yield held
    finally:
        if held:
            _lock.release()
