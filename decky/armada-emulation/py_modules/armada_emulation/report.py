"""What a setup action hands back: messages as it goes, details at the end."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from armada_apps.paths import user_home

ProgressCallback = Callable[[int | None, str], None]


@dataclass
class SetupReport:
    action: str
    progress: ProgressCallback | None = None
    messages: list[str] = field(default_factory=list)
    details: dict[str, Any] = field(default_factory=dict)

    def add(self, message: str, percent: int | None = None) -> None:
        self.messages.append(message)
        if self.progress is not None:
            self.progress(percent, message)

    def update(self, **kwargs: Any) -> None:
        self.details.update(kwargs)

    def as_dict(self) -> dict[str, Any]:
        result: dict[str, Any] = {"action": self.action, "status": "ok", "messages": self.messages}
        result.update(self.details)
        return result


def close_first(names: list[str]) -> str:
    """What to do about emulators that are open."""
    listed = " and ".join(filter(None, [", ".join(names[:-1]), names[-1]]))
    return f"Close {listed}, then try again."


def size_text(size: int) -> str:
    """As the panel writes sizes."""
    value, unit = float(size), "B"
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024 or unit == "TB":
            break
        value /= 1024
    return f"{value:.0f} {unit}" if value >= 10 or unit == "B" else f"{value:.1f} {unit}"


def timestamp() -> str:
    return datetime.now().strftime("%Y%m%d_%H%M%S")


def display_path(path: Path) -> str:
    """The path as the user would type it: ~/... under their home. A link
    under the home shows as itself, not as where it points."""
    homes = (user_home(), user_home().resolve())
    candidate = path
    for form, home in ((candidate, homes[0]), (candidate, homes[1]), (candidate.resolve(strict=False), homes[1])):
        try:
            rel = form.relative_to(home)
        except ValueError:
            continue
        return "~" if rel == Path(".") else f"~/{rel.as_posix()}"
    return str(candidate)
