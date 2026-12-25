"""Downloads RetroArch's Online Updater would fetch: assets, databases,
shaders (plus Sharp Shimmerless 2), the cores data/retroarch-core-config.json
lists and those installed besides. A core comes from the libretro buildbot unless its entry names a url or a GitHub release."""

from __future__ import annotations

import json
import re
import shutil
import ssl
import tarfile
import tempfile
import zipfile
from dataclasses import dataclass
from http.client import HTTPException
from pathlib import Path, PurePosixPath
from typing import Any, BinaryIO, Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from armada_apps.paths import user_home

from . import setup
from .defs import data_dir
from .report import ProgressCallback, display_path

ASSETS_URL = "https://buildbot.libretro.com/assets/"
SHARP_SHIMMERLESS_2 = "https://github.com/SteveLTN/Sharp-Shimmerless-Shader-2/archive/refs/heads/main.zip"
GITHUB_API = "https://api.github.com/repos/"
# Where a file from a GitHub release goes, under RetroArch's config folder.
RELEASE_FOLDERS = ("cores", "info")


class Unavailable(RuntimeError):
    """The server answered without the file, so trying again will not help."""


@dataclass(frozen=True)
class UpdateJob:
    label: str
    url: str
    dest: Path
    mode: Literal["zip", "file", "github"]
    github: dict[str, Any] | None = None
    # A zip's top-level folders, each placed under dest at its own path; the rest is left out.
    folders: dict[str, str] | None = None


def config_dir() -> Path:
    # The Flatpak's config folder, which every path below lives in.
    return user_home().joinpath(*setup.RETROARCH_CONFIG_PARTS)


def _asset_jobs() -> list[UpdateJob]:
    root = config_dir()
    frontend = ASSETS_URL + "frontend/"
    return [
        UpdateJob("assets", frontend + "assets.zip", root / "assets", "zip"),
        _info_job(),
        UpdateJob("databases", frontend + "database-rdb.zip", root / "database" / "rdb", "zip"),
        UpdateJob("cheats", frontend + "cheats.zip", root / "database" / "cht", "zip"),
        UpdateJob("autoconfig", frontend + "autoconfig.zip", root / "autoconfig", "zip"),
        UpdateJob("overlays", frontend + "overlays.zip", root / "overlays", "zip"),
        UpdateJob("shaders-glsl", frontend + "shaders_glsl.zip", root / "shaders" / "shaders_glsl", "zip"),
        UpdateJob("shaders-slang", frontend + "shaders_slang.zip", root / "shaders" / "shaders_slang", "zip"),
        UpdateJob("sharp-shimmerless-2", SHARP_SHIMMERLESS_2, root / "shaders", "zip",
                  folders={"shaders_glsl": "shaders_glsl/pixel-art-scaling", "shaders_slang": "shaders_slang/pixel-art-scaling"}),
    ]


def _info_job() -> UpdateJob:
    return UpdateJob("core-info", ASSETS_URL + "frontend/info.zip", config_dir() / "info", "zip")


def _core_jobs() -> list[UpdateJob]:
    defs = json.loads((data_dir() / "retroarch-core-config.json").read_text(encoding="utf-8"))
    cores = defs.get("cores") if isinstance(defs, dict) else None
    if not isinstance(cores, dict) or not cores:
        raise ValueError('"cores" must be a non-empty object in retroarch-core-config.json')

    cores_dir = config_dir() / "cores"
    jobs: list[UpdateJob] = []
    for key in sorted(cores):
        core = cores[key]
        if not isinstance(core, dict):
            raise ValueError(f'"cores.{key}" must be an object in retroarch-core-config.json')
        url = core.get("url").strip() if isinstance(core.get("url"), str) else ""
        github = core.get("github")
        if github is not None:
            _check_github(key, github)
            jobs.append(UpdateJob(f"core:{key}", f"https://github.com/{github['repo']}", config_dir(), "github", github))
        elif not url:
            jobs.append(UpdateJob(f"core:{key}", f"{setup.CORES_URL}{key}_libretro.so.zip", cores_dir, "zip"))
        elif url.lower().endswith(".zip"):
            jobs.append(UpdateJob(f"core:{key}", url, cores_dir, "zip"))
        else:
            name = Path(urlsplit(url).path).name or f"{key}_libretro.so"
            jobs.append(UpdateJob(f"core:{key}", url, cores_dir / name, "file"))
    return jobs


def _installed_core_jobs(listed: list[UpdateJob], timeout: float, retries: int) -> list[UpdateJob]:
    """The other installed cores the buildbot has; one from elsewhere is left alone."""
    cores_dir = config_dir() / "cores"
    labels = {job.label for job in listed}
    installed = {path.name.removesuffix("_libretro.so") for path in cores_dir.glob("*_libretro.so")}
    others = sorted(key for key in installed if f"core:{key}" not in labels)
    if not others:
        return []
    with tempfile.TemporaryFile() as body:
        _fetch(setup.CORES_URL + ".index-extended", body, timeout, retries)
        body.seek(0)
        offered = {line.split()[-1] for line in body.read().decode("utf-8", "replace").splitlines() if line.strip()}
    names = ((key, f"{key}_libretro.so.zip") for key in others)
    return [UpdateJob(f"core:{key}", setup.CORES_URL + name, cores_dir, "zip") for key, name in names if name in offered]


def _unlocked(job: UpdateJob) -> bool:
    # RetroArch's own mark for a core its updater must not replace.
    return not (config_dir() / "cores" / (job.label.removeprefix("core:") + "_libretro.so.lck")).exists()


def _check_github(key: str, github: Any) -> None:
    where = f'"cores.{key}.github" in retroarch-core-config.json'
    if not isinstance(github, dict) or not all(isinstance(github.get(field), str) and github[field]
                                               for field in ("repo", "release", "asset")):
        raise ValueError(f"{where} needs repo, release and asset")
    files = github.get("files")
    if not isinstance(files, dict) or not files or any(folder not in RELEASE_FOLDERS for folder in files.values()):
        raise ValueError(f"{where} needs files mapped to one of: {', '.join(RELEASE_FOLDERS)}")


def _release_asset_url(github: dict[str, Any], timeout: float, retries: int) -> str:
    """The download url of the release asset whose name matches the pattern.
    "latest" is the newest stable release; anything else is a tag."""
    release = github["release"]
    path = "releases/latest" if release == "latest" else f"releases/tags/{release}"
    with tempfile.TemporaryFile() as body:
        _fetch(f"{GITHUB_API}{github['repo']}/{path}", body, timeout, retries)
        body.seek(0)
        assets = json.load(body).get("assets") or []
    pattern = re.compile(github["asset"])
    url = next((asset.get("browser_download_url") for asset in assets
                if isinstance(asset, dict) and pattern.search(str(asset.get("name", "")))), None)
    if not url:
        raise Unavailable(f"No asset matching {github['asset']} in {github['repo']} {release}")
    return url


def _place(data: BinaryIO, folder: Path, name: str) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    partial = folder / f".{name}.partial"
    try:
        with partial.open("wb") as out:
            shutil.copyfileobj(data, out)
        partial.chmod(0o755 if name.endswith(".so") else 0o644)
        partial.rename(folder / name)
    finally:
        partial.unlink(missing_ok=True)


def _run_github(job: UpdateJob, timeout: float, retries: int) -> int:
    """Copies only the files the entry names, by file name, into fixed folders."""
    assert job.github is not None
    wanted: dict[str, str] = job.github["files"]
    url = _release_asset_url(job.github, timeout, retries)
    placed: set[str] = set()
    with tempfile.TemporaryFile() as download:
        _fetch(url, download, timeout, retries)
        download.seek(0)
        name = Path(urlsplit(url).path).name
        if name in wanted:
            _place(download, job.dest / wanted[name], name)
            placed.add(name)
        elif zipfile.is_zipfile(download):
            with zipfile.ZipFile(download) as archive:
                for member in archive.infolist():
                    base = Path(member.filename).name
                    if base in wanted and not member.is_dir():
                        with archive.open(member) as data:
                            _place(data, job.dest / wanted[base], base)
                        placed.add(base)
        else:
            download.seek(0)
            with tarfile.open(fileobj=download, mode="r:*") as archive:
                for member in archive.getmembers():
                    base = Path(member.name).name
                    data = archive.extractfile(member) if member.isfile() and base in wanted else None
                    if data is not None:
                        _place(data, job.dest / wanted[base], base)
                        placed.add(base)
    missing = sorted(set(wanted) - placed)
    if missing:
        raise Unavailable(f"{name} has no {', '.join(missing)}")
    return len(placed)


def _fetch(url: str, out: BinaryIO, timeout: float, retries: int) -> None:
    """Streams the download into out: asset and shader zips run to hundreds of MB."""
    errors: list[str] = []
    gone = False
    context = ssl.create_default_context()
    for attempt in range(1, retries + 2):
        out.seek(0)
        out.truncate()
        try:
            request = Request(url, headers={"User-Agent": "armada-emulation"})
            with urlopen(request, timeout=timeout, context=context) as response:
                shutil.copyfileobj(response, out, 1 << 20)
            out.flush()
            return
        except (HTTPError, URLError, TimeoutError, HTTPException, ConnectionError) as error:
            errors.append(f"attempt {attempt}/{retries + 1}: {error}")
            gone = isinstance(error, HTTPError) and error.code in (404, 410)
    raise (Unavailable if gone else RuntimeError)(f"Failed download: {url} ({'; '.join(errors)})")


def _run(job: UpdateJob, timeout: float, retries: int, dry_run: bool) -> int:
    if dry_run:
        return 0
    if job.mode == "github":
        return _run_github(job, timeout, retries)
    if job.mode == "file":
        job.dest.parent.mkdir(parents=True, exist_ok=True)
        partial = job.dest.with_name("." + job.dest.name + ".partial")
        try:
            with partial.open("wb") as out:
                _fetch(job.url, out, timeout, retries)
            partial.chmod(0o755)
            partial.rename(job.dest)
        finally:
            partial.unlink(missing_ok=True)
        return 1
    job.dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryFile() as download:
        _fetch(job.url, download, timeout, retries)
        # zipfile drops absolute paths and ".." from member names.
        with zipfile.ZipFile(download) as archive:
            if job.folders:
                return _extract_folders(archive, job.dest, job.folders)
            archive.extractall(job.dest)
            return sum(1 for member in archive.infolist() if not member.is_dir())


def _extract_folders(archive: zipfile.ZipFile, dest: Path, folders: dict[str, str]) -> int:
    """A GitHub source zip holds one folder named after the repository and branch."""
    count = 0
    for member in archive.infolist():
        parts = PurePosixPath(member.filename).parts
        if member.is_dir() or len(parts) < 3 or parts[1] not in folders or ".." in parts:
            continue
        target = dest / folders[parts[1]] / Path(*parts[2:])
        target.parent.mkdir(parents=True, exist_ok=True)
        with archive.open(member) as data, target.open("wb") as out:
            shutil.copyfileobj(data, out)
        count += 1
    if not count:
        raise Unavailable(f"no {', '.join(folders)} in the download")
    return count


def _update(jobs: list[UpdateJob], action: str, *, timeout: float, retries: int, dry_run: bool,
            progress: ProgressCallback | None) -> dict[str, Any]:
    succeeded = failed = retryable = downloaded = 0
    messages: list[str] = []

    def say(percent: int, message: str) -> None:
        messages.append(message)
        if progress is not None:
            progress(percent, message)

    total = max(1, len(jobs))
    for index, job in enumerate(jobs, start=1):
        source = Path(urlsplit(job.url).path).name or job.url
        say(int((index - 1) * 100 / total), f"[{job.label}] {source} -> {display_path(job.dest)}")
        try:
            downloaded += _run(job, timeout, retries, dry_run)
            succeeded += 1
            say(int(index * 100 / total), f"Completed: {job.label}")
        except (RuntimeError, ValueError, zipfile.BadZipFile, tarfile.TarError, OSError) as error:
            failed += 1
            retryable += not isinstance(error, (Unavailable, ValueError))
            say(int(index * 100 / total), f"ERROR [{job.label}] {error}")

    return {
        "action": action,
        "status": "ok" if failed == 0 else "error",
        "summary": f"Done. succeeded={succeeded} failed={failed} downloaded_files={downloaded}",
        "messages": messages,
        "succeeded": succeeded,
        "failed": failed,
        "retryable": retryable,
        "downloaded_files": downloaded,
    }


def update_retroarch_assets(*, dry_run: bool = False, timeout: float = 60.0, retries: int = 2,
                            progress: ProgressCallback | None = None) -> dict[str, Any]:
    return _update(_asset_jobs(), "update_retroarch_assets", timeout=timeout, retries=retries, dry_run=dry_run, progress=progress)


def update_retroarch_cores(*, dry_run: bool = False, timeout: float = 60.0, retries: int = 2,
                           progress: ProgressCallback | None = None) -> dict[str, Any]:
    # Core info comes along, so that a core's own is read with the rest.
    jobs = _core_jobs()
    if not dry_run:
        jobs += _installed_core_jobs(jobs, timeout, retries)
    jobs = [_info_job(), *filter(_unlocked, jobs)]
    return _update(jobs, "update_retroarch_cores", timeout=timeout, retries=retries, dry_run=dry_run, progress=progress)
